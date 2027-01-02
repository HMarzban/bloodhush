#!/usr/bin/env python3
"""
Bloodhush ABI & Cross-Layer Contract Verifier (Python 3 stdlib only, <50ms).

Checks:
  1. Staged header (`packages/host_ffi/native/include/lede_host.h`) equals source
     `native/host/include/lede_host.h` byte-for-byte and is NOT a symlink (required
     when --archive is given; checked whenever present otherwise).
  2. C-arity parity between `native/host/include/lede_host.h` and `HostRaw` in
     `packages/host_ffi/src/raw.blood` (counting Blood slice `[T]` parameters as 2 C args).
  3. `LEDE_*` numeric constants parity across `lede_host.h`, `raw.blood`, `lib.rs`,
     and `download.rs`.
  4. Optional `--archive <path>`: verifies via `nm` that every C function in `lede_host.h`
     and every symbol bound in `raw.blood` is exported as a defined global symbol, and that
     the archive is not a symlink.
  5. macOS framework parity between `native/host/build.rs` and `packages/host_ffi/package.blood`.
  6. Supported media extensions parity between `native/host/src/media.rs` (including CSV)
     and `packages/core_protocol/src/protocol.blood`.
  7. `PlatformOps` trait method parity across `platform/mod.rs` and `platform/{macos,linux,windows}.rs`.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from pathlib import Path

LEGACY_BLOOD_CONST_ALIASES = {
    "LEDE_WIN_ACTION_DRAG": "LEDE_WIN_ACTION_START_DRAG",
    "LEDE_WIN_ACTION_ZOOM": "LEDE_WIN_ACTION_TOGGLE_ZOOM",
    "LEDE_WIN_ACTION_CLOSE": "LEDE_WIN_ACTION_CLOSE_TO_TRAY",
}

ALLOWED_FFI_PREFIXES = (
    "tinyasr_version",
    "lede_asr_",
    "lede_lid_",
    "lede_recording_",
    "lede_shim_",
)


def strip_c_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def eval_int_expr(expr: str) -> int:
    s = expr.strip()
    # Strip Blood / C / Rust integer suffixes like i32, u32, u8, u64, i64, u, ul
    s = re.sub(r"\b(0x[0-9a-fA-F]+|\d+)(?:i8|u8|i16|u16|i32|u32|i64|u64|usize|isize|u|U|l|L|ul|UL)?\b", r"\1", s)
    if not re.fullmatch(r"[\s0-9a-fA-FxX+\-<>()|&]+", s):
        raise ValueError(f"unsupported integer expression: {expr!r}")
    return int(eval(s, {"__builtins__": None}, {}))


def extract_brace_block(text: str, start_idx: int) -> str:
    open_idx = text.find("{", start_idx)
    if open_idx == -1:
        raise ValueError("opening brace not found")
    depth = 0
    i = open_idx
    n = len(text)
    while i < n:
        ch = text[i]
        # Rust raw string r#"..."# / r"..."
        if ch == "r" and i + 1 < n and text[i + 1] in ('"', "#"):
            hashes = 0
            j = i + 1
            while j < n and text[j] == "#":
                hashes += 1
                j += 1
            if j < n and text[j] == '"':
                end_delim = '"' + ("#" * hashes)
                end_pos = text.find(end_delim, j + 1)
                if end_pos == -1:
                    raise ValueError("unclosed raw string literal")
                i = end_pos + len(end_delim)
                continue
        # Double-quoted string literal
        if ch == '"':
            i += 1
            while i < n:
                if text[i] == "\\":
                    i += 2
                elif text[i] == '"':
                    i += 1
                    break
                else:
                    i += 1
            continue
        # Single-quoted char literal ('x', '\'', '\\', '\n', etc.), without mistaking Rust lifetimes ('a)
        if ch == "'":
            if i + 2 < n and text[i + 1] != "\\" and text[i + 2] == "'":
                i += 3
                continue
            if i + 3 < n and text[i + 1] == "\\" and text[i + 3] == "'":
                i += 4
                continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[open_idx + 1 : i]
        i += 1
    raise ValueError("unclosed brace block")


def split_top_level_commas(params: str) -> list[str]:
    parts: list[str] = []
    cur: list[str] = []
    angle = 0
    bracket = 0
    paren = 0
    for ch in params:
        if ch == "<":
            angle += 1
        elif ch == ">" and angle > 0:
            angle -= 1
        elif ch == "[":
            bracket += 1
        elif ch == "]" and bracket > 0:
            bracket -= 1
        elif ch == "(":
            paren += 1
        elif ch == ")" and paren > 0:
            paren -= 1
        elif ch == "," and angle == 0 and bracket == 0 and paren == 0:
            item = "".join(cur).strip()
            if item:
                parts.append(item)
            cur = []
            continue
        cur.append(ch)
    tail = "".join(cur).strip()
    if tail:
        parts.append(tail)
    return parts


def parse_c_header(header_path: Path) -> tuple[dict[str, int], dict[str, int]]:
    raw = strip_c_comments(header_path.read_text(encoding="utf-8"))
    enums: dict[str, int] = {}

    for m in re.finditer(r"\benum\s*\{([^}]*)\}\s*;", raw, flags=re.S):
        body = m.group(1)
        next_val = 0
        for item in body.split(","):
            item = item.strip()
            if not item:
                continue
            if "=" in item:
                name, expr = item.split("=", 1)
                name = name.strip()
                val = eval_int_expr(expr)
                enums[name] = val
                next_val = val + 1
            else:
                enums[item] = next_val
                next_val += 1

    # Remove preprocessor directives, enums, typedefs, and extern "C" wrappers
    cleaned = re.sub(r"^\s*#[^\n]*$", "", raw, flags=re.M)
    cleaned = re.sub(r"\benum\s*\{[^}]*\}\s*;", "", cleaned, flags=re.S)
    cleaned = re.sub(r"\btypedef\s+struct\s*\{[^}]*\}\s*[A-Za-z_][A-Za-z0-9_]*\s*;", "", cleaned, flags=re.S)
    cleaned = re.sub(r"\btypedef\s+[^;]+;", "", cleaned, flags=re.S)
    cleaned = re.sub(r'\bextern\s+"C"\s*\{', "", cleaned)
    cleaned = cleaned.replace("}", "")

    funcs: dict[str, int] = {}
    for stmt in cleaned.split(";"):
        stmt = " ".join(stmt.split())
        if not stmt:
            continue
        m = re.search(r"([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*$", stmt)
        if not m:
            continue
        fname = m.group(1)
        pstr = m.group(2).strip()
        if not pstr or pstr == "void":
            arity = 0
        else:
            arity = len(split_top_level_commas(pstr))
        funcs[fname] = arity

    return funcs, enums


def parse_raw_blood(raw_blood_path: Path) -> tuple[dict[str, tuple[str, int]], dict[str, int]]:
    text = strip_c_comments(raw_blood_path.read_text(encoding="utf-8"))

    consts: dict[str, int] = {}
    for m in re.finditer(
        r"\bpub\s+const\s+(LEDE_[A-Z0-9_]+)\s*:\s*[A-Za-z0-9_]+\s*=\s*([^\n;]+)",
        text,
    ):
        consts[m.group(1)] = eval_int_expr(m.group(2))

    svc_match = re.search(r"\bextern\s+service\s+HostRaw\b", text)
    if not svc_match:
        raise ValueError("extern service HostRaw not found in raw.blood")
    svc_body = extract_brace_block(text, svc_match.start())

    bindings: dict[str, tuple[str, int]] = {}
    fn_re = re.compile(
        r"\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:->\s*[^=]+?)?\s*=\s*\"([^\"]+)\"",
        flags=re.S,
    )
    for m in fn_re.finditer(svc_body):
        bname, pstr, csym = m.group(1), m.group(2), m.group(3)
        params = split_top_level_commas(pstr)
        c_arity = 0
        for p in params:
            if ":" not in p:
                raise ValueError(f"cannot parse Blood FFI param {p!r} in {bname}")
            _, ptype = p.split(":", 1)
            ptype = ptype.strip()
            # Slice `[T]` expands to (ptr, len) = 2 C arguments; fixed array `[T; N]` is 1.
            if ptype.startswith("[") and ptype.endswith("]") and ";" not in ptype:
                c_arity += 2
            else:
                c_arity += 1
        bindings[csym] = (bname, c_arity)

    return bindings, consts


def parse_rust_consts(paths: list[Path]) -> dict[str, int]:
    consts: dict[str, int] = {}
    for p in paths:
        text = strip_c_comments(p.read_text(encoding="utf-8"))
        for m in re.finditer(
            r"\bpub\s+const\s+(LEDE_[A-Z0-9_]+)\s*:\s*[A-Za-z0-9_]+\s*=\s*([^;]+);",
            text,
        ):
            consts[m.group(1)] = eval_int_expr(m.group(2))
    return consts


def parse_build_rs_frameworks(build_rs_path: Path) -> set[str]:
    text = strip_c_comments(build_rs_path.read_text(encoding="utf-8"))
    fws: set[str] = set()
    m = re.search(r"for\s+fw\s+in\s*\[([^\]]+)\]", text, flags=re.S)
    if m:
        fws.update(re.findall(r'"([A-Za-z0-9_]+)"', m.group(1)))
    for lit in re.findall(r'cargo:rustc-link-lib=framework=([A-Za-z0-9_]+)"', text):
        if lit != "{fw}":
            fws.add(lit)
    return fws


def parse_package_blood_frameworks(pkg_path: Path) -> set[str]:
    text = strip_c_comments(pkg_path.read_text(encoding="utf-8"))
    m = re.search(r"\bmacos\s*:\s*Link\b", text)
    if not m:
        raise ValueError("macos: Link block not found in package.blood")
    macos_block = extract_brace_block(text, m.start())
    fm = re.search(r"\bframeworks\s*:\s*\[([^\]]+)\]", macos_block, flags=re.S)
    if not fm:
        raise ValueError("frameworks list not found in package.blood macos block")
    return set(re.findall(r'"([A-Za-z0-9_]+)"', fm.group(1)))


def parse_media_rs_extensions(media_rs_path: Path) -> tuple[list[str], list[str], list[str], list[str]]:
    text = strip_c_comments(media_rs_path.read_text(encoding="utf-8"))
    mac_m = re.search(r"const\s+MACOS_MEDIA_EXTENSIONS\s*:\s*&\[&str\]\s*=\s*&\[([^\]]+)\]", text, flags=re.S)
    oth_m = re.search(r"const\s+OTHER_MEDIA_EXTENSIONS\s*:\s*&\[&str\]\s*=\s*&\[([^\]]+)\]", text, flags=re.S)
    if not mac_m or not oth_m:
        raise ValueError("MACOS_MEDIA_EXTENSIONS / OTHER_MEDIA_EXTENSIONS not found in media.rs")
    mac_exts = re.findall(r'"([a-z0-9]+)"', mac_m.group(1))
    oth_exts = re.findall(r'"([a-z0-9]+)"', oth_m.group(1))

    csvs = re.findall(r'static\s+SUPPORTED_MEDIA_EXTS_CSV\s*:\s*&\[u8\]\s*=\s*b"([^"]+)\\0";', text)
    mac_csv = csvs[0].split(",") if len(csvs) >= 1 else []
    oth_csv = csvs[1].split(",") if len(csvs) >= 2 else []
    return mac_exts, oth_exts, mac_csv, oth_csv


def parse_protocol_blood_extensions(proto_path: Path) -> tuple[list[str], list[str]]:
    text = strip_c_comments(proto_path.read_text(encoding="utf-8"))
    m = re.search(r"\bfn\s+supported_media_extensions_for_platform\b", text)
    if not m:
        raise ValueError("supported_media_extensions_for_platform not found in protocol.blood")
    body = extract_brace_block(text, m.start())

    mac_m = re.search(r"(?:Platform)?\.Macos\s*=>\s*\[([^\]]+)\]", body, flags=re.S)
    if not mac_m:
        raise ValueError("Platform.Macos / .Macos arm not found in supported_media_extensions_for_platform")
    mac_exts = re.findall(r'"([a-z0-9]+)"', mac_m.group(1))

    # Find the non-macOS arm (either `_ => [...]` or `Platform.Windows | ... => [...]`)
    other_lists = [
        re.findall(r'"([a-z0-9]+)"', om.group(1))
        for om in re.finditer(r"=>\s*\[([^\]]+)\]", body, flags=re.S)
        if om.start() != mac_m.start() + mac_m.group(0).find("=>")
    ]
    if not other_lists:
        raise ValueError("non-macOS arm not found in supported_media_extensions_for_platform")
    oth_exts = other_lists[-1]
    return mac_exts, oth_exts


def parse_platform_ops(mod_path: Path, impl_paths: dict[str, Path]) -> list[str]:
    errors: list[str] = []
    mod_text = strip_c_comments(mod_path.read_text(encoding="utf-8"))
    tm = re.search(r"\bpub\s+trait\s+PlatformOps\b", mod_text)
    if not tm:
        return ["pub trait PlatformOps not found in platform/mod.rs"]
    trait_body = extract_brace_block(mod_text, tm.start())
    # A method ends with `;` when every platform must write it, with `{` when the trait has an answer of its own.
    declared = re.findall(r"\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^;{]*([;{])", trait_body)
    trait_methods = {name for name, _ in declared}
    required = {name for name, end in declared if end == ";"}
    if not trait_methods:
        return ["no methods found in trait PlatformOps"]

    for name, path in impl_paths.items():
        text = strip_c_comments(path.read_text(encoding="utf-8"))
        im = re.search(r"\bimpl\s+PlatformOps\s+for\s+[A-Za-z_][A-Za-z0-9_]*\b", text)
        if not im:
            errors.append(f"platform/{name}.rs: missing `impl PlatformOps for ...`")
            continue
        impl_body = extract_brace_block(text, im.start())
        impl_methods = set(re.findall(r"\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(", impl_body))
        missing = sorted(required - impl_methods)
        extra = sorted(impl_methods - trait_methods)
        if missing:
            errors.append(f"platform/{name}.rs: missing PlatformOps methods: {', '.join(missing)}")
        if extra:
            errors.append(f"platform/{name}.rs: extra methods in PlatformOps impl: {', '.join(extra)}")
    return errors


def inspect_archive_symbols(archive_path: Path) -> set[str]:
    if sys.platform == "darwin":
        # --no-llvm-bc avoids Apple LLVM 21 nm errors on Rust 1.101 LLVM 23 bitcode sections
        cmd = ["nm", "--no-llvm-bc", "-gU", str(archive_path)]
    else:
        cmd = ["nm", "-g", "--defined-only", str(archive_path)]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0 and not proc.stdout.strip():
        raise RuntimeError(f"{' '.join(cmd)} failed (rc={proc.returncode}): {proc.stderr.strip()}")
    syms: set[str] = set()
    for line in proc.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 3 and parts[1] in ("T", "S", "D", "R", "W"):
            sym = parts[2]
            if sys.platform == "darwin" and sym.startswith("_"):
                sym = sym[1:]
            syms.add(sym)
    return syms


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify Bloodhush C99/Rust/Blood ABI and cross-layer contracts.")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent, help="Repository root")
    parser.add_argument("--archive", type=Path, default=None, help="Optional path to staged liblede_host.a for nm verification")
    args = parser.parse_args()

    root = args.root.resolve()
    errors: list[str] = []

    src_header = root / "native/host/include/lede_host.h"
    staged_header = root / "packages/host_ffi/native/include/lede_host.h"
    raw_blood = root / "packages/host_ffi/src/raw.blood"
    pkg_blood = root / "packages/host_ffi/package.blood"
    build_rs = root / "native/host/build.rs"
    lib_rs = root / "native/host/src/lib.rs"
    download_rs = root / "native/host/src/download.rs"
    media_rs = root / "native/host/src/media.rs"
    proto_blood = root / "packages/core_protocol/src/protocol.blood"
    plat_dir = root / "native/host/src/platform"
    plat_mod = plat_dir / "mod.rs"
    plat_impls = {
        name: next(p for p in (plat_dir / f"{name}.rs", plat_dir / name / "mod.rs") if p.exists())
        for name in ("macos", "linux", "windows")
    }

    # 1. Header == staged header (and COPY, not symlink)
    if args.archive is not None and not staged_header.exists():
        errors.append(f"staged header missing (required with --archive): {staged_header}")
    elif staged_header.exists():
        if staged_header.is_symlink():
            errors.append(f"staged header must be a COPY, not a symlink: {staged_header}")
        elif staged_header.read_bytes() != src_header.read_bytes():
            errors.append("staged header packages/host_ffi/native/include/lede_host.h differs from native/host/include/lede_host.h")

    # 2. Parse C99 header & raw.blood + C-arity check
    header_funcs, header_enums = parse_c_header(src_header)
    raw_bindings, raw_consts = parse_raw_blood(raw_blood)

    for csym, (bname, b_arity) in sorted(raw_bindings.items()):
        if not any(csym == p or csym.startswith(p) for p in ALLOWED_FFI_PREFIXES):
            errors.append(f"raw.blood: symbol {csym} ({bname}) outside allowlisted FFI prefixes")
        if csym not in header_funcs:
            errors.append(f"raw.blood: symbol {csym} ({bname}) not declared in lede_host.h")
            continue
        h_arity = header_funcs[csym]
        if b_arity != h_arity:
            errors.append(f"C-arity mismatch for {csym} ({bname}): header={h_arity}, raw.blood={b_arity}")

    # 3. LEDE_* constants parity (header <-> raw.blood & Rust lib.rs/download.rs)
    for cname, cval in sorted(raw_consts.items()):
        canonical = LEGACY_BLOOD_CONST_ALIASES.get(cname, cname)
        if canonical not in header_enums:
            errors.append(f"raw.blood: constant {cname} not found in lede_host.h")
        elif header_enums[canonical] != cval:
            errors.append(f"constant value mismatch for {cname}: header={header_enums[canonical]}, raw.blood={cval}")

    rust_consts = parse_rust_consts([lib_rs, download_rs])
    for cname, cval in sorted(rust_consts.items()):
        if cname not in header_enums:
            errors.append(f"rust: constant {cname} not found in lede_host.h")
        elif header_enums[cname] != cval:
            errors.append(f"constant value mismatch for {cname}: header={header_enums[cname]}, rust={cval}")

    # 4. Optional --archive nm check
    archive_sym_count = 0
    if args.archive is not None:
        arch = args.archive if args.archive.is_absolute() else (root / args.archive)
        if not arch.exists():
            errors.append(f"archive not found: {arch}")
        elif arch.is_symlink():
            errors.append(f"archive must be a COPY, not a symlink: {arch}")
        else:
            exported = inspect_archive_symbols(arch)
            archive_sym_count = len(exported)
            for fname in sorted(header_funcs):
                if fname not in exported:
                    errors.append(f"archive {arch.name}: missing exported symbol declared in lede_host.h: {fname}")
            for csym in sorted(raw_bindings):
                if csym not in exported:
                    errors.append(f"archive {arch.name}: missing exported symbol bound in raw.blood: {csym}")

    # 5. build.rs <-> package.blood macOS frameworks parity
    build_fws = parse_build_rs_frameworks(build_rs)
    pkg_fws = parse_package_blood_frameworks(pkg_blood)
    missing_in_pkg = sorted(build_fws - pkg_fws)
    extra_in_pkg = sorted(pkg_fws - build_fws - {"AudioUnit"})
    if missing_in_pkg:
        errors.append(f"package.blood missing macOS frameworks linked by build.rs: {', '.join(missing_in_pkg)}")
    if extra_in_pkg:
        errors.append(f"package.blood has macOS frameworks not in build.rs: {', '.join(extra_in_pkg)}")

    # 6. media.rs <-> protocol.blood supported media extensions parity
    mac_rs, oth_rs, mac_csv, oth_csv = parse_media_rs_extensions(media_rs)
    if mac_csv != mac_rs:
        errors.append(f"media.rs: macOS SUPPORTED_MEDIA_EXTS_CSV {mac_csv} != MACOS_MEDIA_EXTENSIONS {mac_rs}")
    if oth_csv != oth_rs:
        errors.append(f"media.rs: non-macOS SUPPORTED_MEDIA_EXTS_CSV {oth_csv} != OTHER_MEDIA_EXTENSIONS {oth_rs}")
    try:
        mac_bl, oth_bl = parse_protocol_blood_extensions(proto_blood)
        if set(mac_rs) != set(mac_bl):
            errors.append(f"media extensions mismatch (macOS): media.rs={mac_rs}, protocol.blood={mac_bl}")
        if set(oth_rs) != set(oth_bl):
            errors.append(f"media extensions mismatch (non-macOS): media.rs={oth_rs}, protocol.blood={oth_bl}")
    except ValueError as exc:
        errors.append(f"protocol.blood media extensions check failed: {exc}")

    # 7. PlatformOps trait parity
    errors.extend(parse_platform_ops(plat_mod, plat_impls))

    if errors:
        print(f"[verify-abi] FAIL ({len(errors)} error(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    extra_info = f", archive_syms={archive_sym_count}" if args.archive is not None else ""
    print(
        f"[verify-abi] OK (header_fns={len(header_funcs)}, blood_fns={len(raw_bindings)}, "
        f"header_consts={len(header_enums)}, frameworks={len(build_fws)}, "
        f"media_exts_macos={len(mac_rs)}{extra_info})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
