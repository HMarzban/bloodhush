# macOS De-Slop & Subtraction Blueprint

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

> **Goal:** Replace verbose AI-slop chrome, numbered billboards, and telemetry noise with a calm, intuition-first native macOS UI preserving Blood's obsidian/crimson DNA and 100% of features via progressive disclosure.
> **Execution Split:** `@studio-simplifier` → `ui/js/{views,asr-controls,icons}.js`, `ui/styles/{tokens,base,studio}.css` · `@hud-simplifier` → `ui/js/{presets,spectrum}.js`, `ui/styles/hud.css`
> **Frozen:** `ui/js/brand.js`, `ui/js/{store,ipc,shortcuts}.js`, `packages/**` (zero RPC/schema edits, zero `node_modules`, zero remote fonts/CDNs, LF-only).

---

## 1. Subtraction Kill-List (Delete Every Item Below)

### Global Chrome (`views.js`, `studio.css`)
- **Sidebar:** DELETE `.brand-phonetic` (`BRAND.phonetic`), `01–07` `.nav-num` counters, verbose labels (`Models (75 Langs)`, `Shortcuts & Modes`, `Dictionary & Snippets`, `Appearance & HUD`), and entire `.sidebar-footer` (`100% On-Device · Zero Cloud`, `Setup Wizard (3 steps)`). Keep ONLY `BRAND.markSvg` + `BRAND.wordmark` and 5 nav rows.
- **Topbar:** DELETE `0 packs · Setup` / `X packs · 0 B RAM`, active profile badge, `Blood Native` / `Blood Server` / `Interactive Preview` badge, and topbar `LTR/RTL` button. Keep ONLY: view title + conditional `.topbar-dl-pill` (shown strictly when `activeDownloads.count > 0`) on start; HUD icon button, Theme icon button, compact `Dictate`/`Stop` CTA (with `[data-live-timer]`), and non-macOS `.window-controls` on end.
- **Page Headers:** DELETE all `01–07` `.sec-num` billboards, `sectionHead()` numbers, `BRAND.tagline` as View 1 H1, all 7 `.page-subtitle` explainer paragraphs, and `100% On-Device · Zero Telemetry` Settings badge.

### Per-View & HUD Clutter (`views.js`, `asr-controls.js`, `presets.js`)
- **Dictate (ex-Capture):** DELETE `HUD: glass-pill`, `Detected:` prose, `EOU idle`/`EOU 88%` footer meter, `Bot-Free Dual Stream (Mic + System Audio)` badge, dropzone `beam=4 / ~2–3 MiB` prose + 7 format pills (`WAV..WEBM`), empty-state sentences, blueprint grid + crimson corner ticks on `.empty-state`, and verbose 0-pack explainer paragraph.
- **History:** DELETE `saved` count badge, `Local Archive Ready` prose paragraph, and `(TinyASR v10)` timestamp heading suffix.
- **Languages (ex-Models):** DELETE top-level 3-card `Core Engines` block and open `TinyASR v10 Engine Tuning` card from main view (move both into collapsed `Advanced`); DELETE `cm.purpose`, `SHA-256 verified on disk`, per-row `SHA-256` stamp, visible `.tzf.gz` filename + `[en, ru, uk]` code arrays on pack rows (move to `title` tooltip), all inline `hint:` sentences in `asr-controls.js` (move to `title`), and `X / Y options · Z variants` count in language picker.
- **Style (ex-Appearance):** DELETE preset `tagline` and `footprint` (`410 × 48 px`), always-open `Custom UI Builder` card + `bloodhush.customHud` paragraph (move into collapsed `Customize`), `Live Stage · …` badge, `.preview-stage` horizontal scanlines, `Open Standalone HUD` button in native mode, and `UI Layout Direction` (move to `Settings > General`).
- **Settings / Shortcuts / Profiles / Vocabulary:** DELETE TCC folder-probing disclaimer, `16 kHz mono f32 (lock-free SPSC ring)` note, clipboard slider hint, `getPermissionMeta().desc` paragraphs (keep `perm-helper` strictly while `permPending[kind]` is active), `Hybrid Smart · Hold-to-Talk…` subtitle, `OS Rules` dropdown when `connectionMode !== "demo"`, `Tier-1/Tier-2` jargon, `Aho-Corasick` slot badges, and empty-state paragraphs.
- **Onboarding Modal:** DELETE marketing badge, `"Ready to dictate offline in under 60 seconds"`, all 3 multi-line intro paragraphs, `"40× smaller than Whisper Large"`, `"Silero VAD (~1.9 MiB)…"`, `"Downloads continue in the background…"`, and `"(Tap = Toggle · Hold = PTT)"`.
- **HUDs (`presets.js`, `hud.css`):** DELETE `EOU 88%` text chip (`renderEouChip`) by default, `· TinyASR INT4` dock footer, `97%` LID confidence numbers next to `EN` (move to `title`), uppercase `REC`/`LISTENING` wing tag in Notch, `BRAND.tagline` / `"on-device TinyASR v10…"` / `"Ready for offline…"` / `"Zero floating overlay…"` preview copy, and `2.5px` side crimson stripes.

---

## 2. Five-Section macOS IA & Progressive Disclosure

| # | Sidebar Item | `data-nav` | Icon | Contents & Progressive Disclosure |
|---|---|---|---|---|
| 1 | **Dictate** | `dictate` | `mic` | Segmented `Live \| Meeting \| Files` (`state.captureTab`: `scratchpad \| meeting \| files`). |
| 2 | **History** | `history` | `history` | Master-detail (`280px` list \| detail), `Cleaned \| Diff \| Raw`, collapsed `Timestamps`, 5 exports. |
| 3 | **Languages** | `languages` | `globe` | Search, language picker, region tabs, 38 pack rows, bottom collapsed `<details>Advanced</details>` (`Core Engines` + `TinyASR v10 Tuning`). |
| 4 | **Style** | `style` | `palette` | Flat HUD preview stage, 6 preset tiles, Appearance inset group, bottom collapsed `<details>Customize</details>` (Custom UI Builder + JSON Copy/Import/Reset). |
| 5 | **Settings** | `settings` | `settings` | Top tab bar: `General \| Shortcuts \| Profiles \| Vocabulary` (`LTR/RTL` + `Setup…` in `General`). |

### Exact Route Alias Resolver (in `views.js` — `store.js` & `ipc.js` untouched)
Normalize `raw = String(state.activeRoute || "dictate").replace(/^\//, "")`:
- `capture` / `dictate` → `{ section: "dictate" }`
- `history` → `{ section: "history" }`
- `models` / `languages` → `{ section: "languages" }`
- `appearance` / `style` → `{ section: "style" }`
- `settings` → `{ section: "settings", tab: "general" }`
- `shortcuts` → `{ section: "settings", tab: "shortcuts" }`
- `dictionary` → `{ section: "settings", tab: "vocabulary" }`

**Tab-sync rule:** Store `localUi.lastRoute`. On `render(state)`, if `state.activeRoute !== localUi.lastRoute`, resolve alias, apply `tab` if present, and set `localUi.lastRoute = state.activeRoute`. Clicking a Settings tab sets `localUi.settingsTab = tab`, `localUi.lastRoute = "settings"`, and `s.activeRoute = "settings"` so tabs never bounce back.

---

## 3. Typography & Surface Spec (Mac Native × Blood DNA)

### Typography (`tokens.css`, `base.css`)
- `--font-ui`: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", "Vazirmatn", "SF Arabic", "Noto Sans Arabic", "PingFang SC", system-ui, sans-serif` → apply to `body`, headings, buttons, labels, `.bidi-text`.
- `--font-mono`: `"SF Mono", ui-monospace, Menlo, Consolas, monospace` with `font-variant-numeric: tabular-nums lining-nums` → apply **only** to `.mono`, `kbd`, `code`, `pre`, `[data-live-timer]`, `.hud-timer`, byte sizes, timestamps, JSON.
- Scale: `--text-2xs: 11px`, `--text-xs: 12px`, `--text-sm: 13px`, `--text-base: 13px` (Mac standard), `--text-md: 15px` (transcript), `--text-lg: 15px` (group head), `--text-xl: 20px` (view title, weight `600`, tracking `-0.015em`).

### Surfaces & Themes (WCAG 2.2 AA `>= 4.5:1`)
| Token | Dark (Default) | OLED | Light (Warm Mac) |
|---|---|---|---|
| `--bg-canvas` | `#0a0a0a` | `#000000` | `#f5f5f7` |
| `--bg-sidebar` / `--bg-inset` | `#131313` | `#080808` | `#ecebe7` |
| `--bg-surface` (inset group) | `#151515` | `#101010` | `#ffffff` |
| `--bg-elevated` | `#1c1c1c` | `#161616` | `#f0efe9` |
| `--border-subtle` / `--border-strong` | `#222222` / `#2f2f2f` | `#1e1e1e` / `#2c2c2c` | `#e0ded9` / `#c8c5be` |
| `--ink-primary` / `--ink-secondary` / `--ink-muted` | `#f5f5f7` / `#98989d` / `#6e6e73` | `#ffffff` / `#a1a1a6` / `#78787d` | `#1d1d1f` / `#636366` / `#86868b` |
| `--color-accent` (Blood Crimson) | `#dc1f3a` | `#dc1f3a` | `#c81933` |

### macOS Geometry, Crimson Restraint & RTL Parity
- **Crimson `#dc1f3a` Restraint:** Reserved strictly for active recording dot/waveform/Stop button, at most 1 primary CTA per screen, ON switches/progress fills, and destructive errors. Remove all left accent borders (`.proof-bar`, active nav crimson edge, card left stripes, hatched diagonals).
- **Layout:** `196px` sidebar (`56px` icon rail `< 840px`), `44px` topbar, `40px` `.sidebar-traffic-bay` when `[data-window-chrome="custom"][data-native-platform="macos"]`. Main column: `max-inline-size: 860px`, `padding: 24px 32px 48px`, `gap: 20px`.
- **Apple Inset-Grouped Containers:** `10px` radius, `1px solid var(--border-subtle)`, subtle `inset 0 1px 0 rgba(255,255,255,0.03)` specular top. Grouped rows: `11px 16px` padding, `1px` hairline separators inset `16px` from inline-start.
- **Native Controls:** `7px` buttons/inputs; neutral `rgba(255,255,255,0.09)` sidebar active pill (`7px` radius); `8px` segmented rail with elevated `6px` cap (no bottom accent line); `34×19px` pill switches (`9999px` radius, white round thumb); `4px` range track + `16px` round thumb (preserving `--range-pct`, `syncRange`, `.range-hue`); quiet restyling of `shortcuts.js` `.recorder-box` inside `studio.css`.
- **RTL Logical Parity:** 100% logical CSS (`inline-size`, `padding-inline`, `inset-inline-start/end`, `border-inline-end`). Preserve `.bidi-text`, `.ltr-isolate`, `[dir="rtl"] .icon-dir`, and `[dir="rtl"]` switch/range reversal.

---

## 4. Screen-by-Screen Wire & Microcopy Budget

> **Strict Rule:** `1–3` words per label/button/heading. **Zero** multi-line prose paragraphs. Details go in `title` tooltips or `<details>` disclosures only.

- **Onboarding (`540px` sheet, 3-bar stepper, header `BRAND.name` + `Step X of 3`):**
  - **Step 1 (`Permissions`):** Inset rows `Microphone`, `Auto-Paste`, `Global Hotkeys` (macOS; `Microphone` on other OS) → `Grant` / `Granted` + `Open Settings`. Show `.perm-helper` (`Enable ${BRAND.name} in ${pane}` + pulse `Waiting…`) **only** when `permPending[kind]` is set.
  - **Step 2 (`Language`):** 6 starter rows (`en-ru-uk`, `fa`, `en-es-it-pt`, `fr-de`, `ar`, `zh`) with Name, native script, size, `Download` / in-button `%`+`×` / `Ready`. Show compact `Silero VAD` status chip only while downloading.
  - **Step 3 (`Ready`):** 6 preset chips (`Pill`, `Notch`, `Orb`, `Captions`, `Dock`, `Menu Bar`) + live stage + keycap + `Preview` + `Test`/`Stop`. If `installedPacks === 0`, 1-line link `Download a language` (`data-onboard-goto="2"`). Footer: `Back` | `Continue` / `Done`.
- **Dictate:** Toolbar (`Live \| Meeting \| Files`, Language picker, Profile select, live spectrum canvas while listening, `Dictate`/`Stop`). Optional 1-line 0-pack bar (`No language installed` · `Install English` · `Languages`) or error banner.
  - `Live` / `Meeting`: Clean inset canvas (`min-block-size: 240px`), empty state = mic icon + shortcut keycaps only, live two-pass text, collapsed `<details>Timestamps</details>` when `words.length > 0`, quiet footer (`N words · 0:04` `[data-live-timer]` + `EN` pill when active | `Copy`, `Clear`).
  - `Files`: Dashed dropzone (`Drop audio files` + `Choose Files`, plus `Sample` in demo) + compact job rows.
- **History:** `280px` left (`Search`, `All \| Dictation \| Meeting \| Files`, 2-line rows: snippet + `Code · EN · 8.4s`) | right (`Cleaned \| Diff \| Raw`, transcript box, collapsed `Timestamps`, `Copy` + `.txt .md .srt .vtt .json` + `Delete`). Empty: icon + `No recordings` + `Dictate`.
- **Languages:** Top row (`Search languages`, Language picker, total disk size). Region pills (`All`, `Installed`, `Europe`, `MENA`, `East Asia`, `South Asia`, `Central Asia` — mapped in `views.js`). Inset pack list (`Name`, native script, `RTL` tag if RTL | `33.4 MiB` | `Download` / progress+`×` / `Pin` + delete icon). Bottom collapsed `<details>Advanced</details>`: `Core Engines` (`Silero VAD`, `TinyLID`, `TinyPAR` + `Download All` when missing) + `Engine` (`renderAsrControls`, all hints moved to `title`).
- **Style:** Flat preview stage (`min-block-size: 184px`) with `Test` + `Show HUD` buttons. 3×2 preset tiles with short names (`Pill`, `Notch`, `Orb`, `Captions`, `Dock`, `Menu Bar` — mapped in `views.js`), clean silhouettes, check badge only. Inset `Appearance` group (`Theme`, `Accent` + hue, `Density`: `Compact \| Default \| Spacious`, `Motion`: `System \| Full \| Reduced`, `HUD Blur`, `HUD Preview`). Bottom collapsed `<details>Customize</details>`: Enable switch, Base, Border, Waveform, Radius/Opacity/Blur/Hue faders, 6 module switches, `Copy JSON` / `Import` / `Reset`.
- **Settings (`General \| Shortcuts \| Profiles \| Vocabulary`):**
  - `General`: `Audio` (`Microphone` + meter, `Sound Effects`), `Permissions` (live rows), `Paste & Layout` (`Clipboard Restore` ms slider, `Layout` `LTR \| RTL`, `Setup` → `Run Again…`).
  - `Shortcuts`: Live recorder (`mountShortcutRecorder`) + grouped 10-shortcut list (show `OS` selector only in `demo`).
  - `Profiles`: 6 profile pills (`Code`, `Terminal`, `Chat`, `Email`, `Meetings`, `Raw`), matched app chips, `Paste Mode`, 7 `Cleanup` switches (`Remove fillers`, `Self-correction`, `Smart punctuation`, `Auto-paragraph`, `Spoken commands`, `ASCII quotes`, `No trailing period`), `Local Rewrite` switch + Endpoint/Model inputs when ON.
  - `Vocabulary`: `Terms \| Snippets` toggle, inline add form, grouped list. Empty: `No terms` (+ `Add example`) / `No snippets`.
- **Dynamic Notch & Floating HUDs (`presets.js`, `spectrum.js`, `hud.css`):**
  - **Dynamic Notch (`notch-island`, matte `#000000`, flush `top:0`, concave SVG ears, `560×180` geometry):**
    - `dormant` (`204×34px`): tiny crimson dot; hover expands to `Dictate · Right ⌥`.
    - `listening`: Left wing (crimson pulse dot + 14-bar rounded waveform, **no** `REC` tag) | `76px` webcam bridge | Right wing (`Code`, `EN`, `0:04` `[data-live-timer]`, `×`, `✓`). Drawer displays two-pass open/tail transcript only (no `EOU %` text).
    - `processing`: crimson scanline + `Transcribing…`.
    - `committed`: green `Pasted` badge + final text (or `No speech`).
    - `error`: crimson bottom edge + clamped message + single CTA (`Models` → `/models` or `Settings` → `/settings`) + `×` (`cancel`) + retry mic (`commit`).
  - **Pill / Orb / Captions / Dock / Menu Bar:** Translucent Mac glass (`9999px` pill, `14px` caption/dock, `1px` hairline border, rounded spectrum bars in `spectrum.js`), `EN` without `%` (confidence in `title`), `mods.eou` defaults `false` unless toggled in Custom HUD (render arc only, never `"EOU 88%"` text), dock footer `${wordCount} words`, clean preview sample `"Voice dictation ready"` / `"listening…"`.

---

## 5. Preserved Interactive & RPC Contract (Zero Regressions)

- **All 28 RPCs Unchanged:** `state.getSnapshot`, `window.action` (`drag`/`zoom`/`minimize`/`close`), `ui.setPreferences`, `ui.showHud`, `ui.setHudGeometry`, `ui.openStudio` (`/capture`, `/models`, `/settings`, `/shortcuts`, `/dictionary`, `/appearance`, `/history`), `dictation.{start,stop,setLanguage}`, `audio.selectMic`, `model.{download,cancelDownload,delete,setPinned}`, `asr.setConfig`, `models.inspectLoaded`, `file.{pickAndEnqueue,enqueue}`, `history.{delete,export}`, `shortcut.{beginCapture,endCapture,save,validate,openWaylandPortal}`, `profile.{pin,upsert}`, `dictionary.{upsertTerm,deleteTerm,upsertSnippet,deleteSnippet}`, `permissions.{request,openSettings}`, `onboarding.complete`.
- **Behavioral Invariants:**
  - `[data-live-timer]` present on Studio active Stop CTA, Dictate footer, and HUD `.hud-timer` (live 1Hz update via `ipc.js`).
  - `dataset.windowChrome="custom"` + `dataset.nativePlatform` (`40px` macOS traffic-light bay; non-macOS `.window-controls`) + `[data-window-drag]` skipping interactive controls.
  - Optimistic in-button download progress (`.btn-dl-progress`, `--dl-pct`, `[data-model-cancel]`) + topbar `.topbar-dl-pill` → `languages` + automatic Silero VAD co-download.
  - Live permission polling (`localUi.permPending` auto-clears on `permissions.changed` → `"granted"`).
  - Dynamic Notch 5-state drawer (`dormant`/`listening`/`processing`/`committed`/`error`), `×`/`commit` retry, `error-open-models`/`error-open-settings`, clipboard-only fallback dismiss, language & profile popovers, and `SpectrumRenderer.destroy()` + `snapshotLevels()`/`restoreLevels()` on every HUD render.
  - Range drag-lock (`syncRange`), `captureContinuity`/`restoreContinuity` (`[data-keep-scroll]`, focus/selection), `escapeHtml` everywhere, and `ui/js/brand.js` isolation (zero hardcoded brand text outside `brand.js`).
