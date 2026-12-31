/**
 * Shared Live-Switchable HUD Preset Renderer (All 6 Built-In Presets + Custom UI Builder)
 * Drives BOTH ui/hud.html (frameless overlay) AND Studio's Appearance Live Stage.
 * Renders two-pass open/tail partials, live acoustic energy, and portable Custom HUD overrides.
 */

import { BRAND } from "./brand.js";
import { icon } from "./icons.js";
import { SpectrumRenderer } from "./spectrum.js";
import { store, formatTimer, getActiveProfile, resolveCustomHudAccent, CUSTOM_BASE_TO_PRESET } from "./store.js";
import { rpc, mutate } from "./ipc.js";
import { renderLanguagePanel, wireLanguagePickers, escapeHtml, liveText, setDictationLanguage } from "./asr-controls.js";
import { formatBindingLabel } from "./shortcuts.js";

/** Phases with no live audio: the Style preview shows a sample "listening" HUD for all of them. */
const PREVIEW_SAMPLE_PHASES = new Set(["idle", "committed", "cancelled", "error"]);

export function mountHud(container, { isPreview = false } = {}) {
  let spectrum = null;
  // Structure of the DOM on screen. While it is unchanged, live partials are patched in place.
  let prevHudRenderKey = null;
  let prevTranscript = null;
  // Last overlay geometry the backend was told about; null forces the next sync to send
  let lastGeomKey = null;
  let geomEpoch = null;
  let geomRaf = 0;
  let geomInfo = null;
  let resizeTimer = 0;
  let profileMenuOpen = false;
  const langUi = { langOpen: null, langQuery: "" };
  let orbExpanded = false;
  let notchTrayExpanded = true;
  let prevNotchState = null;
  let prevDrawerOpen = false;
  let clipboardOnly = false;
  let dictationBusy = false;

  const PRESET_MIN_GEOM = {
    "notch-island": [560, 180],
    "glass-pill": [460, 96],
    "kinetic-orb": [120, 120],
    "caption-bar": [740, 148],
    "studio-dock": [496, 224],
  };

  /** Report the HUD's box to the overlay window: at most one measurement per frame, one RPC per real change. */
  function syncGeometry(info) {
    if (info) geomInfo = info;
    if (isPreview || geomRaf || !geomInfo) return;
    geomRaf = requestAnimationFrame(() => {
      geomRaf = 0;
      const el = container.querySelector(".hud-root");
      if (!el) return;
      const { preset, interactive } = geomInfo;
      if (preset === "stealth") return;
      const isNotch = preset === "notch-island";
      const rect = el.getBoundingClientRect();
      if (!isNotch && (rect.width < 40 || rect.height < 20)) return;
      const [minW, minH] = PRESET_MIN_GEOM[preset] || [368, 64];
      const width = isNotch ? 560 : Math.max(minW, Math.ceil(rect.width + 24));
      const height = isNotch ? 180 : Math.max(minH, Math.ceil(rect.height + 24));
      const key = `${width}x${height}|${preset}|${interactive}`;
      if (key === lastGeomKey) return;
      lastGeomKey = key;
      rpc("ui.setHudGeometry", { width, height, preset, interactive }).catch(() => { lastGeomKey = null; });
    });
  }

  /** The backend can also resize the overlay on its own (ui.showHud): once it settles, claim our size again. */
  function onWindowResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (lastGeomKey?.startsWith(`${window.innerWidth}x${window.innerHeight}|`)) return;
      lastGeomKey = null;
      syncGeometry();
    }, 240);
  }

  /** Repaint only what a streaming partial can change. The canvas and every control keep their identity. */
  function patchLive(root, { transcript, transcriptDir, wordCount, eouProb, timerStr, announcement, langCode, langTitle, micConnecting }) {
    const textEl = root.querySelector(".hud-preview-line, .hud-caption-body, .hud-dock-transcript");
    if (textEl) {
      if (textEl.getAttribute("dir") !== transcriptDir) textEl.setAttribute("dir", transcriptDir);
      // Compared as source: innerHTML re-serialises entities, so it would differ on every quote or apostrophe
      if (transcript !== prevTranscript) {
        textEl.innerHTML = transcript;
        prevTranscript = transcript;
        scrollDockToEnd(textEl);
      }
    }
    setText(root.querySelector(".hud-dock-wordcount"), `${wordCount} words`);

    const phaseEl = root.querySelector(".hud-caption-phase");
    if (phaseEl) setText(phaseEl, phaseLabel(root.dataset.phase || "idle", micConnecting));

    if (langCode) {
      root.querySelectorAll(".hud-chip-lang").forEach((el) => {
        setText(el.querySelector("span") || el, langCode);
        const nextTitle = isPreview ? langTitle : `${langTitle} — click to change`;
        if (el.title !== nextTitle) el.title = nextTitle;
      });
      root.querySelectorAll(".hud-orb-lang").forEach((el) => {
        setText(el, langCode);
        if (el.title !== langTitle) el.title = langTitle;
      });
      const trayLang = root.querySelector(".hud-tray-icon-badge > .mono");
      if (trayLang) {
        if (trayLang.title !== langTitle) trayLang.title = langTitle;
        const first = trayLang.firstChild;
        if (first && first.nodeType === 3) {
          const prefix = `${langCode} · `;
          if (first.textContent !== prefix) first.textContent = prefix;
        }
      }
    }

    root.dataset.micConnecting = micConnecting ? "true" : "false";

    const arc = root.querySelector(".hud-eou-arc, .hud-notch-eou-arc");
    if (arc && typeof eouProb === "number") {
      const { state, label, offset } = eouArcState(eouProb);
      arc.dataset.eou = state;
      if (arc.title !== label) {
        arc.title = label;
        arc.setAttribute("aria-label", label);
        arc.querySelector(".eou-arc-fill")?.setAttribute("stroke-dashoffset", String(offset));
      }
    }

    root.querySelectorAll("[data-live-timer]").forEach((el) => setText(el, timerStr));
    if (!isPreview) setText(root.querySelector(":scope > .sr-only"), announcement);
  }

  function render(state) {
    const { ui, dictation, profiles, customHud } = state;
    const isCustom = Boolean(customHud?.enabled);
    const customCfg = customHud?.config;
    const preset = isCustom
      ? (CUSTOM_BASE_TO_PRESET[customCfg?.base] || "glass-pill")
      : (ui.preset || "glass-pill");
    const effectiveTheme = store.resolveEffectiveTheme();
    const profile = getActiveProfile(state);
    const phase = isPreview && PREVIEW_SAMPLE_PHASES.has(dictation.phase) ? "listening_speech" : dictation.phase;
    // The Style preview shows the design, never the real session's error or clipboard notice
    const visibleError = isPreview ? null : dictation.lastError;
    const visibleNotice = isPreview ? null : dictation.clipboardOnlyNotice;
    const langCode = (dictation.detectedLang || "en").toUpperCase();
    const langTitle = typeof dictation.detectedLangConfidence === "number"
      ? `Language: ${langCode} (${Math.round(dictation.detectedLangConfidence * 100)}%)`
      : `Language: ${langCode}`;

    // Two-pass TinyASR streaming display: crisp beam-refined openText + volatile tailText
    const live = liveText(dictation);
    const isSample = isPreview && !live.full && isListeningPhase(phase);
    const openText = isSample ? "Voice dictation ready" : live.body;
    const tailText = isSample ? "listening…" : live.tail;
    const eouProb = typeof dictation.eouProb === "number" ? dictation.eouProb : (isPreview ? 0.88 : null);
    const mods = isCustom
      ? customCfg.modules
      : { preview: ui.hudShowLivePreview, eou: false, profile: true, lang: true, timer: true, actions: true };
    const showPreview = Boolean(mods.preview) && (Boolean(openText) || Boolean(tailText));
    const textDir = dictation.detectedLangRtl ? "rtl" : "auto";
    const timerStr = formatTimer(isPreview && dictation.elapsedMs === 0 ? 4000 : dictation.elapsedMs);
    const wordCount = [openText, tailText].filter(Boolean).join(" ").trim().split(/\s+/).filter(Boolean).length;
    const primaryShortcut = state.shortcuts?.[0];
    const shortcutLabel = primaryShortcut?.keys?.length
      ? formatBindingLabel(primaryShortcut.keys, primaryShortcut.mode || "hybrid", state.platform)
      : "Right ⌥";

    if (!isPreview && document.body?.classList.contains("hud-window")) {
      document.body.setAttribute("data-hud-preset", preset);
    }

    let customStyleAttr = "";
    let customAttrs = "";
    if (isCustom && customCfg) {
      // The island is obsidian in every theme, so its accent always resolves on the dark ramp
      const acc = resolveCustomHudAccent(customCfg.accentHue, effectiveTheme === "light" && preset !== "notch-island");
      customStyleAttr = `--custom-radius:${customCfg.radius}px;--custom-opacity:${customCfg.opacity};--custom-blur:${customCfg.blur}px;--custom-accent-h:${acc.h};--custom-accent-l:${acc.l}%;--custom-accent-ink:${acc.ink};--custom-on-accent:${acc.onAccent};--custom-hover-shift:${acc.hoverShift}`;
      customAttrs = `data-custom="true" data-custom-border="${escapeHtml(customCfg.border)}"`;
    }

    const isNotch = preset === "notch-island";
    const notchState = notchStateFor(phase);
    if (isNotch && notchState === "dormant") {
      profileMenuOpen = false;
      langUi.langOpen = null;
    }
    const langMenuOpen = !isPreview && langUi.langOpen === "hud";
    const popoverOpen = profileMenuOpen || langMenuOpen;
    // The notch window has a fixed height, so an open menu takes the drawer's place
    const notchDrawerOpen = isNotch && !popoverOpen && notchState !== "dormant"
      && (notchState !== "listening" || (showPreview && notchTrayExpanded));
    // One-shot animations play on a real state change only, never on a partial that repaints the same state
    const notchDrawerAnim = notchDrawerOpen && !prevDrawerOpen;
    let notchAnim = "";
    if (isNotch && prevNotchState !== notchState) {
      if (notchState === "listening" && (prevNotchState === null || prevNotchState === "dormant")) notchAnim = "bloom";
      else if (notchState === "committed") notchAnim = "pasted";
      else if (notchState === "dormant" && prevNotchState !== null) notchAnim = "settle";
    }
    prevNotchState = isNotch ? notchState : null;
    prevDrawerOpen = notchDrawerOpen;
    const hasText = Boolean(openText || tailText);
    // Without auto-paste the text only reached the clipboard; remember that even after the notice is dismissed
    const isSecureInputNotice = Boolean(visibleNotice && /secure\s*input/i.test(visibleNotice));
    clipboardOnly = !isPreview && notchState === "committed" && (clipboardOnly || Boolean(visibleNotice));
    const notchCommittedLabel = isSecureInputNotice ? "Secure Input · Copied" : (clipboardOnly ? "Copied" : "Pasted");
    const notchAbsorbsNotice = isNotch && notchState === "committed" && hasText && isSecureInputNotice && notchDrawerOpen;
    const micConnecting = !isPreview && Boolean(dictation.micConnecting);
    const uiDir = ui.uiDirection === "rtl" ? "rtl" : "ltr";
    const transcriptDir = hasText ? textDir : uiDir;
    // A committed transcript is final, so the last partial's end-of-turn value must not add a trailing "…"
    const transcript = hasText
      ? renderTwoPassText(openText, tailText, phase === "committed" ? null : eouProb)
      : `<span class="hud-placeholder ltr-isolate">${placeholderText(phase, micConnecting)}</span>`;
    const announcement = isPreview ? "" : statusAnnouncement(phase, dictation);
    const customWaveform = customCfg?.waveform || "bars";

    // Everything that shapes the DOM. Words, end-of-turn value, elapsed time, active language badge and
    // micConnecting are left out on purpose: patchLive() repaints those so streaming never rebuilds the HUD.
    const hudRenderKey = JSON.stringify([
      preset, phase, isNotch ? notchState : "", effectiveTheme,
      profile.id, profile.name, profile.badgeLabel, profile.icon,
      showPreview, notchDrawerOpen,
      profileMenuOpen, profileMenuOpen ? profiles.map((p) => `${p.id}:${p.name}:${p.icon}`).join("|") : "",
      langUi.langOpen, langMenuOpen ? (dictation.activeLangSetting || "auto") : "", langUi.langQuery,
      langMenuOpen ? state.languageOptions.length : "",
      orbExpanded, isCustom, customStyleAttr, customAttrs, customWaveform, mods,
      Boolean(ui.earconsEnabled), shortcutLabel,
      visibleError ? resolveHudError(visibleError) : "", visibleNotice || "",
      uiDir,
      Boolean(mods.eou && typeof eouProb === "number" && (!isNotch || notchState === "listening")),
      Boolean(isNotch && notchState === "committed" && hasText), clipboardOnly, isSecureInputNotice,
    ]);

    // Starting dictation or switching preset resets the overlay window to a default size on the backend's side,
    // so an unchanged HUD must still report its geometry again after either
    const epoch = JSON.stringify([dictation.sessionId, dictation.phase, ui.preset, state.connectionMode]);
    if (epoch !== geomEpoch) {
      geomEpoch = epoch;
      lastGeomKey = null;
    }
    const geometry = {
      preset,
      interactive: phase !== "idle" || preset === "studio-dock" || isNotch || profileMenuOpen || Boolean(langUi.langOpen) || Boolean(visibleError),
    };

    const existingRoot = container.querySelector(".hud-root");
    if (existingRoot && hudRenderKey === prevHudRenderKey) {
      patchLive(existingRoot, { transcript, transcriptDir, wordCount, eouProb, timerStr, announcement, langCode, langTitle, micConnecting });
      spectrum?.setReducedMotion(store.isReducedMotion());
      if (!isNotch || lastGeomKey === null) syncGeometry(geometry);
      return;
    }
    prevHudRenderKey = hudRenderKey;
    prevTranscript = transcript;

    // A rebuild replaces the canvas: always release the old renderer (RAF loop + observers), but carry its
    // smoothed levels over, so phase changes and slider drags never make the waveform restart from zero.
    const levels = spectrum?.snapshotLevels() || null;
    if (spectrum) {
      spectrum.destroy();
      spectrum = null;
    }

    // Offsetting looping animations by one shared clock keeps them continuous across rebuilds
    const rootVars = [`--hud-clock:-${Math.round(performance.now())}ms`, customStyleAttr].filter(Boolean).join(";");

    container.innerHTML = `
      <div class="hud-root" data-preset="${escapeHtml(preset)}" data-phase="${escapeHtml(phase)}" data-mic-connecting="${micConnecting ? "true" : "false"}" ${isPreview ? `data-preview="true"` : ""} ${customAttrs} style="${rootVars}" role="region" aria-label="${escapeHtml(BRAND.name)} Dictation HUD">
        ${renderPresetMarkup({
          preset, phase, profile, langCode, langTitle, hasText, transcript, transcriptDir, eouProb,
          showPreview, timerStr, isPreview, orbExpanded,
          mods, isCustom, customWaveform,
          earconsEnabled: ui.earconsEnabled, wordCount, shortcutLabel,
          notchState, notchAnim, notchDrawerOpen, notchDrawerAnim, clipboardOnly, notchCommittedLabel,
          micConnecting, lastError: visibleError,
        })}
        ${profileMenuOpen ? renderProfilePopover(profiles, profile.id) : ""}
        ${langMenuOpen ? `<div class="hud-surface hud-lang-popover">${renderLanguagePanel(state, { scope: "hud", query: langUi.langQuery, value: dictation.activeLangSetting || "auto" })}</div>` : ""}
        ${!isNotch && visibleError ? renderHudErrorBanner(visibleError) : ""}
        ${visibleNotice && !notchAbsorbsNotice && !(isNotch && popoverOpen) ? `
          <div class="hud-notice-banner" role="status" aria-live="polite">
            ${icon("clipboard", { size: 14 })}
            <span class="ui-prose">${escapeHtml(visibleNotice)}</span>
            <button type="button" class="hud-action-btn" data-hud-action="dismiss-notice" aria-label="Dismiss clipboard notice">
              ${icon("x", { size: 13 })}
            </button>
          </div>
        ` : ""}
        ${isPreview ? "" : `<span class="sr-only" role="status" aria-live="polite" aria-atomic="true">${escapeHtml(announcement)}</span>`}
      </div>
    `;

    const hudRootEl = container.querySelector(".hud-root");
    const canvas = container.querySelector("canvas[data-spectrum]");
    if (canvas) {
      const mode = canvas.dataset.spectrum || "bars";
      const barCount = Number(canvas.dataset.bars || "14");
      spectrum = new SpectrumRenderer(canvas, {
        mode,
        barCount,
        energyTarget: hudRootEl,
      });
      spectrum.setReducedMotion(store.isReducedMotion());
      spectrum.restoreLevels(levels);
      spectrum.setPhase(phase);
    }
    scrollDockToEnd(container.querySelector(".hud-dock-transcript"));

    wireLanguagePickers(container, langUi, {
      onPick: (_scope, code) => { setDictationLanguage(code); },
      rerender: () => {
        if (langUi.langOpen) profileMenuOpen = false;
        render(store.getState());
      },
    });

    container.querySelector('[data-hud-action="toggle-profiles"]')?.addEventListener("click", () => {
      profileMenuOpen = !profileMenuOpen;
      if (profileMenuOpen) langUi.langOpen = null;
      render(store.getState());
    });

    container.querySelectorAll("[data-hud-profile]").forEach((btn) => {
      btn.addEventListener("click", () => {
        profileMenuOpen = false;
        mutate("profile.pin", { profileId: btn.dataset.hudProfile, scope: "manual" }, {
          optimistic: (s) => { s.dictation.pinnedProfileId = btn.dataset.hudProfile; },
        });
      });
    });

    container.querySelector('[data-hud-action="cancel"]')?.addEventListener("click", () => {
      const ph = store.getState().dictation.phase;
      if (ph === "error") {
        store.update((s) => {
          s.dictation.lastError = null;
          s.dictation.phase = "idle";
        });
      }
      rpc("dictation.stop", { commit: false }).catch(() => {});
    });

    container.querySelector('[data-hud-action="commit"]')?.addEventListener("click", () => {
      if (dictationBusy) return;
      dictationBusy = true;
      const ph = store.getState().dictation.phase;
      const req = (ph === "idle" || ph === "error" || ph === "committed" || ph === "cancelled")
        ? rpc("dictation.start", { source: "mic" })
        : rpc("dictation.stop", { commit: true });
      req.catch(() => {}).finally(() => { dictationBusy = false; });
    });

    container.querySelector('[data-hud-action="orb-toggle"]')?.addEventListener("click", () => {
      orbExpanded = !orbExpanded;
      render(store.getState());
    });

    container.querySelector('[data-hud-action="notch-toggle"]')?.addEventListener("click", () => {
      notchTrayExpanded = !notchTrayExpanded;
      render(store.getState());
    });

    container.querySelector('[data-hud-action="open-studio"]')?.addEventListener("click", () => {
      rpc("ui.openStudio", { route: "/capture" });
    });

    container.querySelector('[data-hud-action="dismiss-notice"]')?.addEventListener("click", () => {
      store.update((s) => { s.dictation.clipboardOnlyNotice = null; });
    });

    container.querySelector('[data-hud-action="dismiss-error"]')?.addEventListener("click", () => {
      store.update((s) => {
        s.dictation.lastError = null;
        if (s.dictation.phase === "error") s.dictation.phase = "idle";
      });
    });

    container.querySelector('[data-hud-action="error-open-models"]')?.addEventListener("click", () => {
      store.update((s) => {
        s.dictation.lastError = null;
        if (s.dictation.phase === "error") s.dictation.phase = "idle";
      });
      rpc("ui.openStudio", { route: "/models" }).catch(() => {});
    });

    container.querySelector('[data-hud-action="error-open-settings"]')?.addEventListener("click", () => {
      store.update((s) => {
        s.dictation.lastError = null;
        if (s.dictation.phase === "error") s.dictation.phase = "idle";
      });
      rpc("ui.openStudio", { route: "/settings" }).catch(() => {});
    });

    syncGeometry(geometry);
  }

  const unsubState = store.subscribe((st) => render(st));
  const unsubSpectrum = store.onSpectrum((frame) => spectrum?.pushFrame(frame));

  function onOutsidePointerDown(ev) {
    if (!profileMenuOpen && !langUi.langOpen) return;
    const t = ev.target;
    if (!(t instanceof Element)) return;
    if (profileMenuOpen && !t.closest('.hud-profile-popover, [data-hud-action="toggle-profiles"]')) {
      profileMenuOpen = false;
      render(store.getState());
      return;
    }
    if (langUi.langOpen && !t.closest(".hud-lang-popover, [data-lang-toggle]")) {
      langUi.langOpen = null;
      langUi.langQuery = "";
      render(store.getState());
    }
  }
  function onEscapeKey(ev) {
    if (ev.key !== "Escape") return;
    if (!profileMenuOpen && !langUi.langOpen) return;
    profileMenuOpen = false;
    langUi.langOpen = null;
    langUi.langQuery = "";
    render(store.getState());
  }
  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  document.addEventListener("keydown", onEscapeKey);

  if (!isPreview) window.addEventListener("resize", onWindowResize);

  let previewTimer = null;
  if (isPreview) {
    let t = 0;
    previewTimer = setInterval(() => {
      if (!PREVIEW_SAMPLE_PHASES.has(store.getState().dictation.phase)) return;
      t += 0.14;
      const bands = Array.from({ length: 16 }, (_, i) =>
        Math.round(45 + 150 * Math.abs(Math.sin(t * 1.9 + i * 0.48)) * (1 - Math.abs(i - 7.5) / 14))
      );
      spectrum?.pushFrame({ bands, rms: 148, vad: 226 });
    }, 55);
  }

  render(store.getState());

  return () => {
    unsubState();
    unsubSpectrum();
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    document.removeEventListener("keydown", onEscapeKey);
    if (previewTimer) clearInterval(previewTimer);
    window.removeEventListener("resize", onWindowResize);
    clearTimeout(resizeTimer);
    cancelAnimationFrame(geomRaf);
    spectrum?.destroy();
  };
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

/** The dock's transcript scrolls; keep its newest words in view. */
function scrollDockToEnd(el) {
  if (el?.classList.contains("hud-dock-transcript")) el.scrollTop = el.scrollHeight;
}

function isListeningPhase(phase) {
  return phase === "listening_speech" || phase === "listening_silence" || phase === "arming";
}

function notchStateFor(phase) {
  if (phase === "error" || phase === "committed") return phase;
  if (phase === "processing" || phase === "cleaning") return "processing";
  return isListeningPhase(phase) ? "listening" : "dormant";
}

function renderTwoPassText(openText, tailText, eouProb) {
  const midSentence = typeof eouProb === "number" && eouProb <= 0.5 && !(tailText || openText).endsWith("…");
  const contCue = midSentence && (openText || tailText) ? "…" : "";
  return `<span class="hud-open-text">${escapeHtml(openText)}</span>${tailText ? ` <span class="hud-tail-text">${escapeHtml(tailText)}${contCue}</span>` : contCue ? `<span class="hud-tail-text">${contCue}</span>` : ""}`;
}

/** Quiet stand-in while there are no words to show. */
function placeholderText(phase, micConnecting = false) {
  if (micConnecting) return "Connecting mic…";
  if (isListeningPhase(phase)) return "Listening…";
  if (phase === "processing" || phase === "cleaning") return "Transcribing…";
  return phase === "committed" ? "No speech" : "Ready";
}

const EOU_RADIUS = 6.5;
const EOU_CIRC = +(2 * Math.PI * EOU_RADIUS).toFixed(2);

/** What the arc shows for one end-of-turn value; shared by the first render and the live patch. */
function eouArcState(eouProb) {
  const pct = Math.max(0, Math.min(100, Math.round(eouProb * 100)));
  return {
    state: eouProb > 0.5 ? "ready" : "mid",
    label: `End-of-turn (${pct}%)`,
    offset: +(EOU_CIRC * (1 - pct / 100)).toFixed(2),
  };
}

function renderEouArc(eouProb, extraClass = "") {
  if (typeof eouProb !== "number") return "";
  const { state, label, offset } = eouArcState(eouProb);
  return `
    <span class="hud-eou-arc${extraClass ? ` ${extraClass}` : ""}" data-eou="${state}" role="img" title="${label}" aria-label="${label}">
      <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true">
        <circle class="eou-arc-track" cx="9" cy="9" r="${EOU_RADIUS}" fill="none" stroke-width="2" />
        <circle class="eou-arc-fill" cx="9" cy="9" r="${EOU_RADIUS}" fill="none" stroke-width="2"
          stroke-dasharray="${EOU_CIRC}" stroke-dashoffset="${offset}" transform="rotate(-90 9 9)" />
      </svg>
    </span>
  `;
}

function renderPresetMarkup({
  preset, phase, profile, langCode, langTitle, hasText, transcript, transcriptDir, eouProb,
  showPreview, timerStr, isPreview, orbExpanded,
  mods, isCustom, customWaveform, earconsEnabled, wordCount, shortcutLabel,
  notchState, notchAnim, notchDrawerOpen, notchDrawerAnim, clipboardOnly, notchCommittedLabel,
  micConnecting, lastError,
}) {
  const wfMode = isCustom ? customWaveform : (preset === "kinetic-orb" ? "orb" : "bars");
  const linearWf = wfMode === "orb" ? "bars" : wfMode;
  const isInactivePhase = phase === "idle" || phase === "error" || phase === "committed" || phase === "cancelled";

  const profileChip = mods.profile ? `
    <button type="button" class="hud-chip" data-hud-action="toggle-profiles" aria-label="Active profile ${escapeHtml(profile.name)}. Click to switch">
      ${icon(profile.icon, { size: 12 })}
      <span>${escapeHtml(profile.badgeLabel)}</span>
    </button>
  ` : "";

  const langChip = mods.lang ? (isPreview
    ? `<span class="hud-chip hud-chip-lang" title="${escapeHtml(langTitle)}"><span>${escapeHtml(langCode)}</span></span>`
    : `<button type="button" class="hud-chip hud-chip-lang" data-lang-toggle="hud" aria-haspopup="listbox" title="${escapeHtml(langTitle)} — click to change"><span>${escapeHtml(langCode)}</span></button>`) : "";

  const eouArc = mods.eou ? renderEouArc(eouProb, preset === "notch-island" ? "hud-notch-eou-arc" : "") : "";
  const timerChip = mods.timer ? `<span class="hud-timer" data-live-timer>${timerStr}</span>` : "";

  // The notch shows errors in its own drawer, so dismiss and retry stay reachable there with Actions turned off
  const controls = mods.actions || (preset === "notch-island" && phase === "error") ? `
    <div class="row" style="gap:4px">
      <button type="button" class="hud-action-btn" data-hud-action="cancel" aria-label="${phase === "error" ? "Dismiss error" : "Cancel dictation"}">
        ${icon("x", { size: 14 })}
      </button>
      <button type="button" class="hud-action-btn commit" data-hud-action="commit" aria-label="${isInactivePhase ? (phase === "error" ? "Retry dictation" : "Start dictation") : "Commit transcript"}">
        ${icon(isInactivePhase ? "mic" : "check", { size: 14 })}
      </button>
    </div>
  ` : "";

  switch (preset) {
    case "notch-island": {
      const err = notchState === "error" ? resolveHudError(lastError) : null;
      return `
        <div class="hud-preset-notch-wrap" data-notch-state="${notchState}" ${notchAnim ? `data-notch-anim="${notchAnim}"` : ""}>
          <div class="hud-notch-assembly">
            <svg class="hud-notch-ear hud-notch-ear-left" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M0 0 L14 0 L14 14 A14 14 0 0 0 0 0 Z" fill="currentColor" />
            </svg>
            <div class="hud-preset-notch hud-custom-target" data-notch-state="${notchState}">
              ${notchState === "dormant" ? `
                <div class="hud-notch-dormant-row">
                  <span class="hud-notch-heartbeat" aria-hidden="true"></span>
                </div>
                <div class="hud-notch-reveal">
                  <div class="hud-notch-reveal-inner">
                    <button type="button" class="hud-notch-quick-pill" data-hud-action="commit" aria-label="Start dictation (${escapeHtml(shortcutLabel)})">
                      ${icon("mic", { size: 11 })}
                      <span class="ltr-isolate">Dictate · ${escapeHtml(shortcutLabel)}</span>
                    </button>
                  </div>
                </div>
              ` : `
                <div class="hud-top-row hud-notch-wings">
                  <div class="hud-notch-wing-left">
                    <span class="hud-dot"></span>
                    ${notchState !== "error" ? `<canvas class="hud-spectrum" data-spectrum="${escapeHtml(linearWf)}" data-bars="14" width="96" height="20"></canvas>` : ""}
                  </div>
                  <div class="hud-notch-camera-bridge" aria-hidden="true">
                    ${isPreview ? `<span class="hud-notch-camera-lens"></span>` : ""}
                  </div>
                  <div class="hud-notch-wing-right">
                    ${profileChip}
                    ${langChip}
                    ${notchState === "listening" ? eouArc : ""}
                    ${notchState !== "error" ? timerChip : ""}
                    ${controls}
                  </div>
                </div>
                <div class="hud-notch-drawer ${notchDrawerOpen ? "is-open" : ""}" ${notchDrawerAnim ? "data-drawer-anim" : ""}>
                  <div class="hud-notch-drawer-inner">
                    <div class="hud-divider"></div>
                    ${notchState === "processing" ? `<div class="hud-notch-scanline" aria-hidden="true"></div>` : ""}
                    <div class="hud-notch-tray">
                      ${err ? `
                        <span class="hud-notch-error-msg ui-prose" role="alert">${escapeHtml(err.message)}</span>
                        ${renderErrorCta(err.action)}
                      ` : `
                        ${notchState === "committed" && hasText ? `<span class="hud-notch-pasted-badge${clipboardOnly ? " is-clipboard" : ""}" title="${escapeHtml(notchCommittedLabel || (clipboardOnly ? "Copied" : "Pasted"))}">${icon("check", { size: 12 })} <span class="truncate">${escapeHtml(notchCommittedLabel || (clipboardOnly ? "Copied" : "Pasted"))}</span></span>` : ""}
                        <div class="hud-preview-line bidi-text" dir="${transcriptDir}">${transcript}</div>
                      `}
                    </div>
                  </div>
                </div>
              `}
            </div>
            <svg class="hud-notch-ear hud-notch-ear-right" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M0 0 L14 0 A14 14 0 0 0 0 14 Z" fill="currentColor" />
            </svg>
          </div>
        </div>
      `;
    }

    case "kinetic-orb":
      return `
        <div class="hud-preset-orb-wrap">
          <button type="button" class="hud-surface hud-preset-orb hud-custom-target" data-hud-action="orb-toggle" aria-expanded="${orbExpanded}" aria-label="Toggle orb controls">
            <canvas class="hud-orb-canvas" data-spectrum="${escapeHtml(isCustom && customWaveform === "minimal-dot" ? "minimal-dot" : "orb")}" width="80" height="80"></canvas>
            <div class="hud-orb-core">${icon(phase === "committed" ? "check" : "mic", { size: 16 })}</div>
            ${mods.lang ? `<span class="hud-orb-lang" title="${escapeHtml(langTitle)}">${escapeHtml(langCode)}</span>` : ""}
          </button>
          <div class="hud-surface hud-orb-drawer hud-custom-target ${(orbExpanded || isPreview || phase === "listening_speech") ? "is-open" : ""}">
            <div class="hud-orb-drawer-row">
              ${profileChip}
              ${eouArc}
              ${timerChip}
              ${controls}
            </div>
            ${showPreview ? `
              <div class="hud-preview-line bidi-text" dir="${transcriptDir}">${transcript}</div>
            ` : ""}
          </div>
        </div>
      `;

    case "caption-bar":
      return `
        <div class="hud-surface hud-preset-caption hud-custom-target">
          <div class="hud-caption-meta">
            <div class="row" style="gap:8px;min-inline-size:0;flex-wrap:wrap">
              <span class="hud-dot"></span>
              <span class="hud-caption-phase">${phaseLabel(phase, micConnecting)}</span>
              ${timerChip}
              ${profileChip}
              ${langChip}
              ${eouArc}
              <canvas class="hud-spectrum" data-spectrum="${escapeHtml(linearWf)}" data-bars="12" width="66" height="18"></canvas>
            </div>
            ${controls}
          </div>
          ${mods.preview ? `
            <div class="hud-caption-body bidi-text" dir="${transcriptDir}">
              ${transcript}
            </div>
          ` : ""}
        </div>
      `;

    case "studio-dock":
      return `
        <div class="hud-surface hud-preset-studio-dock hud-custom-target">
          <div class="row-between" style="gap:8px">
            <div class="row" style="gap:6px;min-inline-size:0">
              <span class="hud-dot"></span>
              ${icon("bloodhush-mark", { size: 16 })}
              <strong class="hud-dock-title ltr-isolate">${escapeHtml(BRAND.name)}</strong>
              ${profileChip}
              ${langChip}
            </div>
            <div class="row" style="gap:4px;flex-shrink:0">
              ${timerChip}
              <button type="button" class="hud-action-btn" data-hud-action="open-studio" aria-label="Open Full Studio">
                ${icon("external-link", { size: 13 })}
              </button>
              ${controls}
            </div>
          </div>
          <div class="hud-dock-wave-frame">
            <canvas class="hud-spectrum" data-spectrum="${escapeHtml(linearWf)}" data-bars="40" width="418" height="22" style="inline-size:100%;block-size:22px"></canvas>
          </div>
          ${mods.preview ? `
            <div class="hud-dock-transcript bidi-text" dir="${transcriptDir}">
              ${transcript}
            </div>
          ` : ""}
          <div class="hud-dock-footer">
            <span class="mono ltr-isolate hud-dock-wordcount">${wordCount} words</span>
            ${eouArc}
          </div>
        </div>
      `;

    case "stealth":
      if (isPreview) {
        return `
          <div class="hud-tray-menubar">
            <span class="ltr-isolate">Menu Bar</span>
            <div class="row" style="gap:8px">
              <span class="hud-tray-icon-badge">
                <span class="hud-dot"></span>
                ${icon("bloodhush-mark", { size: 13 })}
                <span class="mono ltr-isolate" title="${escapeHtml(langTitle)}">${escapeHtml(langCode)} · <span data-live-timer>${timerStr}</span></span>
              </span>
              <span class="hud-tray-sound">
                ${icon("volume", { size: 12 })}
                <span>${earconsEnabled ? "Sound" : "Muted"}</span>
              </span>
            </div>
          </div>
        `;
      }
      return `
        <div class="hud-preset-stealth stealth-hidden">
          ${icon("eye-off", { size: 14 })}
          <span>Menu Bar</span>
          <span class="hud-dot"></span>
        </div>
      `;

    case "glass-pill":
    default:
      return `
        <div class="hud-surface hud-preset-pill hud-custom-target ${showPreview ? "has-preview" : ""}">
          <div class="hud-pill-main">
            <div class="row" style="gap:8px;min-inline-size:0">
              <span class="hud-dot"></span>
              <canvas class="hud-spectrum" data-spectrum="${escapeHtml(linearWf)}" data-bars="14" width="76" height="22"></canvas>
            </div>
            <div class="row" style="gap:6px;flex-shrink:0">
              ${profileChip}
              ${langChip}
              ${eouArc}
              ${timerChip}
              ${controls}
            </div>
          </div>
          ${showPreview ? `
            <div class="hud-pill-divider"></div>
            <div class="hud-preview-line bidi-text" dir="${transcriptDir}">
              ${transcript}
            </div>
          ` : ""}
        </div>
      `;
  }
}

const MODEL_ERROR_CODES = new Set([
  "NO_MODEL_INSTALLED", "SILERO_VAD_MISSING", "SILERO_VAD_DOWNLOADING",
  "LANG_PACK_NOT_INSTALLED", "ASR_SESSION_FAILED", "ASR_MODEL_LOAD_FAILED",
]);

/** Normalise `lastError` (string, object or missing) into its message and the one fix-it action to offer. */
function resolveHudError(err) {
  if (!err) return { message: "Dictation could not start.", action: "open_models" };
  if (typeof err === "string") return { message: err, action: null };
  const code = String(err.code || "");
  const inferred = MODEL_ERROR_CODES.has(code) ? "open_models" : /PERM|MIC/i.test(code) ? "open_settings" : null;
  return { message: err.message || "Dictation could not start.", action: err.action || inferred };
}

function renderErrorCta(action) {
  if (action === "open_models") {
    return `<button type="button" class="hud-error-cta" data-hud-action="error-open-models">${icon("layers", { size: 12 })} Models</button>`;
  }
  if (action === "open_settings") {
    return `<button type="button" class="hud-error-cta" data-hud-action="error-open-settings">${icon("settings", { size: 12 })} Settings</button>`;
  }
  return "";
}

function renderHudErrorBanner(lastError) {
  const { message, action } = resolveHudError(lastError);
  return `
    <div class="hud-error-banner" role="alert" aria-live="assertive">
      ${icon("alert", { size: 14 })}
      <span class="ui-prose">${escapeHtml(message)}</span>
      ${renderErrorCta(action)}
      <button type="button" class="hud-action-btn" data-hud-action="dismiss-error" aria-label="Dismiss dictation error">
        ${icon("x", { size: 13 })}
      </button>
    </div>
  `;
}

function renderProfilePopover(profiles, activeId) {
  return `
    <div class="hud-surface hud-profile-popover" role="listbox" aria-label="Switch Context Profile">
      ${profiles.map((p) => `
        <button type="button" class="hud-profile-option" role="option" aria-selected="${p.id === activeId}" data-hud-profile="${escapeHtml(p.id)}">
          ${icon(p.icon, { size: 13 })}
          <span>${escapeHtml(p.name)}</span>
        </button>
      `).join("")}
    </div>
  `;
}

function phaseLabel(phase, micConnecting = false) {
  if (micConnecting) return "Connecting mic…";
  switch (phase) {
    case "listening_speech":
    case "listening_silence":
    case "arming": return "Listening";
    case "processing": return "Transcribing";
    case "cleaning": return "Formatting";
    case "committed": return "Done";
    case "error": return "Error";
    default: return "Ready";
  }
}

function statusAnnouncement(phase, dictation) {
  if (dictation?.micConnecting) return "Connecting mic…";
  if (phase === "listening_silence" || phase === "arming") return "Listening";
  if (phase === "processing") return "Transcribing";
  if (phase === "committed") return dictation.finalText ? "Transcript committed" : "Done";
  if (phase === "error") return `Error: ${resolveHudError(dictation.lastError).message || "Dictation error"}`;
  return "";
}
