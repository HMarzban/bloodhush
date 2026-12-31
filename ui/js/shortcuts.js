/**
 * Bloodhush — Smart & Dynamic Shortcut Engine UI, Tactile Keycaps, Timing Visualizer & Conflict Detector
 * Supports physical KeyboardEvent.code capture, Hybrid Smart (220ms), Hold-to-Talk,
 * Tap-to-Toggle, Double-Tap Modifier (320ms), Chords, Mouse 4/5, and Interactive Shortcut Test Strip.
 */

import { icon } from "./icons.js";
import { store } from "./store.js";
import { escapeHtml } from "./asr-controls.js";

const MODIFIER_CODES = new Set([
  "AltLeft", "AltRight", "ControlLeft", "ControlRight",
  "MetaLeft", "MetaRight", "ShiftLeft", "ShiftRight", "Fn",
]);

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
    Space: "Space", Enter: "Return", Escape: "Esc", Fn: "Fn",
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
      { keys: ["ControlLeft", "MetaLeft"], mode: "hold", displayLabel: "Ctrl + Win (Hold)" },
      { keys: ["ControlLeft", "ShiftLeft", "Space"], mode: "chord", displayLabel: "Ctrl + Shift + Space" },
      { keys: ["ControlRight"], mode: "double_tap", displayLabel: "Right Ctrl × 2" },
    ];
  }
  return [
    { keys: ["MetaLeft", "AltLeft", "Space"], mode: "chord", displayLabel: "Super + Alt + Space" },
    { keys: ["AltRight"], mode: "hybrid", displayLabel: "Right Alt (Hybrid)" },
    { keys: ["ControlRight"], mode: "double_tap", displayLabel: "Right Ctrl × 2" },
  ];
}

/**
 * Real-time OS conflict check mirroring packages/core_shortcuts rules.
 */
export function checkShortcutConflict(keys, mode = "chord", platform = "macos") {
  const alts = safeAlternativesFor(platform);
  if (!keys || !keys.length) {
    return { severity: "clean", reason: "No binding configured.", suggestedAlternatives: alts };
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
  } else if (platform === "windows") {
    if (sig === "Alt+Ctrl+Delete" || sig === "KeyL+Meta" || sig === "Alt+Tab") {
      return { severity: "blocked", conflictWith: "Windows Reserved Shortcut", reason: "Cannot be intercepted by user-mode hooks on Windows.", suggestedAlternatives: alts };
    }
    if (sig === "KeyH+Meta") {
      return { severity: "warning", conflictWith: "Windows Voice Typing (Win + H)", reason: "Conflicts with built-in Windows dictation overlay.", suggestedAlternatives: alts };
    }
    if (sig === "Meta+Space") {
      return { severity: "warning", conflictWith: "Windows Input Language (Win + Space)", reason: "Switches keyboard layouts on multilingual systems.", suggestedAlternatives: alts };
    }
    if (sig === "Alt+Space") {
      return { severity: "warning", conflictWith: "Window Menu / PowerToys Run", reason: "Opens native window menu or PowerToys Run launcher.", suggestedAlternatives: alts };
    }
    if (single === "AltRight") {
      return { severity: "warning", conflictWith: "AltGr International Layouts", reason: "On European/RTL layouts Right Alt acts as AltGr. Switch to Ctrl+Win if you type accented chars.", suggestedAlternatives: alts };
    }
  } else {
    if (sig === "Alt+F4" || sig === "Alt+Tab") {
      return { severity: "blocked", conflictWith: "Desktop Window Manager", reason: "Reserved by GNOME/KDE/Wayland compositors.", suggestedAlternatives: alts };
    }
    if (sig === "Meta+Space" || sig === "Alt+F2" || sig === "Alt+Ctrl+KeyT" || sig === "Alt+Space") {
      return { severity: "warning", conflictWith: "Linux Desktop / Terminal Shortcut", reason: "Commonly bound by GNOME, KDE Plasma, or window manager launchers.", suggestedAlternatives: alts };
    }
    if (platform === "linux_wayland") {
      return { severity: "clean", reason: "Wayland session: bind via XDG GlobalShortcuts Portal for compositor-managed delivery.", suggestedAlternatives: alts };
    }
  }

  if (sig === "Ctrl+Space") {
    return { severity: "warning", conflictWith: "IDE Autocomplete (Ctrl + Space)", reason: "Commonly used by VS Code, JetBrains, and terminals.", suggestedAlternatives: alts };
  }

  return {
    severity: "clean",
    reason: `Verified clean on ${platformLabel(platform)} — zero OS or common IDE conflicts.`,
    suggestedAlternatives: [],
  };
}

export function platformLabel(platform) {
  if (platform === "macos") return "macOS";
  if (platform === "windows") return "Windows";
  if (platform === "linux_wayland") return "Linux (Wayland)";
  return "Linux (X11)";
}

/**
 * Mount the interactive Live Smart Shortcut Recorder + Live Hold/Double-Tap Timing Bar + Test Strip.
 */
export function mountShortcutRecorder(container, binding, { platform, onSave, onBeginCapture, onEndCapture, onWaylandPortal }) {
  const holdThresholdMs = binding.holdThresholdMs || 220;
  const doubleTapMs = binding.doubleTapWindowMs || 320;
  const maxTimingMs = Math.max(400, doubleTapMs + 100);

  let recording = false;
  let testing = false;
  let draftKeys = [...(binding.keys || [])];
  let draftMode = binding.mode || "hybrid";
  let lastModTap = { code: null, ts: 0 };
  let activeDown = new Set();
  let serverConflict = null;
  let unsubNative = null;
  let holdStartTs = 0;
  let timingRaf = 0;
  let releaseTimer = 0;

  // Test strip state
  let testStatus = { kind: "idle", label: "Arm test strip and press your shortcut to verify trigger timing live.", elapsedMs: 0 };
  let testDownTs = 0;
  let testLastTapTs = 0;
  let testDownSet = new Set();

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
        ? "Hold PTT (>320 ms)"
        : elapsed >= holdThresholdMs
          ? "Hold PTT (>=220 ms)"
          : "Tap window (<220 ms)";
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

  function render() {
    const conflict = recording && serverConflict && serverConflict.severity
      ? {
        severity: serverConflict.severity,
        conflictWith: serverConflict.conflictWith,
        reason: serverConflict.reason,
        suggestedAlternatives: serverConflict.suggestedAlternatives || [],
      }
      : checkShortcutConflict(draftKeys, draftMode, platform);
    const alts = safeAlternativesFor(platform);
    const holdPct = Math.round((holdThresholdMs / maxTimingMs) * 100);
    const dtPct = Math.round((doubleTapMs / maxTimingMs) * 100);

    container.innerHTML = `
      <div class="recorder-box ${recording ? "is-recording" : ""}">
        <div class="row-between" style="flex-wrap:wrap">
          <div>
            <div class="ui-prose" style="font-weight:600;font-size:var(--text-sm)">${escapeHtml(binding.label || binding.actionId)}</div>
            <div class="text-xs muted ui-prose">${binding.scope === "active" ? "Contextual (active during recording only)" : "Global system-wide trigger"}</div>
          </div>
          <div class="row">
            <select class="select" data-role="mode-select" aria-label="Trigger mode for ${escapeHtml(binding.label || binding.actionId)}" style="inline-size:auto;min-inline-size:172px">
              <option value="hybrid" ${draftMode === "hybrid" ? "selected" : ""}>Hybrid (Tap / Hold)</option>
              <option value="hold" ${draftMode === "hold" ? "selected" : ""}>Hold-to-Talk (PTT)</option>
              <option value="toggle" ${draftMode === "toggle" ? "selected" : ""}>Tap-to-Toggle</option>
              <option value="double_tap" ${draftMode === "double_tap" ? "selected" : ""}>Double-Tap Modifier</option>
              <option value="chord" ${draftMode === "chord" ? "selected" : ""}>Key Chord / HID</option>
            </select>
          </div>
        </div>

        <button type="button" class="recorder-capture-btn" data-role="capture-btn" aria-pressed="${recording}">
          <span class="row">
            ${icon("keyboard", { size: 15 })}
            <span class="ui-prose">${recording ? "Listening for keys or mouse 4/5… (Esc cancels, Backspace clears)" : "Click to record physical shortcut"}</span>
          </span>
          ${renderKeycaps(draftKeys, draftMode, platform)}
        </button>

        <div class="timing-bar-wrap" aria-label="Hybrid and Double-Tap timing indicator">
          <div class="row-between text-xs">
            <span class="muted ltr-isolate">Hybrid split <strong class="mono">${holdThresholdMs} ms</strong> · Double-Tap window <strong class="mono">${doubleTapMs} ms</strong></span>
            <span class="mono ltr-isolate" data-role="timing-readout" style="color:var(--color-accent-ink)">${recording ? "Waiting for keydown…" : draftMode === "hybrid" ? "Tap < 220 ms = Toggle · Hold >= 220 ms = PTT" : draftMode === "double_tap" ? "2 taps within 320 ms" : `Mode: ${escapeHtml(draftMode)}`}</span>
          </div>
          <div class="timing-track" aria-hidden="true">
            <div class="timing-fill" data-role="timing-fill"></div>
            <span class="timing-marker" style="inset-inline-start:${holdPct}%" title="220ms Hybrid Hold Threshold"></span>
            <span class="timing-marker" style="inset-inline-start:${dtPct}%" title="320ms Double-Tap Window"></span>
          </div>
        </div>

        <div class="conflict-box conflict-${conflict.severity}" role="status" aria-live="polite">
          <div class="row" style="align-items:flex-start;min-inline-size:0;flex:1">
            ${icon(conflict.severity === "clean" ? "check" : "alert", { size: 15 })}
            <div class="ui-prose">
              <strong>${conflict.severity === "clean" ? "Clean" : conflict.severity === "blocked" ? "Blocked (OS Reserved)" : "Conflict Warning"}:</strong>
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

        <div class="row-between" style="flex-wrap:wrap;gap:8px">
          <div class="row-wrap">
            <span class="text-xs muted ui-prose">Quick picks:</span>
            ${alts.map((a, idx) => `
              <button type="button" class="btn btn-sm btn-ghost ltr-isolate" data-role="quick-pick" data-idx="${idx}">${escapeHtml(a.displayLabel)}</button>
            `).join("")}
          </div>
          ${platform === "linux_wayland" ? `
            <button type="button" class="btn btn-sm" data-role="wayland-portal">
              ${icon("external-link", { size: 13 })} Configure via System Portal
            </button>
          ` : ""}
        </div>

        <div class="shortcut-test-strip ${testing ? "is-armed" : ""}" data-role="test-strip">
          <div class="row" style="min-inline-size:0;flex:1">
            ${icon(testStatus.kind === "matched" ? "check" : testing ? "zap" : "play", { size: 14 })}
            <div class="col" style="gap:1px;min-inline-size:0">
              <strong class="text-xs">Test Your Shortcut</strong>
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
        draftMode = "hold";
        commitDraft();
        stopRecording();
      }
    });

    modeSelect?.addEventListener("change", (ev) => {
      draftMode = ev.target.value;
      commitDraft();
      render();
    });

    container.querySelectorAll('[data-role="quick-pick"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        const pick = alts[Number(btn.dataset.idx)];
        if (!pick) return;
        draftKeys = [...pick.keys];
        draftMode = pick.mode;
        commitDraft();
        render();
      });
    });

    container.querySelector('[data-role="apply-alt"]')?.addEventListener("click", () => {
      const pick = conflict.suggestedAlternatives[0];
      if (!pick) return;
      draftKeys = [...pick.keys];
      draftMode = pick.mode;
      commitDraft();
      render();
    });

    container.querySelector('[data-role="wayland-portal"]')?.addEventListener("click", () => {
      onWaylandPortal?.(binding.actionId);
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

  function commitDraft() {
    const conflict = checkShortcutConflict(draftKeys, draftMode, platform);
    if (conflict.severity === "blocked") return;
    onSave?.({
      ...binding,
      keys: [...draftKeys],
      mode: draftMode,
      displayLabel: formatBindingLabel(draftKeys, draftMode, platform),
    });
  }

  function onKeyDown(ev) {
    if (!recording) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.repeat) return;
    processDown(ev.code);
  }

  function processDown(code) {
    if (code === "Escape" && activeDown.size === 0) {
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

    activeDown.add(code);
    const ordered = sortPhysicalKeys([...activeDown]);
    draftKeys = ordered;
    holdStartTs = performance.now();
    startTimingLoop(holdStartTs, "Holding");

    if (ordered.length === 1 && MODIFIER_CODES.has(ordered[0])) {
      const now = Date.now();
      if (lastModTap.code === ordered[0] && now - lastModTap.ts <= doubleTapMs + 60) {
        draftMode = "double_tap";
        lastModTap = { code: null, ts: 0 };
        commitDraft();
        stopRecording();
        return;
      }
      draftMode = "hybrid";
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
    if (!recording) return;
    processUp(ev.code);
  }

  function onNativeKey(ev) {
    if (!recording || !ev) return;
    if (ev.type === "conflict_report") {
      serverConflict = ev.report;
      render();
      return;
    }
    if (!ev.keyCode) return;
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
    if (activeDown.size === 0 && draftKeys.length === 1 && MODIFIER_CODES.has(draftKeys[0])) {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(() => {
        if (recording && activeDown.size === 0 && draftKeys.length === 1) {
          commitDraft();
          stopRecording();
        }
      }, doubleTapMs + 20);
    }
  }

  function startRecording() {
    recording = true;
    serverConflict = null;
    activeDown.clear();
    holdStartTs = 0;
    unsubNative = store.onKeyEvent(onNativeKey);
    onBeginCapture?.(binding.actionId);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    render();
  }

  function stopRecording() {
    if (!recording) return;
    recording = false;
    serverConflict = null;
    holdStartTs = 0;
    clearTimeout(releaseTimer);
    stopTimingLoop();
    unsubNative?.();
    unsubNative = null;
    activeDown.clear();
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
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
    if (ev.repeat) return;
    testDownSet.add(ev.code);
    syncPressedCaps();
    testDownTs = performance.now();
    startTimingLoop(testDownTs, "Testing");

    const pressed = sortPhysicalKeys([...testDownSet]);
    const target = sortPhysicalKeys(draftKeys);
    const exactMatch = pressed.length === target.length && pressed.every((k, i) => k === target[i]);
    if (exactMatch && draftMode === "chord") {
      testStatus = {
        kind: "matched",
        label: `Matched ${formatBindingLabel(draftKeys, draftMode, platform)} (Chord trigger fired)`,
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
    const heldMs = testDownTs ? Math.round(performance.now() - testDownTs) : 0;
    const pressed = sortPhysicalKeys([...testDownSet]);
    testDownSet.delete(ev.code);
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
          label: `Matched Double-Tap (${now - testLastTapTs} ms gap <= ${doubleTapMs} ms)`,
          elapsedMs: now - testLastTapTs,
        };
        testLastTapTs = 0;
      } else {
        testLastTapTs = now;
        testStatus = {
          kind: "pending",
          label: `First tap detected — tap again within ${doubleTapMs} ms`,
          elapsedMs: heldMs,
        };
      }
    } else if (draftMode === "hybrid") {
      const action = heldMs >= holdThresholdMs ? "Hold-to-Talk (PTT)" : "Tap-to-Toggle";
      testStatus = {
        kind: "matched",
        label: `Matched Hybrid -> ${action} (${heldMs} ms vs ${holdThresholdMs} ms split)`,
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
    testDownSet.clear();
    testDownTs = 0;
    testLastTapTs = 0;
    testStatus = {
      kind: "armed",
      label: `Press ${formatBindingLabel(draftKeys, draftMode, platform)} now to test timing (Esc stops test).`,
      elapsedMs: 0,
    };
    window.addEventListener("keydown", onTestKeyDown, true);
    window.addEventListener("keyup", onTestKeyUp, true);
    render();
  }

  function stopTesting() {
    if (!testing) return;
    testing = false;
    testDownSet.clear();
    testDownTs = 0;
    stopTimingLoop();
    window.removeEventListener("keydown", onTestKeyDown, true);
    window.removeEventListener("keyup", onTestKeyUp, true);
    render();
  }

  render();
  return () => {
    stopRecording();
    stopTesting();
  };
}

function sortPhysicalKeys(codes) {
  return [...codes].sort((a, b) => {
    const am = MODIFIER_CODES.has(a) ? 0 : 1;
    const bm = MODIFIER_CODES.has(b) ? 0 : 1;
    return am - bm || a.localeCompare(b);
  });
}
