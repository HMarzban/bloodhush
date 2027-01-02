/**
 * Shared Live-Switchable HUD Preset Renderer (All 6 Built-In Presets + Custom UI Builder)
 * Drives BOTH ui/hud.html (frameless overlay) AND Studio's Appearance Live Stage.
 * Renders two-pass open/tail partials, live acoustic energy, and portable Custom HUD overrides.
 */

import { BRAND } from "./brand.js";
import { icon } from "./icons.js";
import { SpectrumRenderer } from "./spectrum.js";
import { store, formatTimer, getActiveProfile, profileLabel, resolveCustomHudAccent, CUSTOM_BASE_TO_PRESET, trayName, holdWhilePressed, desktopHasKey } from "./store.js";
import { rpc, mutate, dismissClipboardNotice, isNotSaved, OFFLINE_MESSAGE } from "./ipc.js";
import { renderLanguagePanel, wireLanguagePickers, escapeHtml, liveParts, liveText, setDictationLanguage, shownLangs } from "./asr-controls.js";
import { langMark, langNames, languageNews, missingLang, nameOfLang, oneLine, partsHtml } from "./language-parts.js";
import { startKeyLabel } from "./shortcuts.js";

/** Phases with no live audio: the Style preview shows a sample "listening" HUD for all of them. */
/** The sample shows how the display moves, then it stands still: a page that is left open costs nothing. */
const SAMPLE_MOVES_MS = 4000;
const PREVIEW_SAMPLE_PHASES = new Set(["idle", "committed", "cancelled", "error"]);

export function mountHud(container, { isPreview = false } = {}) {
  let spectrum = null;
  // Structure of the DOM on screen. While it is unchanged, live partials are patched in place.
  let prevHudRenderKey = null;
  let prevTranscript = null;
  let widest = { sessionId: null, px: 0 };
  // Last overlay geometry the backend was told about; null forces the next sync to send
  let lastGeomKey = null;
  let geomEpoch = null;
  let geomRaf = 0;
  let geomInfo = null;
  let resizeTimer = 0;
  let windowSize = "";
  // The notch at rest: since when nothing but the closed shape is seen, and whether the pointer is on it
  let restingSince = 0;
  let restTimer = 0;
  let notchHover = false;
  let profileMenuOpen = false;
  const langUi = { langOpen: null, langQuery: "" };
  let orbExpanded = false;
  let notchTrayExpanded = true;
  let prevNotchState = null;
  let toldMenuOpen = false;
  let wasListening = false;
  let menuTimer = 0;
  let notchDoneAt = 0;
  let notchFoldTimer = 0;
  let foldedTimer = 0;
  let prevDrawerOpen = false;
  let clipboardOnly = false;
  let notCopied = false;
  let notSaved = false;
  let dictationBusy = false;
  let noticeTimer = 0;
  let lastAutoDismissNotice = null;

  const PRESET_MIN_GEOM = {
    "notch-island": [560, 180],
    "glass-pill": [460, 96],
    "kinetic-orb": [120, 120],
    "caption-bar": [740, 148],
    "studio-dock": [496, 224],
  };
  /* A window that gets another size shows its old picture at the new place until the page has drawn again: the display jumps
     for a frame. On the Mac clicks beside the display go through, so there the window has room for the longest text from the
     beginning. Elsewhere it has to be as small as the display, which takes its whole size with the first words (hud.css). */
  const MAC_MIN_GEOM = { ...PRESET_MIN_GEOM, "glass-pill": [560, 108], "kinetic-orb": [464, 120], "studio-dock": [496, 256] };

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
      const natW = Math.max(Math.ceil(rect.width), Math.ceil(el.scrollWidth));
      const natH = Math.max(Math.ceil(rect.height), Math.ceil(el.scrollHeight));
      if (!isNotch && (natW < 40 || natH < 20)) return;
      const [minW, minH] = (store.getState().platform === "macos" ? MAC_MIN_GEOM : PRESET_MIN_GEOM)[preset] || [368, 64];
      let width = isNotch ? 560 : Math.min(1000, Math.max(minW, natW + 24));
      let height = isNotch ? 180 : Math.min(560, Math.max(minH, natH + 24));
      // The window takes every click in its frame. A resting notch is always there, so its window is no larger than its shape
      const shape = isNotch && geomInfo.resting && !notchHover && el.querySelector(".hud-notch-assembly");
      clearTimeout(restTimer);
      if (shape) {
        restingSince ||= performance.now();
        const left = restingSince + 600 - performance.now(); // it is still folding
        if (left > 0) restTimer = setTimeout(syncGeometry, Math.ceil(left));
        else {
          const box = shape.getBoundingClientRect();
          width = Math.min(560, 2 * Math.ceil(box.width / 2 + 1));
          height = Math.min(180, Math.max(24, Math.ceil(box.bottom + 1)));
        }
      } else restingSince = 0;
      const key = `${width}x${height}|${preset}|${interactive}`;
      if (key === lastGeomKey) return;
      lastGeomKey = key;
      rpc("ui.setHudGeometry", { width, height, preset, interactive }).catch(() => { lastGeomKey = null; });
    });
  }

  /** The backend can also resize the overlay on its own (ui.showHud): once it settles, claim our size again.
      The page of the notch keeps its size while its window changes, so there the app tells the size of the window. */
  function onWindowResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const size = geomInfo?.preset === "notch-island" && windowSize ? windowSize : `${window.innerWidth}x${window.innerHeight}`;
      if (lastGeomKey?.startsWith(`${size}|`)) return;
      lastGeomKey = null;
      syncGeometry();
    }, 240);
  }

  /** The overlay asks this before it shows itself: two frames after the new state is drawn at its new size, eight at most. */
  if (!isPreview) window.__HUD_SETTLED__ = async () => {
    lastGeomKey = null;
    for (let i = 0, still = 0; i < 8 && still < 2; i += 1) {
      syncGeometry();
      await new Promise(requestAnimationFrame);
      still = i > 1 && lastGeomKey?.startsWith(`${window.innerWidth}x${window.innerHeight}|`) ? still + 1 : 0;
    }
  };

  if (!isPreview) window.__HUD_SIZED__ = (width, height) => {
    windowSize = `${width}x${height}`;
    if (geomInfo?.preset === "notch-island") onWindowResize();
  };

  /** Is the pointer on the notch? The Mac app says it itself (__HUD_POINTER__, -1 when it left), a browser by its events.
      The body counts, not the strips beside it that belong to its two ears: nothing is drawn there. */
  let appPointer = false;
  let lastPointer = [-1, -1];
  function pointerAt(x, y) {
    lastPointer = [x, y];
    const box = container.querySelector(".hud-preset-notch")?.getBoundingClientRect();
    const on = Boolean(box) && x >= box.left && x <= box.right && y >= 0 && y <= box.bottom;
    if (on === notchHover) return;
    notchHover = on;
    document.documentElement.toggleAttribute("data-notch-hover", on);
    if (geomInfo?.resting) syncGeometry();
  }
  /** Answers whether the display is there. Where it is not, the Mac app lets the click through to the app below. An open
      menu takes the clicks beside it too: they close it. */
  if (!isPreview) window.__HUD_POINTER__ = (x, y) => {
    appPointer = true;
    pointerAt(x, y);
    return toldMenuOpen || Boolean(document.elementFromPoint(x, y)?.closest(".hud-surface, .hud-preset-notch, .hud-orb-shell button, .hud-notice-banner, .hud-error-banner"));
  };
  const onNotchPointer = (ev) => { if (!appPointer) pointerAt(ev.type === "pointerleave" ? -1 : ev.clientX, ev.clientY); };
  if (!isPreview) for (const type of ["pointerover", "pointermove", "pointerleave"]) document.documentElement.addEventListener(type, onNotchPointer);

  /** Repaint only what a streaming partial can change. The canvas and every control keep their identity. */
  /** A line that begins anew in the other direction is short. The display keeps the width it had in this dictation. */
  function keepWidth({ sessionId, phase }) {
    const el = container.querySelector(".hud-preset-pill, .hud-orb-drawer");
    if (!el) return;
    if (!isActiveDictationPhase(phase)) { widest = { sessionId: null, px: 0 }; return; }
    if (widest.sessionId !== sessionId) widest = { sessionId, px: 0 };
    el.style.setProperty("--hud-kept", `${widest.px}px`);
    widest.px = Math.max(widest.px, el.offsetWidth);
  }

  function patchLive(root, { transcript, transcriptDir, wordCount, eouProb, timerStr, announcement, langCode, langTitle, micConnecting }) {
    const textEl = root.querySelector(".hud-preview-line, .hud-caption-body, .hud-dock-transcript");
    if (textEl) {
      if (textEl.getAttribute("dir") !== transcriptDir) textEl.setAttribute("dir", transcriptDir);
      // Compared as source: innerHTML re-serialises entities, so it would differ on every quote or apostrophe
      if (transcript !== prevTranscript) {
        textEl.innerHTML = transcript;
        prevTranscript = transcript;
        scrollToNewest(textEl, root.dataset.phase);
      }
    }
    setText(root.querySelector(".hud-dock-wordcount"), `${wordCount} words`);

    const phaseEl = root.querySelector(".hud-caption-phase");
    if (phaseEl) setText(phaseEl, notSaved ? "Not saved" : phaseLabel(root.dataset.phase || "idle", micConnecting));

    if (langCode) {
      root.querySelectorAll(".hud-chip-lang").forEach((el) => {
        setText(el.querySelector("span") || el, langCode);
        const nextTitle = isPreview ? langTitle : `${langTitle}. Click to change.`;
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

  /** The notch never leaves the screen, so a finished text folds away by itself: after as long as the other displays
      stay up. An open menu holds it, and "Not saved" stays until somebody closes it. */
  function notchHasFolded(phase, isNotch, notice) {
    clearTimeout(notchFoldTimer);
    if (isPreview || !isNotch || phase !== "committed") {
      notchDoneAt = 0;
      if (phase !== "committed") store.openedOnResult = false;
      return false;
    }
    notchDoneAt ||= store.openedOnResult ? -Infinity : performance.now();
    if (isNotSaved(notice) || profileMenuOpen || langUi.langOpen === "hud") return false;
    const left = notchDoneAt + (notice ? 6000 : 1200) - performance.now();
    if (left <= 0) return true;
    notchFoldTimer = setTimeout(() => render(store.getState()), Math.ceil(left));
    return false;
  }

  // A pause in speaking changes the phase, and with it the buttons: also just when somebody presses one
  const press = holdWhilePressed(() => render(store.getState()));

  function render(state) {
    if (press.holds()) return;
    const { ui, dictation, profiles, customHud } = state;
    const isCustom = Boolean(customHud?.enabled);
    const customCfg = customHud?.config;
    const preset = isCustom
      ? (CUSTOM_BASE_TO_PRESET[customCfg?.base] || "glass-pill")
      : (ui.preset || "glass-pill");
    const effectiveTheme = store.resolveEffectiveTheme();
    const profile = getActiveProfile(state);
    const offline = !isPreview && state.connectionMode === "offline";
    const profileNotice = isPreview ? null : state.profileNotice;
    const phase = offline ? "error"
      // The display came up to say which profile is on, not to show the text before once more
      : profileNotice && dictation.phase === "committed" ? "idle"
      : isPreview && PREVIEW_SAMPLE_PHASES.has(dictation.phase) ? "listening_speech" : dictation.phase;
    // The Style preview shows the design, never the real session's error or clipboard notice
    const visibleError = isPreview ? null : offline ? OFFLINE_MESSAGE : dictation.lastError;
    let visibleNotice = isPreview ? null : dictation.clipboardOnlyNotice;
    const langs = shownLangs(dictation);
    const langCode = langMark(langs) || "Auto";
    const langTitle = langs.length ? `Language: ${langNames(langs)}` : "Language: Auto-Detect";

    // Two-pass TinyASR streaming display: crisp beam-refined openText + volatile tailText
    const live = profileNotice && !isListeningPhase(dictation.phase) ? { full: "", body: "", tail: "" } : liveText(dictation);
    // Once a dictation has ended it is the sample again: its last words would look like a recording that goes on
    const isSample = isPreview && (PREVIEW_SAMPLE_PHASES.has(dictation.phase) || (!live.full && isListeningPhase(phase)));
    const openText = isSample ? "This is how your words" : live.body;
    const tailText = isSample ? "will look" : live.tail;
    const eouProb = typeof dictation.eouProb === "number" ? dictation.eouProb : (isPreview ? 0.88 : null);
    const mods = isCustom
      ? customCfg.modules
      : { preview: ui.hudShowLivePreview, eou: false, profile: true, lang: true, timer: true, actions: true };
    const showPreview = Boolean(mods.preview) && (Boolean(openText) || Boolean(tailText));
    const textDir = dictation.detectedLangRtl ? "rtl" : "auto";
    const timerStr = formatTimer(isPreview && (dictation.elapsedMs === 0 || PREVIEW_SAMPLE_PHASES.has(dictation.phase)) ? 4000 : dictation.elapsedMs);
    const wordCount = [openText, tailText].filter(Boolean).join(" ").trim().split(/\s+/).filter(Boolean).length;
    const shortcutLabel = startKeyLabel(state);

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
    const notchState = notchHasFolded(phase, isNotch, visibleNotice) ? "dormant" : notchStateFor(phase);
    if (notchState === "dormant" && phase === "committed") visibleNotice = null;
    if (isNotch && notchState === "dormant") {
      profileMenuOpen = false;
      langUi.langOpen = null;
    }
    // The dictation a menu was opened for is over, and the menu would cover its text
    const listening = isListeningPhase(phase);
    if (!isPreview && wasListening && !listening) {
      profileMenuOpen = false;
      langUi.langOpen = null;
      langUi.langQuery = "";
    }
    wasListening = listening;
    const langMenuOpen = !isPreview && langUi.langOpen === "hud";
    const popoverOpen = profileMenuOpen || langMenuOpen;
    if (!isPreview && popoverOpen !== toldMenuOpen) {
      toldMenuOpen = popoverOpen;
      rpc("ui.hudMenu", { open: popoverOpen }).catch(() => {});
    }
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
    // The shape shrinks under a pointer that does not move, so ask again once it has folded
    if (isNotch && notchState === "dormant" && prevNotchState !== null && prevNotchState !== "dormant") {
      clearTimeout(foldedTimer);
      foldedTimer = setTimeout(() => pointerAt(...lastPointer), 350);
    }
    prevNotchState = isNotch ? notchState : null;
    prevDrawerOpen = notchDrawerOpen;
    const hasText = Boolean(openText || tailText);
    // Without auto-paste the text only reached the clipboard; remember that even after the notice is dismissed
    const isSecureInputNotice = Boolean(visibleNotice && /secure\s*input/i.test(visibleNotice));
    clipboardOnly = !isPreview && notchState === "committed" && (clipboardOnly || Boolean(visibleNotice));
    notCopied = clipboardOnly && (visibleNotice ? !/copied|clipboard/i.test(visibleNotice) : notCopied);
    notSaved = clipboardOnly && (visibleNotice ? isNotSaved(visibleNotice) : notSaved);
    const notchCommittedLabel = isSecureInputNotice ? "Secure Input · Copied" : notSaved ? "Not saved" : notCopied ? "In History" : (clipboardOnly ? "Copied" : "Pasted");
    const notchAbsorbsNotice = isNotch && notchState === "committed" && hasText && isSecureInputNotice && notchDrawerOpen;
    const micConnecting = !isPreview && Boolean(dictation.micConnecting);
    const uiDir = ui.uiDirection === "rtl" ? "rtl" : "ltr";
    let transcriptDir = hasText ? textDir : uiDir;
    // A committed transcript is final, so the last partial's end-of-turn value must not add a trailing "…"
    const eouShown = phase === "committed" ? null : eouProb;
    let transcript = hasText
      ? renderTwoPassText(openText, tailText, eouShown)
      : `<span class="hud-placeholder ltr-isolate">${placeholderText(phase, micConnecting)}</span>`;
    // "New line" said alone: the text is there, but nothing of it can be seen
    if (live.body && !live.full && !isSample) {
      transcriptDir = uiDir;
      transcript = `<span class="hud-placeholder ltr-isolate">${/\n\s*\n/.test(live.body) ? "New paragraph" : "New line"}</span>`;
    }
    const parts = isSample || !hasText ? [] : liveParts(dictation, (settled, newest) => renderTwoPassText(settled, newest, eouShown));
    if (parts.length && (preset === "caption-bar" || preset === "studio-dock")) {
      transcriptDir = parts[0].rtl ? "rtl" : "ltr";
      transcript = partsHtml(parts);
    } else if (parts.length) {
      // One line cannot run in two directions. The finished text shows its beginning, as in one language
      ({ dir: transcriptDir, html: transcript } = oneLine(parts, phase === "committed"));
    }
    const news = isPreview || profileNotice ? "" : languageNews(state);
    const announcement = isPreview ? "" : statusAnnouncement(phase, dictation, visibleError, notSaved);
    const customWaveform = customCfg?.waveform || "bars";

    // Everything that shapes the DOM. Words, end-of-turn value, elapsed time, active language badge and
    // micConnecting are left out on purpose: patchLive() repaints those so streaming never rebuilds the HUD.
    const hudRenderKey = JSON.stringify([
      preset, phase, isNotch ? notchState : "", effectiveTheme,
      profile.id, profile.name, profile.badgeLabel, profile.icon,
      showPreview, notchDrawerOpen,
      profileMenuOpen, profileMenuOpen ? [dictation.activeProfileId, dictation.pinnedProfileId, ...profiles.map((p) => `${p.id}:${p.name}:${p.icon}`)].join("|") : "",
      langUi.langOpen, langMenuOpen ? (dictation.activeLangSetting || "auto") : "", langUi.langQuery,
      langMenuOpen ? state.languageOptions.length : "",
      orbExpanded, isCustom, customStyleAttr, customAttrs, customWaveform, mods,
      Boolean(ui.earconsEnabled), shortcutLabel,
      visibleError ? resolveHudError(visibleError) : "", visibleNotice || "", profileNotice?.text || "", news,
      uiDir,
      Boolean(mods.eou && typeof eouProb === "number" && (!isNotch || notchState === "listening")),
      Boolean(isNotch && notchState === "committed" && hasText), clipboardOnly, notCopied, notSaved, isSecureInputNotice,
    ]);

    // Starting dictation or switching preset resets the overlay window to a default size on the backend's side,
    // so an unchanged HUD must still report its geometry again after either
    const epoch = JSON.stringify([dictation.sessionId, dictation.phase, ui.preset, state.connectionMode]);
    if (epoch !== geomEpoch) {
      geomEpoch = epoch;
      lastGeomKey = null;
    }
    // Auto-dismiss lingering clipboard notices after 15s (manual X or Escape always dismisses immediately).
    // "Not saved" stays: the text is nowhere else. In the Menu Bar style it stays too: the "!" up there sends people to it.
    if (!isPreview) {
      if (visibleNotice && preset !== "stealth" && !isNotSaved(visibleNotice) && visibleNotice !== lastAutoDismissNotice) {
        clearTimeout(noticeTimer);
        lastAutoDismissNotice = visibleNotice;
        noticeTimer = setTimeout(() => {
          noticeTimer = 0;
          lastAutoDismissNotice = null;
          dismissClipboardNotice({ fromDisplay: true });
        }, 15000);
      } else if ((!visibleNotice || isNotSaved(visibleNotice)) && lastAutoDismissNotice !== null) {
        clearTimeout(noticeTimer);
        noticeTimer = 0;
        lastAutoDismissNotice = null;
      }
    }
    const isAccessibilityNotice = Boolean(visibleNotice && /accessibility|settings/i.test(visibleNotice));
    const geometry = {
      preset,
      resting: isNotch && notchState === "dormant" && !visibleError && !visibleNotice && !profileNotice && !news,
      interactive: phase !== "idle" || preset === "studio-dock" || preset === "kinetic-orb" || isNotch || profileMenuOpen || Boolean(langUi.langOpen) || Boolean(visibleError) || Boolean(visibleNotice),
    };

    const existingRoot = container.querySelector(".hud-root");
    if (existingRoot && hudRenderKey === prevHudRenderKey) {
      patchLive(existingRoot, { transcript, transcriptDir, wordCount, eouProb, timerStr, announcement, langCode, langTitle, micConnecting });
      keepWidth(dictation);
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
          notchState, notchAnim, notchDrawerOpen, notchDrawerAnim, clipboardOnly, notSaved, notchCommittedLabel,
          micConnecting, lastError: visibleError,
        })}
        ${profileMenuOpen ? renderProfilePopover(state) : ""}
        ${langMenuOpen ? `<div class="hud-surface hud-lang-popover">${renderLanguagePanel(state, {
          scope: "hud", query: langUi.langQuery, value: dictation.activeLangSetting || "auto",
          // The display of Linux and Windows never takes the keyboard: letters would go into the document behind it
          search: state.platform === "macos",
        })}</div>` : ""}
        ${!isNotch && visibleError ? renderHudErrorBanner(visibleError) : ""}
        ${news && !visibleNotice && !visibleError && !popoverOpen ? `
          <div class="hud-notice-banner" role="status" aria-live="polite" data-language-news>
            ${icon("globe", { size: 14 })}<span class="ui-prose">${escapeHtml(news)}</span>
            ${phase === "committed" && missingLang(state) ? renderErrorCta("open_models") : ""}
          </div>
        ` : profileNotice && !popoverOpen ? `
          <div class="hud-notice-banner" role="status" aria-live="polite" data-profile-notice>${icon(profileNotice.icon, { size: 14 })}<span class="ui-prose">${escapeHtml(profileNotice.text)}</span></div>
        ` : visibleNotice && !notchAbsorbsNotice && !(isNotch && popoverOpen) ? `
          <div class="hud-notice-banner" role="status" aria-live="polite">
            ${icon("clipboard", { size: 14 })}
            <span class="ui-prose">${escapeHtml(visibleNotice)}</span>
            ${!isNotch && isAccessibilityNotice ? `
              <button type="button" class="hud-error-cta" data-hud-action="notice-open-accessibility" aria-label="Open Accessibility settings">
                ${icon("settings", { size: 12 })} Settings
              </button>
            ` : ""}
            <button type="button" class="hud-action-btn" data-hud-action="dismiss-notice" aria-label="Dismiss clipboard notice" title="Dismiss">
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
        energyTargets: hudRootEl.querySelectorAll(".hud-custom-target"),
      });
      spectrum.setReducedMotion(store.isReducedMotion());
      spectrum.restoreLevels(levels);
      spectrum.setPhase(phase);
    }
    scrollToNewest(container.querySelector(".hud-dock-transcript, .hud-caption-body, .hud-preview-line"), phase);
    keepWidth(dictation);
    if (isPreview) moveSample();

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
          optimistic: (s) => { s.dictation.pinnedProfileId = btn.dataset.hudProfile || null; },
        });
      });
    });

    container.querySelector('[data-hud-action="cancel"]')?.addEventListener("click", () => {
      if (isPreview) return;
      const ph = store.getState().dictation.phase;
      if (ph === "error") {
        store.update((s) => {
          s.dictation.lastError = null;
          s.dictation.phase = "idle";
        });
        rpc("dictation.stop", { commit: false }).catch(() => {});
        return;
      }
      if (isActiveDictationPhase(ph)) {
        rpc("dictation.stop", { commit: false }).catch(() => {});
        return;
      }
      // Idle / committed / cancelled: X hides the floating HUD and clears lingering notices.
      dismissClipboardNotice({ fromDisplay: true });
      store.update((s) => { s.hudVisible = false; });
      rpc("ui.showHud", { visible: false }).catch(() => {});
    });

    container.querySelector('[data-hud-action="hide-hud"]')?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (isPreview) return;
      dismissClipboardNotice({ fromDisplay: true });
      store.update((s) => { s.hudVisible = false; });
      rpc("ui.showHud", { visible: false }).catch(() => {});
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
      rpc("ui.openStudio", { route: "/capture" }).catch(() => {});
    });

    container.querySelector('[data-hud-action="dismiss-notice"]')?.addEventListener("click", () => {
      clearTimeout(noticeTimer);
      noticeTimer = 0;
      lastAutoDismissNotice = null;
      dismissClipboardNotice({ fromDisplay: true });
    });

    container.querySelector('[data-hud-action="notice-open-accessibility"]')?.addEventListener("click", () => {
      clearTimeout(noticeTimer);
      noticeTimer = 0;
      lastAutoDismissNotice = null;
      dismissClipboardNotice({ fromDisplay: true });
      rpc("permissions.openSettings", { kind: "accessibility" }).catch(() => {});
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
  function closeMenus() {
    profileMenuOpen = false;
    langUi.langOpen = null;
    langUi.langQuery = "";
    render(store.getState());
  }
  function onEscapeKey(ev) {
    if (ev.key !== "Escape") return;
    if (profileMenuOpen || langUi.langOpen) {
      closeMenus();
      return;
    }
    if (!isPreview) {
      const st = store.getState();
      if (st.dictation.clipboardOnlyNotice) {
        dismissClipboardNotice({ fromDisplay: true });
      } else if (st.dictation.lastError) {
        store.update((s) => {
          s.dictation.lastError = null;
          if (s.dictation.phase === "error") s.dictation.phase = "idle";
        });
      }
    }
  }
  /* Where the desktop hears the keys, Esc never gets here, and neither does a click beside the display. So a menu also
     closes when the pointer has left the display for a while. Under XWayland nobody says that it left: there a menu closes
     when the pointer did nothing on the display for longer. */
  const POINTER_EVENTS = ["pointerenter", "pointermove", "pointerdown", "wheel", "pointerleave"];
  function onMenuPointer(ev) {
    clearTimeout(menuTimer);
    if (!desktopHasKey(store.getState())) return;
    menuTimer = setTimeout(() => { if (profileMenuOpen || langUi.langOpen) closeMenus(); }, ev.type === "pointerleave" ? 3000 : 6000);
  }
  if (!isPreview) for (const type of POINTER_EVENTS) document.documentElement.addEventListener(type, onMenuPointer, { passive: true });
  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  document.addEventListener("keydown", onEscapeKey);
  if (!isPreview) window.addEventListener("bloodhush-close-menu", closeMenus);

  if (!isPreview) window.addEventListener("resize", onWindowResize);

  let previewTimer = null;
  let sampleEndsAt = 0;
  let t = 0;
  function moveSample() {
    sampleEndsAt = performance.now() + SAMPLE_MOVES_MS;
    container.querySelector(".hud-root")?.removeAttribute("data-still");
    previewTimer ||= setInterval(() => {
      const sample = PREVIEW_SAMPLE_PHASES.has(store.getState().dictation.phase);
      if (!sample || performance.now() >= sampleEndsAt) {
        clearInterval(previewTimer);
        previewTimer = null;
        if (!sample) return;
        spectrum?.rest();
        container.querySelector(".hud-root")?.setAttribute("data-still", "");
        return;
      }
      t += 0.14;
      const bands = Array.from({ length: 16 }, (_, i) =>
        Math.round(45 + 150 * Math.abs(Math.sin(t * 1.9 + i * 0.48)) * (1 - Math.abs(i - 7.5) / 14))
      );
      spectrum?.pushFrame({ bands, rms: 148, vad: 226 });
    }, 55);
  }
  if (isPreview) container.addEventListener("pointerenter", moveSample);

  render(store.getState());

  return () => {
    unsubState();
    unsubSpectrum();
    press.stop();
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    document.removeEventListener("keydown", onEscapeKey);
    window.removeEventListener("bloodhush-close-menu", closeMenus);
    clearInterval(previewTimer);
    container.removeEventListener("pointerenter", moveSample);
    window.removeEventListener("resize", onWindowResize);
    clearTimeout(resizeTimer);
    clearTimeout(noticeTimer);
    clearTimeout(notchFoldTimer);
    clearTimeout(foldedTimer);
    clearTimeout(restTimer);
    clearTimeout(menuTimer);
    for (const type of POINTER_EVENTS) document.documentElement.removeEventListener(type, onMenuPointer);
    for (const type of ["pointerover", "pointermove", "pointerleave"]) document.documentElement.removeEventListener(type, onNotchPointer);
    cancelAnimationFrame(geomRaf);
    spectrum?.destroy();
  };
}

function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

/** Keep the newest words in view: at the bottom of the lines of the dock and the captions, at the end of a single line.
    A finished text shows its beginning. */
function scrollToNewest(el, phase) {
  if (!el) return;
  if (el.classList.contains("hud-dock-transcript") || (el.classList.contains("hud-caption-body") && isActiveDictationPhase(phase))) {
    el.scrollTop = el.scrollHeight;
    return;
  }
  if (!el.classList.contains("hud-preview-line")) return;
  const over = isActiveDictationPhase(phase) ? el.scrollWidth - el.clientWidth : 0;
  el.scrollLeft = el.dir === "rtl" ? -over : over;
  el.toggleAttribute("data-cut", over > 0);
}

function isListeningPhase(phase) {
  return phase === "listening_speech" || phase === "listening_silence" || phase === "arming";
}

function isActiveDictationPhase(phase) {
  return isListeningPhase(phase) || phase === "processing" || phase === "cleaning";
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
    label: `End of speech (${pct}%)`,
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
  notchState, notchAnim, notchDrawerOpen, notchDrawerAnim, clipboardOnly, notSaved, notchCommittedLabel,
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
    : `<button type="button" class="hud-chip hud-chip-lang" ${langCode.includes(",") ? "data-many " : ""}data-lang-toggle="hud" aria-haspopup="listbox" title="${escapeHtml(langTitle)}. Click to change."><span>${escapeHtml(langCode)}</span></button>`) : "";

  const eouArc = mods.eou ? renderEouArc(eouProb, preset === "notch-island" ? "hud-notch-eou-arc" : "") : "";
  const timerChip = mods.timer ? `<span class="hud-timer" data-live-timer>${timerStr}</span>` : "";

  // The notch shows errors in its own drawer, so dismiss and retry stay reachable there with Actions turned off
  const cancelLabel = phase === "error"
    ? "Dismiss error"
    : (isActiveDictationPhase(phase) ? "Cancel dictation" : "Hide floating HUD");
  const controls = mods.actions || (preset === "notch-island" && phase === "error") ? `
    <div class="row" style="gap:4px">
      <button type="button" class="hud-action-btn" data-hud-action="cancel" aria-label="${cancelLabel}" title="${cancelLabel}">
        ${icon("x", { size: 14 })}
      </button>
      <button type="button" class="hud-action-btn commit" data-hud-action="commit" aria-label="${isInactivePhase ? (phase === "error" ? "Retry dictation" : "Start dictation") : "Commit transcript"}" title="${isInactivePhase ? (phase === "error" ? "Retry dictation" : "Start dictation") : "Commit transcript"}">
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
                    <button type="button" class="hud-notch-quick-pill" data-hud-action="commit" aria-label="Start dictation${shortcutLabel ? ` (${escapeHtml(shortcutLabel)})` : ""}">
                      ${icon("mic", { size: 11 })}
                      <span class="ltr-isolate">Dictate${shortcutLabel ? ` · ${escapeHtml(shortcutLabel)}` : ""}</span>
                    </button>
                    ${!isPreview ? `
                      <button type="button" class="hud-action-btn hud-notch-hide-btn" data-hud-action="hide-hud" aria-label="Hide floating HUD" title="Hide floating HUD">
                        ${icon("x", { size: 11 })}
                      </button>
                    ` : ""}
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
                        ${notchState === "committed" && hasText ? `<span class="hud-notch-pasted-badge${clipboardOnly ? " is-clipboard" : ""}" title="${escapeHtml(notchCommittedLabel || (clipboardOnly ? "Copied" : "Pasted"))}">${icon(notSaved ? "alert" : "check", { size: 12 })} <span class="truncate">${escapeHtml(notchCommittedLabel || (clipboardOnly ? "Copied" : "Pasted"))}</span></span>` : ""}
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

    case "kinetic-orb": {
      const orbOpen = orbExpanded || isPreview || isActiveDictationPhase(phase);
      const orbLangBadge = mods.lang ? (isPreview
        ? `<span class="hud-orb-lang" title="${escapeHtml(langTitle)}">${escapeHtml(langCode)}</span>`
        : `<button type="button" class="hud-orb-lang" data-lang-toggle="hud" aria-haspopup="listbox" title="${escapeHtml(langTitle)}. Click to change.">${escapeHtml(langCode)}</button>`) : "";
      return `
        <div class="hud-preset-orb-wrap${orbOpen ? " is-expanded" : ""}">
          <div class="hud-orb-shell">
            <button type="button" class="hud-surface hud-preset-orb hud-custom-target" data-hud-action="orb-toggle" aria-expanded="${orbOpen}" aria-label="${orbOpen ? "Collapse orb controls" : "Expand orb controls"}" title="${orbOpen ? "Collapse controls" : "Expand controls"}">
              <canvas class="hud-orb-canvas" data-spectrum="${escapeHtml(isCustom && customWaveform === "minimal-dot" ? "minimal-dot" : "orb")}" width="80" height="80"></canvas>
              <div class="hud-orb-core">${icon(phase !== "committed" ? "mic" : notSaved ? "alert" : "check", { size: 16 })}</div>
            </button>
            ${orbLangBadge}
            ${!isPreview && !orbOpen ? `
              <button type="button" class="hud-orb-close" data-hud-action="hide-hud" aria-label="Hide floating HUD" title="Hide floating HUD">
                ${icon("x", { size: 11 })}
              </button>
            ` : ""}
          </div>
          <div class="hud-surface hud-orb-drawer hud-custom-target ${orbOpen ? "is-open" : ""}">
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
    }

    case "caption-bar":
      return `
        <div class="hud-surface hud-preset-caption hud-custom-target">
          <div class="hud-caption-meta">
            <div class="row" style="gap:8px;min-inline-size:0;flex-wrap:wrap">
              <span class="hud-dot"></span>
              <span class="hud-caption-phase">${notSaved ? "Not saved" : phaseLabel(phase, micConnecting)}</span>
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
            <span class="ltr-isolate">${trayName(store.getState())}</span>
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
          <span>${trayName(store.getState())}</span>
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
    return `<button type="button" class="hud-error-cta" data-hud-action="error-open-models">${icon("layers", { size: 12 })} Languages</button>`;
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

function renderProfilePopover(state) {
  const { dictation, profiles } = state;
  const all = [
    { id: "", icon: "sparkles", name: `Automatic · ${profileLabel(state, dictation.activeProfileId || getActiveProfile(state).id)}` },
    ...profiles.map((p) => ({ ...p, name: profileLabel(state, p.id) })),
  ];
  return `
    <div class="hud-surface hud-profile-popover" role="listbox" aria-label="Switch Context Profile">
      ${all.map((p) => `
        <button type="button" class="hud-profile-option" role="option" aria-selected="${p.id === (dictation.pinnedProfileId || "")}" data-hud-profile="${escapeHtml(p.id)}">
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

function statusAnnouncement(phase, dictation, error, notSaved) {
  if (dictation?.micConnecting) return "Connecting mic…";
  // It stays until the next change, so that it is said once
  if (isListeningPhase(phase) && dictation.turnedTo) return `Now ${nameOfLang(dictation.turnedTo)}`;
  if (phase === "listening_silence" || phase === "arming") return "Listening";
  if (phase === "processing") return "Transcribing";
  if (phase === "committed" && notSaved) return "Not saved to History";
  if (phase === "committed") return dictation.finalText ? "Transcript committed" : "Done";
  if (phase === "error") return `Error: ${resolveHudError(error).message || "Dictation error"}`;
  return "";
}
