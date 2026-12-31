# AGENTS.md — Bloodhush

Authoritative instructions for AI coding agents working in this repository. Keep this file strictly under **24 KB** (`wc -c AGENTS.md < 24000`); put deep history in `Notes/memory/`.

## 1. Project Overview

**Bloodhush** (`app.bloodhush.desktop`, called Lede until 1.0.0) is a private, 100% on-device cross-platform desktop voice dictation and transcription app (macOS `arm64` verified end-to-end; Linux `x86_64` & Windows `x86_64` CI-targeted).

- **Core:** Written primarily in **Blood `0.0.28`** (`packages/` — 8 packages, zero `std.Unsafe`).
- **Engine & Native Host:** Single unified Rust 2024 staticlib (`native/host/` -> `liblede_host.a`, `1.0.0`, `cpal` excluded on macOS) wrapping sparse-vendored `dkaraush/tinyasr@c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (API v10, Apache-2.0): 38 quantized `.tzf.gz` packs (75 languages / 94 script & dialect variants), Silero VAD, TinyLID (78-language spoken LID), TinyPAR automatic paragraphing, macOS `AudioToolbox` `AudioQueueNewInput` zero-leak mic capture + streaming `lede_asr_media_{open,read,close}` non-WAV decode (`MP3`/`M4A`/`FLAC`/`AAC`/`MP4`), and a strictly localhost-fenced OpenAI/Ollama rewrite client.
- **UI & Site:** Zero-build vanilla ES module desktop frontend (`ui/`: calm 5-section native macOS Studio, 6 live HUD presets incl. MacBook Dynamic Notch, Custom HUD JSON builder, 6 themes `System | Light | Dark | OLED | Blood | Cyberpunk`, synthesized Web Audio earcons), and a one-file website (`website/index.html`) generated from `design/instruments/`.
- **Brand (final):** Bloodhush, lower case `bloodhush` in commands and file names. App name, mark and tagline live in [`ui/js/brand.js`](ui/js/brand.js), app icon sizes in `packaging/icons/`, design rules and website source in [`design/instruments/`](design/instruments/README.md). Code symbols and packages keep the `lede_` / `Lede*` / `LEDE_*` prefix on purpose: nobody outside the code sees them.

## 2. Hard Architectural Invariants

Breaking any rule below requires explicit coordinator/user approval:

1. **Pin Blood `0.0.28`.** `workspace.blood` pins `toolchain: "0.0.28"` (installed at `~/.blood/bin/blood`, verified `#43475fb3`). Prepend `$HOME/.blood/bin` to `PATH`.
2. **Zero `std.Unsafe`.** All 8 Blood packages under `packages/` stay strictly free of `std.Unsafe`. Keep pure domain packages (`core_protocol`, `core_shortcuts`, `core_context`, `core_models`) at `caps: []` and `core_store` at `caps: [.Fs]`.
3. **ONE Rust `staticlib` (`native/host` -> `liblede_host.a`).** Never link two separate Rust `.a` archives (duplicate `std`/`alloc`/`rust_eh_personality`). Keep `crate-type = ["staticlib"]`, `lto = false` (prevents LLVM bitcode incompatibility with Apple Clang 21 / `ld64`), and `panic = "abort"` in [`native/host/Cargo.toml`](native/host/Cargo.toml).
4. **COPY, never symlink native artifacts.** Blood's `lib_dirs`/`c_sources` reject `..` and symlinks. Always stage `liblede_host.a` and `lede_host.h` into `packages/host_ffi/native/{lib,include}/` via [`scripts/stage-native.sh`](scripts/stage-native.sh) (or [`scripts/stage-native.ps1`](scripts/stage-native.ps1) on Windows).
5. **Poll-only FFI (`Arc<ShimQueues>`) & macOS `AudioQueue` Capture.** Zero foreign-thread `@c_fn` callbacks into Blood. OS callbacks (`WKWebView`, `CGEventTap`, `AudioQueue`, `cpal`) touch only `Arc<ShimQueues>`; Blood drains rings on the main thread and drives `lede_shim_pump_ui`. Never use `cpal 0.15.3` on macOS (its `Arc` disconnect-listener cycle leaks `AudioUnit` and leaves the orange macOS mic indicator lit); macOS uses native `AudioQueueNewInput` + synchronous `AudioQueueStop`/`AudioQueueDispose`. Every imported symbol must be allowlisted in `packages/host_ffi/package.blood` `ffi.symbols`.
6. **OS/rustls HTTPS & Localhost-Only Rewrite Fence.** Model downloads go exclusively through `native/host/src/download.rs` (`ureq` + rustls) with strict URL/redirect hardening (rejecting RFC 3986 userinfo `@`, `\`, invalid ports, and protocol-relative `Location: //`). Local LLM rewrites (`native/host/src/rewrite.rs`) strictly allow `127.0.0.1`, `localhost`, or `[::1]` only (`redirects(0)`, 8 s timeout, 64 KiB cap, no env proxies) — never allow remote/cloud rewrite endpoints.
7. **SHA-256 verify before unpacking.** Verify 64-hex SHA-256 digests before decompressing with Blood `std.compress.gzip` (`core_models.verify_and_unpack`). TinyASR v10 loads uncompressed `.tzf`, `.onnx`, `.tpar`, and `.bin` files.
8. **Zero macOS TCC folder probing.** Never touch `~/Desktop`, `~/Documents`, or `~/Downloads` implicitly. Store app data solely under `~/Library/Application Support/app.bloodhush.desktop` (macOS), XDG dirs (Linux), or `%APPDATA%` (Windows). Keep `lede_macos_perm_status(3)` strictly read-only (`CGPreflightScreenCaptureAccess()`).
9. **macOS deployment floor `15.0` & Gatekeeper hygiene.** Export `MACOSX_DEPLOYMENT_TARGET=15.0` when building `native/host` (`stage-native.sh` and `Makefile` do this automatically). Never instruct or run `xattr -cr` on release bundles.
10. **Honest platform & benchmark labeling.** Only **macOS `arm64`** is empirically verified live E2E. **Linux `x86_64`** and **Windows `x86_64`** are implemented & CI-targeted (*UNVERIFIED on real hardware*; `run_desktop` falls back to localhost HTTP/SSE + `lede_shim_open_url` browser GUI when native WebView returns `LEDE_ERR_UNSUPPORTED`). Quote only verified numbers (`v1.0.0`: `43/43` Rust host + `39/39` TinyASR release, `109/109` Blood + ASan, `12/12` UI JS, `0` `std.Unsafe`, `0` non-system dylibs, `23/23` live Chrome CDP, `out/bloodhush` `4.81 MB` / `out/Bloodhush.app` `5.2 MB` / `out/Bloodhush-macos-arm64.dmg` `3.07 MB` (`2.93 MiB`), `--self-test` `4.99 ms`, headless `--ui-server` `13.28 MiB` empty / `85.27 MiB` warm, `Bloodhush.app` Stealth `0.0%` idle CPU / `31 MiB` empty footprint; `docs/benchmarks/results.json` M5 Max `79.0×` RT / `0.67%` WER on `59.53s` clip vs prior `b9ba549` `101.3×` RT / `138.3 MiB` on `61.10s` clip).
11. **Privacy & clipboard safety.** 100% offline transcription, zero telemetry. Paste must mark transient/concealed types, guard restore with `changeCount`, and fall back cleanly to clipboard-only + visible notice when Accessibility permission is absent.
12. **Local commits only.** Never run `git push` unless the user explicitly asks.

## 3. Exact Build, Lint, Test & Run Commands

Use [`Makefile`](Makefile) targets (they prepend `$HOME/.blood/bin` and set `MACOSX_DEPLOYMENT_TARGET=15.0`):

```bash
# Build unified Rust staticlib, COPY into packages/host_ffi/native/, and verify ABI
make stage
make verify-abi   # python3 scripts/verify-abi.py --archive packages/host_ffi/native/lib/liblede_host.a

# Static checks (Blood workspace)
make check        # blood check
make lint         # blood lint (0 findings)

# Tests (run after modifying the corresponding surface)
make test         # cargo test (native/host + tinyasr release) + blood test + node --check ui/js/*.js
make test-rust    # host (47/47) + vendor/tinyasr --release --features c-api --target-dir target (39/39)
make test-blood   # blood test                           (v1.0.0: 114/114)
make test-asan    # blood test --asan                    (v1.0.0: 114/114)
make test-ui      # node --check ui/js/*.js              (v1.0.0: 12/12 files)

# Website static check (not in Makefile)
python3 design/instruments/tools/bundle.py && git diff --exit-code -- website/index.html

# Build, package & smoke-test
make build        # blood build lede_app.main -o out/bloodhush (macOS arm64)
make package-macos # builds out/Bloodhush.app, Bloodhush-macos-arm64.dmg, .tar.gz, SHA256SUMS.txt
make cdylib       # blood build lede_core --emit cdylib --emit-header out/lede_core.h
make self-test    # ./out/bloodhush --self-test
./out/bloodhush --doctor --plain  # read-only, zero-PII, strictly 7-bit ASCII (exit 0/1/2)
otool -L out/bloodhush # confirm system libs/frameworks only (macOS)

# Run
make run          # native WKWebView Studio + NSPanel HUD + NSStatusItem tray
make ui-server    # 127.0.0.1 HTTP 200 /rpc + SSE /events UI server (PORT=0)

# CLI transcription & model fetch (MP3/M4A/FLAC/WAV on macOS; WAV on Linux/Win)
./out/bloodhush --download-model all-core
./out/bloodhush --transcribe sample.m4a --lang auto --format json
./out/bloodhush --transcribe sample.wav --lang en --beam 4 --context "TinyASR Blood" --format srt
```

For UI/website edits, always verify balanced CSS braces, LF line endings (no CRLF), zero structural emojis, and live headless Chrome CDP checks (0 console/page/network errors across Dark, Light, Blood, Cyberpunk, RTL, desktop 1440px, and mobile 390px) plus real click-through assertions on every interactive control.

## 4. Repository Map

| Path | Role |
| --- | --- |
| `workspace.blood` | Blood `0.0.28` workspace root (`members: ["packages/*"]`) |
| `packages/core_protocol/` | Pure Blood JSON-RPC 2.0 wire types, `AppStateSnapshot`, `UiPreferences` (6 themes), `CustomHudState`, `RewriteConfig`, `AsrConfig` |
| `packages/core_shortcuts/` | Pure Blood shortcut FSM (Hybrid/Hold/Toggle/Double-Tap/Chord) + OS conflict checker |
| `packages/core_context/` | Pure Blood 6 Context Profiles, deterministic cleanup, dictionary/snippets, exporters |
| `packages/core_models/` | Pure Blood 41-file TinyASR catalog (75 langs / 94 codes), `canonical_tinyasr_lang`, SHA-256 + gzip |
| `packages/core_store/` | Atomic local settings + NDJSON history store (`caps: [.Fs]`) |
| `packages/lede_core/` | Unified JSON-RPC 2.0 controller, Auto-LID, local rewrite orchestration, `AsrEngine`/`DesktopHost` fakes, `--emit cdylib` C ABI |
| `packages/host_ffi/` | Safe poll-only C99 FFI bindings (`AsrEngine.Live`, `DesktopHost.Live`) + staged `native/` |
| `packages/lede_app/` | Desktop shell (single-instance `bloodhush.lock`, Linux/Win HTTP+browser fallback & auto UI-dir discovery), CLI (`--self-test`, `--doctor`, `--download-model`, `--transcribe`, `--ui-server`) |
| `native/host/` | Unified Rust `staticlib` (`lede_host` `1.0.0`), sparse-vendored `vendor/tinyasr/`, `src/{lib,asr,audio,media,download,http_bridge,rewrite,shim}.rs`, `objc/macos_{internal.h,ui.m,audio.m,paste.m}`, `platform/{mod,macos,linux,windows}.rs` |
| `scripts/` | `set-repo.sh` (public address, `--check`), `third-party.py` (licence texts, rerun after a `Cargo.lock` change), `verify-abi.py`, `stage-native.{sh,ps1}`, `package-macos.sh`, `package-linux.sh`, `package-windows.ps1`, `benchmark.sh` |
| `ui/` | Zero-build 5-section Studio (`index.html`), 6-preset HUD (`hud.html`), `styles/`, `js/` (`earcons.js`, modular `brand.js`) |
| `website/` | The deployed site: `index.html` is generated from `design/instruments/landing.{html,js}` by `design/instruments/tools/bundle.py`. Never edit it by hand |
| `design/instruments/ear/` | TinyASR as WebAssembly for the website (`build.sh`, `fetch.sh`, `check.mjs`, `kit/ear.js`). Its own crate, never part of `native/host` |
| `design/instruments/` | Design rules, drawing kit, interactive pieces, website source, browser checks (`tools/check.mjs`) |
| `.github/workflows/` | `ci.yml` (`verify-abi.py`, `entitlements.plist`, website bundle up to date, `cdylib`, `otool -L`/`ldd`, `--doctor --plain`), `release.yml` (temp macOS keychain + `if: always()` cleanup, Homebrew cask render, `gh release create`), `pages.yml` |
| `docs/` | Research (`blood-feasibility.md`, `tinyasr-and-platform.md`), design (`blood-design-system.md`, `macos-simplification-spec.md`, `github-pages-inspiration.md`, `ui-ux-spec.md`, `app-ui-audit.md`, `website-ui-audit.md`), benchmarks (`results.{md,json}`) |
| `Notes/` | The maintainers' own notes, ignored by git and never published: `memory/` (`MEMORY.md`, `EPISODIC.md`, `episodes/`), `marketing/`, `changelogs/` (the long ones up to 1.0.0), `history.bundle` (git history before the public repository) |
| `CHANGELOG.md` | Root changelog; paired with [`packages/CHANGELOG.md`](packages/CHANGELOG.md), [`native/host/CHANGELOG.md`](native/host/CHANGELOG.md), [`ui/CHANGELOG.md`](ui/CHANGELOG.md), and [`website/CHANGELOG.md`](website/CHANGELOG.md) |

## 5. Key Cross-Cutting Contracts

- **TinyASR v10:** Single canonical language code per session via `core_models.canonical_tinyasr_lang`; `last_json` cached in Rust session/file wrappers so `LEDE_ERR_BUF_TOO_SMALL` retries are lossless; preserve prior partial text when sub-chunk ticks return `[]` (`AsrStepResult.has_partial`); merge up to 64 deduplicated context phrases without clobbering `description`/`caption`; handle `replace` full-session reflow and `word.join` spacing (CJK, Khmer, `\n`/`\n\n`).
- **macOS start:** `lede_shim_prewarm` asks for permissions, CoreAudio and the window title in the background. Never run `CGEventTapCreate` and `CGPreflightListenEventAccess` at the same time: the permission falsely reads as denied. `lede_shim_hotkey_start` does not wait for its listener.
- **Audio, File Decode & `--doctor`:** `native/host/src/media.rs` provides streaming `lede_asr_media_{open,read,close}` (guaranteed close on EOF/error/cancel/`shutdown_all()`, `<=480_000`-sample LID prefetch) alongside 12-byte `RIFF....WAVE` header peek. `--doctor [--json | --plain]` is strictly read-only, zero-PII, never calls `init_shim()` or touches `bloodhush.lock`, and `--plain` outputs strictly 7-bit ASCII. `packaging/macos/entitlements.plist` permits ONLY `com.apple.security.device.audio-input: true` (0 Hardened Runtime `cs.*` exceptions).
- **HTTP Bridge & Cross-Window Sync:** `POST /rpc` replies synchronously with `HTTP/1.1 200 OK` (falls back to `202 Accepted` + SSE `/events` only on timeout). Both macOS `WKWebView`s share `defaultDataStore`; `state.getSnapshot` is authoritative for `hudVisible`, `customHud`, and `rewriteConfig` (`ui.hud_visibility_changed`, `ui.custom_hud_changed`). In `ui/js/ipc.js`, per-window IDs prevent collisions and `msg.error` carries `noFallback = true`.
- **UI Safety & Zero-Glitch Streaming:** Escape all dynamic HTML via shared `escapeHtml` (`ui/js/asr-controls.js`). Patch live partials in-place (`patchDictateLive`/`patchLive`) without replacing `<canvas>`. Always destroy prior `SpectrumRenderer` before rebuilding HUD DOM (0 leaked RAF loops, 0% idle CPU). Apply `set_hud_anchor` before `set_hud_geometry`, keep macOS HUD frame changes synchronous, and never restart audio capture on preset switch. `ui/js/earcons.js` runs in Studio only, returns early when `store.getState().nativeEarcons` is true, and awaits `ctx.resume()` before scheduling tones.

## 6. Agent Maintenance Protocol (Mandatory)

`Notes/` stays on the maintainers' machines and is never committed. Where it is missing, skip the steps that name it.

1. **Session Start:** Read `Notes/memory/MEMORY.md` and the latest entry linked in `Notes/memory/EPISODIC.md` before editing code or making architectural decisions.
2. **Before Finishing Any Meaningful Feature or Bugfix Round:**
   - Update `Notes/memory/MEMORY.md` if a new invariant, gotcha, or user preference emerged (keep it crisp; prune stale facts).
   - Add a dated log under `Notes/memory/episodes/YYYY-MM-DD-<slug>.md` and add a row to `Notes/memory/EPISODIC.md`.
   - Sync root [`CHANGELOG.md`](CHANGELOG.md) (`[Unreleased]` or release version) AND every affected per-surface changelog (`packages/`, `native/host/`, `ui/`, `website/`).
   - Keep this file under 24 KB (`wc -c AGENTS.md < 24000`).
3. **Never touch unowned paths** when working in a swarm slice; verify claims against the live repo before recording them in docs or memory.
