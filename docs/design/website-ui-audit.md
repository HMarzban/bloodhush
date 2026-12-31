# Website Visual & UX Audit (`website/`)

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

- **Date:** 2026-12-30
- **Scope:** Full-page headless Chrome audit of `website/` (`index.html`, `styles.css`, `brand.js`, `data.js`, `app.js`) across Desktop `1440×900` (Dark + Light, Hero + Sections `01`–`07`) and Mobile `390×844` (Dark + Light).
- **Benchmark:** Blood-ecosystem launch sites (`blood-lang.org`, `blouncher.vlad.wf`, `bloodytorch.github.io`, `hemoglobin.io`, `bloodparse.dev`, `heves.si/mri`) + WCAG 2.2 AA (`>= 4.5:1` body/UI text, `>= 3.0:1` large text/graphics).

---

## 1. Baseline Telemetry Summary (Before Fixes)

| Viewport & Theme | `scrollWidth / innerWidth` | Console / Network Errors | Clipped Code Blocks (`scrollW > clientW`) | WCAG Contrast Failures (`< 4.5:1`) |
|---|---:|---:|---:|---:|
| Desktop `1440×900` Dark | `1440 / 1440` (`0px`) | `0 / 0` | 4 (`hero-cmd` +364px, `agent-cmd` +775px, `quickstart` +24px, `lg-detail` +13px) | 3 (`.btn-primary`, `.stamp`, `.seg button` active = **4.08:1**) |
| Desktop `1440×900` Light | `1440 / 1440` (`0px`) | `0 / 0` | 4 (same) | 1 (`.stamp-hollow` = **1.12:1** — invisible white on `#f4f2ec`) |
| Mobile `390×844` Dark | `390 / 390` (`0px` page; internal clips) | `0 / 0` | 5 (`hero-cmd` +495px, `agent-cmd` +988px, 3 quickstart cmds) | 2 (`.btn-primary`, `.seg button` active = **4.08:1**) |
| Mobile `390×844` Light | `390 / 390` (`0px` page; internal clips) | `0 / 0` | 5 (same) | 1 (`.stamp-hollow` = **1.12:1**) |

---

## 2. Prioritized Visual, Accessibility & UX Defects Found

### P0 — Critical Visual / Functional / Accessibility Bugs

1. **Invisible Hollow Stamps in Light Mode (`1.12:1` contrast)** — `styles.css`
   - `:root[data-theme="light"] .stamp { color: #fff; }` has higher specificity than `.stamp-hollow { color: var(--warn); }`.
   - Result: Every hollow status stamp (`CI-TARGETED, PENDING HARDWARE` on Linux & Windows cards, `legacy`, shortcut conflict badges) renders white `#ffffff` text and border on `#f4f2ec` paper — completely unreadable.
   - **Fix:** Scope light filled-stamp ink to `.stamp:not(.stamp-hollow)` and enforce `#7a5b14` (`>= 5.8:1` on `#f4f2ec`) for `.stamp-hollow` in Light theme.

2. **Dark Mode Filled Crimson Plates Fail WCAG AA (`4.08:1`)** — `styles.css` / `brand.js`
   - `#090909` text on `#dc1f3a` crimson yields `4.08:1` (below `4.5:1` AA threshold) across `.btn-primary`, `.stamp`, and active `.seg button`.
   - **Fix:** Use crisp `#ffffff` bold text on `#dc1f3a` (`4.88:1` AA) and `#b8162e` (`6.45:1` AA) in Light theme, maintaining Blood's high-contrast crimson authority while passing AA everywhere.

3. **Mobile `01` HUD `glass-pill` Collapses Into Giant Vertical Oval (`390×844`)** — `styles.css`
   - Inside the 390px stage, `.hud--glass-pill` puts canvas (`72px`), `.hud-text` (`flex: 1`), `.eou` (`36px`), and two badges in a single flex row without `white-space: nowrap` on `.hud-text`. Text wraps word-by-word to 8+ lines, inflating `border-radius: 999px` into a huge vertical egg that swallows the stage.
   - **Fix:** Keep live pill transcript cleanly single-line truncated (`white-space: nowrap; overflow: hidden; text-overflow: ellipsis`) with responsive compact gap/padding on mobile so the capsule remains sleek (`<= 48px` tall) at 390px.

4. **Section `04` Proof Cards Overflow Card Borders (`1440×900`)** — `styles.css`
   - In `.proof` (grid cards 2 and 5: `0 STD.UNSAFE USES` and `60/60 BLOOD TESTS + ASAN`), `.proof > *` lacks `min-width: 0`. Long inline `<code>` strings inside `.proof .cmd` expand the implicit grid track past the card's right border, pushing paragraph text and the `copy` button out into the gutter.
   - **Fix:** Apply `min-width: 0` to `.proof > *`, `.proof .cmd`, and wrap/scroll-contain `.cmd code` cleanly inside the card bounds.

5. **Hero Install Command Clipped on Both Desktop (`+364px`) & Mobile (`+495px`)** — `index.html`, `styles.css`, `app.js`
   - The single long `git clone ... && cd lede && make stage && make build && make self-test` command truncates mid-ampersand with no scroll hint or line wrap.
   - **Fix:** Upgrade to an interactive **Command Switcher** (`Build` | `Self-Test` | `UI Server`) with wrap-safe formatted terminal chrome (`white-space: pre-wrap; overflow-wrap: anywhere` or multi-line clean continuation), copy button with tactile confirmation state, and zero horizontal clipping at both `1440px` and `390px`.

6. **Stale Test Counter (`60/60` vs Verified `61/61`)** — `index.html`, `data.js`
   - Hero numbers strip and Section `04` proof card still report `60/60` Blood tests instead of the verified `61/61` Blood+ASan (`11/11` Rust).
   - **Fix:** Update both locations (and copy description) to `61/61` Blood+ASan · `11/11` Rust.

### P1 — Layout, Typography & Responsive Polish Defects

7. **Desktop Light Header Nav Wraps to Two Lines (`1440×900`)** — `styles.css`
   - Switching theme text from `dark` (4 chars) to `light` (5 chars) pushes `.nav a` items to wrap their `01` index onto a separate line above the label.
   - **Fix:** Set `white-space: nowrap; flex-shrink: 0` on `.nav a`, stabilize theme button `min-width`, and refine header spacing so desktop nav stays single-row in both themes and mobile nav becomes a compact single-row scrollable rail (`40px` tall instead of `100px`).

8. **Section `02` Platform Tabs Clip `"Linux Wayland"` on Desktop (`1440×900`)** — `styles.css`, `data.js`
   - In the 300px `.sc-controls` column, `macOS | Windows | Linux X11 | Linux Wayland` truncates `"Linux Wayland"` to `"Linux"` with no scroll indicator.
   - **Fix:** Allow clean wrapping (`.tabs-wrap`) and crisp platform labels (`macOS`, `Windows`, `Linux X11`, `Wayland`), plus add an interactive visual timing bar marking both the `220 ms` Hybrid Tap/Hold split and the `320 ms` Double-Tap window.

9. **Section `01` HUD Stage Backdrop Feels Empty & Needs Custom UI Builder** — `index.html`, `styles.css`, `app.js`, `data.js`
   - The mock target window (`editor.rs`) displays mostly empty black void with a single comment line, failing to convey realistic non-focus-stealing universal dictation.
   - Also, per user addendum (#85), Section `01` should include an interactive **Customize UI** mode alongside the 6 built-in presets with live shape/radius/opacity/blur/border/waveform/module/accent-hue controls and portable **Copy Custom UI JSON** export matching the desktop app's importer schema.
   - **Fix:** Render a realistic architectural mock desktop backdrop per active profile (syntax-highlighted Blood code editor with line numbers for `Code`, threaded messages for `Chat`, composed draft with headers for `Mail`, interactive shell prompt for `Terminal`), lush 60fps spectrum rendering, and a sleek integrated **Customize UI** mode/panel with instant live preview and JSON export/reset.

10. **Section `03` Language Explorer: Detail Command Clipping, RTL Isolation & Pack Micro-Bars** — `styles.css`, `app.js`
    - `./out/lede --download-model fa` clips on desktop (`+13px`), search placeholder truncates mid-word, and mixed LTR/RTL native strings (`English · فارسی (نسخه ۱)`, `Kurdî · کوردی`, `हिन्दी · मराठी · اردو`) need explicit `<bdi dir="auto">` isolation per script segment so punctuation never flips.
    - Also elevate the Core Engines strip (`Silero VAD`, `TinyLID`, `TinyPAR` totaling `6.23 MiB`) with clear status badges and clean visual rhythm.

11. **Section `04` & `05`: Missing Inline SVG Architecture Diagram** — `index.html`, `styles.css`, `app.js`
    - Section `05` currently renders 6 plain rectangular buttons without a visual architectural system diagram.
    - **Fix:** Author a crisp, bespoke inline monochrome/crimson **SVG Architecture Diagram** (`Mic & OS Shim -> Blood 0.0.28 Core -> TinyASR v10 INT4 -> Context Cleanup -> Clipboard-Safe Paste`) with interactive node selection synced to the stage inspector, paired with the honest Platform Support cards and 3-layer breakdown.

12. **Section `06` & `07`: Long Command Clipping & Mobile Table Discoverability (`390×844`)** — `styles.css`
    - Quickstart commands and the Agent Prompt clip horizontally (`+775px` desktop, `+988px` mobile). Comparison table hides columns 3 & 4 off-screen on 390px mobile with no scroll cue.
    - **Fix:** Make `.install-cmd` wrap cleanly on command boundaries (`white-space: pre-wrap; overflow-wrap: anywhere`) so every character is readable without horizontal clipping, and transform the comparison table on `<= 680px` mobile into structured stacked dossier rows showing all 3 columns clearly with `0px` horizontal overflow.

13. **Hero Visual Craft & Interactive Live Voice Demo Trigger** — `index.html`, `styles.css`, `app.js`
    - Hero banner has only top two corner brackets (no architectural `+` crosshair registration ticks), no interactive voice demo trigger on the hero spectrum panel, and a flat background.
    - **Fix:** Add crisp architectural `+` crosshair ticks on all four corners, subtle obsidian radial depth (and warm archival wash in light theme), an interactive **"Live Voice Demo"** toggle button directly on the hero spectrum panel (streaming live simulated voice energy + two-pass caption preview right in the hero!), and verified 4-stat proof bar (`4.36 MB`, `0`, `61/61`, `75`).

---

## 3. Verification Criteria (After Fixes)

- `node --check website/*.js` passes 3/3 (`brand.js`, `data.js`, `app.js`).
- Balanced CSS braces in `website/styles.css`.
- Valid JSON-LD (`SoftwareApplication` + `FAQPage`) and intact SEO meta / `robots.txt` / `sitemap.xml` / modular `brand.js`.
- Headless Chrome CDP audit at Desktop `1440×900` (Dark + Light, hero + all sections `01`–`07`) and Mobile `390×844` (Dark + Light):
  - `0` console errors, `0` page exceptions, `0` failed network requests.
  - Exact `0px` document horizontal overflow AND `0` clipped code/command boxes.
  - `0` WCAG AA contrast violations (`>= 4.5:1`) in both Dark and Light themes.
  - Interactive verification of Hero Command Switcher & Live Voice Demo, all 6 HUD Presets + Customize UI Builder + JSON export, Shortcut timing bar & conflict table, Language Explorer search/RTL isolation, SVG Architecture Diagram node clicks, and FAQ `<details>`.
