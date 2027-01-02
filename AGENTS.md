# AGENTS.md — Bloodhush

Authoritative instructions for AI coding agents working in this repository. Keep this file strictly under **24 KB** (`wc -c AGENTS.md < 24000`); put deep history in `Notes/memory/`.

## 1. Project Overview

**Bloodhush** (`app.bloodhush.desktop`, called Lede until 1.0.0) is a private, 100% on-device cross-platform desktop voice dictation and transcription app (macOS `arm64` verified; Linux and Windows `x86_64` tested by CI and in virtual machines only). Public since 2026-12-31: [repository](https://github.com/HMarzban/bloodhush), [website](https://hmarzban.github.io/bloodhush/), release `v1.1.1` (2027-01-02). What was done so far, and why: [`docs/history.md`](docs/history.md).

- **Core:** Written primarily in **Blood `0.0.28`** (`packages/` — 8 packages, zero `std.Unsafe`).
- **Engine & Native Host:** Single unified Rust 2024 staticlib (`native/host/` -> `liblede_host.a`, `cpal` excluded on macOS) wrapping sparse-vendored `dkaraush/tinyasr@82df8aaa266baacd80f54f80459028dd24e55b31` (API v10, Apache-2.0): 38 quantized `.tzf.gz` packs (75 languages / 94 script & dialect variants), Silero VAD, TinyLID (78-language spoken LID), TinyPAR automatic paragraphing, macOS `AudioToolbox` `AudioQueueNewInput` zero-leak mic capture + streaming `lede_asr_media_{open,read,close}` non-WAV decode (`MP3`/`M4A`/`FLAC`/`AAC`/`MP4`), and a strictly localhost-fenced OpenAI/Ollama rewrite client.
- **UI & Site:** Zero-build vanilla ES module desktop frontend (`ui/`: calm 5-section native macOS Studio, 6 live HUD presets incl. MacBook Dynamic Notch, Custom HUD JSON builder, 6 themes `System | Light | Dark | OLED | Blood | Cyberpunk`, synthesized sounds), and a one-file website (`website/index.html`) generated from `design/instruments/`.
- **Brand (final):** Bloodhush, lower case `bloodhush` in commands and file names. App name, mark and tagline live in [`ui/js/brand.js`](ui/js/brand.js), app icon sizes in `packaging/icons/`, design rules and website source in [`design/instruments/`](design/instruments/README.md). Code symbols and packages keep the `lede_` / `Lede*` / `LEDE_*` prefix on purpose: nobody outside the code sees them.

## 2. Hard Architectural Invariants

Breaking any rule below requires explicit coordinator/user approval:

1. **Pin Blood `0.0.28`.** `workspace.blood` pins `toolchain: "0.0.28"` (installed at `~/.blood/bin/blood`, verified `#43475fb3`). Prepend `$HOME/.blood/bin` to `PATH`.
2. **Zero `std.Unsafe`.** All 8 Blood packages under `packages/` stay strictly free of `std.Unsafe`. Keep pure domain packages (`core_protocol`, `core_shortcuts`, `core_context`, `core_models`) at `caps: []` and `core_store` at `caps: [.Fs]`. Never `.Net` and never without `caps` (then everything is allowed): Settings, Receipt says so, and `tests/ui/receipt.mjs` checks it.
3. **ONE Rust `staticlib` (`native/host` -> `liblede_host.a`).** Never link two separate Rust `.a` archives (duplicate `std`/`alloc`/`rust_eh_personality`). Keep `crate-type = ["staticlib"]`, `lto = false` (prevents LLVM bitcode incompatibility with Apple Clang 21 / `ld64`), and `panic = "abort"` in [`native/host/Cargo.toml`](native/host/Cargo.toml).
4. **COPY, never symlink native artifacts.** Blood's `lib_dirs`/`c_sources` reject `..` and symlinks. Always stage `liblede_host.a` and `lede_host.h` into `packages/host_ffi/native/{lib,include}/` via [`scripts/stage-native.sh`](scripts/stage-native.sh) (or [`scripts/stage-native.ps1`](scripts/stage-native.ps1) on Windows).
5. **Poll-only FFI (`Arc<ShimQueues>`) & macOS `AudioQueue` Capture.** Zero foreign-thread `@c_fn` callbacks into Blood. OS callbacks (`WKWebView`, `CGEventTap`, `AudioQueue`, `cpal`) touch only `Arc<ShimQueues>`; Blood drains rings on the main thread and drives `lede_shim_pump_ui`. Never use `cpal 0.15.3` on macOS (its `Arc` disconnect-listener cycle leaks `AudioUnit` and leaves the orange macOS mic indicator lit); macOS uses native `AudioQueueNewInput` + synchronous `AudioQueueStop`/`AudioQueueDispose`. Every imported symbol must be allowlisted in `packages/host_ffi/package.blood` `ffi.symbols`.
6. **OS/rustls HTTPS & Localhost-Only Rewrite Fence.** Model downloads go exclusively through `native/host/src/download.rs` (`ureq` + rustls) with strict URL/redirect hardening (rejecting RFC 3986 userinfo `@`, `\`, invalid ports, and protocol-relative `Location: //`). Local LLM rewrites (`native/host/src/rewrite.rs`) strictly allow `127.0.0.1`, `localhost`, or `[::1]` only (`redirects(0)`, 8 s timeout, 64 KiB cap, no env proxies) — never allow remote/cloud rewrite endpoints.
7. **SHA-256 verify before unpacking.** Verify 64-hex SHA-256 digests before decompressing with Blood `std.compress.gzip` (`core_models.verify_and_unpack`). TinyASR v10 loads uncompressed `.tzf`, `.onnx`, `.tpar`, and `.bin` files.
8. **Zero macOS TCC folder probing.** Never touch `~/Desktop`, `~/Documents`, or `~/Downloads` implicitly. Store app data solely under `~/Library/Application Support/app.bloodhush.desktop` (macOS), XDG dirs (Linux), or `%APPDATA%` (Windows). Keep `lede_macos_perm_status(3)` strictly read-only (`CGPreflightScreenCaptureAccess()`).
9. **macOS deployment floor `15.0` & Gatekeeper hygiene.** Export `MACOSX_DEPLOYMENT_TARGET=15.0` when building `native/host` (`stage-native.sh` and `Makefile` do this automatically). Never instruct or run `xattr -cr` on release bundles.
10. **Honest platform & benchmark labeling.** Only **macOS `arm64`** is verified on real hardware. **Linux and Windows `x86_64`** are desktop apps of their own since `1.1.0`, built, installed and opened by CI and tried by hand in virtual machines, never on a real PC: say so. **They never open a browser**; without a window the app ends with a reason. Linux needs glibc 2.35 (built on Ubuntu 22.04) and WebKitGTK 4.1. Build both with `BLOOD_CPU=generic`: Blood's default needs AVX2, and 1.0.1 died at once without it. What each desktop can do is in `docs/linux.md`; keep `keyMode` and the UI honest about it. Quote only measured numbers, from [`docs/benchmarks/results.json`](docs/benchmarks/results.json) (Apple M5 Max, CPU only, synthetic voice): `59.53 s` clip in `819.6 ms` (`72.6×` real time), `125.4 MiB` peak, `0.67%` WER; binary `4,826,982 B` (`4.83 MB`); `--self-test` `5.83 ms`; `--ui-server` first answer `52.6 ms` / `12.95 MiB` empty, `51.7 ms` / `76.95 MiB` with models. The `1.1.1` disk image is `2.27 MB`. Public copy compares sizes, prices and accounts with other dictation apps only as [`docs/benchmarks/peers.md`](docs/benchmarks/peers.md) has them, with their source and day, never speed or mistakes, always shows what the others do better, and says that neither Telegram, the TinyASR authors nor the Blood team made or endorses the app.
11. **Privacy & clipboard safety.** 100% offline transcription, zero telemetry. Paste must mark transient/concealed types, guard restore with `changeCount`, and fall back cleanly to clipboard-only + visible notice when Accessibility permission is absent. The old clipboard comes back only when macOS allows pasting into the app in front; `native/host/src/paste_policy.rs` decides (macOS 27.3: Always, Ask First and not listed; the last two look the same to an app).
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
make test-rust    # host (73 on macOS, 104 on Linux) + vendor/tinyasr --release --features c-api --target-dir target (51 + 4 + 2; TINYASR_TEST_MODELS=<folder of models> makes the 3 use the real one)
make test-blood   # blood test                           (249/249)
make test-asan    # blood test --asan                    (249/249)
make test-ui      # node --check ui/js/*.js              (v1.0.0: 12/12 files)
PLAYWRIGHT=<path to playwright-core> node tests/ui/check.mjs    # the page: lost app, many tabs, Quit, full disk. Not in CI: playwright-core would be a new dependency
PLAYWRIGHT=<path to playwright-core> node tests/ui/native.mjs   # every control as on Linux and Windows
PLAYWRIGHT=<path to playwright-core> node tests/ui/languages.mjs # a dictation in several languages, in every display
PLAYWRIGHT=<path to playwright-core> node tests/ui/recordings.mjs # recordings, from waiting to done
PLAYWRIGHT=<path to playwright-core> node tests/ui/receipt.mjs  # receipts, and what they say about the packages
bash tests/linux/smoke.sh <program> <folder of models>          # also in CI: window, tray, dictation, crash, Quit, no browser
bash tests/linux/install.sh <archive> [archive of 1.0.1]        # also in CI: update, data, removal
bash tests/linux/memory.sh <program> <folder of models> [count] # also in CI with 30 dictations: memory of the pages, floating display alive
python3 tests/linux/desktop.py                                  # only on a real GNOME desktop, before a release: flash, title bar, rest, scale
powershell -File tests\windows\smoke.ps1 [-Installer]           # also in CI
gh workflow run ci.yml --ref <branch> -f full=true              # a push to a branch runs the small set by itself

# Work on ui/ without the app: any plain file server on ui/, then index.html?sample (labelled as made up)

# Website static check (not in Makefile)
python3 design/instruments/tools/bundle.py && git diff --exit-code -- website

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

**[`tests/README.md`](tests/README.md): the sizes of a run and the rules for a check (seen failing once, result read in the other app, no silent second try). The testers' drivers for clean guests are in `tests/lab/`: use them, do not write new ones.**

For UI/website edits, always verify balanced CSS braces, LF line endings (no CRLF), zero structural emojis, and live headless Chrome CDP checks (0 console/page/network errors across Dark, Light, Blood, Cyberpunk, RTL, desktop 1440px, and mobile 390px) plus real click-through assertions on every interactive control.

## 4. Repository Map

| Path | Role |
| --- | --- |
| `workspace.blood` | Blood `0.0.28` workspace root (`members: ["packages/*"]`) |
| `packages/core_protocol/` | Pure Blood JSON-RPC 2.0 wire types, `AppStateSnapshot`, `UiPreferences` (6 themes), `CustomHudState`, `RewriteConfig`, `AsrConfig` |
| `packages/core_shortcuts/` | Pure Blood shortcut FSM (Hybrid/Hold/Toggle/Double-Tap/Chord) + OS conflict checker |
| `packages/core_context/` | Pure Blood 6 Context Profiles, deterministic cleanup, dictionary/snippets, exporters |
| `packages/core_models/` | Pure Blood 41-file TinyASR catalog (75 langs / 94 codes), `canonical_tinyasr_lang`, SHA-256 + gzip |
| `packages/core_store/` | Atomic local settings + NDJSON history and list of downloads (`caps: [.Fs]`) |
| `packages/lede_core/` | Unified JSON-RPC 2.0 controller, Auto-LID, local rewrite orchestration, `AsrEngine`/`DesktopHost` fakes, `--emit cdylib` C ABI |
| `packages/host_ffi/` | Safe poll-only C99 FFI bindings (`AsrEngine.Live`, `DesktopHost.Live`) + staged `native/` |
| `packages/lede_app/` | Desktop shell (single instance, pages beside the program), CLI (`--self-test`, `--doctor`, `--download-model`, `--transcribe`, `--ui-server`) |
| `tools/speak/` | For measurements: a recording through the real controller and models, `blood build speak.main -o out/speak` |
| `native/host/` | Unified Rust `staticlib` (`lede_host`), sparse-vendored `vendor/tinyasr/`, `src/{lib,asr,recording,audio,media,measure,wav,download,http_bridge,rewrite,shim}.rs`, `objc/macos_{internal.h,ui.m,audio.m,paste.m}`, `csrc/` (Linux windows, keys, tray in C), `platform/{mod,macos}.rs`, `platform/{linux,windows}/` |
| `scripts/` | `set-repo.sh` (public address, `--check`), `third-party.py` (licence texts, rerun after a `Cargo.lock` change), `verify-abi.py`, `stage-native.{sh,ps1}`, `package-macos.sh`, `package-linux.sh`, `package-windows.ps1`, `benchmark.sh`, `install-blood.{sh,ps1}` with `blood.sha256` (the compiler for CI, checked; change all three places for a new Blood) |
| `ui/` | Zero-build 5-section Studio (`index.html`), 6-preset HUD (`hud.html`), `styles/`, `js/` (`earcons.js`, modular `brand.js`) |
| `website/` | The deployed site: `index.html` is generated from `design/instruments/landing.{html,js}` by `design/instruments/tools/bundle.py`. Never edit it by hand |
| `design/instruments/ear/` | TinyASR as WebAssembly for the website (`build.sh`, `fetch.sh`, `check.mjs`, `kit/ear.js`). Its own crate, never part of `native/host` |
| `design/instruments/` | Design rules, drawing kit, interactive pieces, website source, browser checks (`tools/check.mjs`) |
| `.github/workflows/` | `ci.yml` (`verify-abi.py`, `entitlements.plist`, website bundle up to date, `cdylib`, `otool -L`/`ldd`, `--doctor --plain`), `release.yml` (temp macOS keychain + `if: always()` cleanup, Homebrew cask render, `gh release create`), `pages.yml` |
| `docs/` | Start at [`docs/README.md`](docs/README.md): it says which papers are current and which are history; `research/`, `design/`, `benchmarks/` |
| `Notes/` | The maintainers' own notes, ignored by git and never published: `memory/` (`MEMORY.md`, `EPISODIC.md`, `episodes/`), `marketing/`, `changelogs/` (the long ones up to 1.0.0), `history.bundle` (git history before the public repository) |
| `CHANGELOG.md` | Root changelog; paired with [`packages/CHANGELOG.md`](packages/CHANGELOG.md), [`native/host/CHANGELOG.md`](native/host/CHANGELOG.md), [`ui/CHANGELOG.md`](ui/CHANGELOG.md), and [`website/CHANGELOG.md`](website/CHANGELOG.md) |

## 5. Key Cross-Cutting Contracts

- **TinyASR v10:** Single canonical language code per session via `core_models.canonical_tinyasr_lang`; `last_json` cached in Rust session/file wrappers so `LEDE_ERR_BUF_TOO_SMALL` retries are lossless; preserve prior partial text when sub-chunk ticks return `[]` (`AsrStepResult.has_partial`); merge up to 64 deduplicated context phrases without clobbering `description`/`caption`; handle `replace` full-session reflow and `word.join` spacing (CJK, Khmer, `\n`/`\n\n`).
- **Recordings:** `native/host/src/recording.rs` has the threads and no opinion; `core_models/src/split.blood` decides where to cut and which language, `lede_core/src/recording.blood` puts its questions to the engine, `file_jobs.blood` is the queue. App and command line share all of it. Models in use are held, so `lede_asr_free` waits. Nothing may wait for these threads on the main loop.
- **macOS start:** `lede_shim_prewarm` asks for permissions, CoreAudio and the window title in the background. Never run `CGEventTapCreate` and `CGPreflightListenEventAccess` at the same time: the permission falsely reads as denied. `lede_shim_hotkey_start` does not wait for its listener. Whether keys may be heard: `CGPreflightListenEventAccess` keeps an old "no", and only a `KeyDown` tap is refused without the permission, so `lede_hears_keys_locked` tries one.
- **Audio, File Decode & `--doctor`:** `native/host/src/media.rs` provides streaming `lede_asr_media_{open,read,close}` (WAV outside macOS: `wav.rs`, piece by piece). `--doctor [--json | --plain]` is strictly read-only, zero-PII, never calls `init_shim()` or touches `bloodhush.lock`, and `--plain` outputs strictly 7-bit ASCII. `packaging/macos/entitlements.plist` permits ONLY `com.apple.security.device.audio-input: true` (0 Hardened Runtime `cs.*` exceptions).
- **Never invent text:** the sample engine in `ui/js/ipc.js` runs only with `?sample` in the address and no app answering `/rpc`. A page that loses the app goes `offline` and says so. One lost request is not enough for that, and coming back takes the state from the app (`takeState`).
- **Quit** always goes through `LedeController.request_quit`: it saves a running dictation first and answers false when it cannot, or once while a recording is transcribed. Asked again within two seconds, the answer stays no (double click, held Cmd+Q). A Quit from macOS (Quit & Reopen, logging out) is a suspended Apple event, answered when the app ends or refuses; `applicationShouldTerminate` itself always cancels, because the main loop is Blood's.
- **`--ui-server` (developers):** only the page used last holds `/events` (a browser allows six connections per address). It takes them back 300 ms after its focus and never while the pointer is down. The server answers only the uid that started it (`/proc/net/tcp`).
- **Linux:** GTK and WebKitGTK come through `dlopen`, never `ldd`. GDK runs on X11 also in a Wayland session: only there can the display be placed, stay on top and leave the focus. Typed letters never leave the key thread.
- **Windows:** never `std.path` without `host_flavor()`. `GetAsyncKeyState` says "up" for a key whose press the hook swallowed: never ask it about a kept key. The two C runtime DLLs travel beside the program. COM stays open as long as the process lives (`audio.rs`).
- **HTTP Bridge & Cross-Window Sync:** `POST /rpc` replies synchronously with `HTTP/1.1 200 OK` (falls back to `202 Accepted` + SSE `/events` only on timeout). Both macOS `WKWebView`s share `defaultDataStore`; `state.getSnapshot` is authoritative for `hudVisible`, `customHud`, and `rewriteConfig` (`ui.hud_visibility_changed`, `ui.custom_hud_changed`). In `ui/js/ipc.js`, per-window IDs prevent collisions and `msg.error` carries `noFallback = true`.
- **CSS:** a value that changes while someone speaks is never inherited (`@property … inherits: false`) and is set on the element that uses it: WebKit keeps a style for every element below.
- **UI Safety & Zero-Glitch Streaming:** Escape all dynamic HTML via shared `escapeHtml` (`ui/js/asr-controls.js`). Patch live partials in-place (`patchDictateLive`/`patchLive`) without replacing `<canvas>`. Always destroy prior `SpectrumRenderer` before rebuilding HUD DOM (0 leaked RAF loops, 0% idle CPU). Apply `set_hud_anchor` before `set_hud_geometry`, keep macOS HUD frame changes synchronous, and never restart audio capture on preset switch. `ui/js/earcons.js` plays on Windows only, in Studio only: it returns early when `store.getState().nativeEarcons` is true, because on Linux WebKit's `ctx.resume()` can stop all pages for good (the host plays there: `native/host/src/audio/cue.rs`).

## 6. Agent Maintenance Protocol (Mandatory)

`Notes/` stays on the maintainers' machines and is never committed. Where it is missing, skip the steps that name it.

1. **Session Start:** Read `Notes/memory/MEMORY.md` and the latest entry linked in `Notes/memory/EPISODIC.md` before editing code or making architectural decisions.
2. **Before Finishing Any Meaningful Feature or Bugfix Round:**
   - Update `Notes/memory/MEMORY.md` if a new invariant, gotcha, or user preference emerged (keep it crisp; prune stale facts).
   - Add a dated log under `Notes/memory/episodes/YYYY-MM-DD-<slug>.md` and add a row to `Notes/memory/EPISODIC.md`.
   - Sync root [`CHANGELOG.md`](CHANGELOG.md) (`[Unreleased]` or release version) AND every affected per-surface changelog (`packages/`, `native/host/`, `ui/`, `website/`).
   - Keep this file under 24 KB (`wc -c AGENTS.md < 24000`).
3. **Never touch unowned paths** when working in a swarm slice; verify claims against the live repo before recording them in docs or memory.

## 7. Releasing, and what is still open

**Website:** a push to `main` that touches `website/**` deploys it (`pages.yml`). Edit `design/instruments/landing.{html,js}`, run `bundle.py`, commit both. It has two sheets, black and paper, and it remembers the choice: look at a change on both, also after a reload (`node tools/check.mjs landing-paper`). The speech model files are not in git: run `design/instruments/ear/fetch.sh` before `tools/check.mjs own`, otherwise that group reports "all 0 passed" and has tested nothing.

**Release:**
1. Set the version in `packages/lede_app/package.blood`, `native/host/Cargo.toml` (and its `Cargo.lock`), `APP_VERSION` in `packages/core_protocol/src/protocol.blood` and two lines of `cli_tests.blood`, and move `[Unreleased]` in the changelogs. Run `scripts/set-repo.sh --check`.
2. Trial run: start `release.yml` by hand with an empty tag. It builds everything and publishes nothing. Download `release-dist`, check `SHA256SUMS.txt`, run `--self-test` and one `--transcribe` with a temporary `HOME`.
3. Push the tag `vX.Y.Z`. It must match the app version. `release.yml` runs `ci.yml` and ships the Linux and Windows files that passed there; if anything fails, nothing is published. Check every asset link afterwards.
4. For the website: set `VERSION` and `COUNT` in `design/instruments/tools/proof.py`, go through `FAILS` and `UNKNOWN`, `softwareVersion` in `tools/still/head.html`, `website/llms.txt`, and the disk image size (`landing.js`, `tools/check.mjs`, `design/instruments/README.md`). Then the three commands in its README, and `node tools/check.mjs`.

Builds are signed ad hoc and not notarized. Commit with a GitHub noreply address.

**Open:**
- Languages: a dictation follows them by `core_models/src/follow.blood`, a recording by `split.blood`. Measure a change there on recordings in two languages, and on one-language ones for needless turns: with `tools/speak`, and with `--transcribe --lang auto`.
- Keys while somebody speaks (`core_shortcuts.keys_to_keep`, `lede_shim_keys_keep`) and the order of pastes (`paste_waiting`): a change needs tries in a guest on all three systems, held and tapped.
- Linux and Windows: never on a physical computer, with a real microphone, graphics card or several monitors. Recordings are WAV only. Windows files are not signed.
- Linux: after `apt remove` GNOME keeps the key. At 1.25x on Wayland the app is a little soft (XWayland).
- Floating display: a banner or a menu that opens during a dictation still changes the size of the window. On Linux and Windows the window of Dynamic Notch stays large for 0.6 s.
- Auto-Detect is weak on less than a second of speech: of 80 short English phrases it took 32 for Russian or Ukrainian ("New line" among them; 1.1.1 too). Staying with the language before only moves the mistake to the first word after a change (29 to 6 %, but 33 to 85 %).
- macOS 27, rare, cause unknown: Escape that cancels also reached the app in front (2 of about 159); once a text came as single letters without its Return.
- Tried only in virtual Macs (15.7.7 and 27.3) with a computer voice: download, first open, permissions, dictation, update. The website: on the owner's phone and in Safari on a simulated iPhone, never with Android or desktop Safari.
- Deleting a text needs a little free space on the disk.
- macOS 15.0 and 15.1: Escape with right Option held still writes an "I" into some apps.
- After every update macOS drops the permissions, because the signature is ad hoc.
- GitHub Pages: 100 GB a month, about 2,800 first uses of the speech model.
