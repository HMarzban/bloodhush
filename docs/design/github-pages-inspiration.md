# GitHub Pages Inspiration: five Blood ecosystem sites

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

> Inspected live on 2026-12-30 (HTML, linked CSS/JS bundles, meta/OG tags) alongside [`blood-design-system.md`](blood-design-system.md).
> `heves.si/mri` is a client-rendered Vite SPA, so its copy was read from `<title>`, OG tags, `BloodKit-*.css` and the `mri-*.js` bundle.
> Output: the zero-build site in [`website/`](../../website/) (`index.html`, `styles.css`, `brand.js`, `data.js`, `app.js`).

## 1. Per-site findings

| Site | Look and structure | Interactive pattern | Honesty pattern | What we took |
|---|---|---|---|---|
| **blouncher.vlad.wf** (macOS launcher) | `#0a0a0a` ground, `--red #dc1f3a`, `--hot #ff4258`, `--sand #d9c08c`. Anton red wordmark with an SVG "ink" filter. Stamp: dark caps on a red block. 3.5% SVG-noise paper grain. Open Mono body at 16/26. 1400px page, 100px gutters. | Brew install block with one-click copy. Numbers strip: `10.5 ms`, `4.0 MB`, `83 MB`, `0.1 %`. | "Tested on one Mac so far. Expect rough edges." The footnote says how each number was measured (median of 25 openings, M4). | Wordmark + stamp, paper grain (switchable), numbers strip with measurement footnotes, copy-able install block, skip link, 2px `--hot` focus ring. |
| **bloodytorch.github.io** | `#0c0c0c` ground, plain lowercase prose, code beside copy. | Autograd stepper (forward / backward / step / reset) next to the real code. "Agent terminal": a copyable prompt for a coding agent plus manual `blood pkg add` lines. | "Experimental, not for production." Pins the Blood versions it was tested on. "Not affiliated with PyTorch." "NaN isn't hidden." | Dual install path (human command and agent prompt). Demo and the code it models side by side. Version pin and disclaimer up top. |
| **hemoglobin.io** | The one light-ground site (`#fff`). Next.js, top nav (Features / Performance / For developers / FAQ / Download), big period-terminated claims ("A browser built from scratch."). | Mock browser chrome as the hero demo. A "Block ads and trackers" switch flips live metrics (requests, load time, memory). Platform-aware download. FAQ accordion. | "How we tested blocking" disclosure under the metrics. Size is a feature ("A whole browser in 38 MB"). | Light/dark toggle (paper ground in light mode). Mock-window hero demo. A switch that changes numbers on screen. Size as a headline. FAQ as `<details>`. |
| **bloodparse.dev** | `#0b0a0a`, all-lowercase voice, `site.css` + `site.js` only. Sections named with blood puns: blood work, blood types, side effects. | Drop a PDF, it never leaves the device. Source pane and output pane are linked: "what it found is red". Markdown / text / JSON switch. A sample document when you have none. A scrubbable "film". | "Early work, pre-alpha language. Do not use in production." Draft numbers are labelled: "a trial run. the final one replaces all of them." | Two-pane linked demo (HUD stage and live readouts). Format tabs. A built-in sample so every demo works with no setup. Draft-number labelling. |
| **heves.si/mri** (checkpoint auditor) | BloodKit tokens: `--color-ground #0d0b0b`, `--color-panel #191515`, `--color-line #2a2725`, `--color-red #e8324c`, `--color-link #ff4258`, `--color-gold #d1bc8c`. Martian Mono. 80rem page, `clamp(1.25rem, 3.8vw, 3.25rem)` gutter, 4rem sticky header. | Pick a local file and its header is parsed in the browser (no upload). | OG line leads with units: "1.91 ms inspect, 41.0 GiB/s, 25 quant formats. Zero network capability, 0 unsafe." | Capability denial as a headline feature ("0 std.Unsafe", "0 non-system dylibs"). Exact units. Sticky 4rem header. Gold `#d1bc8c` for literals. |

## 2. Shared Blood-ecosystem grammar (the common 80%)

1. **Ground**: obsidian `#0a0a0a` to `#0d0b0b`. Neutral black, no blue tint.
2. **Crimson**: `#dc1f3a` for fills and rules. `#e8324c` / `#ff4258` for text on dark (AA contrast).
3. **Warm paper inks**: `#f2f2f2` and `#e3e1dd` for prose. Gold or sand `#d1bc8c` for literals and numbers.
4. **Type**: one monospace face for everything (Open Mono / Martian Mono). A condensed or Anton display face for the wordmark only. Lowercase or sentence-case headings.
5. **Hairlines**: 1px lines (`#1d1d1d` to `#2a2725`) instead of shadows. Corner radius 0 to 2px, panels 6px.
6. **Install is a first-class widget**: one command, one copy button, a clear platform and version pin.
7. **Honest status line**: pre-alpha or "tested on one Mac" near the top, with measured numbers carrying their method.
8. **The page is the product demo**: each site runs a real interaction on-page (stepper, drop zone, switch, in-browser parse), never a video.

## 3. How `website/` applies it

| Pattern | Where it lands |
|---|---|
| Wordmark, stamp, grain (from Blouncher) | Hero wordmark, `.stamp` status chips, optional grain (`BRAND.effects.grain`) |
| Numbers strip with methods (Blouncher, mri) | Hero stats + section 04 proof cards, each with its verification command |
| Two-pane linked demo, built-in sample (bloodparse) | Section 01 HUD sandbox: stage + live readouts (EOU, VAD, open/tail). The sample speech needs no mic |
| Switch that rewrites numbers (hemoglobin) | HUD toggles (speech, theme, direction, language) change the stage and readouts live |
| Local-only processing (bloodparse, mri) | Shortcut playground: your real keystrokes are classified in the browser, nothing is sent |
| Dual install path (bloodytorch) | Section 06 quickstart tabs: per-OS commands plus an "agent prompt" copy line |
| Honesty / disclosure (all five) | Per-platform status badges (macOS verified; Linux and Windows CI-targeted, pending hardware), a "how measured" line under every proof number |
| Light mode (hemoglobin) | Theme switch: Dark (`#0a0a0a`) and Light paper (`#f3f0ea`, crimson `#b8162e`) |
| FAQ as `<details>` (hemoglobin, Blouncher) | Section 07 privacy and comparison, then FAQ |
| Modular brand (our requirement) | `brand.js` holds name, tagline, SVG mark, banner slot, repo URL, accent tokens and effect flags |

## 4. Deliberately not copied

- Remote webfonts, CDNs or analytics. The site is fully offline-safe with a system monospace stack, and `brand.js` can add `@font-face` later.
- Fake download buttons. There is no signed release yet, so install is build-from-source, and the page says so.
- Unverified claims. Linux and Windows are labelled CI-targeted until hardware runs exist.
