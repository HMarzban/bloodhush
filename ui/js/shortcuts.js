/**
 * Bloodhush — Smart & Dynamic Shortcut Engine UI, Tactile Keycaps, Timing Visualizer & Conflict Detector
 * Supports physical KeyboardEvent.code capture, Hybrid Smart (220ms), Hold-to-Talk,
 * Tap-to-Toggle, Double-Tap Modifier (320ms), Chords, Mouse 4/5, and Interactive Shortcut Test Strip.
 */

import { icon } from "./icons.js";
import { store, desktopHasKey, keyWorks } from "./store.js";
import { escapeHtml } from "./asr-controls.js";

const MODIFIER_CODES = new Set([
  "AltLeft", "AltRight", "ControlLeft", "ControlRight",
  "MetaLeft", "MetaRight", "ShiftLeft", "ShiftRight", "Fn",
]);

/** The names of the actions in Settings. As in core_shortcuts. */
export const SHORTCUT_LABELS = {
  "dictate.primary": "Dictate",
  "dictate.toggle": "Hands-Free",
  "dictate.command": "Rewrite Selection",
  "dictate.send": "Commit & Return",
  "dictate.cancel": "Cancel",
  "profile.switcher": "Switch Profile",
  "ui.cycle_preset": "Switch HUD",
  "history.paste_last": "Paste Last",
  "meeting.toggle": "Meeting",
  "studio.toggle": "Show Window",
  "dictate.flipLanguage": "Flip Language",
};

/** Keys that people need to write. As in core_shortcuts. */
const WRITING_KEY = /^(Key[A-Z]|Digit.*|Numpad.*|Bracket.*|Intl.*|Space|Enter|Tab|Backspace|Delete|Minus|Equal|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash)$/;

/** Alone or with Shift such a key is no shortcut: with Shift + D every capital D would start a dictation. */
const writesText = (keys) => keys.some((k) => WRITING_KEY.test(k)) && !keys.some((k) => MODIFIER_CODES.has(k) && !k.startsWith("Shift"));

/** Two actions listen only while somebody speaks. The app in front gets their key too, so besides these it must write nothing. */
const WHILE_SPEAKING = { "dictate.cancel": ["Escape", "F9"], "dictate.send": ["Enter", "F10"] };
const fitsWhileSpeaking = (actionId, keys) => (keys.length === 1 && keys[0] === WHILE_SPEAKING[actionId][0])
  || (!keys.some((k) => WRITING_KEY.test(k)) && keys.some((k) => !MODIFIER_CODES.has(k)));

/** What each way to use a key is called, in the list and in the field. */
export const SHORTCUT_MODES = { hybrid: "Tap or Hold", hold: "Hold", toggle: "Tap", double_tap: "Double-Tap", chord: "Press" };

/** Holding and tapping twice are ways to speak. Every other action happens once, when its keys go down. */
export const modeOf = (binding) => (binding.actionId === "dictate.primary" ? binding.mode || "hybrid" : "chord");

const sameKeys = (a, b) => a.length === b.length && a.every((k) => b.includes(k));

const PLATFORM_GLYPHS = {
  macos: {
    AltLeft: "Left ⌥", AltRight: "Right ⌥",
    ControlLeft: "⌃", ControlRight: "Right ⌃",
    MetaLeft: "⌘", MetaRight: "Right ⌘",
    ShiftLeft: "⇧", ShiftRight: "Right ⇧",
    Space: "Space", Enter: "Return", Escape: "Esc", Fn: "Fn / Globe",
    Mouse3: "Mouse 4", Mouse4: "Mouse 5", Mouse1: "Middle Click",
  },
  windows: {
    AltLeft: "Left Alt", AltRight: "Right Alt",
    ControlLeft: "Ctrl", ControlRight: "Right Ctrl",
    MetaLeft: "Win", MetaRight: "Right Win",
    ShiftLeft: "Shift", ShiftRight: "Right Shift",
    Space: "Space", Enter: "Enter", Escape: "Esc", Fn: "Fn",
    Mouse3: "Mouse 4", Mouse4: "Mouse 5", Mouse1: "Middle Click",
  },
  linux: {
    AltLeft: "Left Alt", AltRight: "Right Alt",
    ControlLeft: "Ctrl", ControlRight: "Right Ctrl",
    MetaLeft: "Super", MetaRight: "Right Super",
    ShiftLeft: "Shift", ShiftRight: "Right Shift",
    Space: "Space", Enter: "Enter", Escape: "Esc", Fn: "Fn",
    Mouse3: "Mouse 4", Mouse4: "Mouse 5", Mouse1: "Middle Click",
  },
};

export function formatKeyCode(code, platform = "macos") {
  const family = platform.startsWith("linux") ? "linux" : platform;
  const map = PLATFORM_GLYPHS[family] || PLATFORM_GLYPHS.macos;
  if (map[code]) return map[code];
  if (code.startsWith("Key")) return code.slice(3);
  if (code.startsWith("Digit")) return code.slice(5);
  return code;
}

export function formatBindingLabel(keys, mode = "chord", platform = "macos") {
  if (!keys || !keys.length) return "Unbound";
  const formatted = keys.map((k) => formatKeyCode(k, platform)).join(" + ");
  if (mode === "double_tap") return `${formatted} × 2`;
  return formatted;
}

/**
 * Render individual sculpted tactile <kbd> keycaps isolated in LTR reading order.
 */
export function renderKeycaps(keys, mode = "chord", platform = "macos", { activeCodes = null } = {}) {
  if (!Array.isArray(keys) || !keys.length) {
    return `<span class="muted text-xs">Unbound</span>`;
  }
  const caps = keys.map((k) => {
    const pressed = activeCodes?.has(k) ? " is-pressed" : "";
    return `<kbd class="kbd${pressed}" data-key-code="${escapeHtml(k)}"><span class="kbd-legend">${escapeHtml(formatKeyCode(k, platform))}</span></kbd>`;
  }).join(`<span class="kbd-plus" aria-hidden="true">+</span>`);
  const suffix = mode === "double_tap" ? `<span class="badge badge-accent ltr-isolate">× 2</span>` : "";
  return `<span class="kbd-chord" dir="ltr">${caps}${suffix}</span>`;
}

/** The key that starts a dictation, in words, or "" when none does. */
export function startKeyLabel(state) {
  if (desktopHasKey(state)) return state.keyLabel;
  const primary = state.shortcuts?.[0];
  return keyWorks(state) && primary?.keys?.length ? formatBindingLabel(primary.keys, primary.mode, state.platform) : "";
}

/** The same as keycaps. */
export function renderStartKey(state) {
  if (!desktopHasKey(state)) {
    const primary = state.shortcuts?.[0];
    return primary ? renderKeycaps(primary.keys, primary.mode, state.platform) : "";
  }
  const caps = state.keyLabel.split("+").map((k) => k.trim()).filter(Boolean)
    .map((k) => `<kbd class="kbd"><span class="kbd-legend">${escapeHtml(k)}</span></kbd>`);
  return `<span class="kbd-chord" dir="ltr">${caps.join(`<span class="kbd-plus" aria-hidden="true">+</span>`)}</span>`;
}

function normalizeChordSignature(keys) {
  const norm = keys.map((k) => {
    if (k === "AltLeft" || k === "AltRight") return "Alt";
    if (k === "ControlLeft" || k === "ControlRight") return "Ctrl";
    if (k === "MetaLeft" || k === "MetaRight") return "Meta";
    if (k === "ShiftLeft" || k === "ShiftRight") return "Shift";
    return k;
  });
  return [...new Set(norm)].sort().join("+");
}

function safeAlternativesFor(platform) {
  if (platform === "macos") {
    return [
      { keys: ["AltRight"], mode: "hybrid", displayLabel: "Right ⌥ (Hybrid)" },
      { keys: ["AltLeft", "Space"], mode: "chord", displayLabel: "⌥ + Space" },
      { keys: ["AltRight"], mode: "double_tap", displayLabel: "Right ⌥ × 2" },
    ];
  }
  if (platform === "windows") {
    return [
      { keys: ["ControlRight"], mode: "hybrid", displayLabel: "Right Ctrl" },
      { keys: ["ControlLeft", "MetaLeft"], mode: "hold", displayLabel: "Ctrl + Win" },
      { keys: ["ControlRight"], mode: "double_tap", displayLabel: "Right Ctrl × 2" },
    ];
  }
  return [
    { keys: ["ControlRight"], mode: "hybrid", displayLabel: "Right Ctrl" },
    { keys: ["MetaLeft", "AltLeft", "Space"], mode: "chord", displayLabel: "Super + Alt + Space" },
    { keys: ["ControlRight"], mode: "double_tap", displayLabel: "Right Ctrl × 2" },
  ];
}

/** Keys that Windows or a Linux desktop needs itself, by chord: [severity, whose, why]. As in core_shortcuts. */
const KEYS_IN_USE = {
  windows: {
    "KeyL+Meta": ["blocked", "Lock screen (Win + L)", "Windows keeps this key for itself."],
    "Alt+Ctrl+Delete": ["blocked", "Ctrl + Alt + Del", "Windows keeps this key for itself."],
    "Alt+Tab": ["blocked", "Alt + Tab and Alt + F4", "Windows switches and closes windows with them."],
    "Alt+F4": ["blocked", "Alt + Tab and Alt + F4", "Windows switches and closes windows with them."],
    "Ctrl+Escape+Shift": ["blocked", "Task Manager (Ctrl + Shift + Esc)", "Windows keeps this key for itself."],
    "KeyS+Meta+Shift": ["warning", "Screenshot (Win + Shift + S)", "Windows takes a picture of the screen with it."],
    Meta: ["warning", "Start menu (Win)", "This key alone opens the Start menu."],
    "Meta+*": ["warning", "Shortcuts of Windows", "Windows uses the Win key with most other keys: Win + H dictates, Win + Space changes the keyboard."],
  },
  linux: {
    "KeyL+Meta": ["blocked", "Lock screen (Super + L)", "The desktop keeps this key for itself."],
    "Alt+Ctrl+Delete": ["blocked", "Log out (Ctrl + Alt + Del)", "The desktop keeps this key for itself."],
    "Alt+Tab": ["blocked", "Alt + Tab and Alt + F4", "The desktop switches and closes windows with them."],
    "Alt+F4": ["blocked", "Alt + Tab and Alt + F4", "The desktop switches and closes windows with them."],
    "Alt+F2": ["warning", "Run a command (Alt + F2)", "GNOME and KDE use it."],
    "Alt+Ctrl+KeyT": ["warning", "Open a terminal (Ctrl + Alt + T)", "Many desktops use it."],
    "Meta+Shift+Space": ["warning", "Change the keyboard (Super + Shift + Space)", "GNOME uses it."],
    "KeyS+Meta+Shift": ["warning", "Pictures and films of the screen", "KDE uses Super + Shift with S and R."],
    "KeyR+Meta+Shift": ["warning", "Pictures and films of the screen", "KDE uses Super + Shift with S and R."],
    Meta: ["warning", "Overview (Super)", "This key alone opens the overview or the menu."],
    "Meta+*": ["warning", "Shortcuts of the desktop", "Desktops use the Super key with most other keys: Super + Space changes the keyboard."],
  },
};

function keyInUse(keys, sig, platform) {
  const table = KEYS_IN_USE[platform === "windows" ? "windows" : "linux"];
  const parts = sig.split("+");
  const two = parts.length === 2;
  if (table[sig]) return table[sig];
  if (two && parts.includes("Meta") && !parts.some((k) => ["Alt", "Ctrl", "Shift"].includes(k))) return table["Meta+*"];
  if (keys.includes("AltRight")) {
    return ["warning", "Right Alt (AltGr)", "On many keyboard layouts this key types characters such as @ and €."];
  }
  if (sig === "Ctrl+Space") {
    return ["warning", "Ctrl + Space", "Code editors complete words with it, and some input methods switch with it."];
  }
  if (sig === "Alt+Space") return ["warning", "Alt + Space", "It opens the menu of the window, or a launcher."];
  if (two && parts.includes("Ctrl") && parts.some((k) => /^(Key|Digit)/.test(k))) {
    return ["warning", "Shortcuts of your apps", "Most apps use Ctrl with letters, such as Ctrl + C."];
  }
  return null;
}

/**
 * May this action have these keys? Mirrors packages/core_shortcuts, which has the last word when they are saved.
 * `bindings` are those of all actions.
 */
export function checkShortcutConflict(keys, mode = "chord", platform = "macos", { actionId = "", bindings = [] } = {}) {
  const ownerOf = (wanted) => bindings.find((b) => b.enabled !== false && b.actionId !== actionId && sameKeys(b.keys || [], wanted));
  const offered = WHILE_SPEAKING[actionId]?.map((k) => ({ keys: [k], mode: "chord", displayLabel: formatKeyCode(k, platform) }))
    || safeAlternativesFor(platform).filter((a) => !actionId || actionId === "dictate.primary" || a.keys.length > 1);
  const alts = offered.filter((a) => !ownerOf(a.keys));
  if (!keys || !keys.length) {
    return { severity: "clean", reason: "No binding configured.", suggestedAlternatives: alts };
  }
  const blocked = (conflictWith, reason) => ({ severity: "blocked", conflictWith, reason, suggestedAlternatives: alts });
  if (WHILE_SPEAKING[actionId]) {
    if (!fitsWhileSpeaking(actionId, keys)) return blocked("Not for this action", "The app you write in can get this key too. Take a function key, such as F9.");
    const first = bindings.find((b) => b.actionId === "dictate.primary" && b.enabled !== false)?.keys || [];
    if (first.length && first.length < keys.length && first.every((k) => keys.includes(k))) {
      return blocked(SHORTCUT_LABELS["dictate.primary"], "Its key is a part of this one and ends the recording first. Take another key.");
    }
  } else if (writesText(keys)) {
    const add = platform === "macos" ? "⌘, ⌥ or ⌃" : platform === "windows" ? "Ctrl, Alt or Win" : "Ctrl, Alt or Super";
    return blocked("A key for writing", `You need it for your text. Add ${add}, or take a function key.`);
  }
  const owner = ownerOf(keys);
  if (owner) {
    return { severity: "blocked", conflictWith: SHORTCUT_LABELS[owner.actionId] || owner.label || owner.actionId, reason: "This action has the key already. Take another key, or change that action first.", suggestedAlternatives: alts };
  }

  const sig = normalizeChordSignature(keys);
  const single = keys.length === 1 ? keys[0] : null;

  if (platform === "macos") {
    if (sig === "Meta+Tab" || sig === "KeyQ+Meta" || sig === "KeyH+Meta") {
      return { severity: "blocked", conflictWith: `macOS System (${formatBindingLabel(keys, mode, platform)})`, reason: "Reserved by macOS app switching/quit.", suggestedAlternatives: alts };
    }
    if (sig === "Meta+Space") {
      return { severity: "warning", conflictWith: "macOS Spotlight (⌘ + Space)", reason: "Spotlight captures ⌘+Space unless remapped in System Settings.", suggestedAlternatives: alts };
    }
    if (sig === "Ctrl+Space") {
      return { severity: "warning", conflictWith: "macOS Input Source / VS Code IntelliSense", reason: "Conflicts with macOS keyboard switching and editor autocomplete.", suggestedAlternatives: alts };
    }
    if (single === "Fn") {
      return { severity: "warning", conflictWith: "macOS Globe / Dictation", reason: "Disable macOS built-in Dictation on Globe key in Keyboard Settings to avoid overlap.", suggestedAlternatives: alts };
    }
  } else {
    const [severity, conflictWith, reason] = keyInUse(keys, sig, platform) || [];
    if (severity) return { severity, conflictWith, reason, suggestedAlternatives: alts };
  }

  return {
    severity: "clean",
    reason: `No conflict known on ${platformLabel(platform)}.`,
    suggestedAlternatives: [],
  };
}

export function platformLabel(platform) {
  if (platform === "macos") return "macOS";
  if (platform === "windows") return "Windows";
  if (platform === "linux_wayland") return "Linux (Wayland)";
  return "Linux (X11)";
}

/** What the app on X11 calls a key that was written and that it does not name. */
const UNNAMED_KEY = /^Key\d+$/;

/**
 * Mount the interactive Live Smart Shortcut Recorder + Live Hold/Double-Tap Timing Bar + Test Strip.
 * `listenInApp`: the app says which keys go down, not the page. The desktop on X11 keeps Super for itself.
 * `taken`: another program has the saved key as well.
 */
export function mountShortcutRecorder(container, binding, { platform, bindings = [], taken = false, listenInApp = false, onSave, onBeginCapture, onEndCapture }) {
  const holdThresholdMs = binding.holdThresholdMs || 220;
  const doubleTapMs = binding.doubleTapWindowMs || 320;
  const maxTimingMs = Math.max(400, doubleTapMs + 100);

  const speaks = binding.actionId === "dictate.primary"; // the one action with more than one way to use its key
  let recording = false;
  let testing = false;
  let kept = { keys: [...(binding.keys || [])], mode: modeOf(binding) }; // what the action has
  let draftKeys = [...kept.keys];
  let draftMode = kept.mode;
  let away = false; // another app has the keyboard
  let lastModTap = { code: null, ts: 0 };
  let activeDown = new Set();
  let serverConflict = null;
  let refused = null; // what was pressed and cannot be the key, until the next key goes down
  let unsubNative = null;
  let holdStartTs = 0;
  let timingRaf = 0;
  let releaseTimer = 0;

  // Test strip state
  let testStatus = { kind: "idle", label: "Press Test Shortcut, then your key. Nothing is recorded.", elapsedMs: 0 };
  let testDownTs = 0;
  let testLastTapTs = 0;
  let testDownSet = new Set();

  /* While a key is recorded or tested, the app leaves every shortcut alone. So both end when the person goes to another app:
     at once when the window is hidden, after a second without the keyboard, because some desktops take it for a moment for Super */
  let awayTimer = 0;
  const leave = () => { stopRecording(); stopTesting(); };
  // on X11 Super takes the keyboard for as long as it is held, and the app tells of every key: so wait until all are up
  const held = () => listenInApp && activeDown.size + testDownSet.size > 0;
  const onAway = () => { away = true; clearTimeout(awayTimer); awayTimer = setTimeout(() => (held() ? onAway() : leave()), 1000); };
  const onBack = () => { away = false; clearTimeout(awayTimer); };
  const onHidden = () => { if (document.hidden) leave(); };
  function watchAway(on) {
    const act = on ? "addEventListener" : "removeEventListener";
    clearTimeout(awayTimer);
    away = false;
    window[act]("blur", onAway);
    window[act]("focus", onBack);
    document[act]("visibilitychange", onHidden);
  }

  function stopTimingLoop() {
    if (timingRaf) {
      cancelAnimationFrame(timingRaf);
      timingRaf = 0;
    }
  }

  function updateTimingBarDom(elapsedMs, modeHint) {
    const fill = container.querySelector('[data-role="timing-fill"]');
    const readout = container.querySelector('[data-role="timing-readout"]');
    if (!fill || !readout) return;
    const pct = Math.min(100, Math.max(0, (elapsedMs / maxTimingMs) * 100));
    fill.style.inlineSize = `${pct.toFixed(1)}%`;
    readout.textContent = modeHint;
  }

  function startTimingLoop(originTs, labelPrefix) {
    stopTimingLoop();
    const step = () => {
      if (!holdStartTs && !testDownTs) {
        timingRaf = 0;
        return;
      }
      const elapsed = Math.round(performance.now() - originTs);
      const zone = elapsed >= doubleTapMs
        ? "Hold"
        : elapsed >= holdThresholdMs
          ? "Hold"
          : "Tap";
      updateTimingBarDom(elapsed, `${labelPrefix} ${elapsed} ms · ${zone}`);
      if (elapsed < maxTimingMs) {
        timingRaf = requestAnimationFrame(step);
      } else {
        timingRaf = 0;
      }
    };
    timingRaf = requestAnimationFrame(step);
  }

  /** Depress/release caps in place so the spring plays on real key-down and key-up, in both record and test mode. */
  function syncPressedCaps() {
    const down = recording ? activeDown : testing ? testDownSet : null;
    container.querySelectorAll("[data-key-code]").forEach((cap) => {
      cap.classList.toggle("is-pressed", Boolean(down?.has(cap.dataset.keyCode)));
    });
  }

  const verdict = (keys, mode) => checkShortcutConflict(keys, mode, platform, { actionId: binding.actionId, bindings });

  function render() {
    const saved = draftMode === kept.mode && sameKeys(draftKeys, kept.keys);
    const own = verdict(draftKeys, draftMode);
    const conflict = refused || (recording && serverConflict && serverConflict.severity
      ? {
        severity: serverConflict.severity,
        conflictWith: serverConflict.conflictWith,
        reason: serverConflict.reason,
        suggestedAlternatives: serverConflict.suggestedAlternatives || [],
      }
      : taken && saved && own.severity !== "blocked"
        ? { severity: "warning", reason: "Another program has this key too. Both hear it, and its letter may land in your text." }
        : own);
    const alts = verdict([], "chord").suggestedAlternatives;
    const holdPct = Math.round((holdThresholdMs / maxTimingMs) * 100);
    const dtPct = Math.round((doubleTapMs / maxTimingMs) * 100);

    container.innerHTML = `
      <div class="recorder-box ${recording ? "is-recording" : ""}">
        <div class="row-between" style="flex-wrap:wrap">
          <div>
            <div class="ui-prose" style="font-weight:600;font-size:var(--text-sm)">${escapeHtml(binding.label || binding.actionId)}</div>
            <div class="text-xs muted ui-prose">${binding.scope === "active" ? "Only while you speak" : "In any app"}</div>
          </div>
          ${speaks ? `<div class="row">
            <select class="select" data-role="mode-select" aria-label="How to use the key for ${escapeHtml(binding.label || binding.actionId)}" style="inline-size:auto;min-inline-size:172px">
              ${Object.entries(SHORTCUT_MODES).map(([id, label]) => `<option value="${id}" ${draftMode === id ? "selected" : ""}>${label}</option>`).join("")}
            </select>
          </div>` : ""}
        </div>

        <button type="button" class="recorder-capture-btn" data-role="capture-btn" aria-pressed="${recording}">
          <span class="row">
            ${icon("keyboard", { size: 15 })}
            <span class="ui-prose">${recording ? `Press the key… (Esc stops, Backspace removes it)${platform === "macos" ? ". Fn cannot be recorded." : ""}` : "Click here, then press the new key"}</span>
          </span>
          ${renderKeycaps(draftKeys, draftMode, platform)}
        </button>

        ${speaks ? `<div class="timing-bar-wrap" aria-label="How long the key is held">
          <div class="row-between text-xs">
            <span class="muted ltr-isolate">Hold from <strong class="mono">${holdThresholdMs} ms</strong> · Double-Tap within <strong class="mono">${doubleTapMs} ms</strong></span>
            <span class="mono ltr-isolate" data-role="timing-readout" style="color:var(--color-accent-ink)">${recording ? "Waiting for a key…" : draftMode === "hybrid" ? "Tap to start and stop, or hold" : escapeHtml(SHORTCUT_MODES[draftMode] || draftMode)}</span>
          </div>
          <div class="timing-track" aria-hidden="true">
            <div class="timing-fill" data-role="timing-fill"></div>
            <span class="timing-marker" style="inset-inline-start:${holdPct}%" title="From here on it counts as held"></span>
            <span class="timing-marker" style="inset-inline-start:${dtPct}%" title="The second tap comes before this"></span>
          </div>
        </div>` : ""}

        <div class="conflict-box conflict-${conflict.severity}" role="status" aria-live="polite">
          <div class="row" style="align-items:flex-start;min-inline-size:0;flex:1">
            ${icon(conflict.severity === "clean" ? "check" : "alert", { size: 15 })}
            <div class="ui-prose">
              <strong>${conflict.severity === "clean" ? "Clean" : conflict.severity === "blocked" ? refused || !saved ? "Not saved" : "Blocked" : "Conflict Warning"}:</strong>
              ${refused?.tried ? `<span class="ltr-isolate">${escapeHtml(refused.tried)}.</span>` : ""}
              ${conflict.conflictWith ? `<span> ${escapeHtml(conflict.conflictWith)} — </span>` : " "}
              <span>${escapeHtml(conflict.reason || "")}</span>
            </div>
          </div>
          ${conflict.severity !== "clean" && conflict.suggestedAlternatives?.length ? `
            <button type="button" class="btn btn-sm btn-primary" data-role="apply-alt" data-alt-idx="0">
              Apply Safe Alternative: <span class="ltr-isolate">${escapeHtml(conflict.suggestedAlternatives[0].displayLabel)}</span>
            </button>
          ` : ""}
        </div>

        ${alts.length ? `
        <div class="row-between" style="flex-wrap:wrap;gap:8px">
          <div class="row-wrap">
            <span class="text-xs muted ui-prose">Quick picks:</span>
            ${alts.map((a, idx) => `
              <button type="button" class="btn btn-sm btn-ghost ltr-isolate" data-role="quick-pick" data-idx="${idx}">${escapeHtml(a.displayLabel)}</button>
            `).join("")}
          </div>
        </div>
        ` : ""}

        <div class="shortcut-test-strip ${testing ? "is-armed" : ""}" data-role="test-strip">
          <div class="row" style="min-inline-size:0;flex:1">
            ${icon(testStatus.kind === "matched" ? "check" : testing ? "zap" : "play", { size: 14 })}
            <div class="col" style="gap:1px;min-inline-size:0">
              <strong class="text-xs">Test the Key</strong>
              <span class="text-xs muted ui-prose" data-role="test-feedback">${escapeHtml(testStatus.label)}</span>
            </div>
          </div>
          <div class="row">
            ${testStatus.kind === "matched" ? `<span class="badge badge-success ltr-isolate">${testStatus.elapsedMs} ms</span>` : ""}
            <button type="button" class="btn btn-sm ${testing ? "btn-primary" : ""}" data-role="test-toggle" aria-pressed="${testing}">
              ${testing ? "Stop Test" : "Test Shortcut"}
            </button>
          </div>
        </div>
      </div>
    `;

    const captureBtn = container.querySelector('[data-role="capture-btn"]');
    const modeSelect = container.querySelector('[data-role="mode-select"]');

    captureBtn?.addEventListener("click", () => {
      if (testing) stopTesting();
      recording ? stopRecording() : startRecording();
    });

    captureBtn?.addEventListener("mousedown", (ev) => {
      if (!recording) return;
      if (ev.button === 1 || ev.button === 3 || ev.button === 4) {
        ev.preventDefault();
        draftKeys = [`Mouse${ev.button}`];
        draftMode = speaks ? "hold" : "chord";
        commitDraft();
        stopRecording();
      }
    });

    modeSelect?.addEventListener("change", (ev) => {
      refused = null;
      draftMode = ev.target.value;
      commitDraft();
      render();
    });

    container.querySelectorAll('[data-role="quick-pick"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const pick = alts[Number(btn.dataset.idx)];
        if (!pick) return;
        refused = null;
        draftKeys = [...pick.keys];
        draftMode = speaks ? pick.mode : "chord";
        commitDraft();
        render();
      });
    });

    container.querySelector('[data-role="apply-alt"]')?.addEventListener("click", () => {
      const pick = conflict.suggestedAlternatives[0];
      if (!pick) return;
      refused = null;
      draftKeys = [...pick.keys];
      draftMode = speaks ? pick.mode : "chord";
      commitDraft();
      render();
    });

    container.querySelector('[data-role="test-toggle"]')?.addEventListener("click", () => {
      if (recording) stopRecording();
      testing ? stopTesting() : startTesting();
    });

    // Fresh caps start raised; flush layout once so a held key animates down instead of appearing pressed
    if ((recording && activeDown.size) || (testing && testDownSet.size)) {
      void container.offsetWidth;
      syncPressedCaps();
    }
  }

  /** The field shows the key that the action has, not one that was refused. */
  function putBack() {
    draftKeys = [...kept.keys];
    draftMode = kept.mode;
  }

  function commitDraft() {
    const now = verdict(draftKeys, draftMode);
    if (now.severity === "blocked") {
      refused = { ...now, tried: formatBindingLabel(draftKeys, draftMode, platform) };
      putBack();
      return;
    }
    const before = kept;
    kept = { keys: [...draftKeys], mode: draftMode };
    const mine = kept;
    Promise.resolve(onSave?.({
      ...binding,
      keys: [...draftKeys],
      mode: draftMode,
      displayLabel: formatBindingLabel(draftKeys, draftMode, platform),
    })).then((ok) => {
      // The app said no, and why
      if (ok !== false || kept !== mine) return;
      kept = before;
      if (recording) return;
      putBack();
      render();
    });
  }

  let heard = { code: "", at: 0 }; // the last key that came from the app
  function onKeyDown(ev) {
    if (!recording) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.repeat) return;
    if (!listenInApp) {
      processDown(ev.code);
    } else if (ev.code === "Backspace") {
      processDown(ev.code);
      activeDown.delete(ev.code);
    } else if (writesText([ev.code])) {
      // The app does not pass on what is written. Was it pressed with a key that only the app hears?
      const pressedAt = performance.now();
      setTimeout(() => { if (recording && !(heard.code === ev.code && heard.at > pressedAt - 250) && writesText([...activeDown, ev.code])) refuse([...activeDown, ev.code]); }, 60);
    }
  }

  /** It is no key for an action. Recording goes on, with the keys that are saved. */
  function refuse(keys) {
    refused = { ...verdict(keys, "chord"), tried: formatBindingLabel(keys, "chord", platform) };
    putBack();
    lastModTap = { code: null, ts: 0 };
    clearTimeout(releaseTimer);
    render();
  }

  function processDown(code) {
    if (code === "Escape" && activeDown.size === 0) {
      refused = null;
      stopRecording();
      return;
    }
    if (code === "Backspace" && activeDown.size === 0) {
      draftKeys = [];
      commitDraft();
      stopRecording();
      return;
    }
    if (activeDown.has(code)) return;

    clearTimeout(releaseTimer); // a second key after a short tap
    refused = null;
    activeDown.add(code);
    const ordered = sortPhysicalKeys([...activeDown]);
    if (ordered.some((k) => WRITING_KEY.test(k)) && ["A key for writing", "Not for this action"].includes(verdict(ordered, "chord").conflictWith)) {
      refuse(ordered);
      return;
    }
    draftKeys = ordered;
    holdStartTs = performance.now();
    startTimingLoop(holdStartTs, "Holding");

    if (ordered.length === 1 && MODIFIER_CODES.has(ordered[0])) {
      const now = Date.now();
      if (speaks && lastModTap.code === ordered[0] && now - lastModTap.ts <= doubleTapMs + 60) {
        draftMode = "double_tap";
        lastModTap = { code: null, ts: 0 };
        commitDraft();
        stopRecording();
        return;
      }
      draftMode = speaks ? "hybrid" : "chord";
      lastModTap = { code: ordered[0], ts: now };
      render();
    } else if (ordered.some((k) => !MODIFIER_CODES.has(k))) {
      draftMode = "chord";
      commitDraft();
      stopRecording();
    } else {
      render();
    }
  }

  function onKeyUp(ev) {
    if (!recording || listenInApp) return;
    processUp(ev.code);
  }

  function onNativeKey(ev) {
    if (!recording || !ev) return;
    if (ev.type === "conflict_report") {
      serverConflict = ev.report;
      render();
      return;
    }
    if (!ev.keyCode || UNNAMED_KEY.test(ev.keyCode)) return;
    heard = { code: ev.type === "down" ? ev.keyCode : heard.code, at: performance.now() };
    if (ev.type === "down") processDown(ev.keyCode);
    else if (ev.type === "up") processUp(ev.keyCode);
  }

  function processUp(code) {
    activeDown.delete(code);
    syncPressedCaps();
    if (activeDown.size === 0) {
      holdStartTs = 0;
      stopTimingLoop();
    }
    if (refused || activeDown.size || !draftKeys.length || !draftKeys.every((k) => MODIFIER_CODES.has(k))) return;
    // One modifier may be the first half of a double tap. Several are a chord, unless they led to another app: Alt + Super + Tab
    const several = draftKeys.length > 1;
    clearTimeout(releaseTimer);
    releaseTimer = setTimeout(() => {
      if (!recording || activeDown.size || (several && away)) return;
      if (several) draftMode = speaks ? "hybrid" : "chord";
      commitDraft();
      stopRecording();
    }, several || !speaks ? 150 : doubleTapMs + 20);
  }

  function startRecording() {
    recording = true;
    serverConflict = null;
    refused = null;
    activeDown.clear();
    holdStartTs = 0;
    unsubNative = store.onKeyEvent(onNativeKey);
    onBeginCapture?.(binding.actionId);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    watchAway(true);
    render();
  }

  function stopRecording() {
    if (!recording) return;
    recording = false;
    serverConflict = null;
    putBack();
    holdStartTs = 0;
    clearTimeout(releaseTimer);
    stopTimingLoop();
    unsubNative?.();
    unsubNative = null;
    activeDown.clear();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    watchAway(false);
    onEndCapture?.();
    render();
  }

  /* --- Interactive Test Strip --- */
  function onTestKeyDown(ev) {
    if (!testing) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.code === "Escape" && !draftKeys.includes("Escape")) {
      stopTesting();
      return;
    }
    if (!ev.repeat && !listenInApp) testDown(ev.code);
  }

  function testDown(code) {
    testDownSet.add(code);
    syncPressedCaps();
    testDownTs = performance.now();
    startTimingLoop(testDownTs, "Testing");

    const pressed = sortPhysicalKeys([...testDownSet]);
    const target = sortPhysicalKeys(draftKeys);
    const exactMatch = pressed.length === target.length && pressed.every((k, i) => k === target[i]);
    if (exactMatch && draftMode === "chord") {
      testStatus = {
        kind: "matched",
        label: `Matched ${formatBindingLabel(draftKeys, draftMode, platform)}`,
        elapsedMs: 0,
      };
      render();
    } else if (!exactMatch && pressed.length >= target.length) {
      testStatus = {
        kind: "other",
        label: `Pressed ${formatBindingLabel(pressed, "chord", platform)} — expected ${formatBindingLabel(draftKeys, draftMode, platform)}`,
        elapsedMs: 0,
      };
      render();
    }
  }

  function onTestKeyUp(ev) {
    if (!testing) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (!listenInApp) testUp(ev.code);
  }

  function onNativeTestKey(ev) {
    if (!testing || !ev.keyCode || UNNAMED_KEY.test(ev.keyCode) || ev.keyCode === "Escape" && !draftKeys.includes("Escape")) return;
    if (ev.type === "down") testDown(ev.keyCode);
    else if (ev.type === "up") testUp(ev.keyCode);
  }

  function testUp(code) {
    const heldMs = testDownTs ? Math.round(performance.now() - testDownTs) : 0;
    const pressed = sortPhysicalKeys([...testDownSet]);
    testDownSet.delete(code);
    syncPressedCaps();
    if (testDownSet.size === 0) {
      testDownTs = 0;
      stopTimingLoop();
    }
    const target = sortPhysicalKeys(draftKeys);
    const exactMatch = pressed.length === target.length && pressed.every((k, i) => k === target[i]);
    if (!exactMatch) return;

    const now = Date.now();
    if (draftMode === "double_tap") {
      if (testLastTapTs && now - testLastTapTs <= doubleTapMs) {
        testStatus = {
          kind: "matched",
          label: `Matched: two taps, ${now - testLastTapTs} ms apart`,
          elapsedMs: now - testLastTapTs,
        };
        testLastTapTs = 0;
      } else {
        testLastTapTs = now;
        testStatus = {
          kind: "pending",
          label: `One tap. The second must come within ${doubleTapMs} ms`,
          elapsedMs: heldMs,
        };
      }
    } else if (draftMode === "hybrid") {
      const action = heldMs >= holdThresholdMs ? "held, records until you let go" : "tapped, records until the next tap";
      testStatus = {
        kind: "matched",
        label: `Matched: ${action} (${heldMs} ms)`,
        elapsedMs: heldMs,
      };
    } else {
      testStatus = {
        kind: "matched",
        label: `Matched ${formatBindingLabel(draftKeys, draftMode, platform)} (${heldMs} ms)`,
        elapsedMs: heldMs,
      };
    }
    render();
  }

  function startTesting() {
    testing = true;
    refused = null;
    onBeginCapture?.(binding.actionId); // otherwise the key starts a real dictation, and that ends the test
    testDownSet.clear();
    testDownTs = 0;
    testLastTapTs = 0;
    testStatus = {
      kind: "armed",
      label: `Press ${formatBindingLabel(draftKeys, draftMode, platform)} now. Esc ends the test.`,
      elapsedMs: 0,
    };
    if (listenInApp) unsubNative = store.onKeyEvent(onNativeTestKey);
    window.addEventListener("keydown", onTestKeyDown, true);
    window.addEventListener("keyup", onTestKeyUp, true);
    watchAway(true);
    render();
  }

  function stopTesting() {
    if (!testing) return;
    testing = false;
    testDownSet.clear();
    testDownTs = 0;
    stopTimingLoop();
    unsubNative?.();
    unsubNative = null;
    window.removeEventListener("keydown", onTestKeyDown, true);
    window.removeEventListener("keyup", onTestKeyUp, true);
    watchAway(false);
    onEndCapture?.();
    render();
  }

  render();
  return leave;
}

function sortPhysicalKeys(codes) {
  return [...codes].sort((a, b) => {
    const am = MODIFIER_CODES.has(a) ? 0 : 1;
    const bm = MODIFIER_CODES.has(b) ? 0 : 1;
    return am - bm || a.localeCompare(b);
  });
}
