# Lede Desktop App UI (`ui/`) — Visual & UX Audit Report

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

> **Audit Date:** 2026-12-30  
> **Baseline Commit:** `e05f005`  
> **Harness:** `./out/lede --ui-server --port 0 --ui-dir ./ui` (isolated temp `HOME`) + Headless Chrome CDP (`1280×860 @2x` Studio, `820×300 @2x` standalone `hud.html`)  
> **Coverage:** 29 rendered screenshots — all 7 Studio views (Dark, Light, OLED, RTL `fa`), Onboarding (Steps 1–3), File Drop tab, and all 6 standalone `hud.html` presets (`glass-pill`, `notch-island`, `kinetic-orb`, `caption-bar`, `studio-dock`, `stealth`).  
> **Baseline Health:** `0` console errors, `0` page exceptions, `0` network errors, `0px` document horizontal overflow.

---

## 1. Critical Visual & Layout Defects (P0)

### 1.1 `glass-pill` HUD Horizontal Overflow (Studio Preview + Standalone `hud.html`)
- **Observed in:** `hud-glass-pill.png`, `studio-appearance-dark.png`, `studio-appearance-light.png`, `studio-appearance-oled.png`, `studio-appearance-rtl.png`, `onboarding-step3.png`.
- **Defect:** `.hud-preset-pill` clamps `inline-size: min(404px, calc(100vw - 24px))`, while `.hud-pill-main` renders dot (`9px`) + spectrum (`88px`) + profile chip (`<> Code`) + language chip (`EN 98%`) + EOU (`EOU 84%`) + timer (`0:06`) + cancel/commit buttons (`56px`) + gaps (~`455px` total). Result: `0:06` straddles the border and `[✕] [✓]` protrude completely outside the pill container (to the right in LTR, to the left in RTL).
- **Fix:** Use content-hugging `min-inline-size` / `inline-size: max-content` clamped with `max-inline-size: min(520px, calc(100vw - 24px))`, compact spectrum width (`72px`), prevent inner chip overflow, and add live subtle acoustic rim energy (`box-shadow` / radial edge luminance driven by VAD/phase).

### 1.2 `notch-island` Right-Edge Clipping & Flat Top Cutoff
- **Observed in:** `hud-notch-island.png`.
- **Defect:** At `440px` with `EN 98%`, the commit button `[✓]` touches/clips the right edge. Top edge is a flat hairline rectangle without bezel-hugging geometry, and there is no expand/collapse toggle for the live transcript tray.
- **Fix:** Size cleanly (`min-inline-size: 460px; max-inline-size: min(540px, calc(100vw - 24px))`), sculpt bezel-hugging top flare/shoulder geometry with crisp obsidian surface + bottom hairline glow, and add a dedicated transcript-tray expand/collapse button.

### 1.3 `studio-dock` Header Wrapping & Chunky Spectrum Blobs
- **Observed in:** `hud-studio-dock.png`.
- **Defect:** The `lede dock` title wraps onto two lines (`lede` / `dock`) inside `410px` because the header packs logo, title, profile chip, `EN 98%`, `EOU 84%`, external-link, cancel, and commit into one narrow row (and omits the elapsed timer). Meanwhile the `374×24` canvas renders only `24` bars, turning each bar into a thick `12px`-wide blob.
- **Fix:** Give `studio-dock` balanced width (`min(448px, calc(100vw - 24px))`), `white-space: nowrap` on brand title, move secondary telemetry (`EOU` micro-bar + timer + detected lang) into a crisp instrument footer/meta strip, and cap individual spectrum bar width in `SpectrumRenderer` (`Math.min(3.5, ...)`) with `36–44` precision bars.

### 1.4 Light Theme WCAG AA Contrast Failures
- **Observed in:** `studio-appearance-light.png`, `studio-capture-light.png`, `studio-models-light.png`.
- **Defect:** `.hud-chip-lang` uses `color: var(--bs-ink-literal)` (`#d1bc8c` warm sand) on `#ffffff` light HUD background (~`1.8:1` contrast — severe WCAG failure). Similarly `.word-chip-ts` inherits `#d1bc8c` on light inset `#ebe8e0` (~`1.5:1`).
- **Fix:** Define theme-aware `--ink-literal` (`#d1bc8c` in dark/OLED, `#7c5810` in light -> `>= 6.1:1` on `#ffffff` and `#ebe8e0`). Verify all badges, muted labels, EOU meters, and disabled hints meet `>= 4.5:1` on `#f4f2ec`, `#ffffff`, and `#ebe8e0`.

### 1.5 Unstyled Browser-Default Blue Range Sliders
- **Observed in:** `studio-models-dark-bottom.png` (`#asr-ctx-score`), `studio-appearance-dark-bottom.png` (`#custom-hue-slider`), `studio-settings-dark.png` (`#clipboard-delay-slider`).
- **Defect:** Only `.asr-ctl input[type="range"]` had `accent-color: var(--color-accent)`; the other three sliders render as default macOS/Chromium blue tracks (`#0075ff`), clashing with Blood obsidian/crimson craft. Even the red sliders use raw browser chrome with glaring white tracks.
- **Fix:** Style `input[type="range"]` globally in `base.css` with machined Blood obsidian tracks (`4px`, hairline border), crimson fill/accent, and crisp rectangular/machined thumbs with subtle hover/focus ring.

---

## 2. RTL & BiDi Punctuation / Dimension Defects (P0)

- **Observed in:** `studio-appearance-rtl.png`, `studio-capture-rtl.png`, `studio-models-rtl.png`, `studio-shortcuts-rtl.png`, `onboarding-step2.png`.
- **Defects cataloged:**
  1. **Trailing periods jumping to the left edge** of every English heading, subtitle, and sentence under `<html dir="rtl">` (e.g. `.Speak freely. Land the lede 01`, `.Switch your floating HUD form factor live in <120 ms…`, `.Clean: Verified clean on macOS…`).
  2. **Technical dimensions & byte sizes reversed:** `404 × 48 px` renders as `px 48 × 404`; `31.9 MiB` renders as `MiB 31.9`; `0 B on disk` renders as `B on disk 0`; `0 packs · 0 B RAM` renders as `packs · 0 B RAM 0`; `100% On-Device · Zero Cloud` renders as `On-Device · Zero Cloud 100%`; `4-bit Whisper-tiny…` splits into `bit Whisper-tiny spoken language-4`; `/liːd/ · Blood + TinyASR` renders as `liːd/ · Blood + TinyASR/`.
  3. **Shortcut chords reversed:** `⌥ + ⇧ + D` becomes `D + ⇧ + ⌥`, `Right ⌥` becomes `⌥ Right`, `⌥ + Space` becomes `Space + ⌥`.
  4. **Inline colons displaced:** `Profile:` -> `:Profile`, `Detected:` -> `:Detected`, `OS Conflict Rules:` -> `:OS Conflict Rules`.
  5. **Onboarding Step 2 mixed-script scramble (even in LTR!):** `العربية · 29.8 MiB` renders as `29.8 · العربية MiB` and `فارسی · 34.2 MiB` renders as `34.2 · فارسی MiB` because `nameNative` is unisolated before `· size`.
  6. **RTL direction toggle label scramble:** `RTL (فارسی / العربية)` breaks awkwardly across two lines as `RTL (/ فارسی` / `العربية)`.
  7. **Model row split alignment:** In `studio-models-rtl.png`, `dir="auto"` on Latin `nameNative` pulls that line to the far left while `nameEn` and `filename` sit at the far right.
- **Fix:**
  - Introduce `.ltr-isolate` (`direction: ltr; unicode-bidi: isolate;`) and `.bidi-inline` (`unicode-bidi: isolate;`) utilities in `base.css`.
  - Wrap technical units (`404 × 48 px`, `31.9 MiB`, `0:06`, `220 ms`, `en-ru-uk.tzf.gz`), keycap chords (`<span class="kbd-chord" dir="ltr">`), numeric telemetry, and English-prose copy blocks when `dir="rtl"` with `dir="ltr"` + `unicode-bidi: isolate` (while preserving mirrored right-side structural alignment via logical `text-align: start` / flex mirroring so the entire Studio layout mirrors cleanly right-to-left without scrambling punctuation or numbers!).
  - Wrap every native script label in `<bdi>` (`dir="auto"`) separated from LTR metadata with explicit isolated spans.

---

## 3. View-by-View UX, Hierarchy & Craft Defects (P1)

### 3.1 Capture (`01`)
- **Scratchpad leading indent bug:** `white-space: pre-wrap` on `.scratchpad-editor` preserves the JS template literal's leading newline + 12 spaces before `Press your smart shortcut…`, creating an ugly broken indent on line 1.
- **0-model cold start gap:** Fresh `HOME` starts with `0 packs` installed, yet Capture shows no actionable 1-click setup CTA ("Download English Pack (~32 MiB) & Core Engines" / "Open Model Manager").
- **Word-timestamp inspector:** Present only as passive flat spans; should be clickable/focusable timestamp chips with start–end range tooltip, word count/duration header, and clear visual distinction for `word.join` tokens.
- **Drag-drop polish:** `.dropzone` uses a plain dashed border with minimal active drag-over cue; needs stronger visual drop target highlight, file format pills (`WAV · MP3 · M4A · FLAC · OGG · WEBM`), and clear active beam/RAM spec bar.
- **Header wrapping:** Tabs wrap underneath the subtitle at `1280px`; tighten subtitle width/flex so title + tabs share a crisp horizontal baseline.

### 3.2 History (`02`)
- **Bare empty state:** Right detail pane is a massive empty rectangle with one line of muted text. Add a clean instrument empty state with direct CTAs to Capture or File Drop.
- **Raw vs Cleaned clarity:** Currently a blind toggle (`Cleaned` | `Raw TinyASR`) with no diff highlight showing *what* deterministic cleanup changed (removed fillers, added punctuation/casing). Add a `Diff` mode (or inline word diff highlight comparing Raw vs Cleaned) plus cleaner metadata & timestamp chips.

### 3.3 Models (`03`)
- **4401px vertical scroll wall:** All 38 packs render in one uncategorized list above the Language Browser and TinyASR v10 Engine Tuning card, burying engine controls ~3,800px below the fold.
- **Core Engines alignment & missing batch CTA:** The 3 Core Engine cards (`Silero VAD`, `TinyLID`, `TinyPAR`) have uneven vertical heights and no 1-click **"Download All Core (~6.5 MiB)"** CTA when any core model is missing.
- **Engine Tuning placement & truthfulness:** Move TinyASR v10 Engine Tuning into a clean collapsible `<details>` (or toggleable) instrument drawer right beneath Core Engines so power controls are 1 click away without burying the pack catalog. Fix truthful Silero VAD status when not yet installed.
- **Regional filter tabs:** Add crisp regional filter tabs over all 38 packs (`All (38)`, `Installed`, `Europe`, `Middle East & RTL`, `East & SE Asia`, `South Asia & Africa`, `Central Asia`) plus fix `.lang-picker` full-width stretch bug.

### 3.4 Shortcuts & Modes (`04`)
- **Missing icons for `meetings` & `raw`:** Blood backend sends `icon: "meetings"` and `icon: "raw"`, which are absent from `icons.js` `PATHS` and silently fall back to the `wave` icon!
- **Flat single-string `<kbd>` chords:** Shortcut list renders `⌥ + ⇧ + D` inside a single flat `<kbd>` rather than individual sculpted tactile keycaps with key-depth bevel (`box-shadow` top specular + bottom lip) and OS-native glyphs (`⌘ ⌥ ⌃ ⇧` / `Ctrl Alt Win` / `Super`).
- **Missing timing telemetry & test strip:** Recorder lacks a visual Hybrid (`220ms`) / Double-Tap (`320ms`) live hold-timing progress bar and an interactive **"Test Your Shortcut"** feedback strip.
- **Context Profile cards:** Display raw internal macOS bundle IDs (`com.todesktop.230313mzl4w4u92`, `com.tinyspeck.slackmacgap`) in plain monospace; replace with clean scannable Context Profile cards showing friendly app badges and visual rule badges (`Fillers`, `Self-Correct`, `Punct`, `Auto-Para`, `ASCII Quotes`, `Terminal Paste`).

### 3.5 Dictionary & Snippets (`05`)
- **Empty state & Aho-Corasick context visibility:** Shows nothing below the add bar when fresh. Add an informative empty state with 1-click starter examples and a concise TinyASR context-slot summary (`title 2.0×` / `caption 1.3×` / `description 1.0×` · 32 BPE phrase budget).

### 3.6 Appearance & HUD (`06`) + Custom UI Builder
- **Underlined link button:** `a.btn` (`Open Standalone HUD`) retains default browser `text-decoration: underline`.
- **`kinetic-orb` polygon smoothness:** Polar canvas ring uses 32 straight segments, producing jagged edges. Upgrade to smooth closed quadratic curve + concentric precision tick ring + smooth hover/focus radial drawer.
- **`caption-bar` EOU micro-bar:** Add a real visual EOU probability micro-bar next to `EOU 84%` and refine finalized vs italic-tail contrast & cadence.
- **`stealth` preview:** Upgrade the Appearance Live Stage preview of `stealth` into a realistic compact OS menu-bar/tray strip showing live pulsing indicator + acoustic earcon toggle state (while keeping standalone `hud.html` cleanly hidden in stealth mode).
- **Custom UI Builder (Addendum #84):** Add a 7th **"Custom UI"** preset card & sleek collapsible live customizer panel in Appearance (persisted in `localStorage["lede.customHud"]`, synced live to `hud.html` via `BroadcastChannel` + `storage`, zero Blood schema breakage) supporting Base Layout (`pill | island | orb | bar | dock`), Corner Radius (`0–32px`), Opacity & Blur, Border Style (`hairline | acoustic-glow | double | none`), Waveform Style (`bars | mirror | orb | stepped-vu | minimal-dot`), Module Visibility toggles (`Live Preview`, `EOU Meter`, `Profile Badge`, `Language Pill`, `Timer`, `Action Buttons`), WCAG-clamped Accent Hue, **Reset**, and **Copy / Import Custom UI JSON** matching the exact portable schema shared with `website/`.

### 3.7 Settings (`07`) & Global Craft
- **Layered obsidian depth & tactile micro-physics:** Refine obsidian surface ladder (`#0a0a0a -> #111 -> #161616 -> #1c1c1c`) with subtle `1px` inner top specular hairlines (`inset 0 1px 0 rgba(255,255,255,0.04)`), custom crisp `<select>` chevrons, smooth `120ms` GPU-only (`transform`, `opacity`, `border-color`) button/card hover-active micro-physics, and optical alignment across topbar/sidebar badges.

---

## 4. Post-Upgrade Verification Results (Verified Live)
- **Static Invariants:** `node --check ui/js/*.js` (**9/9 PASS**), CSS brace balance (**4/4 PASS**: `tokens.css` 23/23, `base.css` 95/95, `hud.css` 95/95, `studio.css` 122/122), LF-only line endings (**100% PASS**), zero structural emojis (**PASS**), `ui/js/brand.js` untouched & modular (**PASS**), zero Blood JSON-RPC/schema breakage (**PASS**).
- **Live Headless Chrome CDP Audit (`./out/lede --ui-server --port 0 --ui-dir ./ui`, isolated temp `HOME`):**
  - **Errors:** `0` console errors, `0` page exceptions, `0` network errors, `0` horizontal overflow failures across Dark, Light, OLED, RTL (`fa`), all 7 Studio views, Onboarding, and all 6 standalone `hud.html` presets.
  - **Standalone `hud.html` Protrusion Check (All 6 Presets):** `glass-pill` (`514×98`, `0px`), `notch-island` (`468×98`, `0px`), `kinetic-orb` (`80×80`, `0px`), `caption-bar` (`710×123`, `0px`), `studio-dock` (`464×197`, `0px`), `stealth` (`396×33` hidden on `hud.html`, `0px`) — all **6/6 PASS**.
  - **Custom UI Builder Round-Trip:** Imported portable website JSON schema (`version: 1`, `base: "pill"`, `radius: 20`, `opacity: 0.92`, `blur: 20`, `border: "acoustic-glow"`, `waveform: "mirror"`, `accentHue: 351`, `modules` without `actions`) -> persisted under `localStorage["lede.customHud"]` with `actions: true` default, synced live to `hud.html` via `BroadcastChannel` + `storage`, and rendered live `mirror` waveform + `acoustic-glow` rim (`data-custom="true"`).
  - **Cleanup:** Verified `0` stray `lede --ui-server` background processes.

