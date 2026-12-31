# Blood Language Feasibility & Architecture Specification

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

**Status:** Empirically Verified (`blood 0.0.28`, `#43475fb3`, store vintage `#b6a0044a`)  
**Upstream Source:** [blood-lang.org](https://blood-lang.org) · [github.com/anomalyco/blood](https://github.com/anomalyco/blood) (MIT, 25.5k stars, active pre-alpha; `v0.0.28` published `2026-12-30T09:29:24Z`)  
**Host Probe Environment:** macOS 27.3.1 (`Darwin arm64`, Apple Silicon), Apple Clang 21.0.0, Xcode CLT, `rustc 1.101.0`

---

## 1. Executive Summary

Blood (`anomalyco/blood`) is a **genuinely fast, native-compiling, zero-GC systems language** with compile-time typed capability effects (`needs` / `fails` / `service` / `layer` / `provide`), zero-RC ownership without lifetime annotations, structured concurrency (`scope` / `fork` / `race` / `PoolTasks`), strict C FFI sandboxing (`Ffi { symbols, common, macos, linux, windows, archives }`), and a rich first-party package monorepo (`pkg/ui`, `pkg/audio`, `pkg/bsqlite`, `pkg/sql`, `pkg/config`, `pkg/fuzzy`, `pkg/jsonrpc`, etc.).

**Empirical Verdict:** A **Blood-first desktop architecture is viable and fast to iterate on today**, with two well-understood engineering constraints that shape the design:
1. **Compiler maturity (`0.x` pre-alpha):** Blood has no backward-compatibility guarantee before 1.0, its ownership checker has known gaps, its `std.crypto` / `pkg/tls` / `http.tls` stack is explicitly **unaudited** ("do not use in production"), and **Windows (`x86_64-pc-windows-msvc`) is experimental** throughout `0.x`.
2. **UI & OS shell surface:** Blood ships a first-party native GPU toolkit (`pkg/ui`) with `FloatingPanel` (`NonActivating`), `OverlayHud`, `ScreenSharePriv`, macOS `NSGlassEffectView` Liquid Glass, and UAX #9 BiDi. However, on Linux `pkg/ui` requires Clang 19+, Vulkan, and `wgpu-native` v29 (with stubbed hotkeys and disabled AT-SPI), on Windows `pkg/ui` has not been re-verified in CI since Blood's store rewrite, and `pkg/ui` has no system tray, audio capture, or low-level hold-to-talk/double-tap hotkey hooks.

**Recommended Architecture (Option B — Blood Executable + Thin Native/WebView Platform Shim + `libtinyasr.a`):**
- **`blood build --emit exe` produces the primary desktop binary.** Blood owns ~80%+ of the application: dictation orchestration, streaming pipeline (`std.tasks.PoolTasks`), VAD/resampling/metering helpers (`pkg/audio`), smart shortcut & context-profile state machines (tested deterministically with `std.tasks.SimClock`), FTS5 history & settings storage (`pkg/bsqlite` + `pkg/sql` + `pkg/config`), fuzzy search (`pkg/fuzzy`), gzip unpacking (`std.compress.gzip`), and typed JSON-RPC 2.0 UI protocol (`@derive(std.Json)`).
- **Two confined local FFI packages** link static archives staged inside each package directory (`native/lib/`):
  1. `packages/tinyasr_ffi` → `libtinyasr.a` (Rust `dkaraush/tinyasr` C API).
  2. `packages/platform_ffi` → `libplatform_shim.a` (thin Rust/C/Obj-C shim for OS-native WebView windows [`WKWebView` / `WebView2` / `WebKitGTK`], non-activating floating/overlay HUD windows, system tray, 16 kHz mic + system loopback audio capture, low-level dynamic hotkeys, active-app detection, universal text injection, and OS-native audited-TLS HTTPS model downloads).
- **Windows De-Risking Escape Hatch:** Because `blood build --emit cdylib --emit-header` is verified both locally (`213 KB` `.dylib` + `.h`) and in Blood's Windows ABI CI (`tools/verify/windows-abi/`), keeping domain logic in `packages/app_core` separate from `packages/app_main` allows emitting `app_core.dll` for a minimal Win32/Rust stub launcher if a `0.x` Windows `exe` regression occurs—with zero Blood rewrite.

---

## 2. Installer Audit & Local Installation Verification

### 2.1 Audit of `https://blood-lang.org/install.sh`
Inspected full 811-line POSIX script before executing. Security & safety properties verified:
- **Fail-closed SHA-256 verification:** Downloads `SHA256SUMS.txt` and rejects missing, malformed, or conflicting digests before extracting any archive bytes.
- **Archive sanitization:** Runs `tar -tf` / `tar -tvf` prior to extraction; rejects absolute paths, Windows drive letters, `..` traversal, symlinks, hard links, FIFOs, and device nodes.
- **Atomic, user-local install:** Uses hardened `0700` temp dirs (strips inherited Darwin ACLs via `/usr/bin/chmod -N`), smoke-runs staged `blood --version` under `env -i`, and publishes atomically under `$HOME/.blood/toolchains/v<ver>` with symlinks at `$HOME/.blood/bin/blood`. Requires **no `sudo`** and **does not edit shell profiles**.
- **Supported prebuilt hosts in `install.sh`:** `Darwin arm64` (`macos-arm64`), `Linux x86_64` (`linux-x86_64`), `Linux aarch64` (`linux-arm64`). Windows uses separate PowerShell installer `tools/install/install.ps1` fetching `blood-<ver>-windows-x86_64.zip` into `%LOCALAPPDATA%\Programs\Blood`. Intel macOS (`macos-x64`) has no prebuilt compiler (cross-compile target only).

### 2.2 Captured Local Install & Version Output
```text
$ curl -fsSL https://blood-lang.org/install.sh | sh
Downloading blood 0.0.28 (macos-arm64) from anomalyco/blood...
Installed blood 0.0.28 to ~/.blood/toolchains/v0.0.28
Set default toolchain to 0.0.28 (~/.blood/bin/blood)
Upgrade guide: ~/.blood/toolchains/v0.0.28/share/migrations/UPGRADE.md
API diff: ~/.blood/toolchains/v0.0.28/share/migrations/api-diff.txt
Upgrading a project? Run 'BLOOD_TOOLCHAIN=local blood rewrite --to 0.0.28' (see 'BLOOD_TOOLCHAIN=local blood guide upgrading').
Agent skill: ~/.blood/toolchains/v0.0.28/share/skill/SKILL.md

$ export PATH="$HOME/.blood/bin:$PATH"
$ blood --version
blood 0.0.28 (#43475fb3, store vintage #b6a0044a)
```

---

## 3. Verified Blood Language Surface (`v0.0.28`)

Every item below was verified against `blood guide`, `~/.blood/toolchains/v0.0.28/share/skill/{SKILL.md,std.sig,pkg.sig,references/*.md}`, `anomalyco/blood` repository sources, and the live `v0.0.28` compiler.

### 3.1 Real Syntax & Core Laws
- **Namespaces, no `import` statement:** Files declare `namespace foo.bar`. Only `@prelude` items (`Vec`, `Box`, `Option`, `Map`, `Set`, `Ordering`, `NotFound`) are unqualified; all other `std.*` and package items use dot-qualified paths (`.` not `::`).
- **Bindings & visibility:** `let` bindings are mutable by default (no `let mut`); `pub` exports items/fields, `priv` hides them. Comments are `//` and `///` only (`/* */` is a syntax error). No trailing semicolons required; one statement per line.
- **Parameter passing & Zero-RC ownership (no lifetimes):**
  - Bare params (`x: T`) borrow; `mut x: T` borrows exclusively (`f(mut x)` required at call site, automatic on method receiver `.push(...)`); `move x: T` transfers ownership (`f(move x)`).
  - `Vec<T>` / `buf<T>` and `str` are 24-byte zero-RC values (`str` <= 23 bytes inline); `Box<T>` is 8 bytes, uniquely owned.
  - `linear struct` enforces must-consume semantics; `@derive(Copy)` opts structs/enums into copyability.
  - Views (`view T`, `[T]`) never extend lifetimes; own via `.to_owned()` or `.to_vec()`.
  - Length is always a method `.len()` on `str`/`Vec`/`Map`, **except** slices `[T]` (where `s.len` is a field—verified in our probe `samples.len`) and `std.sys.Stat.len`.
- **Control flow & expressions:**
  - `loop (i: u64 = 0) { ... continue(i + 1) }`, `for i in 0..n`, `for i in 1..=n`, `if x is .Some(v)`, `let .Some(v) = x else { return }`.
  - Closures use braces `xs.filter { x => x.ok }` and arrow types `A -> B` (second-class: stored `fn(...)` pointers cannot capture; closures cannot name `fails`).
  - String interpolation `"hi $name (${u.age + 1})"`; explicit numeric conversions `x.to_u64()` (no `as` cast). Integer `+ - *` and unary `-` trap on overflow unless `@overflow(wrap)`.
  - Conditional OS compilation: `std.os.target()` returns typed `std.os.Os` (`.Linux`, `.MacOs`, `.Windows`, `.Wasm`) alongside `@target(os: ...)` pruning at LLVM emit.

### 3.2 Typed Effects, Capabilities & Errors
- **Signature order:** `fn f(x: T) -> U needs { S1, S2 } fails { E1, E2 }` (return type precedes `needs` and `fails`).
- **Services & layers (compile-time resolved, zero vtable overhead):**
  - Open interfaces declared via `service S { ... }` (or `shareable service S` for cross-thread access in `PoolTasks` workers).
  - Concrete implementations declared via `layer S.Live: S needs { ... } { ... }` and wired at roots (`main` or `test`) with `provide { S.Live } { ... }`.
  - Tests replace real I/O (`std.sys.Fs`, `std.sys.Clock`, `AsrEngine`, `sql.sqlite`) with `std.sys.MemFs`, `std.sys.Clock.Fixed`, `std.tasks.Tasks.Deterministic` + `SimClock`, `sql.sqlite.Memory`, or custom `.Fake` layers with zero mocking frameworks.
- **Explicit error propagation (empirically verified):**
  - Every call to a `fails` function must explicitly propagate (`?`), default (`??`), or handle (`try { f()? } catch { E { .. } => ... }` or postfix `f() catch { ... }`)—even in tail position of a function with the same `fails` row.
  - `defer` runs in LIFO order on structured exits (`return`, `?`, `fail`, `break`, `continue`), **not** on runtime traps. `errdefer` runs only on failure and cannot fail.
- **Testing superpowers:** Built-in `blood test` runs incremental affected tests, property-based shrinking tests (`test "prop" (seed: u64, mut random: std.Tape)`), VM fiber deterministic concurrency (`--engine vm`), heap-allocation zero-budget gates (`@budget(max_heap_allocs: 0)`), and sanitizers (`--asan`, `--tsan`, `--ubsan`).

### 3.3 Concurrency & Parallelism (`std.tasks` & `std.sync`)
- Structured concurrency requires `needs { std.tasks.Tasks }`, provided by `std.tasks.PoolTasks` (OS threads with 8 MiB stacks; inline on `wasm32`).
- `scope { ... }` joins all child `fork { ... }` tasks (`Task<T, E>`) on exit; `all { ... }`, `race { ... }`, `race_ok { ... }`, `with_timeout(d) { ... }`, and `CancelToken` / `CancelSource` provide structured cancellation.
- Cross-thread primitives: `std.sync.Channel<T>` (linear MPMC FIFO with `Sink<T>`, `try_send`/`try_recv`/`send`/`recv`), `std.sync.Atomic<T>`, `std.sync.Mutex<T>`, `std.sync.Shared<T>` (atomic-RC linear), and `std.sync.WaitFlag`.
- Worker threads can only access `shareable` services (including `shareable extern service` for thread-safe C libraries) and `Portable + Shareable` state.

### 3.4 Build System, Manifests & Capabilities
- **Manifests:** `workspace.blood` (`Workspace { members: ["packages/*"], toolchain: "0.0.28", grants: [...] }`) and per-package `package.blood` (`Package { name, entry, version, deps, test_deps, caps, test_caps, ffi, windows }`).
- **Capability sandbox:** `caps` restricts host access to `.Fs .Net .Process .Env .Stdio .Tty .Clock .Random .Db .Scheduler` (or `[]`). External fetched deps require explicit `Dep { caps, allow_ffi, allow_callbacks }` and root `Grant { via, source, caps, allow_ffi }` for transitive capabilities.
- **Build & emit modes (`blood build`):**
  - `--emit exe` (native executable)
  - `--emit cdylib --emit-header out.h` (standalone C-callable `.dylib`/`.so`/`.dll` with bundled hidden Blood runtime + auto-generated C header)
  - `--emit staticlib` (Apple arm64 & Linux ELF only; **empirically verified gap:** refuses packages that declare `-l`/`-L`/`-framework`/`ld_flags`, so only pure-Blood or `c_sources`-only packages can emit `.a`)
  - `--emit dylib` (hot-reload image paired with `--export-rt` host)
  - `--emit ir` (sharded LLVM IR directory, used for cross-bootstrapping)
- **Windows metadata built into `package.blood`:** `windows: Windows { icon, product, description, company, copyright }` embeds PE `VERSIONINFO` + `.ico` + UTF-8/long-path/Per-Monitor-DPI manifest without `rc.exe` or `ffi`.
- **Toolchain & cache:** `blood toolchain use 0.0.28` pins version; cache lives outside projects in `~/.cache/blood` (`%LOCALAPPDATA%\blood\cache` on Windows).

### 3.5 Stdlib & First-Party Packages Relevant to This App
Verified via `blood pkg search` and `pkg.sig` in `v0.0.28`:

| Package / Std Module | Capabilities | Relevance to TinyASR Desktop | Verified Notes / Caveats |
|---|---|---|---|
| `std.json` (`@derive(std.Json)`) | Pure | Typed Blood ↔ WebView JSON-RPC 2.0 serialization + zero-copy `Cursor` | Verified in probe (`encode` / `decode_bytes`) |
| `std.compress.gzip` | Pure | Unpacking `.tzf.gz`, `silero_vad.onnx.gz`, `tinylid.bin.gz`, `tinypar.tpar.gz` | Pure Blood, zero `zlib` FFI needed |
| `std.tasks` / `std.sync` | `.Scheduler` | Concurrent audio ingest, TinyASR worker, UI pump, cancellation | Deterministic VM testing via `SimClock` |
| `pkg/audio` (`source: .Blood`) | `caps: []` (Pure) | Zero-alloc `Ring` PCM buffer, `MonoResampler`, `ChunkMetrics`/`measure_chunk`, `LiveVadEndpoint` Silero hysteresis, WAV encode/decode (`decode_wav_mono`, `encode_wav_pcm16`) | Pure DSP only—no mic/loopback OS hardware capture |
| `pkg/flac` (`source: .Blood`) | Pure (early) | Batch file import for `.flac` recordings | Marked `(early)` |
| `pkg/bsqlite` + `pkg/sql` + `pkg/sql.sqlite` | `[.Clock, .Fs, .Random, .Stdio]` | Pure-Blood SQLite 3 WAL engine with **`FtsTable` (FTS5)** for local dictation history/search + `sql.sqlite.Memory` for tests | Zero C `sqlite3` dep; WAL capped at 262,144 frames/gen (auto-checkpoint on close or `PRAGMA wal_checkpoint(FULL)`) |
| `pkg/config` | `[.Env, .Fs]` | TOML + dotenv settings persistence | Official `.Blood` package |
| `pkg/fuzzy` | Pure | Scored fuzzy matching for history, snippets, and command pickers | Official `.Blood` package |
| `pkg/jsonrpc` | Pure (early) | JSON-RPC 2.0 framing helpers | Marked `(early)` |
| `pkg/ui` + `pkg/ui.app` + `pkg/ui.desktop` | `ffi` | Native GPU windows (`Standard`, `FloatingPanel`, `OverlayHud`), `View.surface` (`WKWebView` slot), UAX #9 BiDi, macOS Liquid Glass | **Heavy Linux/Windows caveats** (see §5 & §7) |
| `pkg/objc` | `ffi` | Darwin Objective-C handles/blocks | **Workspace-only** (`blood pkg search objc` reports `workspace-only`; external repos should use `.m` `c_sources` instead) |
| `std.crypto`, `std.hash` (BLAKE3), `pkg/tls`, `pkg/http.tls` | Mixed | **DO NOT USE FOR HTTPS DOWNLOADS OR PRODUCTION CRYPTO** | Explicitly flagged **unaudited** in `.github/SECURITY.md`; use OS-native TLS in `platform_shim` or `curl` for HuggingFace model downloads, and verify SHA-256 |

---

## 4. Verified C FFI, Linking Rules & Empirical Probe

### 4.1 Exact FFI & Link Policy Rules (`docs/guide/ffi.md` + `compiler/drive_core/workspace/manifest/parse.blood`)
1. **Symbol allowlist (`ffi.symbols`):** Every imported `extern service` symbol AND every exported `@export` / `@c_fn` symbol must match an exact string or trailing `*` pattern in `Ffi.symbols` (empirically verified: omitting an `@export` symbol causes `blood test` to refuse the build).
2. **Strict package confinement (`pkg_link_confined`):**
   - `c_sources`, `include_dirs`, and `lib_dirs` **must be relative paths inside the package directory**. Leading `/`, `~`, `..` segments, symlinks, `$`, `@`, spaces, `:`, and stepping into a nested package directory are all **rejected by the compiler**.
   - **Critical build layout rule for Cargo + Blood:** Cargo builds `libtinyasr.a` and `libplatform_shim.a` into `target/release/`, so our build script **must copy** (not symlink!) those `.a` files into each FFI package's own `native/lib/` directory before running `blood build` / `blood test`, OR publish target tarballs via `Ffi.archives: [Archive { target, url, sha256 }]`.
3. **Allowed linker flags (`pkg_link_ok`):**
   - `c_flags`: allowlisted self-contained flags (`-std=*`, `-O*`, `-D*`, `-U*`, `-W*`, `-fobjc-arc`, `-fPIC`, `-pthread`, `-I<in-pkg-or-system>`). No `-Xclang`, `-fplugin`, or `@file`.
   - `ld_flags`: `-pthread`, `-L<in-pkg-or-system>`, `-Wl,-rpath,<system-dir>` (`/usr/lib`, `/usr/local/lib`, `/opt/homebrew/lib`), macOS-only `-Wl,-rpath,@loader_path/...` / `@executable_path/...` / `@rpath/...` (max one `..`), Windows-only `-Wl,/SUBSYSTEM:WINDOWS` and `-Wl,/DELAYLOAD:<name>.dll`. Linux `$ORIGIN` is currently **refused**.
   - `libs`: bare library names (`-l<name>`), plus `optional=<name>` on Linux ELF.
   - `frameworks`: macOS framework names (`-framework <Name>`).
4. **C ABI parameter & handle mapping:**
   - `x: [T]` / `mut x: [T]` → `(const T *, size_t)` / `(T *, size_t)`; `@ptr` on `[T]` or `Option<[T]>` → flat `T *` (`.None` = `NULL`).
   - Flat `@repr(C)` structs: `s: S` → `const S *`, `mut s: S` → `S *`, `move s: S` → by value; return by value supported.
   - Opaque C pointers: `@repr(transparent) struct H { priv raw: u64 }` wrapped in `Option<H>` for nullable returns (non-`Option` `NULL` traps `assertion_failed`).
   - Scalar out-params: `mut x: u64` passes non-null `uint64_t *` without `std.Unsafe`!
   - `std.ffi.CStr`: static `c"..."` or arena-allocated `std.ffi.CStr.from_str(s)` (`needs { std.mem.Arena }`, fails `std.Malformed` on embedded NUL).
   - **No mutable globals:** Bidirectional C → Blood callbacks (`@c_fn("sym")` / `@export("sym")`) access Blood state safely without `std.Unsafe` via opaque `u64` handles from `std.hot.box_new` / `try_with_box_mut` / `box_take` / `box_put` (the exact pattern used by Blood's own `pkg/ui/window/shell.blood`).
   - **Pinning C-retained buffers:** Blood frees buffers after last use; pin buffers retained by C across calls with `defer keep(v)` (`fn keep<T>(_v: T) {}`).

### 4.2 Throwaway Probe Setup & Captured Output
**Probe location:** `a scratch folder`

What the probe empirically verified end-to-end:
- Compiled a Rust `staticlib` (`rust_src/probe_asr.rs` → `native/lib/libprobe_asr.a`) with `rustc 1.101.0 --crate-type=staticlib -O` exposing TinyASR-like C ABI (`probe_asr_init`, `probe_asr_decode` taking `(handle, *const f32, usize, *mut u8, usize, *mut u64)` returning `#[repr(C)] ProbeDecodeResult` by value, `probe_asr_free`).
- Compiled an inline C shim (`c/shim.c`) calling Apple `CoreFoundation` (`CFSTR` / `CFStringGetLength`) AND calling back into Blood's `@c_fn("blood_probe_on_ipc")` function.
- Wrapped `shareable extern service ProbeAsrFfi` behind a capability `shareable service AsrEngine` with `AsrEngine.Live` and pure `AsrEngine.Fake` layers.
- Executed two concurrent `AsrEngine.Live` calls inside `std.tasks.PoolTasks` `scope { fork { ... } }`, plus bidirectional Blood → C → Blood `@c_fn` callback decoding `@derive(std.Json)` into a `std.hot.box_new(AppState {})` box with zero `std.Unsafe`.
- Tested `--emit exe`, `--emit cdylib --emit-header`, and `--emit staticlib`.

**Exact `package.blood` verified by `blood 0.0.28`:**
```blood
Package {
    name: "blood_probe"
    entry: "blood_probe.main"
    toolchain: "0.0.28"
    ffi: .Some { value: Ffi {
        symbols: ["probe_asr_*", "probe_platform_tag", "probe_dispatch_ipc", "blood_probe_*"]
        common: Link {
            c_sources: ["c/shim.c"]
            c_flags: ["-std=c11", "-O2"]
            lib_dirs: ["native/lib"]
            libs: ["probe_asr"]
        }
        macos: Link {
            frameworks: ["CoreFoundation"]
        }
    } }
}
```

**Real captured command output:**
```text
=== 1. rustc --version & build staticlib ===
rustc 1.101.0 (4fe83d837 2026-12-22)
-rw-r--r--@ 1 macbook  staff    18M Dec 30 13:42 native/lib/libprobe_asr.a

=== blood --version ===
blood 0.0.28 (#43475fb3, store vintage #b6a0044a)
=== blood check ===
ok: check
=== blood lint ===
ok: 0 lint findings
=== blood test ===
ok listed=0 picked=2 executed=2 passed=2 failed=0 skipped=0 refused=0
=== blood build exe ===
ok: built blood_probe.main -> out/blood_probe_bin
-rwxr-xr-x@ 1 macbook  staff   881K Dec 30 13:44 out/blood_probe_bin
=== run binary ===
platform_tag=2844852241
worker1=tinyasr[tinyasr-en.tzf]:decoded_4_samples
worker2=tinyasr[tinyasr-fa.tzf]:decoded_4_samples
ipc_rc=1 preset=floating-pill
=== otool -L ===
out/blood_probe_bin:
	/System/Library/Frameworks/CoreFoundation.framework/Versions/A/CoreFoundation (compatibility version 150.0.0, current version 5027.2.9)
	/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1359.40.3)
=== blood build cdylib ===
ok: built blood_probe -> out/libblood_probe.dylib
-rw-r--r--@ 1 macbook  staff   1.7K Dec 30 13:44 out/blood_probe.h
-rwxr-xr-x@ 1 macbook  staff   213K Dec 30 13:44 out/libblood_probe.dylib
```

**Captured `--emit staticlib` restriction (important negative result):**
```text
$ blood build blood_probe --emit staticlib --emit-header out/blood_probe_static.h -o out/libblood_probe.a
error: native link failed for blood_probe -> out/libblood_probe.a
archive out/.b2-link-.../out/libblood_probe.a: exited 1
static archive cannot embed a package's -l/-L/-framework/ld flags; the app linking '...' must link them
```

**Key empirical takeaways from the probe:**
1. Rust's 18 MiB unstripped `staticlib` dead-stripped cleanly inside Blood's Mach-O link to an **881 KB** self-contained executable linking **zero** non-system dylibs.
2. `std.tasks.PoolTasks` concurrency over `shareable extern service` + Rust staticlib worked cleanly on first run.
3. Bidirectional C → Blood `@c_fn` + `std.hot` + `@derive(std.Json)` worked with **zero `std.Unsafe`** and **0 lint warnings**.
4. `--emit cdylib --emit-header` generates a clean C99 header (`blood_probe_rms_x1000`, `blood_thread_enter/leave`, `blood_last_trap_code/msg`) and a 213 KB shared library.

---

## 5. Cross-Platform Support & Compiler Maturity Matrix

Source: `docs/targets.md`, `docs/windows-bootstrap.md`, `.github/SECURITY.md`, `pkg/ui/README.md`, `pkg/ui/linux/AGENTS.md`.

| Platform / Target | Prebuilt Compiler | `exe` / `cdylib` / `staticlib` | CI Status | Key Constraints & Honest Gaps |
|---|---|---|---|---|
| **macOS Apple Silicon** (`macos-arm64`) | Yes (`tar.gz`, `install.sh`) | `exe`, `cdylib`, `staticlib`, `dylib`, `ir` | **Tier-1 CI** (macOS 15.0+ floor) | Requires Xcode CLT (16.3+ for `pkg/ui`). Best-supported host. |
| **macOS Intel** (`macos-x64`) | **No** (cross-compile only) | `exe`, `cdylib`, `dylib`, `ir` (no `staticlib`) | **No CI** | Cross-compile from arm64 only; not tested in Blood CI. |
| **Linux x86-64** (`linux-x64`) | Yes (`tar.gz`, `install.sh`) | `exe`, `cdylib`, `staticlib`, `dylib`, `ir` | **Tier-1 CI** (Ubuntu 24.04) | Needs glibc 2.27+, Clang 16+, Haswell/Zen+ (`BLOOD_CPU=generic` for older CPUs). `-Wl,-rpath,$ORIGIN` is refused (must use static linking or system rpath). |
| **Linux arm64** (`linux-arm64`) | Yes (`tar.gz`, `install.sh`) | `exe`, `cdylib`, `staticlib`, `dylib`, `ir` | **Release CI** (QEMU-smoked) | Needs glibc 2.27+, Clang 16+, Graviton2/RPi5+ (or `BLOOD_CPU=generic`). |
| **Windows x86-64** (`windows-x64`) | Yes (`zip`, `install.ps1`) | `exe`, `cdylib`, `dylib`, `ir` (no `staticlib`) | **Experimental** (`windows.yml`) | Needs Clang 16+, `lld-link.exe`, VS C++ Build Tools + Windows 10/11 SDK. Native UCRT (no MinGW/POSIX). `blood update` / `blood toolchain install` not yet working on Windows; `pkg/ui` Windows not re-run in CI since store rewrite. |
| **Windows arm64** (`windows-arm64`) | **No** (cross-compile only) | `exe`, `cdylib`, `dylib`, `ir` | **No CI** (ABI checks only) | Experimental cross-compile only. |

### Documented Compiler & Ecosystem Gaps (Be Explicit)
1. **Pre-alpha churn:** Breaking syntax/stdlib changes happen frequently between `0.0.x` releases (`v0.0.19` → `v0.0.28` in 7 days). **Mitigation:** Pin `toolchain: "0.0.28"` in `workspace.blood` and migrate deliberately with `blood rewrite --to X.Y.Z`.
2. **Ownership checker gaps:** `.github/SECURITY.md` notes the ownership checker still accepts some unsafe programs; test critical paths with `blood test --asan` / `--tsan` / `--ubsan`.
3. **Unaudited crypto & TLS:** Never use `std.crypto`, `pkg/tls`, or `pkg/http.tls` for HuggingFace HTTPS downloads or user secrets. Delegate HTTPS model downloads to OS-native TLS (`URLSession` / `WinHTTP` / `libcurl` or Rust `ureq`/`reqwest` with `rustls`/native-tls inside `libplatform_shim.a`) and verify SHA-256 against the manifest before decompressing with `std.compress.gzip`.
4. **No `dyn` / associated types / generic trait methods / `Vec.iter()`:** Use enums, bounded generics `<T: Trait>`, or `service`/`layer` (Blood's idiomatic zero-cost polymorphism).
5. **No mutable globals:** Callback state must flow through `std.hot` opaque `u64` boxes or polled inbox queues.
6. **Linux `$ORIGIN` rpath refused:** Avoid bundling companion `.so` files beside the Linux binary; statically link `libtinyasr.a` + `libplatform_shim.a` into the Blood executable and link only standard system libraries (`webkit2gtk-4.1`, `gtk-3`, `pipewire`/`alsa`, `x11`/`xi`).

---

## 6. Architectural Comparison: Native `pkg/ui` vs Blood + Native OS WebView

We evaluated three Blood-first architectures against the app's requirements (6 live-switchable dynamic UI presets, 60fps 16-band spectrum HUD, non-activating click-through overlay, smart dynamic shortcuts, 75-language RTL/BiDi, WhisperAI-class Studio, macOS/Linux/Windows parity):

| Criterion | Option A: Pure Blood `pkg/ui` (`exe`) | **Option B (Recommended): Blood `exe` + OS-Native WebView (`WKWebView`/`WebView2`/`WebKitGTK`)** | Option C: Rust/Tauri Host + Blood `cdylib` |
|---|---|---|---|
| **Blood ownership** | ~95% Blood | **~85% Blood (owns `main()`, state, ASR pipeline, DSP, DB, shortcuts, JSON-RPC)** | ~50% Blood (relegated to helper library) |
| **Linux build & runtime** | **High friction:** Clang 19+, Vulkan, `wgpu-native` v29 (128+64 MiB default VRAM), no GNOME layer-shell, no Wayland IME, AT-SPI off, stubbed hotkeys | **Clean:** Clang 16+ + standard distro `webkit2gtk-4.1` + `libplatform_shim.a` | Clean, but Blood is secondary |
| **Windows status** | **High risk:** `pkg/ui/win` D3D12 not re-verified in CI after store rewrite | **Medium risk + Escape Hatch:** `blood build --emit exe` + `WebView2` (with `--emit cdylib` fallback to thin Win32 stub if needed) | Low risk on Windows |
| **6 live-switchable dynamic presets + 75-lang RTL/BiDi + a11y** | Possible, but `v.canvas` capped at 256 strokes / 128 tris; `frost` macOS-only; more custom widget engineering | **Best-in-class:** Native OS WebView renders W3C DTCG CSS tokens, 60fps Canvas waveforms, CSS-logical RTL + `dir="auto"`, full OS screen readers & IME across all 3 OSes | Same UI quality, less Blood-first |
| **Binary size & RAM** | Smallest (~3–8 MB) | **Small (~5–15 MB + 0 MB bundled browser)**; Studio WebView can be torn down when closed so idle/HUD stays lean | ~10–20 MB |
| **System tray, audio capture, PTT/double-tap hotkeys, text inject** | Still requires `libplatform_shim.a` on all 3 OSes! | Single unified `libplatform_shim.a` provides OS shell + WebView + tray + audio + hotkeys + inject | Provided by Rust host |

---

## 7. Recommended Blood-First Architecture (Option B + Windows Escape Hatch)

### 7.1 Process & Threading Topology
Blood's `main()` owns the OS main thread and single top-level `provide { ... }` capability scope—matching the exact battle-tested pattern used by Blood's own `pkg/ui` desktop host:

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  Blood Native Executable (`blood build app_main.main -o tinyasr-desktop`)  │
│                                                                            │
│  [Main Thread: Blood `main()` inside `provide { Host, PoolTasks, ... }`]   │
│    ├── Pumps OS event loop (`PlatformFfi.poll_events(box_id, timeout_ms)`) │
│    ├── Owns `AppState` in `std.hot.box_new(AppState)` (zero `std.Unsafe`)  │
│    ├── Receives WebView JSON-RPC commands via `@c_fn("app_on_ipc")`        │
│    ├── Receives hotkey / active-app / tray events via `@c_fn` or inbox     │
│    └── Pushes `AppStateSnapshot` + 30Hz 16-band spectrum JSON to WebView   │
│                                                                            │
│  [Blood `std.tasks.PoolTasks` Worker Threads — via `std.sync.Channel<T>`]  │
│    ├── Audio/VAD Worker: reads 16 kHz mono f32 ring from `PlatformFfi`     │
│    │     → `pkg/audio` (`ChunkMetrics` 16-band spectrum, `LiveVadEndpoint`)│
│    ├── TinyASR Inference Worker: calls `shareable extern service           │
│    │     TinyAsrFfi` (`libtinyasr.a`: `tinyasr_*` + `tinylid_*` + `tinypar`)│
│    ├── Post-Process & History Worker: cleanup/snippets/context profile     │
│    │     → `PlatformFfi.inject_text` + `pkg/bsqlite` WAL FTS5 write        │
│    └── Model Manager Worker: `PlatformFfi.https_download` (OS TLS)         │
│          → SHA-256 verify → `std.compress.gzip` decompress `.tzf.gz`       │
└───────────────────────────────┬──────────────────────────┬─────────────────┘
                                │ static link (.a)         │ static link (.a)
                ┌───────────────▼──────────┐  ┌────────────▼─────────────────┐
                │ `packages/tinyasr_ffi`   │  │ `packages/platform_ffi`      │
                │ `native/lib/libtinyasr.a`│  │ `native/lib/libplatform_shim.a`│
                │ (Rust `dkaraush/tinyasr`)│  │ (Thin Rust/C/Obj-C OS Shim:  │
                │  25 tinyasr_* + 13 lid_* │  │  WKWebView/WebView2/WebKitGTK│
                └──────────────────────────┘  │  Tray, Audio/Loopback,       │
                                              │  CGEventTap/WH_KEYBOARD_LL/  │
                                              │  XInput2+Portal, Text Inject,│
                                              │  Active App, OS-TLS Download)│
                                              └──────────────────────────────┘
```

### 7.2 Blood Workspace Layout
All core packages are pure Blood (`caps: []` or narrow caps) so `blood test` runs instantaneously in milliseconds using fake layers (`AsrEngine.Fake`, `PlatformHost.Fake`, `std.sys.MemFs`, `std.tasks.SimClock`, `sql.sqlite.Memory`):

```text
workspace.blood                     # Workspace { members: ["packages/*"], toolchain: "0.0.28" }
packages/
  core_protocol/                    # Pure: @derive(std.Json) AppStateSnapshot, 25 commands, 12 events
  core_shortcuts/                   # Pure: Hybrid Smart/PTT/Toggle/Double-Tap/Chord FSM + conflict rules
  core_context/                     # Pure: 6 App-Aware Context Profiles, snippets, dictionary, cleanup
  core_pipeline/                    # Pure + pkg/audio: dictation FSM, VAD endpointing, chunk routing
  core_store/                       # pkg/bsqlite (FTS5) + pkg/sql + pkg/config + pkg/fuzzy + gzip
  tinyasr_ffi/                      # Local FFI: extern service TinyAsrFfi + native/lib/libtinyasr.a
  platform_ffi/                     # Local FFI: extern service PlatformFfi + native/lib/libplatform_shim.a
  app_core/                         # Integrates all core_* + FFI services; exposes clean C ABI if cdylib needed
  app_main/                         # Thin entry (`pub fn main() -> u8`) + `windows: Windows { ... }` PE metadata
ui/                                 # Static HTML/CSS/TS WebView bundle (6 presets + Studio), embedded or loaded via custom scheme
native/
  tinyasr/                          # Git submodule/pin of dkaraush/tinyasr -> builds libtinyasr.a
  platform_shim/                    # Minimal Rust/C/Obj-C crate -> builds libplatform_shim.a
scripts/
  stage-native.sh / .ps1            # Builds Rust staticlibs & COPIES into packages/*_ffi/native/lib/ (no symlinks!)
```

### 7.3 Verified FFI Binding Pattern for `tinyasr_ffi`
Following Blood's verified `v0.0.28` FFI rules:
```blood
// packages/tinyasr_ffi/package.blood
Package {
    name: "tinyasr_ffi"
    caps: []
    ffi: .Some { value: Ffi {
        symbols: ["tinyasr_*", "tinylid_*"]
        common: Link {
            lib_dirs: ["native/lib"]
            libs: ["tinyasr"]
        }
        macos: Link { frameworks: ["Accelerate", "Security", "CoreFoundation"] }
        linux: Link { libs: ["m", "dl"], ld_flags: ["-pthread"] }
        windows: Link { libs: ["ws2_32", "bcrypt", "userenv", "ntdll"] }
    } }
}
```
```blood
// packages/tinyasr_ffi/src/ffi.blood (exact verified syntax pattern)
namespace tinyasr_ffi

@repr(transparent)
@derive(Copy, Eq)
pub struct ModelHandle { priv raw: u64 }

@repr(transparent)
@derive(Copy, Eq)
pub struct StreamHandle { priv raw: u64 }

pub shareable extern service TinyAsrRaw {
    fn load_file(path: std.ffi.CStr) -> Option<ModelHandle> = "tinyasr_load_file"
    fn free_model(m: ModelHandle) = "tinyasr_free"
    fn stream_new(m: ModelHandle) -> Option<StreamHandle> = "tinyasr_stream_new"
    fn stream_feed(s: StreamHandle, @ptr pcm: [f32], n_samples: std.ffi.CSize) -> i32 = "tinyasr_stream_feed"
    fn stream_free(s: StreamHandle) = "tinyasr_stream_free"
}
```
*(Exact parameter list for each of the 25 `tinyasr_*` and 13 `tinylid_*` functions maps directly from `include/tinyasr.h` / `include/tinylid.h` documented in `docs/research/tinyasr-and-platform.md`; `@ptr` passes flat `const float *` paired with explicit `CSize` when C separates pointer and count, while bare `[T]` passes `(ptr, size_t)` as a pair. Transient `const char *` JSON returns from TinyASR are copied immediately into owned Blood `str` via `std.ffi.CStr` / `std.bytes` before the next TinyASR call.)*

### 7.4 Bidirectional Blood ↔ WebView IPC Pattern (Zero Open Ports)
- **UI → Blood:** WebView `window.webkit.messageHandlers.ipc.postMessage(json)` (macOS), `window.chrome.webview.postMessage(json)` (Windows), or `webkit.messageHandlers.ipc.postMessage(json)` (Linux) invokes the platform shim on the main thread → calls Blood `@c_fn("app_on_ipc")(box_id: u64, payload: [u8]) -> i32` → decodes via `std.json.decode_bytes<RpcRequest>(payload)` → updates `AppState` via `std.hot.try_with_box_mut` and/or enqueues onto a `std.sync.Sink<WorkerCmd>` channel!
- **Blood → UI:** Blood encodes typed `AppStateSnapshot` / `PushEvent` structs with `@derive(std.Json)` (`std.json.encode`) and calls `PlatformFfi.webview_emit(win_id, bytes)` (dispatched onto main thread via `dispatch_async_f` / `PostMessageW` / `g_idle_add`), delivering 30Hz 16-band spectrum frames and live partial transcripts with sub-millisecond latency and zero localhost TCP socket exposure.
- **Asset loading:** Serve the bundled `ui/` assets via custom WebView protocol (`app://localhost/...` via `WKURLSchemeHandler` / `WebResourceRequested` / `webkit_web_context_register_uri_scheme`)—zero local HTTP server needed, zero firewall prompts, strict CSP!

### 7.5 Windows Escape Hatch (`--emit cdylib`)
If `blood build app_main.main --target windows-x64` encounters a `0.x` experimental toolchain/linker issue on Windows:
1. Build `blood build app_core --emit cdylib --emit-header target/app_core.h -o target/app_core.dll` (tested in Blood's Windows ABI proof suite).
2. A ~80-line Windows C/Rust launcher initializes `blood_thread_enter()`, loads `app_core.dll`, and runs the identical `platform_shim` event loop and callbacks.
3. **100% of Blood application logic (`core_*`, `tinyasr_ffi`, `app_core`) and 100% of the WebView UI stay untouched.**

---

## 8. Actionable Implementation Guardrails for Wave 1+

1. **Pin compiler version immediately:** Put `toolchain: "0.0.28"` in `workspace.blood`. Never rely on floating latest during feature development.
2. **Respect `pkg_link_confined`:** Stage compiled `.a` static libraries as real files inside `packages/*_ffi/native/lib/` (never relative `../target/...` paths and never symlinks).
3. **Zero `std.Unsafe` in app code:** Keep `std.Unsafe` completely out of `core_*` and `app_*`; use `Option<OpaqueHandle>`, `mut u64` scalar out-params, `@ptr`, `std.ffi.CStr`, and `std.hot` boxes.
4. **Never use `pkg/tls` or `std.crypto` for downloads/auth:** All HuggingFace `.tzf.gz` downloads go through OS-native TLS in `platform_shim`, verified by SHA-256 before `std.compress.gzip` decompression.
5. **Run sanitizers on FFI boundary tests:** Gate FFI integration tests with `blood test --asan` on macOS/Linux to catch any Rust/C lifetime or ownership checker edge cases early.
6. **Optional Phase-2 macOS optimization:** Once the cross-platform WebView UI ships, `pkg/ui`'s native macOS `OverlayHud` (`NSGlassEffectView` Liquid Glass + `CADisplayLink` 0-wakeup idle) can be evaluated as an ultra-lightweight native HUD preset alongside the WebView Studio window without changing any `core_*` Blood package.
