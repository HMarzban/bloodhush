# Blood Design System Extraction & TinyASR v10 UI Alignment Spec

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

> **Source Verified Live:** `https://blood-lang.org/` (`assets/Home.9035b995e687.css`, 192,451 bytes; inspected 2026-12-30)
> **Purpose:** Adopt Blood's authentic visual language ("Printed Monospace Sheet / Redacted Dossier") across our desktop dictation studio (`ui/`), while keeping app **name, logo, and banner strictly modular** for final user sign-off and exposing **100% of TinyASR v10's 75 languages, script/dialect variants, and inference controls**.

---

## 1. Empirically Verified `blood-lang.org` Design Tokens

Every value below was extracted directly from `https://blood-lang.org/` (`<meta name="theme-color" content="#090909">` and `assets/Home.9035b995e687.css`, excluding the optional `html[data-hemo-mode]` easter egg).

### 1.1 Core CSS Variables (`--bs-*`)

| Token | Verified Value | Role on `blood-lang.org` |
|---|---|---|
| `--bs-ground` | `#0a0a0a` | Primary page ground (`theme-color: #090909`) |
| `--bs-red` | `#dc1f3a` | Signature Blood crimson: active tab rule, stamps, selection bg, keywords, primary accents |
| `--bs-kick-ink` | `#e8324c` / `#f4475f` (also `#ff4258` text) | High-legibility crimson text on `#0a0a0a` (`>= 4.8:1` AA on dark ground) |
| `--bs-head-ink` | `#f2f2f2` | Condensed heading ink |
| `--bs-ink-2` | `#8a8a8a` (`#a2a2a2` inside `.rd-page .bs-band`) | Secondary body copy, metrics, subtitles (`#a2a2a2` = `7.6:1` on `#0a0a0a`) |
| `--bs-ink-3` | `#686868` (`#898989` inside `.rd-page .bs-band`) | Tertiary labels, comments, metadata (`#898989` = `5.5:1` on `#0a0a0a`) |
| `--bs-text` | `"OpenMono Kinky", "Open Mono", "IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace` | Unified UI + code monospace instrument face |
| `--bs-head-face` | `"OpenMono Cond", var(--bs-text)` | Condensed section headings (`--bs-head-weight: 500`, `--bs-head-track: 0.04em`) |
| `--bs-wordmark` | `"Anton", Impact, "Arial Narrow Bold", sans-serif` | Hero/display wordmark face |
| `--bs-fs` / `--bs-lh` | `clamp(15px, 14px + 0.1vw, 16px)` / `1.65` | Body font size & relaxed editorial line-height |
| `--bs-s1` .. `--bs-s5` | `8px`, `16px`, `32px`, `64px`, `128px` | Power-of-2 vertical & horizontal spacing scale |

### 1.2 Surface, Hairline, Radius & Syntax Ink Ladder

| Layer / Role | Verified Hex / Value | Notes |
|---|---|---|
| **Ground / Inset** | `#0a0a0a` / `#090909` / `#000000` | Deep obsidian canvas; zero blue-slate tint |
| **Elevated Surfaces** | `#141414`, `#191919`, `#1c1c1c` | Subtle neutral-black elevation steps |
| **1px Architectural Hairlines** | `#1a1a1a`, `#1d1d1d`, `#222222`, `#262626`, `#343230` | Crisp `1px` borders; `#666666` / `#dddddd` inset focus/hover edges |
| **Editorial Primary Ink** | `#ffffff`, `#f2f2f2`, `#e3e1dd` | Warm off-white (`#e3e1dd`) for readable prose/transcripts without glare |
| **Crimson Stamp & Tint** | `#dc1f3a` fill + `#090909` bold ink; deep `#4b1a26` / `#b8162e` | Used for inverted stamp highlights (`mark`) and active fill gradients |
| **Printed Code Inks (`.tk-*`)** | `.tk-k` `#dc1f3a` (keyword), `.tk-t` `#a8a195` (warm slate type), `.tk-f` `#ffffff` (call), `.tk-s/.tk-n` `#d1bc8c` (warm paper literal), `.tk-c/.tk-p` `#686868` (italic comment) | Cohesive editorial syntax & telemetry palette |
| **Corner Radii** | `0px` (code blocks, dividers), `2px` (stamps, buttons, badges, inputs), `6px` (panels/floating controls), `50%` (dots/orb only) | Sharp, machined hardware-sheet feel — NOT bubbly rounded SaaS pills |
| **Typography Rules** | `font-variant-ligatures: none` on UI prose/labels; `contextual common-ligatures` + `"calt" 1` inside `pre, code`; `font-variant-numeric: tabular-nums lining-nums` on all timers/sizes/RTF counters; `font-style: italic` on asides & footnotes | Signature Blood typographic discipline |

### 1.3 Signature Component Grammar

1. **Flat Hairline Tabs & Pills (`.bs-tabs`, `.bs-pill`):** Borderless monospace buttons at `opacity: 0.45` (`#777`), hover `#ccc` / `opacity: 0.85`, active `#fff` with a crisp `1px solid var(--bs-red)` bottom underline (`--bs-tab-line`).
2. **Numbered Panel Headers (`.bs-panel-head`):** Section index (`01`, `02`, `03` in `11px` `--bs-red`), clean `16px` weight `400/500` title, `1px solid #222` bottom hairline.
3. **Inline-Start Proof / Status Bar (`.bs-pline`):** `2px` logical `border-inline-start` in `color-mix(in srgb, var(--bs-red) 55%, transparent)` for active/verified rows (SHA-256 verified models, active recording, proved status) and `#333` for neutral rows.
4. **Diagonal Hatched Progress & Void Bars (`.bs-fb-fill`, `.bs-fb-void`):**
   - Fill: `repeating-linear-gradient(135deg, rgba(10,10,10,0.22) 0 1px, transparent 1px 3px), linear-gradient(90deg, #b8162e 0%, #dc1f3a 78%, #e8324c 100%)`
   - Remaining void: `repeating-linear-gradient(-45deg, transparent 0 4px, #202020 4px 5px)`
   - Ideal for model download bars, batch file transcription progress, and reduced-motion VU meters.
5. **Reduced Motion:** Explicit `@media (prefers-reduced-motion: reduce)` removing transitions/transforms and rendering static hatched bars.

### 1.4 Light ("Archival Sheet") & OLED Companions + WCAG 2.2 AA Contrast

- **Dark (Default — Blood Sheet):** Ground `#0a0a0a`, Surface `#141414`, Elevated `#1c1c1c`, Hairline `#262626`, Primary Ink `#f2f2f2` (`18.1:1`), Secondary Ink `#a2a2a2` (`7.6:1`), Muted Meta `#898989` (`5.5:1`), Accent `#dc1f3a` (UI fills) / `#ff4258` (accent text, `5.3:1` on `#0a0a0a`).
- **OLED True Black:** Ground `#000000`, Surface `#0a0a0a`, Hairline `#262626`, Primary Ink `#ffffff`.
- **Light (Printed Paper Sheet):** Ground `#f4f2ec`, Surface `#ffffff`, Elevated `#ebe8e0`, Hairline `#d4d0c7`, Primary Ink `#0a0a0a` (`18.4:1`), Secondary Ink `#4c4a46` (`8.2:1`), Muted Meta `#5e5b56` (`6.1:1`), Text-Safe Blood Crimson `#b8162e` (`6.2:1` on `#f4f2ec`).
- **Multilingual Script Fallback Stack:** Preserve Blood's monospace instrument stack (`"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace`) for Latin chrome/keycaps/telemetry, while pairing clean proportional/script fallbacks (`"Inter", "Vazirmatn", "SF Arabic", "Noto Sans Arabic", "Noto Sans Hebrew", "PingFang SC", "Hiragino Sans", "Noto Sans Devanagari", system-ui, sans-serif`) for `.bidi-text` / `dir="auto"` transcript panes across all 75 TinyASR languages.

---

## 2. Exact `ui/` Updates Needed (Post-E4 Wave)

> **Modular Branding Invariant:** Extract app name, tagline, phonetic cue, icon SVG, and banner copy into a single `ui/js/brand.js` module (`BRAND.name`, `BRAND.tagline`, `BRAND.markSvg`, `BRAND.banner`) so the user can finalize name/logo/banner at the very end in one file without touching layout or CSS.

### 2.1 Blood Design System Migration (`ui/styles/*.css` + `ui/js/brand.js`)
1. **`ui/styles/tokens.css`:** Replace generic slate dark palette with exact verified Blood tokens (`#0a0a0a` ground, `#141414`/`#1c1c1c` surfaces, `#222`/`#262626` hairlines, `#f2f2f2`/`#e3e1dd`/`#a2a2a2`/`#898989` inks, `--bs-red: #dc1f3a` default `blood` accent + `#ff4258` text-safe dark crimson / `#b8162e` light crimson, `#d1bc8c` warm paper telemetry ink, sharp `2px`/`6px` architectural radii, monospace tabular chrome + script-safe `.bidi-text` font stacks, `8/16/32/64px` rhythm). Keep user-selectable theme (`dark`/`oled`/`light`/`system`), accent (`blood` default + `cobalt`/`amber`/`emerald`/`violet`/`custom`), density, motion, and RTL toggles intact.
2. **`ui/styles/base.css` & `ui/styles/studio.css`:** Adopt Blood's `.bs-tabs` / `.bs-pill` (`1px` crimson bottom-rule active tabs), numbered `01–07` nav & section headers, `2px` inline-start crimson status bars on active/verified rows, diagonal hatched `.progress-fill` / `.progress-track` bars, and inverted crimson stamp highlights (`#090909` bold text on `#dc1f3a` `2px` plate).
3. **`ui/styles/hud.css`:** Refine all 6 live-switchable presets (`glass-pill`, `notch-island`, `kinetic-orb`, `caption-bar`, `studio-dock`, `stealth`) to inherit Blood's `#0a0a0a` obsidian ink, `1px` crisp hairline borders, `#dc1f3a` / `#ff4258` live indicators, and `open` (crisp `#f2f2f2`) vs `tail` (italic `#a2a2a2`) two-pass partial transcript styling + EOU probability dot/meter.

### 2.2 All 75 TinyASR Languages + ALL Script/Dialect Variants (`ui/js/store.js`, `ui/js/views.js`, `ui/js/presets.js`)
1. **Complete Variant Registry in `ui/js/store.js`:** Build a canonical `LANGUAGE_VARIANTS` table derived from all 38 `.tzf.gz` packs (96+ selectable explicit `tinyasr_lang` codes covering all 75 languages + every verified script/dialect variant):
   - Arabic: `ar` (MSA), `ar-EG`, `ar-Levantine`, `ar-Gulf`, `ar-IQ`, `ar-MA`, `ar-DZ`, `ar-TN`, `ar-LY`, `ar-SD`, `ar-YE`, `ar-MR` (all RTL)
   - Persian: `fa` (`fa.tzf.gz` Zapformer v2 ZWNJ-preserving; clearly distinguish from legacy `en-fa.tzf.gz`) (RTL)
   - Kurdish: `ku-Kurmanji` (LTR), `ku-Sorani` (RTL)
   - Hebrew: `he` (RTL); Urdu: `ur` (RTL)
   - Chinese: `zh-Hans`, `zh-Hant`; Cantonese: `yue`
   - Japanese: `ja`, `ja-Hira`, `ja-Kana`
   - Uzbek: `uz-Latn`, `uz-Latin-Russian`, `uz-Cyrl`
   - Norwegian: `no-Bokmål`, `no-Nynorsk`
   - Serbian: `sr` (Cyrillic), `sr_latn` (Latin)
   - Hindi / Marathi: `hi`, `hi-Deva`, `mr`, `mr-Deva`
   - Plus all remaining 50+ languages across the 38 packs (`en`, `ru`, `uk`, `es`, `it`, `pt`, `fr`, `de`, `nl`, `sv`, `da`, `is`, `af`, `pl`, `cs`, `sk`, `bg`, `hr`, `bs`, `sl`, `mk`, `hu`, `fi`, `et`, `ro`, `sq`, `lt`, `lv`, `el`, `be`, `tr`, `az`, `ka`, `hy`, `kk`, `ky`, `tt`, `ba`, `tg`, `tk`, `mn`, `ko`, `vi`, `id`, `ms`, `th`, `lo`, `km`, `my`, `bn`, `gu`, `pa`, `si`, `or`, `as`, `ta`, `te`, `kn`, `ml`, `am`).
2. **Searchable Grouped Language/Variant Picker (`Capture`, `HUD`, `Models`):** Replace the 8-item placeholder `<select>` in `Capture` with a searchable picker showing **Auto-Detect (`tinylid`)** + **Installed Packs' Variants** + **All 75 Languages & Script/Dialect Variants** (clicking an uninstalled variant offers 1-click download of its exact `.tzf.gz` pack). Display explicit variant chips on every pack row in `Models`.

### 2.3 Full TinyASR v10 Model & Inference Controls (`ui/js/store.js`, `ui/js/ipc.js`, `ui/js/views.js`, `ui/js/presets.js`)
Expose every verified TinyASR v10 & TinyLID capability cleanly via `AppStateSnapshot.engine` + `engine.setConfig` RPC:
1. **Decoder Controls (Settings + Quick Capture Drawer):**
   - `beam`: Segmented `1 (Greedy Fast)` | `2` | `4 (Full Context, Default)` -> `tinyasr_session_new` / `tinyasr_file_new`
   - `lowCpu`: Toggle -> `tinyasr_session_new(..., low_cpu)`
   - `threads`: `Auto (P-cores)` or explicit `1..16` -> `tinyasr_set_threads` / `tinylid_set_threads`
2. **Silero VAD, TinyLID & TinyPAR Controls (`Models` + `Capture`):**
   - `sileroVad` active speech probability badge (`vad` from 30 Hz frames)
   - `tinyLidEnabled` toggle + **Candidate Language Restriction** chip selector (`candidates_csv` passed to `tinylid_detect`) + live detected language & confidence badge (e.g., `FA · 97%`)
   - `tinyParEnabled` toggle (`tinyasr_set_para_file`, auto-paragraphs `>= 300 chars`) + renderer support for `replace` full-session reflow and `word.join === true` (zero preceding space for CJK, Khmer, and `\n`/`\n\n` paragraph breaks!)
3. **Aho-Corasick Context Biasing (`Dictionary` + `Shortcuts & Modes`):**
   - `contextScore` slider (`0.5`–`3.0`, default `1.3`) + live preview of the 3 TinyASR context slots (`title` weight `2.0` <- priority Dictionary terms; `caption` weight `1.3` <- active app/profile context; `description` weight `1.0` <- secondary terms, capped at 32 BPE phrases).
4. **Live Two-Pass `partial` (`open` / `tail`), EOU & Word Timestamps (`presets.js` + `views.js`):**
   - Render `partial.open` (beam-refined stable words) in crisp `#f2f2f2`, `partial.tail` (volatile greedy tail) in muted italic `#a2a2a2`, and show an **EOU (End-of-Turn)** probability indicator (`eou.p`) with `"..."` mid-thought pause cue when `eou.p <= 0.5`.
   - Render clickable word-level timestamp chips (`start`–`end`, respecting `join`) in Capture, File Drop queue (showing live `tinyasr_file_progress` % + `tinyasr_file_position` seconds), and History detail inspector.
