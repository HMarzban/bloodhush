# TinyASR Desktop — UI & UX Architecture Specification

> **History.** Written before 1.0.0 and not kept up to date. [What is current](../README.md).

> **Status:** Wave 0 Canonical Design Spec (v1.0)
> **Scope:** Cross-platform offline dictation & transcription desktop application (macOS, Windows, Linux) powered by `dkaraush/tinyasr` and orchestrated by a Blood core.
> **Brand Token:** References to `{{APP_NAME}}` bind to the final name selected in `ui/js/brand.js`.
> **Accessibility Target:** WCAG 2.2 AA (with AAA focus-visibility safeguards on overlays), full RTL & 75-language BiDi support, keyboard-first operation, SVG-only iconography (zero structural emoji).

---

## 1. Design Philosophy & System Architecture

### 1.1 Core UX Pillars
1. **Ambient When Idle, Instant When Invoked:** Dictation should feel like a native OS superpower. Trigger-to-visual-feedback latency must stay `< 16 ms`; HUD never steals OS keyboard focus from the user's active editor, terminal, or chat window.
2. **Choose Your Form Factor (Zero Restart, Zero Drop):** Users pick how the app lives on their screen—from a notch-hugging Dynamic Island to a cursor-adjacent Floating Glass Pill, Kinetic Waveform Orb, accessible Bottom Caption Bar, invisible Stealth mode, or a Full Studio Workspace—and can live-switch presets even mid-utterance.
3. **Smart, Conflict-Free Shortcuts:** One unified trigger system supports Hold-to-Talk, Tap-to-Toggle, Hybrid Smart Trigger, Double-Tap Modifiers, Chords, and Mouse/Pedal inputs, with live OS conflict detection across macOS, Windows, and Linux (X11 & Wayland).
4. **Offline-First Honesty & Tiny Footprint:** Celebrate TinyASR's ~30–38 MiB `.tzf.gz` language packs and ~46 MB quantized runtime RAM. Every screen makes local processing explicit ("On-Device • Zero Cloud") without nagware or telemetry.
5. **Global Script & Accessibility Parity:** First-class RTL mirroring (`ar`, `fa`, `he`, `ur`, `ps`, `sd`, `yi`) and BiDi isolation across all 75 TinyASR languages, plus strict `prefers-reduced-motion` and screen-reader semantics.

### 1.2 Multi-Surface Desktop Window Topology

```mermaid
flowchart TB
    Blood["Blood Core Daemon\n(TinyASR + Silero VAD + tinylid + tinypar\n+ Global Hotkeys + App Context + SQLite)"]
    Tray["Native OS System Tray / Menu Bar\n(Always-on lightweight status + quick switch)"]
    HUD["HUD Overlay WebView\n(Frameless, Transparent, Always-on-Top,\nNon-Activating / No Focus Steal)"]
    Studio["Studio Workspace WebView\n(Lazy-spawned standard OS window;\nfreed/hibernated when closed)"]
    Target["User's Active Foreground App\n(IDE, Terminal, Browser, Mail, Chat)"]

    Blood <-->|"JSON-RPC 2.0 IPC\n+ 30Hz Audio Spectrum"| HUD
    Blood <-->|"JSON-RPC 2.0 IPC\n(On-Demand)"| Studio
    Blood <-->|"Native Menu Events"| Tray
    Blood -->|"Unicode Text Injection /\nClipboard-Safe Paste"| Target
    Target -.->|"Foreground App ID\n(Context Profile Match)"| Blood
```

#### Window Focus & Platform Rules
| Property | HUD Overlay Window | Studio Main Window |
|---|---|---|
| **Focus Behavior** | **Never steals keyboard focus** (`NSWindowStyleMaskNonactivatingPanel` on macOS; `WS_EX_NOACTIVATE \| WS_EX_TOPMOST` on Windows; Wayland `wlr-layer-shell` overlay / X11 `_NET_WM_WINDOW_TYPE_DOCK` or `_NOTIFICATION` with `WM_HINTS.input=False`). | Standard focusable desktop window (`min 920×620`, default `1160×740`). |
| **Pointer Hit-Testing** | Click-through (`ignoresMouseEvents = true`) on transparent margins and when in `idle` state; interactive only inside the visible HUD geometry during `listening` / `processing` / `preview` / `hover`. | Standard interactive window. |
| **Multi-Monitor Placement** | Tracks **active cursor monitor** or **focused-window monitor** (user configurable, default: active monitor). Respects OS safe areas (macOS notch, menu bar, Windows taskbar, Linux top bar/dock). | Remembers last display & bounds per display DPI. |
| **Memory Lifecycle** | Lightweight single-page HTML/CSS/Canvas shell (<18 MB WebView footprint). | Destroyed or suspended on window close (`keepInTray: true`); instant relaunch <200 ms. |

---

## 2. User-Selectable Live-Switchable UI Presets

All 6 presets render from the **same state store** (`HudState`) inside the HUD Overlay (or Studio). Switching presets (`ui.setPreset`) transitions geometry and CSS preset class in `< 120 ms` without interrupting `tinyasr` audio streaming, VAD state, or interim text.

### 2.1 Preset Catalog & Anatomy

| ID | Preset Name | Footprint (Active) | Anchor & Movement | Best For |
|---|---|---|---|---|
| `notch-island` | **Dynamic Notch / Island** | `340 × 44 px` (expands to `420 × 84 px` with interim preview) | Top-center screen edge; merges seamlessly with MacBook notch or floats `8 px` below top bezel on non-notch/Windows/Linux monitors. | macOS laptop users, distraction-free peripheral awareness. |
| `glass-pill` | **Floating Glass Pill** *(Default)* | `296 × 48 px` (compact `220 × 40 px`) | Draggable anywhere; snaps magnetically to bottom-center, top-center, corners, or **Near Caret/Cursor** (`cursor-follow` optional). | General dictation, Wispr Flow / Superwhisper ergonomics. |
| `kinetic-orb` | **Kinetic Waveform Orb** | `64 × 64 px` orb (expands to `260 × 64 px` capsule on hover/click) | Draggable corner orb (default bottom-end); radial frequency rings pulse smoothly around central mic/state core. | Ultra-minimalists, designers, multi-window power users. |
| `caption-bar` | **Bottom Caption Bar** | `min(720px, 84vw) × 76 px` | Anchored `24 px` above bottom taskbar/dock (draggable vertically). Displays 2-line streaming live captions (finalized + italic interim ghost text). | Accessibility, meetings, multilingual dictation, long-form speakers. |
| `studio-dock` | **Full Studio Workspace** | `1160 × 740 px` (compact split `760 × 540 px`) | Full desktop window (can also stay pinned "Always on Top" in Mini-Studio mode `420 × 560 px`). | Heavy editing, file transcription, meeting notes, power configuration. |
| `stealth` | **Stealth / Tray-Only** | `0 × 0 px` (HUD hidden) | System tray icon morphs into live animated pulse / color dot + optional subtle acoustic earcons (start/stop chimes). | Screen sharing, presentations, zero-chrome purists. |

### 2.2 Visual Blueprints of Key Presets

#### A. Dynamic Notch / Island (`notch-island`)
```text
[Idle — Hidden or 6px subtle top-edge indicator if Always-Visible enabled]

[Listening — Morphs out of top bezel with spring physics]
 ╭─────────────────────────────────────────────────────────────╮
 │ (●)  ▁▃▆█▇▅▃▂▅▇█▅▂▁   [</> Code]  [EN]   0:04    [✕] [✓]   │
 ╰─────────────────────────────────────────────────────────────╯

[Listening + Live Preview Expanded (optional toggle)]
 ╭─────────────────────────────────────────────────────────────╮
 │ (●)  ▁▃▆█▇▅▃▂▅▇█▅▂▁   [</> Code]  [EN]   0:04    [✕] [✓]   │
 │ ─────────────────────────────────────────────────────────── │
 │ "Refactor the audio ring buffer to use lock-free..."        │
 ╰─────────────────────────────────────────────────────────────╯
```

#### B. Floating Glass Pill (`glass-pill`)
```text
  ╭──────────────────────────────────────────────────────╮
  │ [Mic●]  ▂▅█▆▃▁▄▇▆▂   "Fix the race condition..." [EN]│
  │  [</> Code]                                   [✕][✓] │
  ╰──────────────────────────────────────────────────────╯
```
*Frosted surface with `1px` specular inner hairline, subtle ambient accent rim tied to VAD speech energy, and drag grip on outer bezel. Right-click opens Quick Context/Preset menu without stealing foreground focus.*

#### C. Kinetic Waveform Orb (`kinetic-orb`)
```text
        . - ~ ~ - .
     .'   ╭─────╮   '.       <- Outer concentric FFT ring (opacity & scale track RMS)
    /    │  🎙️  │    \      <- SVG Mic / Processing Arc / Checkmark
    \    ╰─────╯    /
     '.   [EN]    .'         <- Micro language pill docked at bottom arc
        ' - ~ ~ - '
```
*Hovering or focusing expands a fluid inline pill to the logical-end (`inline-end`, respecting RTL) exposing `[Profile]`, `[Cancel]`, and `[Commit]`.*

#### D. Bottom Caption Bar (`caption-bar`)
```text
┌────────────────────────────────────────────────────────────────────────────┐
│ ● REC 01:14 │ [Meet] │ [FA ▾] │ ▁▃▅▇▅▃ │                  [Pause] [✓ Done] │
│ Finalized sentence stays crisp at 100% ink; interim streaming words fade   │
│ softly at 68% opacity until Silero VAD commits the utterance boundary...   │
└────────────────────────────────────────────────────────────────────────────┘
```

### 2.3 HUD State Machine & Visual Feedback Mapping

| State | Visual Indicator (Not Color Alone) | Spectrum Behavior | Earcon (Optional) | Accessible Live Announcement |
|---|---|---|---|---|
| `idle` | Hidden (or subtle `6px` dock dot if pinned) | Static / zero CPU | None | *(silent)* |
| `arming` | Soft focus ring expand (`120 ms`) | Baseline flat line | Crisp rising pop (`520->780 Hz`, 35 ms) | `"Listening"` |
| `listening_silence` | Pulsing hollow mic SVG + "Listening…" label | Subtle breathing noise floor (`2 px` bars) | None | *(silent)* |
| `listening_speech` | Solid active dot + live SVG waveform/bars + timer | 16-band real-time FFT spectrum reactive to `vad_prob` | None | *(debounced interim updates off by default; final announced)* |
| `processing` | Determinate/indeterminate sweeping arc icon | Smooth wave-collapse morph | Subtle soft tick (`440 Hz`, 25 ms) | `"Transcribing"` |
| `cleaning` | Spark/wand SVG pulse (only if rewrite enabled) | Shimmer line | None | `"Formatting text"` |
| `committed` | Checkmark SVG + brief `1.2 s` confirmation flash ("Pasted • 18 words") | Collapses cleanly | Gentle confirm chime (`660->880 Hz`, 45 ms) | `"Inserted 18 words"` |
| `cancelled` | Cross SVG + quick fade-out (`150 ms`) | Instant drop | Low muted thud (`240 Hz`, 40 ms) | `"Dictation cancelled"` |
| `error` | Warning triangle SVG + actionable inline button (e.g. "Grant Mic", "Download EN") | Frozen muted red/amber | Distinct double tone | `"Error: <reason>"` (`role="alert"`) |

### 2.4 Real-Time Audio Spectrum Reactivity Pipeline
- **Audio Capture Rate:** `16 kHz` mono `f32` inside Blood/shim.
- **IPC Emission Rate:** `30 Hz` (`33.3 ms` frame interval) — compact payload: `bands: uint8[16]` (log-spaced `80 Hz – 7600 Hz`, normalized `0..255`), `rms: uint8`, `vad: uint8` (`0..255` from Silero VAD).
- **UI Rendering:** HTML5 `<canvas>` (`devicePixelRatio`-scaled) runs a `requestAnimationFrame` spring-damper interpolator (`attack = 0.45`, `release = 0.18`) to render buttery `60 fps` bars (Notch/Pill/Caption) or radial polar waveform (Orb) using `< 1.5%` CPU and zero DOM layout thrashing.
- **Auto-Suspend:** When `state === "idle"`, the `rAF` loop terminates immediately (`0%` GPU/CPU wakeups).
- **Reduced Motion Fallback:** When `prefers-reduced-motion: reduce` or `motion !== "full"`, the `<canvas>` spectrum switches to a calm, stepped 5-segment horizontal VU meter updated at `6 Hz` with zero bounce/glow animations.

### 2.5 Theme, Accent, Density, Motion & RTL Customization
- **Theme Modes:** `system` (tracks OS `prefers-color-scheme`), `light`, `dark` *(default for audio studio focus)*, and `oled` (True Black `#000000` surfaces for OLED displays).
- **Accent Presets (all verified `>= 4.5:1` contrast with paired `--color-on-accent`):**
  1. **Signal Cobalt** (`#3B82F6` dark / `#2563EB` light) *(Default — crisp developer utility)*
  2. **Studio Amber** (`#F97316` dark / `#C2410C` light) *(Warm broadcast audio)*
  3. **Pulse Emerald** (`#10B981` dark / `#047857` light) *(Terminal / calm live status)*
  4. **Crimson Rec** (`#EF4444` dark / `#DC2626` light) *(Classic studio record lamp)*
  5. **Iris Violet** (`#8B5CF6` dark / `#6D28D9` light)
  6. **Custom HSL Picker:** Live lightness clamping ensures foreground/background contrast automatically stays `>= 4.5:1`.
- **Density Modes:** `compact` (`0.85×` spacing, high information density for power users), `comfortable` (`1.0×` default), `spacious` (`1.2×` generous targets and padding).
- **RTL & 75-Language BiDi Architecture:**
  - **UI Direction:** `document.documentElement.dir` dynamically tracks UI locale (`ltr` or `rtl`); 100% of CSS uses logical properties (`margin-inline`, `padding-inline`, `inset-inline-start`, `border-inline-end`, `text-align: start`). Directional icons (back arrows, chevron disclosure, sidebar collapse) mirror via `[dir="rtl"] .icon-directional { transform: scaleX(-1); }`; media controls (play, waveform direction, timelines, record dot) stay physically consistent (universal transport convention).
  - **Transcript BiDi Isolation:** Every transcript segment sets `dir="auto"` and `unicode-bidi: isolate` so an English UI user dictating Persian (`fa`), Arabic (`ar`), Hebrew (`he`), Urdu (`ur`), Pashto (`ps`), or Sindhi (`sd`) sees right-aligned RTL text with proper cursive shaping and zero punctuation scrambling, even when mixing inline code tokens (`<code dir="ltr">tinyasr_init()</code>`).
  - **Script Typography Stack:** Bundled `Inter` (Latin/Cyrillic/Greek/Vietnamese) + `JetBrains Mono` (code/keycaps) + clean local/system script fallbacks (`Vazirmatn` / `SF Arabic` / `Segoe UI` / `Noto Sans Arabic` for Arabic/Persian/Urdu; `Noto Sans Hebrew`; `Hiragino Sans` / `PingFang` / `Microsoft YaHei` / `Noto Sans CJK` for CJK; `Noto Sans Devanagari` for Indic scripts).

---

## 3. Smart & Dynamic Shortcut Engine UX

### 3.1 Trigger Modes (Single-Control Flexibility)
Every dictation hotkey supports five distinct physical ergonomics—so users never have to choose between quick bursts and long-form rambling:

| Trigger Mode | Physical Gesture | Behavior | Best For |
|---|---|---|---|
| **Hybrid Smart** *(Default)* | **Tap** (`< 220 ms`) OR **Hold** (`>= 220 ms`) | Quick tap starts hands-free continuous dictation (tap again to stop). Holding longer than `220 ms` records while held and commits immediately on release. There is no shortest tap: a brush of the key starts too (the `120 ms` limit is only in Hold-to-Talk). | 90% of users — effortless switch between short replies & long paragraphs. |
| **Hold-to-Talk (PTT)** | Press & hold -> speak -> release | Strict walkie-talkie behavior; accidental taps `< 120 ms` are ignored (debounced) to prevent phantom activations. | Fast chat, IDE prompts, noisy rooms. |
| **Tap-to-Toggle** | Press once to start, press again to stop | Hands-free dictation until toggled off or optional auto-silence timeout (`0 = off`, `3–30 s`). | Long emails, accessibility, RSI/ergonomic comfort. |
| **Double-Tap Modifier** | Tap single modifier twice within `320 ms` (e.g., `Right ⌥ × 2`, `Right Ctrl × 2`, `Fn × 2`) | Zero app shortcut collisions! Supports **Double-Tap & Hold** (PTT) or **Double-Tap** (Toggle). | Power users whose chord keys are saturated by IDE/WM shortcuts. |
| **Chord / Sequence / HID** | Multi-key chord (`⌥+Space`, `Ctrl+Shift+Space`), sequential chord (`Ctrl+K, D`), or Mouse 4/5 / USB Foot Pedal | Fires on exact chord release/press or pedal hold. | Accessibility pedals, gaming mice, Vim/Emacs users. |

### 3.2 Interactive Live Key Recorder UX
Located in **Studio -> Shortcuts** (and Step 3 of Onboarding).

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Primary Dictation Trigger                                               │
│                                                                         │
│  ┌────────────────────────────────────┐   Mode: [ Hybrid Smart     ▾ ]  │
│  │  ● Listening for keys... (Esc stop)│   Hold Threshold:  220 ms ──●── │
│  │  Pressed: [ Right ⌥ ]              │   Double-Tap Win:  320 ms ──●── │
│  └────────────────────────────────────┘                                 │
│                                                                         │
│  ✓ Clean on macOS — No OS or common IDE conflicts detected.             │
│  Quick Picks: [ Right ⌥ (Hybrid) ]  [ ⌥ + Space ]  [ Fn × 2 ]  [ M4 ]  │
└─────────────────────────────────────────────────────────────────────────┘
```

#### Recorder Interaction Flow
1. **Click / Enter to Arm:** Field locks into active capture (`shortcut.beginCapture`), temporarily suspending global app hotkeys so pressing a key never accidentally triggers dictation.
2. **Real-Time Keycap Rendering:** Blood streams raw key-down/key-up frames (`shortcut.key_event`) with physical scan codes (layout-independent so AZERTY, Dvorak, Persian, and Russian keyboards bind reliably by physical key + display glyph).
3. **Auto-Gesture Classification:**
   - Single modifier tapped once -> offers **"Use as Hold/Hybrid"** or **"Tap again for Double-Tap"** with a `320 ms` radial countdown ring inside the recorder box.
   - Modifier + Key -> immediately records as Chord.
   - Mouse side button (Mouse 4 / Mouse 5 / Middle) -> captured if clicked inside the recorder target.
4. **Live Conflict Badge (inline, `< 50 ms`):**
   - **Red — Blocked (OS Reserved):** e.g., `⌘+Tab`, `Ctrl+Alt+Del`, `Win+L`. Cannot save; explains why + suggests top clean alternative.
   - **Amber — Conflict Warning:** e.g., `⌘+Space` (macOS Spotlight), `Win+H` (Windows Voice Typing), `Alt+Space` (PowerToys Run / GNOME Window Menu), `Ctrl+Space` (VS Code IntelliSense). Allows explicit **"Bind Anyway"** override OR 1-click **"Use Suggested Alternative"**.
   - **Green — Clean:** Verified clear against OS registry and active app collision table.
5. **Cancel Safe:** Pressing `Esc` alone cancels recording without overwriting the existing binding; `Backspace` clears an optional secondary binding.

### 3.3 Platform-Specific Conflict Matrix & Smart Defaults

| Platform | Default Primary Trigger | Known Reserved / Conflicting Bindings Flagged | Platform-Specific UX Handling |
|---|---|---|---|
| **macOS** | **Right Option (`Right ⌥`)** *(Hybrid)*; Alt: `⌥ + Space` | `⌘+Space` (Spotlight), `⌃+Space` (Input Source), `⌘+Tab`, `⌘+Q`, `⌘+H`, `Fn/Globe` (macOS Dictation / Emoji picker — warns how to disable in System Settings if chosen) | Uses Accessibility / Input Monitoring only when granted; displays explicit visual keycaps (`⌘`, `⌥`, `⌃`, `⇧`, `🌐`). |
| **Windows** | **Right Alt (`Right Alt`)** *(Hybrid)* or `Ctrl + Win` *(Hold)*; Alt: `Alt + Space` | `Win+H` (Windows Voice Typing), `Win+Space` (Input Language), `Win+L` (Lock), `Ctrl+Alt+Del`, `Alt+Tab`, `Alt+Space` (Window menu / PowerToys Run) | Distinguishes `AltGr` (`Ctrl+RightAlt`) on European/RTL layouts so `Right Alt` auto-falls back to `Ctrl + Win` when an `AltGr` layout is active! |
| **Linux (X11)** | **Right Alt** *(Hybrid)* or `Super + Alt + Space` | `Super+Space` (GNOME/KDE layout), `Alt+F2` (Run), `Ctrl+Alt+T` (Terminal), `Alt+Tab`, `Alt+Space` (Window menu) | Direct X11/evdev grab with `AltGr` detection. |
| **Linux (Wayland)** | Portal-bound `Super + Alt + Space` (or compositor-native) | Compositor-reserved global shortcuts | **Wayland Portal First-Class UX:** Detects `$XDG_SESSION_TYPE=wayland`. If `org.freedesktop.portal.GlobalShortcuts` is available, the recorder button shows **"Configure via System Portal"** which opens the native GNOME/KDE/Hyprland shortcut dialog and reflects the bound trigger back in real time. If portal is absent, provides a 1-click CLI command snippet (`tinyasr-ctl trigger`) for Hyprland/Sway/i3 config. |

### 3.4 Complete Per-Action Hotkey Table

| Action ID | Action Label | Default Binding (macOS / Win / Linux) | Scope |
|---|---|---|---|
| `dictate.primary` | **Dictate (Hybrid PTT / Toggle)** | `Right ⌥` / `Right Alt` (or `Ctrl+Win`) / `Super+Alt+Space` | Global |
| `dictate.toggle` | **Hands-Free Dictation Toggle** | `⌥+Shift+D` / `Alt+Shift+D` / `Super+Shift+D` | Global |
| `dictate.command` | **Command / Rewrite Selection** | `⌥+Shift+Space` / `Alt+Shift+Space` / `Super+Shift+Space` | Global |
| `dictate.send` | **Commit & Press Return** | `Return` *(while recording)* or `⌥+Return` | Contextual (Active) |
| `dictate.cancel` | **Cancel & Discard Utterance** | `Esc` *(while recording only)* | Contextual (Active) |
| `profile.switcher` | **Quick Context Profile Switcher** | `⌥+M` / `Alt+M` / `Super+Alt+M` | Global |
| `ui.cycle_preset` | **Live-Switch HUD Preset** | `⌥+Shift+U` / `Alt+Shift+U` / `Super+Shift+U` | Global |
| `history.paste_last` | **Paste Last Transcript** | `⌥+Shift+V` / `Alt+Shift+V` / `Super+Shift+V` | Global |
| `meeting.toggle` | **Start/Stop Meeting Recorder** | `⌥+Shift+R` / `Alt+Shift+R` / `Super+Shift+R` | Global |
| `studio.toggle` | **Show / Hide Studio Workspace** | `⌥+Shift+S` / `Alt+Shift+S` / `Super+Shift+S` | Global |

### 3.5 Smart App-Aware Context Profiles
Blood monitors active foreground application metadata (`app_id`, `process_name`, optional `window_title` regex — strictly local, never logged unless user opts into per-app rules) and swaps the active **Context Profile** automatically before the user even starts speaking.

| Profile | Auto-Match Targets (Examples) | Formatting & Post-Processing Rules | Injection Method | HUD Badge |
|---|---|---|---|---|
| **Code / IDE** | `com.microsoft.VSCode`, `Cursor`, `JetBrains.*`, `Xcode`, `Zed`, `Neovim` | Dictionary code-symbol priority (`camelCase`, `snake_case`), disable auto-period at end of short phrases, preserve backticks/operators, disable smart curly quotes. | Fast Unicode typing or clipboard-safe `⌘V`/`Ctrl+V` | `</> Code` |
| **Terminal / CLI** | `Terminal`, `iTerm2`, `Ghostty`, `Warp`, `WindowsTerminal`, `Alacritty`, `Kitty` | Lowercase command-friendly normalization, ASCII straight quotes only, flag spacing (`--verbose`), no trailing newline unless spoken. | Terminal-safe paste (`⌘V` macOS, `Ctrl+Shift+V` Linux, `Ctrl+V`/bracketed paste Win) | `$_ Term` |
| **Chat / Messaging** | `Slack`, `Discord`, `Telegram`, `Messages`, `WhatsApp`, `Teams` | Strip verbal fillers ("um", "uh", "like"), concise punctuation, natural casing, optional quick-send via `Return` on commit. | Standard clipboard-safe paste (restores prior clipboard after `180 ms`) | `Chat` |
| **Email / Docs** | `Mail`, `Outlook`, `Thunderbird`, `Notion`, `Obsidian`, Browser tabs matching `Gmail\|Outlook\|Google Docs` | Auto-paragraphing via `tinypar`, structured bullet/numbered lists ("bullet one…"), formal punctuation, greeting/sign-off spacing. | Standard clipboard-safe paste | `Mail` / `Docs` |
| **Meetings / Notes** | `Zoom`, `Google Meet`, `Teams Call`, `Slack Huddle` | Auto-prompts or switches to Dual-Source (Mic + System Audio) recording, disables auto-paste into meeting window, writes directly to timestamped Meeting Note with `tinypar`. | Stream to Meeting Session (no focus injection) | `Meet` |
| **Raw / Verbatim** | Manual override or default fallback | Exact `tinyasr` output with zero edits, zero filler removal, zero snippets. | Standard paste | `Raw` |

**Quick Profile Override UX:** Pressing `⌥+M` (or clicking the HUD badge) pops an anchored non-focus-stealing mini-picker (`1–6` number keys or arrow keys + `Enter`) to pin a profile for **This Utterance** or **Until Unpinned**.

---

## 4. Full Studio Workspace Flows

### 4.1 Studio Information Architecture & Navigation
Left rail navigation (`220 px` expanded, `64 px` icon-rail when viewport `< 980 px`), strict `<= 7` primary destinations:
1. **Home / Capture** *(Live Dictation Scratchpad + Meeting Recorder + File Drop)*
2. **History** *(Searchable local archive + audio playback + multi-format export)*
3. **Models** *(30–38 MB `.tzf.gz` 75-language catalog + Silero VAD / `tinylid` / `tinypar`)*
4. **Shortcuts & Modes** *(Smart Shortcut Recorder + App-Aware Context Profiles + Cleanup/Rewrite Rules)*
5. **Dictionary & Snippets** *(Custom vocabulary, replacements, voice templates)*
6. **Appearance** *(Live interactive HUD Preset Switcher + Themes + Accents + Density + Accessibility)*
7. **Settings** *(Audio Devices, Injection/Clipboard behavior, Privacy/Retention, Diagnostics)*

Top status strip (always visible in Studio, `44 px` height): **Active Model Pill** (`EN • 34 MB RAM`), **Active Mic Meter**, **Offline Verified Lock Icon** (`100% Local`), and **Quick Dictate CTA**.

---

### 4.2 Onboarding Flow (`<= 3 Steps`, `< 60 Seconds` to First Dictation)

```mermaid
flowchart LR
    S1["Step 1: Welcome & Permissions\n• 100% Offline badge\n• Live Mic + Input permission checks\n• Zero folder scanning"]
    S2["Step 2: Starter Language Pack\n• Auto-suggested OS locale (~34 MB)\n• Bundles Silero VAD + tinylid + tinypar\n• Single-click download w/ MB/s bar"]
    S3["Step 3: Pick UI & Try Dictation\n• Interactive HUD Preset cards\n• Live Sandbox text box + Shortcut test\n• 'Finish & Minimize to Tray'"]

    S1 --> S2 --> S3
```

- **Step 1 — Permissions Without Creep:**
  - Displays platform-accurate permission cards only for what is strictly needed:
    - **macOS:** Microphone (`AVCaptureDevice`) + Accessibility (for global paste/shortcut) + Input Monitoring (only if double-tap modifier selected). Explicit copy: *"Never requests Desktop, Documents, or Full Disk Access."*
    - **Windows:** Microphone privacy check (if blocked, deep-link to `ms-settings:privacy-microphone`).
    - **Linux:** PipeWire/PulseAudio input check + Wayland GlobalShortcuts portal status (if on Wayland).
  - Each card has a live **Grant / Open System Settings** button and polls status automatically via `permissions.changed`—no app restart nag unless required by macOS TCC.
- **Step 2 — Instant TinyASR Pack Setup:**
  - Pre-selects user's OS language (e.g., English `en`, ~34 MiB `.tzf.gz`) + required tiny companions (`silero_vad.onnx.gz`, `tinylid.bin.gz` ~4 MiB, `tinypar.tpar.gz` ~700 KiB).
  - Optionally lets multilingual users tick 1–2 extra languages right away (e.g., `English + Persian + German`, total still `< 110 MB`—a huge UX differentiator vs 1.5–3 GB Whisper downloads).
  - Includes **"Already have `.tzf` files? Import offline"** link for air-gapped machines.
- **Step 3 — Choose Your UI & Live Test Drive:**
  - Shows visual interactive cards for **Floating Glass Pill**, **Dynamic Notch / Island**, **Kinetic Waveform Orb**, **Bottom Caption Bar**, and **Stealth**. Clicking any card **immediately spawns the real live HUD** so the user sees it on their actual desktop.
  - Below the cards: a focused **Live Sandbox Input** showing the user's OS smart default trigger (e.g., *"Hold `Right ⌥` and say anything…"*) with a live green checkmark celebrating the first successful local transcription.

---

### 4.3 Model Manager (75 TinyASR `.tzf.gz` Packs)
- **Header Summary Bar:** Total disk used (e.g., `74.2 MB across 2 packs`), Active Engine RAM (`~46 MB INT4 quantized`), Storage Path with **"Reveal in Finder/Explorer/Files"** button, and **"Import Local `.tzf`"** button.
- **Core Intelligence Companions (Pinned Top Row — 3 compact cards):**
  1. **Silero VAD** (`silero_vad.onnx.gz`) — Speech/silence & end-of-turn detection (`Installed • Verified`).
  2. **TinyLID** (`tinylid.bin.gz`, ~4 MiB) — 78-language automatic spoken language detection (`Toggle: Auto-Detect Spoken Language`).
  3. **TinyPAR** (`tinypar.tpar.gz`, ~700 KiB) — Automatic paragraph segmentation for long transcripts (`> 300 chars`).
- **75-Language Pack Catalog:**
  - **Controls:** Instant search by English name, native autonym (`فارسی`, `العربية`, `日本語`, `Deutsch`), or ISO code (`fa`, `ar`, `ja`, `de`); filter pills: `All (75)` | `Installed` | `RTL Scripts` | `Auto-ID Pool`.
  - **Each Pack Row:** Native name + English name + ISO badge + Script/RTL pill + Exact download size (`30–38 MiB`) + Action state:
    - *Not Installed:* Primary `Download` button.
    - *Downloading:* Inline progress bar (`18.4 / 34.2 MB • 12.1 MB/s`) + `Pause` + `Cancel` + SHA-256 verification state.
    - *Installed:* `Active / Default` radio, `Pin in RAM` toggle (keeps favorite 2–3 models hot for `< 50 ms` language switching with explicit RAM preview badge), and `Delete` button with undo/confirm.

---

### 4.4 Capture Workspace: Live Dictation, Meeting Recorder & File Drop
Segmented top switch inside **Home / Capture**:

1. **Live Dictation Scratchpad:**
   - Full-width distraction-free canvas with `dir="auto"`, live interim ghost text transitioning smoothly into finalized ink, inline **Profile Selector**, **Language Selector (`Auto via tinylid` or pinned)**, live WPM & word count, and one-click `Copy`, `Clean Up`, `Save to History`, or `Clear`.
2. **Meeting Recorder (Mic + System Audio):**
   - **Audio Source Bar:** Toggle `Microphone` + `System Audio Loopback` (macOS ScreenCaptureKit audio-only / CoreAudio Process Tap, Windows WASAPI Loopback, Linux PipeWire monitor sink) with dual side-by-side RMS level meters so users verify both sides before a call starts.
   - **Live Session View:** Running timestamp (`00:14:32`), scrolling timestamped transcript blocks segmented by `tinypar`, **`[M]` Bookmark Moment** button to drop timestamp markers, optional **`Mic` vs `System` source attribution badges** (`You` vs `Remote`), and an explicit local-recording consent reminder banner (dismissible).
   - **Audio Retention Control:** Toggle `Keep compressed local audio (Opus)` vs `Transcript-only (zero audio stored on disk)` for maximum privacy.
3. **File Drop & Batch Transcription:**
   - Large dashed dropzone accepting drag-and-drop or OS file picker (`.wav`, `.mp3`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.flac`, `.mp4`, `.mov`, `.mkv`, `.webm`).
   - **Batch Queue Table:** Filename, duration, detected/selected language, real-time progress bar with speed telemetry (e.g., `24× real-time • ETA 3s`), and `Cancel`/`Remove`.
   - **Interactive Transcript Viewer:** Synchronized waveform/audio scrubber at bottom; clicking any word/segment seeks playback; inline text editing; 1-click export to `.txt`, `.md`, `.srt`, `.vtt`, `.json`.

---

### 4.5 History, Search & Export
- **Master-Detail Split View:**
  - **Left Pane (`360 px`):** Search input (`⌘F`/`Ctrl+F`), filter chips (`All`, `Dictation`, `Meetings`, `Files`, `Starred`, plus Language & Profile dropdowns), virtualized chronological list grouped by `Today`, `Yesterday`, `This Week`, `Older`. Each row displays timestamp, source icon, profile badge, language code, 2-line preview (`dir="auto"`), and duration/word count.
  - **Right Pane (Detail Inspector):**
    - Editable transcript body with **Compare Raw vs Cleaned** toggle pill.
    - Embedded audio player (if audio retention enabled for item).
    - **Action Bar:** `Copy`, `Re-run Cleanup Mode ▾`, `Export ▾` (`.txt`, `.md`, `.srt`, `.vtt`, `.json`, `.csv` with timestamp & paragraph options), `Star`, `Delete`.
    - **Privacy Controls:** Global auto-purge schedule (`Never`, `7 days`, `30 days`, `90 days`) + one-click `Clear All History` with typed confirmation.

---

### 4.6 Dictionary & Snippets
Two clean tabs inside **Dictionary & Snippets**:
1. **Custom Vocabulary & Replacements:**
   - Quick-add bar: `Spoken / Misheard` -> `Exact Replacement` + Scope (`All Profiles` or specific e.g. `Code / IDE`) + `Case-Sensitive` / `Whole Word` toggles.
   - Example rows pre-populated as gentle guidance (editable/removable): `tiny a s r -> TinyASR`, `kuber net ease -> Kubernetes`, `g r p c -> gRPC`.
   - Bulk `Import JSON / CSV` and `Export` buttons, plus **"Add from History"** context menu action whenever a user fixes a word in History!
2. **Voice Snippets (Text Expanders):**
   - Trigger phrase (e.g., `"insert my email"`, `"daily standup"`, `"code review checklist"`) -> Multi-line template supporting dynamic tokens: `{{date}}`, `{{time}}`, `{{clipboard}}`, `{{app_name}}`, `{{cursor}}` (moves cursor after paste where supported).
   - Live test preview box showing exact expanded output.

---

### 4.7 Cleanup & Rewrite Modes
Two-tier architecture balancing **instant 100% offline reliability** with **optional power-user AI rewriting**:

1. **Tier 1 — Built-In Deterministic Local Cleanup (Always Offline, `< 2 ms`, Zero Extra RAM):**
   - Individual toggles per Context Profile:
     - `Remove Filler Words` (language-aware lists: English `um/uh/er/like`, Persian/Arabic/German/Spanish/French fillers)
     - `Self-Correction Resolution` (detects pivot phrases like *"actually"*, *"I mean"*, *"scratch that"*, *"no, make it..."* and keeps the corrected clause)
     - `Smart Punctuation & Capitalization`
     - `Auto-Paragraphing` (powered by `tinypar.tpar.gz`)
     - `Spoken Formatting Commands` (`"new line"`, `"new paragraph"`, `"bullet point"`, `"open parenthesis"`)
     - `Number & Symbol Normalization` (toggleable for Code vs Prose)
2. **Tier 2 — Optional Local / BYOK Rewrite Engine (Strictly Opt-In, Off by Default):**
   - Clear badge: `Optional Plugin — App works 100% offline without this.`
   - Supports local OpenAI-compatible servers (e.g., `http://127.0.0.1:11434` Ollama, `llama-server`, LM Studio) or user-supplied API endpoint.
   - **Mode Editor:** Name, Icon (SVG picker), System Prompt, Target App Rules, Side-by-Side **Test Playground** (paste sample raw transcript -> click `Run Preview` -> inspect exact diff and latency in ms).

---

## 5. Concrete Design Tokens & CSS Architecture

### 5.1 Design Tokens (`tokens.css` — W3C DTCG-Aligned CSS Custom Properties)

```css
/* ==========================================================================
   TinyASR Desktop — Canonical Design Tokens
   Layers: Primitives -> Semantic Theme -> Density -> Motion -> Accents
   ========================================================================== */

:root {
  /* Typography */
  --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI",
    "Vazirmatn", "SF Arabic", "Noto Sans Arabic", "Noto Sans Hebrew",
    "PingFang SC", "Hiragino Sans", "Microsoft YaHei", "Noto Sans", sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo,
    Consolas, "Liberation Mono", monospace;

  --text-xs: 0.75rem;      /* 12px - badges, keycaps, micro telemetry */
  --text-sm: 0.8125rem;    /* 13px - secondary UI labels */
  --text-base: 0.875rem;   /* 14px - desktop studio body */
  --text-md: 1rem;         /* 16px - transcript editor & captions */
  --text-lg: 1.25rem;      /* 20px - section headings */
  --text-xl: 1.5rem;       /* 24px - page titles */

  --leading-tight: 1.25;
  --leading-normal: 1.5;
  --leading-relaxed: 1.65; /* long-form & RTL transcripts */

  /* Spacing Scale (modulated by --density-scale) */
  --density-scale: 1;
  --space-1: calc(4px * var(--density-scale));
  --space-2: calc(8px * var(--density-scale));
  --space-3: calc(12px * var(--density-scale));
  --space-4: calc(16px * var(--density-scale));
  --space-5: calc(20px * var(--density-scale));
  --space-6: calc(24px * var(--density-scale));
  --space-8: calc(32px * var(--density-scale));

  /* Radii */
  --radius-sm: 6px;
  --radius-md: 10px;
  --radius-lg: 14px;
  --radius-xl: 20px;
  --radius-pill: 9999px;

  /* Icon Sizing (SVG only, 1.75px stroke standard) */
  --icon-xs: 14px;
  --icon-sm: 16px;
  --icon-md: 20px;
  --icon-lg: 24px;
  --icon-stroke: 1.75px;

  /* Z-Index Strata */
  --z-base: 1;
  --z-sticky: 20;
  --z-popover: 40;
  --z-modal: 60;
  --z-toast: 80;
  --z-hud: 100;

  /* Motion Tokens */
  --ease-out-expo: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-spring: cubic-bezier(0.34, 1.4, 0.64, 1);
  --ease-in-fast: cubic-bezier(0.4, 0, 1, 1);
  --dur-instant: 90ms;
  --dur-fast: 150ms;
  --dur-base: 220ms;
  --dur-morph: 320ms;

  /* Default Accent: Signal Cobalt (Dark) */
  --accent-h: 217;
  --accent-s: 91%;
  --accent-l: 60%;
  --color-accent: hsl(var(--accent-h) var(--accent-s) var(--accent-l));
  --color-accent-hover: hsl(var(--accent-h) var(--accent-s) calc(var(--accent-l) - 6%));
  --color-accent-soft: hsl(var(--accent-h) var(--accent-s) var(--accent-l) / 0.16);
  --color-on-accent: #FFFFFF;

  /* Semantic Status (WCAG AA compliant paired inks) */
  --color-recording: #EF4444;
  --color-recording-soft: rgba(239, 68, 68, 0.16);
  --color-success: #10B981;
  --color-success-soft: rgba(16, 185, 129, 0.16);
  --color-warning: #F59E0B;
  --color-warning-soft: rgba(245, 158, 11, 0.16);
  --color-danger: #EF4444;
  --color-danger-soft: rgba(239, 68, 68, 0.16);
}

/* --- Theme: Dark (Default Studio Precision) --- */
:root,
[data-theme="dark"] {
  color-scheme: dark;
  --bg-canvas: #0B0F17;
  --bg-surface: #121826;
  --bg-elevated: #1A2234;
  --bg-subtle: #1E293B;
  --bg-hover: rgba(255, 255, 255, 0.06);

  --ink-primary: #F8FAFC;      /* >15:1 on --bg-canvas */
  --ink-secondary: #94A3B8;    /* >6.5:1 on --bg-surface */
  --ink-muted: #64748B;        /* >=4.5:1 for large/meta; avoid for body */
  --ink-interim: rgba(248, 250, 252, 0.68);

  --border-subtle: rgba(148, 163, 184, 0.16);
  --border-strong: rgba(148, 163, 184, 0.30);
  --ring-focus: #60A5FA;

  /* HUD Glass Surface */
  --hud-bg: rgba(15, 20, 32, 0.84);
  --hud-bg-opaque: #121826; /* Fallback when compositor blur unavailable */
  --hud-border: rgba(255, 255, 255, 0.14);
  --hud-blur: 18px;
  --hud-shadow: 0 12px 32px rgba(0, 0, 0, 0.48), 0 0 0 1px var(--hud-border) inset;
}

/* --- Theme: OLED True Black --- */
[data-theme="oled"] {
  color-scheme: dark;
  --bg-canvas: #000000;
  --bg-surface: #0A0A0D;
  --bg-elevated: #141419;
  --bg-subtle: #1C1C24;
  --bg-hover: rgba(255, 255, 255, 0.08);
  --ink-primary: #FFFFFF;
  --ink-secondary: #A1A1AA;
  --border-subtle: rgba(255, 255, 255, 0.14);
  --border-strong: rgba(255, 255, 255, 0.28);
  --hud-bg: rgba(0, 0, 0, 0.90);
  --hud-bg-opaque: #000000;
  --hud-border: rgba(255, 255, 255, 0.20);
  --hud-shadow: 0 14px 36px rgba(0, 0, 0, 0.72), 0 0 0 1px var(--hud-border) inset;
}

/* --- Theme: Light --- */
[data-theme="light"] {
  color-scheme: light;
  --bg-canvas: #F8FAFC;
  --bg-surface: #FFFFFF;
  --bg-elevated: #FFFFFF;
  --bg-subtle: #F1F5F9;
  --bg-hover: rgba(15, 23, 42, 0.05);

  --ink-primary: #0F172A;      /* >16:1 on --bg-surface */
  --ink-secondary: #475569;    /* >7.2:1 on --bg-surface */
  --ink-muted: #64748B;
  --ink-interim: rgba(15, 23, 42, 0.62);

  --border-subtle: rgba(15, 23, 42, 0.10);
  --border-strong: rgba(15, 23, 42, 0.22);
  --ring-focus: #2563EB;

  --accent-l: 50%;             /* Darkened for >=4.5:1 light-mode contrast */
  --color-recording: #DC2626;
  --color-success: #047857;
  --color-warning: #B45309;

  --hud-bg: rgba(255, 255, 255, 0.86);
  --hud-bg-opaque: #FFFFFF;
  --hud-border: rgba(15, 23, 42, 0.12);
  --hud-blur: 18px;
  --hud-shadow: 0 10px 28px rgba(15, 23, 42, 0.14), 0 0 0 1px var(--hud-border) inset;
}

/* --- Density Overrides --- */
[data-density="compact"]     { --density-scale: 0.85; --text-base: 0.8125rem; }
[data-density="comfortable"] { --density-scale: 1; }
[data-density="spacious"]    { --density-scale: 1.2;  --text-base: 0.9375rem; }

/* --- Accent Presets --- */
[data-accent="cobalt"]  { --accent-h: 217; --accent-s: 91%; }
[data-accent="amber"]   { --accent-h: 25;  --accent-s: 95%; --color-on-accent: #0F172A; }
[data-accent="emerald"] { --accent-h: 160; --accent-s: 84%; --color-on-accent: #06281E; }
[data-accent="crimson"] { --accent-h: 0;   --accent-s: 84%; --color-on-accent: #FFFFFF; }
[data-accent="violet"]  { --accent-h: 258; --accent-s: 90%; --color-on-accent: #FFFFFF; }

/* --- Reduced Motion & High Contrast Safeguards --- */
@media (prefers-reduced-motion: reduce) {
  :root {
    --dur-instant: 0ms;
    --dur-fast: 0ms;
    --dur-base: 0ms;
    --dur-morph: 0ms;
  }
}
[data-motion="reduced"],
[data-motion="none"] {
  --dur-instant: 0ms;
  --dur-fast: 0ms;
  --dur-base: 0ms;
  --dur-morph: 0ms;
}
```

### 5.2 CSS Architecture & Cross-WebView Rules
- **Cascade Layers:** `@layer reset, tokens, base, layouts, components, presets, utilities;` — prevents specificity wars between Studio views and HUD presets.
- **Zero-Bloat Frontend Compatibility:** Styles compile to pure modern CSS supported across **WKWebView (macOS 13+)**, **WebView2 (Windows 10/11)**, and **WebKitGTK 4.1 (Linux)**—avoiding bleeding-edge selectors without fallbacks.
- **Backdrop Blur Fallback:**
  ```css
  .hud-surface {
    background: var(--hud-bg-opaque);
    box-shadow: var(--hud-shadow);
  }
  @supports (backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)) {
    [data-transparency="on"] .hud-surface {
      background: var(--hud-bg);
      -webkit-backdrop-filter: blur(var(--hud-blur)) saturate(160%);
      backdrop-filter: blur(var(--hud-blur)) saturate(160%);
    }
  }
  ```
  *Crucial for Linux X11/Wayland setups without blur compositors or Windows "Transparency Effects: Off" accessibility setting.*
- **Logical-Only Layout Mandate:** Ban `left`, `right`, `margin-left`, `padding-right`, `border-left` in layout CSS; use `inset-inline-start`, `margin-inline`, `padding-inline`, `border-inline-start` so RTL mirroring requires zero duplicated stylesheets.
- **Focus Visibility (WCAG 2.2 AA):**
  ```css
  :focus-visible {
    outline: 2px solid var(--ring-focus);
    outline-offset: 2px;
  }
  .studio-scroll-pane {
    scroll-padding-block: var(--space-8); /* prevents sticky header/footer obscuring focus */
  }
  ```
- **GPU-Only HUD Motion:** Preset entrance/exit/morph animations animate exclusively `transform` and `opacity` (never `width`/`height`/`top`/`left` on layout-critical hot paths); when the HUD window resizes to fit an expanded preset, Blood resizes the native backing frame once cleanly with CSS `clip-path`/transform easing inside.

---

## 6. Blood <-> WebView JSON-RPC 2.0 State & Event Schema

### 6.1 Transport Layer (Engine-Agnostic Bridge)
Both the **HUD WebView** and **Studio WebView** speak identical **JSON-RPC 2.0** messages with Blood, decoupled from the underlying WebView binding:
- **Primary Transport (Native WebView IPC):**
  - WebView -> Blood: `window.__TINYASR_IPC__.postMessage(JSON.stringify(req))` (maps cleanly to WKWebView `WKScriptMessageHandler`, WebView2 `chrome.webview.postMessage`, WebKitGTK `webkit_user_content_manager_register_script_message_handler`).
  - Blood -> WebView: Native `eval`/dispatch invoking `window.__TINYASR_ON_MESSAGE__(jsonPayload)` (with batched `requestAnimationFrame` queueing for high-frequency events).
- **Secondary / Dev Transport (Loopback WebSocket):** `ws://127.0.0.1:<ephemeral_port>/rpc?token=<256-bit-session-nonce>` — enables live browser debugging, automated Playwright UI tests, and clean process isolation if Blood runs as a headless daemon.
- **Effect Isolation in Blood:** Blood treats UI IPC as an explicit boundary effect (request/response commands + push event stream), keeping TinyASR audio/inference state pure and single-sourced in Blood. Both HUD and Studio subscribe to the same Blood state machine; neither WebView owns persistent truth.

### 6.2 Canonical State Snapshot (`AppStateSnapshot`)

Returned by `state.getSnapshot` on WebView boot and updated incrementally via push notifications.

```ts
export type Platform = "macos" | "windows" | "linux_x11" | "linux_wayland";

export type HudPreset =
  | "notch-island"
  | "glass-pill"
  | "kinetic-orb"
  | "caption-bar"
  | "studio-dock"
  | "stealth";

export type DictationPhase =
  | "idle"
  | "arming"
  | "listening_silence"
  | "listening_speech"
  | "processing"
  | "cleaning"
  | "committed"
  | "cancelled"
  | "error";

export type TriggerMode =
  | "hybrid"           // tap = toggle, hold >= thresholdMs = PTT
  | "hold"             // strict push-to-talk
  | "toggle"           // tap-to-toggle
  | "double_tap"       // double-tap modifier (tap or tap+hold)
  | "chord";           // simultaneous or sequential chord / HID button

export interface KeyBinding {
  actionId: string;
  mode: TriggerMode;
  keys: string[];              // Canonical physical keycodes e.g. ["AltRight"] or ["AltLeft", "Space"]
  displayLabel: string;        // OS-formatted label e.g. "Right ⌥" or "Alt + Space"
  holdThresholdMs?: number;    // default 220
  doubleTapWindowMs?: number;  // default 320
  enabled: boolean;
  portalManaged?: boolean;     // true on Wayland xdg-desktop-portal
}

export interface ConflictReport {
  severity: "clean" | "warning" | "blocked";
  conflictWith?: string;       // e.g. "macOS Spotlight (⌘+Space)"
  reason?: string;
  suggestedAlternatives: Array<{
    keys: string[];
    displayLabel: string;
    mode: TriggerMode;
  }>;
}

export interface ContextProfile {
  id: string;                  // "code" | "terminal" | "chat" | "email" | "meetings" | "raw" | custom UUID
  name: string;
  icon: string;                // SVG icon token ID (never emoji)
  badgeLabel: string;          // Short HUD pill e.g. "Code", "Term", "Mail"
  matchApps: string[];         // bundle IDs, exe names, or WM_CLASS regexes
  matchWindowTitle?: string;   // optional regex
  cleanup: {
    removeFillers: boolean;
    selfCorrection: boolean;
    smartPunctuation: boolean;
    autoParagraph: boolean;    // uses tinypar
    spokenCommands: boolean;
    asciiQuotesOnly: boolean;
    noTrailingPeriod: boolean;
  };
  injectionMode: "auto" | "clipboard_paste" | "terminal_paste" | "unicode_type" | "none";
  rewriteModeId?: string | null; // optional Tier-2 rewrite prompt ID
}

export interface ModelPack {
  id: string;                  // ISO code e.g. "en", "fa", "de", "ja"
  nameEn: string;
  nameNative: string;          // e.g. "فارسی", "Deutsch"
  rtl: boolean;
  sizeBytes: number;           // ~30-38 MiB
  ramBytes: number;            // ~46 MiB quantized in memory
  status: "available" | "downloading" | "verifying" | "installed" | "error";
  progress?: number;           // 0.0 .. 1.0
  speedBps?: number;
  pinnedInRam: boolean;
  sha256Verified: boolean;
}

export interface UiPreferences {
  preset: HudPreset;
  theme: "system" | "light" | "dark" | "oled";
  accent: "cobalt" | "amber" | "emerald" | "crimson" | "violet" | "custom";
  customAccentHsl?: { h: number; s: number; l: number };
  density: "compact" | "comfortable" | "spacious";
  motion: "system" | "full" | "reduced" | "none";
  transparency: boolean;
  hudShowLivePreview: boolean;
  hudPositionMode: "auto_edge" | "near_cursor" | "pinned_custom";
  hudCustomCoords?: { x: number; y: number; displayId: string };
  earconsEnabled: boolean;
  earconsVolume: number;       // 0.0 .. 1.0
  uiLocale: string;            // e.g. "en", "fa", "ar", "de"
  uiDirection: "ltr" | "rtl";
}

export interface AppStateSnapshot {
  schemaVersion: "1.0.0";
  platform: Platform;
  onboardingCompleted: boolean;
  permissions: {
    microphone: "granted" | "denied" | "not_determined" | "unsupported";
    accessibility: "granted" | "denied" | "not_required";
    inputMonitoring: "granted" | "denied" | "not_required";
    systemAudio: "granted" | "denied" | "not_determined" | "unsupported";
    waylandGlobalShortcuts: "available" | "unavailable" | "not_applicable";
  };
  ui: UiPreferences;
  dictation: {
    phase: DictationPhase;
    sessionId: string | null;
    elapsedMs: number;
    interimText: string;
    finalText: string;
    detectedLang: string | null;     // from tinylid
    detectedLangRtl: boolean;
    activeLangSetting: "auto" | string;
    activeProfileId: string;
    pinnedProfileId: string | null;
    activeForegroundApp?: { id: string; name: string };
    lastError?: { code: string; message: string; action?: string };
  };
  shortcuts: KeyBinding[];
  profiles: ContextProfile[];
  models: {
    core: {
      sileroVad: "installed" | "missing" | "downloading";
      tinyLid: "installed" | "missing" | "downloading";
      tinyPar: "installed" | "missing" | "downloading";
    };
    packs: ModelPack[];
    totalDiskBytes: number;
    activeRamBytes: number;
  };
  audio: {
    selectedMicId: string;
    micDevices: Array<{ id: string; name: string; isDefault: boolean }>;
    systemAudioSupported: boolean;
    systemAudioEnabled: boolean;
  };
}
```

### 6.3 JSON-RPC 2.0 Commands (WebView -> Blood)

| Method | Params | Result | Notes |
|---|---|---|---|
| `state.getSnapshot` | `{}` | `AppStateSnapshot` | Called once on HUD/Studio boot. |
| `ui.setPreferences` | `Partial<UiPreferences>` | `{ ui: UiPreferences }` | Live-switches HUD preset, theme, accent, density, motion, RTL without dropping audio. |
| `ui.setHudGeometry` | `{ width, height, interactiveRects }` | `{ ok: true }` | Updates OS click-through regions & non-activating overlay frame. |
| `ui.openStudio` | `{ route?: string }` | `{ ok: true }` | Spawns or focuses Studio at deep-linked route (e.g. `/models`, `/shortcuts`). |
| `dictation.start` | `{ source: "mic" \| "meeting", profileId?: string }` | `{ sessionId: string }` | Manual start from Studio or HUD click. |
| `dictation.stop` | `{ commit: boolean, autoSend?: boolean }` | `{ transcriptId?: string }` | Commits or cancels active capture. |
| `dictation.setLanguage` | `{ lang: "auto" \| string }` | `{ ok: true }` | Pins a language or enables `tinylid` auto-detection. |
| `profile.pin` | `{ profileId: string \| null, scope: "utterance" \| "manual" }` | `{ activeProfileId: string }` | Overrides auto-detected Context Profile. |
| `profile.upsert` | `ContextProfile` | `{ profile: ContextProfile }` | Creates/updates Context Profile & cleanup rules. |
| `shortcut.beginCapture` | `{ actionId: string }` | `{ ok: true }` | Suspends global triggers; streams `shortcut.key_event`. |
| `shortcut.endCapture` | `{}` | `{ ok: true }` | Resumes global triggers. |
| `shortcut.validate` | `{ keys: string[], mode: TriggerMode }` | `ConflictReport` | Real-time OS conflict check (macOS/Win/Linux). |
| `shortcut.save` | `KeyBinding` | `{ shortcuts: KeyBinding[] }` | Persists & re-registers native global hook (or Wayland portal request). |
| `shortcut.openWaylandPortal` | `{ actionId: string }` | `{ ok: true }` | Invokes `xdg-desktop-portal` GlobalShortcuts dialog on Wayland. |
| `model.download` | `{ packId: string }` | `{ jobId: string }` | Starts resumable download + SHA-256 verification. |
| `model.cancelDownload` | `{ packId: string }` | `{ ok: true }` | Cancels active download. |
| `model.delete` | `{ packId: string }` | `{ ok: true }` | Removes `.tzf.gz` pack from local storage. |
| `model.setPinned` | `{ packId: string, pinned: boolean }` | `{ activeRamBytes: number }` | Pins/unpins quantized model in RAM. |
| `model.importLocal` | `{ filePath: string }` | `{ pack: ModelPack }` | Validates and imports offline `.tzf` / `.tzf.gz` file. |
| `file.enqueue` | `{ paths: string[], lang: "auto" \| string, profileId?: string }` | `{ jobIds: string[] }` | Adds audio/video files to batch transcription queue. |
| `file.cancel` | `{ jobId: string }` | `{ ok: true }` | Aborts queued/running file job. |
| `history.query` | `{ q?: string, source?: string, lang?: string, profileId?: string, starred?: boolean, limit: number, cursor?: string }` | `{ items: TranscriptSummary[], nextCursor?: string }` | Fast SQLite FTS5 search. |
| `history.get` | `{ id: string }` | `TranscriptDetail` | Full timestamped segments, raw vs cleaned text, audio URI. |
| `history.export` | `{ id: string, format: "txt" \| "md" \| "srt" \| "vtt" \| "json" \| "csv", destPath?: string }` | `{ path: string }` | Exports transcript locally. |
| `dictionary.upsertTerm` | `{ id?, spoken, replacement, scopeProfileId?, caseSensitive, wholeWord }` | `{ id: string }` | Adds/updates custom vocabulary rule. |
| `dictionary.upsertSnippet` | `{ id?, trigger, template, enabled }` | `{ id: string }` | Adds/updates voice snippet expander. |
| `permissions.request` | `{ kind: "microphone" \| "accessibility" \| "inputMonitoring" \| "systemAudio" }` | `{ status: string }` | Triggers OS permission prompt or opens exact OS Settings pane. |

### 6.4 JSON-RPC 2.0 Push Events (Blood -> WebView)

All push notifications omit `id` per JSON-RPC 2.0 spec (`{"jsonrpc":"2.0","method":"...","params":{...}}`).

| Event Method | Cadence | Payload (`params`) | Consumer |
|---|---|---|---|
| `audio.spectrum` | `30 Hz` (only while active) | `{ bands: number[16], rms: number, vad: number, clip: boolean }` (`0..255` ints) | HUD Canvas & Studio Mic Meter |
| `dictation.state` | On transition | `{ phase: DictationPhase, sessionId, elapsedMs, wordCount?, error? }` | HUD + Studio + Tray |
| `dictation.partial` | `5–10 Hz` while speaking | `{ sessionId, interimText, stableText, rtl: boolean }` | HUD Preview + Caption Bar + Studio |
| `dictation.final` | On utterance commit | `{ sessionId, transcriptId, rawText, cleanedText, lang, rtl, wordCount, injected: boolean }` | HUD Confirm + Studio History |
| `dictation.language_detected` | On `tinylid` lock | `{ lang: string, nameNative: string, confidence: number, rtl: boolean }` | HUD Language Pill + Studio |
| `context.active_app_changed` | On OS focus switch | `{ appId: string, appName: string, matchedProfileId: string, effectiveProfileId: string }` | HUD Profile Badge |
| `shortcut.key_event` | Real-time during capture | `{ type: "down" \| "up", keyCode: string, glyph: string, activeKeys: string[], elapsedMs: number }` | Shortcut Recorder UI |
| `shortcut.conflict_report` | After key event | `ConflictReport` | Shortcut Recorder UI |
| `ui.preferences_changed` | On update | `{ ui: UiPreferences }` | Syncs HUD & Studio live |
| `model.download_progress` | `4 Hz` while downloading | `{ packId, status, downloadedBytes, totalBytes, speedBps }` | Model Manager + Onboarding |
| `file.job_progress` | `4 Hz` per active job | `{ jobId, status, progress, rtfSpeed, detectedLang?, transcriptId?, error? }` | File Drop Queue |
| `permissions.changed` | On OS grant/revoke | `AppStateSnapshot["permissions"]` | Onboarding + Settings |

---

## 7. Cross-Platform Ergonomics & QA Acceptance Checklist

### 7.1 Platform Ergonomics Matrix
- **macOS:** Traffic lights integrated into Studio titlebar (`padding-inline-start: 78px` in LTR, respected in RTL); Notch Island aligns cleanly around hardware notch using `NSScreen.auxiliaryTopLeftArea` / `safeAreaInsets.top`; keycaps render `⌘ ⌥ ⌃ ⇧`.
- **Windows:** Native Mica/Acrylic fallback via translucent WebView2 backdrop when Windows Transparency Effects are enabled; clean opaque border fallback when disabled; `AltGr` safeguard on international keyboards; keycaps render `Ctrl Alt Win Shift`.
- **Linux:** Honors `GTK_THEME` / `xdg-desktop-portal` color-scheme preference (`org.freedesktop.appearance.color-scheme`); seamless fallback from blur to crisp `1px`-bordered opaque HUD when compositor lacks backdrop blur; Wayland GlobalShortcuts portal integration with compositor CLI fallback; terminal-aware `Ctrl+Shift+V` injection.

### 7.2 Engineering Verification Checklist
- [ ] **Preset Live-Switch:** Switching among all 6 presets (`notch-island`, `glass-pill`, `kinetic-orb`, `caption-bar`, `studio-dock`, `stealth`) during active speech completes in `< 120 ms` with zero audio dropout or lost interim tokens.
- [ ] **Zero Focus Steal:** Triggering HUD, clicking Cancel/Commit, or opening the Quick Profile Switcher never unfocuses the active cursor in VS Code, Terminal, Slack, or Browser across macOS, Windows, and Linux.
- [ ] **Smart Shortcut Safety:** Hold-to-Talk, Tap-to-Toggle, Hybrid Smart (`220 ms`), Double-Tap Modifier (`320 ms`), Chords, and Mouse 4/5 all record cleanly; `⌘+Space` (macOS), `Win+H` (Windows), and `Super+Space` (Linux) surface accurate inline conflict warnings with 1-click safe alternatives.
- [ ] **Accessibility & Motion:** All interactive controls pass `>= 4.5:1` text contrast and `>= 3:1` icon/border contrast in Light, Dark, and OLED modes; keyboard tab traversal has visible `:focus-visible` rings never obscured by sticky bars; `prefers-reduced-motion: reduce` switches `<canvas>` spectrum to stepped 6Hz meter with `0ms` transitions; zero structural emojis anywhere in UI chrome.
- [ ] **RTL & 75-Language Parity:** Switching UI locale to Persian (`fa`) or Arabic (`ar`) cleanly mirrors Studio layout and HUD logical slots; dictating RTL text inside an LTR app renders right-aligned isolated segments (`dir="auto"`, `unicode-bidi: isolate`) without corrupting inline LTR code identifiers.
- [ ] **Idle Resource Budget:** When `phase === "idle"` and Studio is closed to tray, HUD `rAF` stops completely (`0%` active GPU polling) and total app footprint stays lean.
