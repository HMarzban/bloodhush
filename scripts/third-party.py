"""Collects the licence texts of everything linked into the Bloodhush binary.

    python3 scripts/third-party.py           writes packaging/THIRD-PARTY-LICENSES.txt
    python3 scripts/third-party.py --check   fails when a linked crate is missing from that file

Run it after any change to native/host/Cargo.lock or to the Blood version. The packaging scripts copy the
file into every download, because the licences ask for their text to travel with the binary.
"""
import json, re, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOST, OUT = ROOT / "native/host", ROOT / "packaging/THIRD-PARTY-LICENSES.txt"
TARGETS = ["aarch64-apple-darwin", "x86_64-unknown-linux-gnu", "x86_64-pc-windows-msvc"]
TEXTS = re.compile(r"^(licen[cs]e|copying|notice|copyright|unlicense)", re.I)
RULE = "=" * 78

MIT = """MIT License

Copyright (c) {}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE."""


def linked(target):
    """Packages reachable from lede_host over normal dependencies: no build scripts, no macros."""
    cmd = ["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", target]
    meta = json.loads(subprocess.run(cmd, cwd=HOST, check=True, stdout=subprocess.PIPE).stdout)
    packs, nodes = {p["id"]: p for p in meta["packages"]}, {n["id"]: n for n in meta["resolve"]["nodes"]}
    seen, todo = set(), [meta["resolve"]["root"]]
    while todo:
        i = todo.pop()
        if i in seen or any("proc-macro" in t["kind"] for t in packs[i]["targets"]):
            continue
        seen.add(i)
        todo += [d["pkg"] for d in nodes[i]["deps"] if any(k["kind"] is None for k in d["dep_kinds"])]
    return {(packs[i]["name"], packs[i]["version"]): packs[i] for i in seen if packs[i]["source"]}


def crates():
    found = {}
    for target in TARGETS:
        found.update(linked(target))
    return [found[k] for k in sorted(found)]


def heading(pack):
    return f"{pack['name']} {pack['version']} ({pack['license']})"


def read(path):
    return path.read_text(encoding="utf8", errors="replace").strip()


def generate(packs):
    # crates that ship the very same text are listed over one copy of it
    groups, bare = {}, []
    for pack in packs:
        files = sorted(f for f in Path(pack["manifest_path"]).parent.iterdir() if f.is_file() and TEXTS.match(f.name))
        if not files:
            bare.append(pack)
        for f in files:
            groups.setdefault(read(f), []).append(heading(pack))
    version = re.search(r'toolchain: "([^"]+)', read(ROOT / "workspace.blood"))[1]
    blood = Path.home() / ".blood/toolchains" / f"v{version}"
    parts = [
        "Bloodhush contains or downloads the works below. Each one stays under its own licence.\n"
        "Written by scripts/third-party.py. Do not edit by hand.",
        "TinyASR (Apache-2.0), the speech engine, https://github.com/dkaraush/tinyasr\n"
        "Bloodhush carries a changed copy. NOTICE lists the changed files. The licence is the same\nApache License 2.0 as in LICENSE.",
        "TinyASR, TinyLID and TinyPAR models (Apache-2.0), downloaded by the app and not part of it,\n"
        "https://huggingface.co/TelegramMessenger/TinyASR",
        "Silero VAD (MIT), a model downloaded by the app and not part of it,\nhttps://github.com/snakers4/silero-vad\n\n" + MIT.format("2020-present Silero Team"),
        "TinyDictate (MIT), https://github.com/deepakness/TinyDictate\nThe rule that follows the language of a speaker, rewritten in Blood.\n\n" + MIT.format("2026 deepakness"),
        "Blood runtime and standard library (MIT), https://blood-lang.org\n\n" + read(blood / "LICENSE"),
        "Blood, its own third-party notices\n\n" + read(blood / "THIRD-PARTY-NOTICES.md"),
        "Unicode data in the Blood standard library (Unicode-3.0)\n\n" + read(blood / "UNICODE-LICENSE.txt"),
        "Rust standard library (MIT OR Apache-2.0), https://www.rust-lang.org\n"
        "Copyright The Rust Project Developers. Used here under Apache-2.0, see LICENSE. The notices of the\n"
        "works inside it: https://github.com/rust-lang/rust/blob/master/COPYRIGHT",
    ]
    if bare:
        parts.append("Crates that ship no licence file, with the licence they name:\n\n" + "\n".join(f"{heading(p)} {p['repository'] or ''}, {', '.join(p['authors']) or 'see the repository for authors'}".rstrip() for p in bare))
    parts += ["\n".join(names) + "\n\n" + text for text, names in groups.items()]
    return ("\n\n" + RULE + "\n").join(parts) + "\n"


packs = crates()
if "--check" in sys.argv:
    have = OUT.read_text(encoding="utf8")
    missing = [heading(p) for p in packs if heading(p) not in have]
    if missing:
        sys.exit("not in THIRD-PARTY-LICENSES.txt, run scripts/third-party.py: " + ", ".join(missing))
    print(f"THIRD-PARTY-LICENSES.txt covers all {len(packs)} linked crates")
else:
    OUT.write_text(generate(packs), encoding="utf8", newline="\n")
    print(OUT.relative_to(ROOT), OUT.stat().st_size // 1024, "KB,", len(packs), "crates")
