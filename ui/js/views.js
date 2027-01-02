/**
 * Studio window: five sections (Dictate, History, Languages, Style, Settings) + 3-step onboarding sheet.
 * Plain HTML-string renderers with delegated wiring; every dynamic value goes through escapeHtml.
 * Copy budget: 1-3 words per label. Anything longer lives in a `title` tooltip.
 */

import { icon } from "./icons.js";
import { BRAND } from "./brand.js";
import {
  escapeHtml, renderLanguagePicker, wireLanguagePickers, renderAsrControls, wireAsrControls,
  renderWordChips, wireWordChips, lidPill, liveParts, liveText, addLidLanguage, renderLanguagesToDetect, clearLiveText, setDictationLanguage,
  rangeField, syncRange, copyText,
} from "./asr-controls.js";
import {
  store, normalizeRecord, HUD_PRESETS, ACCENT_PRESETS, CORE_MODELS, PACK_REGIONS, CUSTOM_BASE_TO_PRESET,
  getPackRegion, exportCustomHudJson, formatBytes, formatSpeed, formatTimer, getActiveProfile, plainName, profileLabel, isAllowed, keyWorks, desktopHasKey, trayName, STUDIO_HUE_SL,
  holdWhilePressed,
} from "./store.js";
import { rpc, mutate, failText, isLiveBackend, reconnect, quitApp, hasNativeBridge, getTransportMode, dismissClipboardNotice, isNotSaved, OFFLINE_MESSAGE, DOWNLOAD_FAILED } from "./ipc.js";
import { langMark, langNames, langsOf, languageNews, missingLang, nameOfLang, partsHtml } from "./language-parts.js";
import { playEarcon } from "./earcons.js";
import { focusRecording, lengthWords, patchRecordings, placeIn, wireRecordings } from "./recordings.js";
import { appReceiptHtml, appReceiptText, openReceipt, readAppReceipt, receiptHtml, receiptText } from "./receipt.js";
import { mountHud } from "./presets.js";
import { mountShortcutRecorder, renderKeycaps, renderStartKey, startKeyLabel, modeOf, SHORTCUT_LABELS, SHORTCUT_MODES } from "./shortcuts.js";
import { SpectrumRenderer } from "./spectrum.js";

/* ==========================================================================
   Navigation, routes and short display names
   ========================================================================== */
const NAV_ITEMS = [
  { id: "dictate",   label: "Dictate",   iconName: "mic" },
  { id: "history",   label: "History",   iconName: "history" },
  { id: "languages", label: "Languages", iconName: "globe" },
  { id: "style",     label: "Style",     iconName: "palette" },
  { id: "settings",  label: "Settings",  iconName: "settings" },
];

/** Every route the HUD, tray and backend may open, old names included. */
const ROUTES = {
  capture:    { section: "dictate" },
  dictate:    { section: "dictate" },
  history:    { section: "history" },
  models:     { section: "languages" },
  languages:  { section: "languages" },
  appearance: { section: "style" },
  style:      { section: "style" },
  settings:   { section: "settings", tab: "general" },
  shortcuts:  { section: "settings", tab: "shortcuts" },
  profiles:   { section: "settings", tab: "profiles" },
  dictionary: { section: "settings", tab: "vocabulary" },
  receipt:    { section: "settings", tab: "receipt" },
};

function resolveRoute(route) {
  const raw = String(route || "dictate").replace(/^\//, "");
  return ROUTES[raw] || ROUTES.dictate;
}

/** Open a route even when it is already the active one, so a Settings link always lands on its own tab. */
function goTo(localUi, route) {
  localUi.lastRoute = null;
  store.update((s) => { s.activeRoute = route; });
}

const PRESET_LABELS = {
  "glass-pill": "Pill",
  "notch-island": "Notch",
  "kinetic-orb": "Orb",
  "caption-bar": "Captions",
  "studio-dock": "Dock",
};

const REGION_LABELS = {
  mena: "Middle East",
  east_se_asia: "East Asia",
  south_africa: "South Asia",
  central_asia: "Central Asia",
};

const presetLabel = (id) => (id === "stealth" ? trayName(store.getState()) : PRESET_LABELS[id] || id);

const FRIENDLY_APP_NAMES = {
  "com.microsoft.VSCode": "VS Code",
  "com.todesktop.230313mzl4w4u92": "Cursor",
  "com.apple.dt.Xcode": "Xcode",
  "dev.zed.Zed": "Zed",
  "com.apple.Terminal": "Terminal",
  "com.googlecode.iterm2": "iTerm2",
  "com.mitchellh.ghostty": "Ghostty",
  "dev.warp.Warp-Stable": "Warp",
  "com.tinyspeck.slackmacgap": "Slack",
  "com.hnc.Discord": "Discord",
  "ru.keepcoder.Telegram": "Telegram",
  "com.apple.MobileSMS": "Messages",
  "com.apple.mail": "Apple Mail",
  "md.obsidian": "Obsidian",
  "com.apple.Notes": "Notes",
  "us.zoom.xos": "Zoom",
  "com.t3tools.t3code": "T3 Code",
  WindowsTerminal: "Windows Terminal",
  "gnome-terminal": "GNOME Terminal",
  winword: "Word",
};

/** Programs that other systems do not have. */
const ONLY_ON = { macos: /^com\.apple\.|^com\.googlecode\.iterm2$|^(xcode|iterm2|facetime)$/i, windows: /^(windowsterminal|winword|powershell)/i, linux: /^gnome-/i };

function friendlyAppList(matchApps, platform) {
  const here = platform.startsWith("linux") ? "linux" : platform;
  matchApps = matchApps?.filter((raw) => !Object.entries(ONLY_ON).some(([os, apps]) => os !== here && apps.test(raw)));
  if (!Array.isArray(matchApps) || !matchApps.length) return ["Manual"];
  const seen = new Set();
  const out = [];
  for (const raw of matchApps) {
    const mapped = FRIENDLY_APP_NAMES[raw] || raw;
    const norm = mapped.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(mapped);
  }
  return out;
}

/* ==========================================================================
   Dictation, HUD and preset helpers shared by the shell, the views and onboarding
   ========================================================================== */
const isListeningPhase = (ph) => ph === "listening_speech" || ph === "listening_silence" || ph === "arming";
const canStartPhase = (ph) => ph === "idle" || ph === "committed" || ph === "cancelled" || ph === "error";

let dictationRpcInFlight = false;
function toggleDictation(source = "mic") {
  if (dictationRpcInFlight) return;
  dictationRpcInFlight = true;
  const req = canStartPhase(store.getState().dictation.phase)
    ? rpc("dictation.start", { source })
    : rpc("dictation.stop", { commit: true });
  req.catch((err) => {
    store.pushToast(failText("Dictation failed", err), "error");
  }).finally(() => {
    dictationRpcInFlight = false;
  });
}

function setUiPref(patch) {
  const keys = Object.keys(patch || {});
  const seq = store.beginUiPref(patch);
  return rpc("ui.setPreferences", patch).catch((err) => {
    store.pushToast(failText("Preference failed", err), "error");
  }).finally(() => {
    store.endUiPref(keys, seq);
  });
}

let customHudSyncTimer = 0;
function syncCustomHudToBackend(customHud, { immediate = false } = {}) {
  clearTimeout(customHudSyncTimer);
  const send = () => {
    rpc("ui.setCustomHud", { enabled: Boolean(customHud.enabled), config: customHud.config }).catch(() => {});
  };
  if (immediate) send();
  else customHudSyncTimer = setTimeout(send, 55);
}

function activePreset({ customHud, ui }) {
  return customHud.enabled
    ? (CUSTOM_BASE_TO_PRESET[customHud.config.base] || "glass-pill")
    : (ui.preset || "glass-pill");
}

function selectPreset(preset) {
  const res = store.setCustomHud(null, { enabled: false });
  syncCustomHudToBackend(res, { immediate: true });
  setUiPref({ preset });
}

function setHudVisible(visible) {
  const curPreset = activePreset(store.getState());
  store.update((s) => { s.hudVisible = visible; });
  rpc("ui.showHud", { visible, preset: curPreset }).then((res) => {
    if (typeof res?.visible === "boolean" && res.visible !== store.getState().hudVisible) {
      store.update((s) => { s.hudVisible = res.visible; });
    }
    if (res?.switchedFromStealth) {
      const nextName = presetLabel(store.getState().ui.preset);
      store.pushToast(`Switched from ${presetLabel("stealth")} to ${nextName}`, "info");
    }
  }).catch((err) => {
    store.update((s) => { s.hudVisible = !visible; });
    store.pushToast(failText("HUD failed", err), "error");
  });
}

/** A page in the browser has no display that floats over other apps. */
const hasFloatingHud = (state) => state.connectionMode !== "http" && state.connectionMode !== "offline";

/** Live level meter that survives re-renders: a new renderer continues from the previous one's levels. */
function mountMeter(canvas, barCount, phase, localUi, cleanups) {
  const sr = new SpectrumRenderer(canvas, { mode: "bars", barCount });
  sr.setReducedMotion(store.isReducedMotion());
  sr.restoreLevels(localUi.meterLevels);
  sr.setPhase(phase);
  const unsub = store.onSpectrum((f) => sr.pushFrame(f));
  cleanups.push(() => {
    unsub();
    localUi.meterLevels = sr.snapshotLevels();
    sr.destroy();
  });
}

/* ==========================================================================
   Markup helpers. `hook` is the data-* name the wiring listens for.
   ========================================================================== */
function segmented(label, hook, options, current, { tabs = false, className = "" } = {}) {
  const stateAttr = tabs ? "aria-selected" : "aria-pressed";
  return `
    <div class="segmented segmented-rail ${className}" role="${tabs ? "tablist" : "group"}" aria-label="${escapeHtml(label)}">
      ${options.map(([id, text]) => `
        <button type="button" class="segmented-btn" ${tabs ? `role="tab"` : ""} ${stateAttr}="${current === id}" data-${hook}="${escapeHtml(id)}">${escapeHtml(text)}</button>
      `).join("")}
    </div>
  `;
}

function group(label, rows) {
  return `
    <section>
      <h2 class="group-label ui-prose">${escapeHtml(label)}</h2>
      <div class="inset-group">${rows}</div>
    </section>
  `;
}

function settingRow(label, control, title = "") {
  return `
    <div class="inset-row" ${title ? `title="${escapeHtml(title)}"` : ""}>
      <span class="ui-prose">${escapeHtml(label)}</span>
      ${control}
    </div>
  `;
}

/** `hook` is a complete, already-escaped attribute, e.g. `data-toggle-pref="transparency"`. */
function switchRow(label, on, hook, title = "", ariaLabel = label) {
  return settingRow(label, `<button type="button" class="switch" role="switch" aria-checked="${Boolean(on)}" aria-label="${escapeHtml(ariaLabel)}" ${hook}></button>`, title);
}

function disclosure(id, label, body, badge = "") {
  return `
    <details class="disclosure" id="${id}">
      <summary>
        <span class="row">${label}${badge ? ` <span class="badge">${badge}</span>` : ""}</span>
        ${icon("chevron-down", { size: 15, className: "disclosure-chevron" })}
      </summary>
      <div class="disclosure-body">${body}</div>
    </details>
  `;
}

const selectOptions = (options, current) => options
  .map(([id, text]) => `<option value="${escapeHtml(id)}" ${id === current ? "selected" : ""}>${escapeHtml(text)}</option>`)
  .join("");

/** Lightweight LCS word-level diff (100% escapeHtml-safe). */
function renderWordDiffHtml(rawText, cleanedText) {
  const a = String(rawText || "").trim().split(/\s+/).filter(Boolean);
  const b = String(cleanedText || "").trim().split(/\s+/).filter(Boolean);
  if (!a.length && !b.length) return "";
  if (a.join(" ") === b.join(" ")) {
    return `<span>${escapeHtml(cleanedText || rawText)}</span> <span class="badge">Identical</span>`;
  }
  // Guard O(n*m) for very long transcripts by capping diff matrix
  if (a.length * b.length > 40000) {
    return `<del class="diff-del">${escapeHtml(rawText)}</del>\n\n<ins class="diff-ins">${escapeHtml(cleanedText)}</ins>`;
  }
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const parts = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      parts.push(escapeHtml(a[i]));
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      parts.push(`<del class="diff-del">${escapeHtml(a[i])}</del>`);
      i++;
    } else {
      parts.push(`<ins class="diff-ins">${escapeHtml(b[j])}</ins>`);
      j++;
    }
  }
  while (i < m) parts.push(`<del class="diff-del">${escapeHtml(a[i++])}</del>`);
  while (j < n) parts.push(`<ins class="diff-ins">${escapeHtml(b[j++])}</ins>`);
  return parts.join(" ");
}

/* --------------------------------------------------------------------------
   Render continuity. The Studio re-renders by replacing innerHTML, so anything the browser keeps on
   the old nodes (open disclosures, focus, scroll offsets, CSS transition start states) is carried across
   by a stable key.
   -------------------------------------------------------------------------- */
const STATE_ATTRS = ["aria-pressed", "aria-checked", "aria-selected", "aria-current"];
const STATEFUL = "button[aria-pressed], button[role=switch], button[role=tab], button.nav-item";
const FOCUSABLE = "button, input, select, textarea, summary, a[href], [tabindex='0'], [data-job]";

/** Yield [key, element] pairs; the key is the id or the data-* hooks, numbered when hooks repeat. */
function* keyedControls(root, selector) {
  const seen = new Map();
  for (const el of root.querySelectorAll(selector)) {
    const hooks = Object.entries(el.dataset).map(([k, v]) => `${k}=${v}`).join("&");
    const base = el.id ? `#${el.id}` : `${el.tagName}|${hooks}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    yield [`${base}@${n}`, el];
  }
}

function captureContinuity(root) {
  const states = new Map();
  for (const [key, el] of keyedControls(root, STATEFUL)) {
    const attr = STATE_ATTRS.find((a) => el.hasAttribute(a));
    if (attr) states.set(key, el.getAttribute(attr));
  }
  const disclosures = new Map();
  root.querySelectorAll("details[id]").forEach((el) => disclosures.set(el.id, el.open));
  const scrolls = new Map();
  root.querySelectorAll("[data-keep-scroll]").forEach((el) => {
    if (el.scrollTop) scrolls.set(el.dataset.keepScroll, el.scrollTop);
  });
  let focusKey = null;
  let selection = null;
  const active = document.activeElement;
  if (active && active !== root && root.contains(active)) {
    for (const [key, el] of keyedControls(root, FOCUSABLE)) {
      if (el === active) { focusKey = key; break; }
    }
    try {
      if (typeof active.selectionStart === "number") selection = [active.selectionStart, active.selectionEnd];
    } catch { /* input types without a text selection */ }
  }
  return { states, disclosures, scrolls, focusKey, selection };
}

function restoreContinuity(root, { states, disclosures, scrolls, focusKey, selection }) {
  // Disclosures first: a collapsed one clamps scroll offsets and cannot hold focus
  root.querySelectorAll("details[id]").forEach((el) => {
    if (disclosures.has(el.id)) el.open = disclosures.get(el.id);
  });

  root.querySelectorAll("[data-keep-scroll]").forEach((el) => {
    const top = scrolls.get(el.dataset.keepScroll);
    if (top) el.scrollTop = top;
  });

  if (focusKey) {
    for (const [key, el] of keyedControls(root, FOCUSABLE)) {
      if (key !== focusKey) continue;
      // A wiring step (language search autofocus) may already have placed focus deliberately
      if (root.contains(document.activeElement) && document.activeElement !== el) break;
      el.focus({ preventScroll: true });
      if (selection && typeof el.setSelectionRange === "function") {
        try { el.setSelectionRange(selection[0], selection[1]); } catch { /* not a text field */ }
      }
      break;
    }
  }

  // Only controls whose state changed: start from the old state, flush layout once, then apply the new
  // one so the 120ms CSS transitions really run. Unchanged controls are untouched on dictation ticks.
  if (!states.size || store.isReducedMotion()) return;
  const changed = [];
  for (const [key, el] of keyedControls(root, STATEFUL)) {
    const attr = STATE_ATTRS.find((a) => el.hasAttribute(a));
    if (!attr || !states.has(key)) continue;
    const next = el.getAttribute(attr);
    const prev = states.get(key);
    if (prev !== next) changed.push([el, attr, prev, next]);
  }
  if (!changed.length) return;
  for (const [el, attr, prev] of changed) el.setAttribute(attr, prev);
  void root.offsetWidth;
  for (const [el, attr, , next] of changed) el.setAttribute(attr, next);
}

const isRangeInput = (el) => el instanceof HTMLInputElement && el.type === "range";

/* --------------------------------------------------------------------------
   Live dictation. Partials arrive 5-15 times a second, so while only the streaming fields change, the
   Dictate view is patched in place: the meter canvas, open disclosures, scroll and focus are never touched.
   -------------------------------------------------------------------------- */
const TIMESTAMPS_ID = "dictate-timestamps";

/**
 * Everything the Studio markup depends on except the live streaming fields (openText, tailText, interimText,
 * finalText, words, eouProb, detectedLang*, elapsedMs). An unchanged key means an in-place patch is enough.
 */
function computeStructuralKey(state, localUi, section) {
  const { dictation: d, models } = state;
  return JSON.stringify([
    section, state.captureTab, state.connectionMode, state.openElsewhere, state.platform, state.keyMode, state.keyLabel, state.hasPasted,
    // Resolved values: an OS theme or motion change notifies without touching state.ui
    store.resolveEffectiveTheme(), store.isReducedMotion(),
    state.showOnboarding, localUi.onboardingStep,
    localUi.settingsTab, state.hudVisible, localUi.langOpen, localUi.langQuery,
    localUi.historyQuery, localUi.historySource, localUi.selectedHistoryId, localUi.historyViewMode,
    localUi.modelQuery, localUi.modelRegion, localUi.selectedProfileId, localUi.selectedActionId,
    localUi.dictTab, localUi.packAsked, localUi.customImportOpen, localUi.permPending, localUi.rewriteTest,
    d.phase, d.lastError, d.clipboardOnlyNotice, d.lidSuggestion, d.unopenedLang, localUi.langsDeclined, d.activeLangSetting, d.activeProfileId, d.pinnedProfileId, d.meetingMode,
    state.supportedMediaExtensions,
    state.toasts.map((t) => [t.id, t.message]),
    models.core, models.coreProgress, models.errors, models.loadedInfo, models.totalDiskBytes,
    models.packs.map((p) => [p.id, p.status, p.progress, p.speedBps, p.pinnedInRam]),
    state.ui, state.customHud, state.asr, state.profiles, state.shortcuts, state.rewriteConfig,
    state.dictionary, state.snippets, state.permissions, state.audio, state.languageOptions.length,
    state.history.length, state.history.map((h) => h.id), localUi.historyLimit, localUi.historySeq, state.dataNotice, state.keyNews, state.shortcutsTaken,
    state.fileJobs.length > 0, d.transcriptId, localUi.app,
  ]);
}

/** Last HTML written per live region: a tick without new text must not drop a selection or re-announce. */
const liveHtml = new WeakMap();

function setLiveHtml(el, html) {
  if (!el || liveHtml.get(el) === html) return false;
  liveHtml.set(el, html);
  el.innerHTML = html;
  return true;
}

/**
 * Gives `el` the content of `html` and leaves every node alone that stays the same: a screen reader then reads only the
 * new words, and a selection in the older ones survives.
 */
function syncHtml(el, html) {
  if (liveHtml.get(el) === html) return false;
  liveHtml.set(el, html);
  const fresh = document.createElement("template");
  fresh.innerHTML = html;
  syncNodes(el, fresh.content);
  return true;
}

function syncNodes(el, fresh) {
  const next = [...fresh.childNodes];
  const now = [...el.childNodes];
  next.forEach((node, i) => {
    const old = now[i];
    if (!old) el.append(node);
    else if (old.isEqualNode(node)) return;
    else if (old.nodeType === 3 && node.nodeType === 3) old.data = node.data;
    else if (old.nodeType === 1 && node.nodeType === 1 && old.cloneNode(false).isEqualNode(node.cloneNode(false))) syncNodes(old, node);
    else old.replaceWith(node);
  });
  now.slice(next.length).forEach((old) => old.remove());
}

/** Within about two transcript lines of the end. */
const isNearBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < 52;

function patchTranscript(surface, state) {
  const { full } = liveText(state.dictation);
  const dir = transcriptDir(state, full);
  if (surface.getAttribute("dir") !== dir) surface.setAttribute("dir", dir);

  const wasNearBottom = isNearBottom(surface);
  if (!syncHtml(surface, transcriptHtml(state))) return;
  if (!full || !wasNearBottom || surface.scrollHeight <= surface.clientHeight) return;
  // A long smooth scroll would still be running at the next partial and read as "the user scrolled away",
  // so only a one or two line step is animated.
  const smooth = !store.isReducedMotion() && isNearBottom(surface);
  surface.scrollTo({ top: surface.scrollHeight, behavior: smooth ? "smooth" : "auto" });
}

/** Reconcile the word chips: the disclosure, its scroll offset and every unchanged chip stay the same nodes. */
function patchTimestamps(host, words) {
  if (!host) return;
  if (!Array.isArray(words) || !words.length) {
    if (host.firstElementChild) host.innerHTML = "";
    return;
  }
  const html = renderWordChips(words, { id: TIMESTAMPS_ID });
  const details = host.querySelector(`#${TIMESTAMPS_ID}`);
  if (!details) {
    host.innerHTML = html;
    wireWordChips(host);
    return;
  }

  // Diffing against renderWordChips output keeps the chip markup (times, escaping, 400-chip cap) identical
  const fresh = document.createElement("template");
  fresh.innerHTML = html;
  const chips = details.querySelector(".word-chips");
  const current = [...chips.children];
  const next = [...fresh.content.querySelector(".word-chips").children];
  let same = 0;
  while (same < current.length && same < next.length && current[same].isEqualNode(next[same])) same++;
  if (same === current.length && same === next.length) return;

  details.querySelector("summary .mono").textContent = String(words.length);
  const { scrollTop } = chips;
  wireWordChips(fresh.content);
  current.slice(same).forEach((el) => el.remove());
  chips.append(...next.slice(same));
  chips.scrollTop = scrollTop;
}

/** Repaint only the live regions of the Dictate view; the structural key guarantees the rest is current. */
function patchDictateLive(root, state) {
  const { dictation } = state;
  const isListening = isListeningPhase(dictation.phase);
  patchTranscript(root.querySelector(".transcript-surface"), state);
  patchTimestamps(root.querySelector("[data-live-timestamps]"), dictation.words);
  setLiveHtml(root.querySelector("[data-live-words]"), liveWordsHtml(dictation, isListening));
  setLiveHtml(root.querySelector("[data-live-lid]"), liveLidHtml(dictation, isListening));

  const actions = root.querySelector("[data-live-actions]");
  if (actions) actions.hidden = !liveText(dictation).full;

  const timer = formatTimer(dictation.elapsedMs);
  root.querySelectorAll("[data-live-timer]").forEach((el) => {
    if (el.textContent !== timer) el.textContent = timer;
  });
}

/* ==========================================================================
   Studio mount + shell
   ========================================================================== */
export function mountStudio(root) {
  const localUi = {
    lastRoute: null,
    settingsTab: "general",
    historyQuery: "",
    historySource: "all",
    historyLimit: HISTORY_PAGE,
    historyFound: null, // the answer of the app: { wish, key, items, total }
    selectedHistoryId: store.getState().history[0]?.id || null,
    historyViewMode: "cleaned", // "cleaned" | "diff" | "raw"
    modelQuery: "",
    modelRegion: "all",
    selectedProfileId: "code",
    selectedActionId: "dictate.primary",
    dictTab: "terms",
    onboardingStep: 1,
    langOpen: null,
    langQuery: "",
    langsDeclined: [],
    customImportOpen: false,
    customImportText: "",
    permPending: {},
    rewriteTest: null,
    meterLevels: null,
  };

  let activeCleanups = [];
  let prevStructuralKey = null;
  // Slider drag lock. Re-rendering mid-drag would replace the thumb the pointer is holding, so while a
  // fader moves only that fader repaints in place. The live HUD stage has its own store subscription and
  // keeps updating; the Studio catches up in one render on release.
  const drag = { active: false, pointerDown: false, pending: false, timer: 0 };

  const press = holdWhilePressed(() => render(store.getState()));

  function releaseDrag() {
    clearTimeout(drag.timer);
    if (!drag.active) return;
    drag.active = false;
    if (!drag.pending) return;
    drag.pending = false;
    render(store.getState());
  }
  function onRangePointerDown(ev) {
    if (!isRangeInput(ev.target)) return;
    clearTimeout(drag.timer);
    drag.active = true;
    drag.pointerDown = true;
  }
  function onRangeInput(ev) {
    if (!isRangeInput(ev.target)) return;
    drag.active = true;
    syncRange(ev.target);
    clearTimeout(drag.timer);
    // Keyboard and assistive tech normally follow with "change"; the timer covers engines that do not
    if (!drag.pointerDown) drag.timer = setTimeout(releaseDrag, 250);
  }
  function onRangeChange(ev) {
    if (!isRangeInput(ev.target)) return;
    drag.pointerDown = false;
    releaseDrag();
  }
  function onPointerEnd() {
    if (!drag.pointerDown) return;
    drag.pointerDown = false;
    // "change" fires after pointerup and must still reach the live input (asr.setConfig listens for it)
    clearTimeout(drag.timer);
    drag.timer = setTimeout(releaseDrag, 40);
  }
  root.addEventListener("pointerdown", onRangePointerDown);
  root.addEventListener("input", onRangeInput, true);
  root.addEventListener("change", onRangeChange);
  window.addEventListener("pointerup", onPointerEnd);
  window.addEventListener("pointercancel", onPointerEnd);
  window.addEventListener("blur", onPointerEnd);

  function onOutsideLangPointerDown(ev) {
    if (!localUi.langOpen) return;
    const t = ev.target;
    if (t instanceof Element && t.closest(".lang-picker")) return;
    localUi.langOpen = null;
    localUi.langQuery = "";
    store.update(() => {});
  }
  function onGlobalEscape(ev) {
    if (ev.key !== "Escape") return;
    if (!localUi.langOpen) {
      // The guide closes as with its X. A dictation that is being tried there gets the key first
      if (!isListeningPhase(store.getState().dictation.phase)) root.querySelector("[data-onboard-close]")?.click();
      return;
    }
    localUi.langOpen = null;
    localUi.langQuery = "";
    store.update(() => {});
  }
  /** Ctrl+A belongs to a text field or to the text it is pressed in, never to the whole window. */
  function selectAllHere(ev) {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || (ev.code !== "KeyA" && ev.key.toLowerCase() !== "a")) return;
    const at = document.activeElement;
    if (at?.matches("textarea, input:not([type=range], [type=checkbox], [type=radio])")) return;
    ev.preventDefault();
    const text = at?.closest(".transcript-surface")?.querySelector(".transcript-body");
    if (text) getSelection().selectAllChildren(text);
  }
  function onNativeFileDrop(ev) {
    const paths = Array.isArray(ev.detail?.paths) ? ev.detail.paths.filter(Boolean) : [];
    if (!paths.length) return;
    store.update((s) => {
      s.activeRoute = "dictate";
      s.captureTab = "files";
      s.dictation.meetingMode = false;
    });
    enqueueFiles(paths, store.getState().dictation.activeLangSetting || "auto");
  }
  document.addEventListener("pointerdown", onOutsideLangPointerDown, true);
  document.addEventListener("keydown", onGlobalEscape);
  document.addEventListener("keydown", selectAllHere);
  window.addEventListener("bloodhush-native-file-drop", onNativeFileDrop);

  function runCleanups() {
    for (const fn of activeCleanups) {
      try { fn(); } catch { /* ignore */ }
    }
    activeCleanups = [];
  }

  function render(state) {
    if (drag.active) {
      drag.pending = true;
      return;
    }

    // A route applies its Settings tab once, on change; tab clicks then own the tab until the next route
    const { section, tab } = resolveRoute(state.activeRoute);
    if (state.activeRoute !== localUi.lastRoute) {
      if (tab) localUi.settingsTab = tab;
      localUi.lastRoute = state.activeRoute;
    }

    // The list of microphones is as old as the last look at it: one may have been plugged in since
    const showsMics = section === "settings" && localUi.settingsTab === "general";
    if (showsMics && !localUi.showedMics) rpc("audio.refreshMics").catch(() => {});
    localUi.showedMics = showsMics;

    // One reading when the tab opens, none by a clock, and none while it is closed
    const showsReceipt = section === "settings" && localUi.settingsTab === "receipt";
    if (!showsReceipt) localUi.app = null;
    else if (!localUi.app) measure(localUi);

    // Auto-clear permission waiting rows the instant permissions.changed marks a permission granted
    for (const kind of Object.keys(localUi.permPending)) {
      const now = state.permissions?.[kind];
      // macOS says "denied" also before anybody was asked; a desktop says it when the person said no
      const saidNo = String(state.platform).startsWith("linux") && now === "denied" && localUi.permSeen?.[kind] !== "denied";
      if (isAllowed(now) || saidNo) delete localUi.permPending[kind];
    }
    localUi.permSeen = { ...state.permissions };

    // Streaming fast path: nothing structural changed, so the shell, toolbar, meter canvas and HUD preview stay mounted
    const structuralKey = computeStructuralKey(state, localUi, section);
    const liveSurface = section === "dictate" && state.captureTab !== "files"
      ? root.querySelector(".transcript-surface[data-live-transcript]")
      : null;
    if (structuralKey === prevStructuralKey) {
      if (liveSurface) {
        patchDictateLive(root, state);
        return;
      }
      if (root.firstElementChild) {
        const recordings = root.querySelector("[data-recordings]");
        if (recordings) patchRecordings(recordings, state);
        const timer = formatTimer(state.dictation.elapsedMs);
        root.querySelectorAll("[data-live-timer]").forEach((el) => {
          if (el.textContent !== timer) el.textContent = timer;
        });
        return;
      }
    }
    if (root.firstElementChild && press.holds()) return;
    prevStructuralKey = structuralKey;

    const followLive = Boolean(liveSurface) && isNearBottom(liveSurface);
    // While the rows are still in the page: one whose button goes away can keep the focus
    if (localUi.recordings?.isConnected) patchRecordings(localUi.recordings, state);
    const continuity = captureContinuity(root);
    runCleanups();
    const scrollKey = section === "settings" ? `settings-${localUi.settingsTab}` : section;

    // The guide would cover the banner that says the app is gone
    const showOnboarding = state.showOnboarding && state.connectionMode !== "offline";
    root.innerHTML = `
      <div class="studio-shell"${showOnboarding ? " inert" : ""}>
        <aside class="studio-sidebar" aria-label="Sidebar">
          <div class="sidebar-traffic-bay" data-window-drag aria-hidden="true"></div>
          <div class="brand-lockup">
            <div class="brand-mark">${icon("bloodhush-mark", { size: 18 })}</div>
            <div class="brand-wordmark ltr-isolate" role="img" aria-label="${escapeHtml(BRAND.wordmark)}">${BRAND.wordmarkSvg}</div>
          </div>
          <nav aria-label="Sections">
            <ul class="nav-list">
              ${NAV_ITEMS.map((item) => `
                <li>
                  <button type="button" class="nav-item" data-nav="${item.id}" aria-current="${section === item.id ? "page" : "false"}" title="${item.label}">
                    ${icon(item.iconName, { size: 16 })}
                    <span class="nav-label ui-prose">${item.label}</span>
                  </button>
                </li>
              `).join("")}
            </ul>
          </nav>
        </aside>

        ${renderTopbar(state, localUi, section)}

        <main class="studio-main" id="studio-main" data-keep-scroll="main-${scrollKey}">
          <div class="studio-container" id="studio-view-host">
            ${renderConnectionBanner(state)}
            ${state.dataNotice ? `
              <div class="notice-bar notice-long" role="status">
                <span class="ui-prose">${escapeHtml(state.dataNotice)}</span>
                <button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="data-notice-read" aria-label="Dismiss notice" title="Dismiss">${icon("x", { size: 13 })}</button>
              </div>
            ` : ""}
            ${renderKeyNews(state, localUi)}
            ${renderSection(section, state, localUi)}
          </div>
        </main>
      </div>

      ${showOnboarding ? renderOnboardingModal(state, localUi) : ""}

      <div class="toast-host" aria-live="polite" aria-atomic="true">
        ${state.toasts.map((t) => `
          <div class="toast">
            ${icon(t.kind === "error" ? "alert" : "check", { size: 15 })}
            <span class="ui-prose">${escapeHtml(t.message)}</span>
            ${t.action ? `<button type="button" class="btn btn-sm" data-toast-action="${escapeHtml(t.id)}">${escapeHtml(t.action.label)}</button>` : ""}
          </div>
        `).join("")}
      </div>
    `;

    root.querySelectorAll("[data-toast-action]").forEach((btn) => btn.addEventListener("click", () => {
      const toast = store.getState().toasts.find((t) => t.id === btn.dataset.toastAction);
      store.update((s) => { s.toasts = s.toasts.filter((t) => t !== toast); });
      toast?.action.run();
    }));
    wireShellEvents(root, state, localUi);
    const viewHost = root.querySelector("#studio-view-host");
    if (viewHost) {
      wireViewEvents(viewHost, state, localUi, activeCleanups);
    }
    const onboardRoot = root.querySelector("#onboarding-root");
    if (onboardRoot) {
      wireOnboardingEvents(onboardRoot, state, localUi, activeCleanups);
    }

    restoreContinuity(root, continuity);

    // The guide lies over everything, so the keyboard belongs to it. The dialog itself, not its first button: a system
    // that gives the focus to that one shows its tooltip without any mouse
    const guide = onboardRoot?.querySelector(".modal-dialog");
    if (guide && !guide.contains(document.activeElement)) guide.focus({ preventScroll: true });

    // A commit or phase change can bring new text with it: keep following if the reader was at the end
    const surface = followLive ? root.querySelector("[data-live-transcript]") : null;
    if (surface) surface.scrollTop = surface.scrollHeight;
  }

  let permRefreshInFlight = false;
  async function refreshPermissionsNow() {
    if (permRefreshInFlight) return;
    const st = store.getState();
    if (!permissionKinds(st).length) return;
    permRefreshInFlight = true;
    try {
      const next = await rpc("permissions.refresh", {});
      if (next && typeof next === "object") {
        store.update((s) => Object.assign(s.permissions, next));
      }
    } catch { /* ignore transient refresh errors */ } finally {
      permRefreshInFlight = false;
    }
  }
  const onWindowFocusRefresh = () => {
    if (document.visibilityState === "hidden") return;
    refreshPermissionsNow();
    if (store.getState().audio.noMicrophone) rpc("audio.refreshMics").catch(() => {}); // one may be there by now
  };
  window.addEventListener("focus", onWindowFocusRefresh);
  document.addEventListener("visibilitychange", onWindowFocusRefresh);

  const unsub = store.subscribe((st) => render(st));
  render(store.getState());

  return () => {
    unsub();
    clearTimeout(drag.timer);
    press.stop();
    window.removeEventListener("focus", onWindowFocusRefresh);
    document.removeEventListener("visibilitychange", onWindowFocusRefresh);
    root.removeEventListener("pointerdown", onRangePointerDown);
    root.removeEventListener("input", onRangeInput, true);
    root.removeEventListener("change", onRangeChange);
    window.removeEventListener("pointerup", onPointerEnd);
    window.removeEventListener("pointercancel", onPointerEnd);
    window.removeEventListener("blur", onPointerEnd);
    document.removeEventListener("pointerdown", onOutsideLangPointerDown, true);
    document.removeEventListener("keydown", onGlobalEscape);
    document.removeEventListener("keydown", selectAllHere);
    window.removeEventListener("bloodhush-native-file-drop", onNativeFileDrop);
    clearTimeout(customHudSyncTimer);
    runCleanups();
    localUi.recorder?.end();
  };
}

function renderTopbar(state, localUi, section) {
  const isListening = isListeningPhase(state.dictation.phase);
  const downloads = getActiveDownloads(state);
  const nextTheme = store.resolveEffectiveTheme() === "light" ? "dark" : "light";

  return `
    <header class="studio-topbar" data-window-drag>
      <div class="topbar-start">
        <h1 class="topbar-title">${NAV_ITEMS.find((n) => n.id === section).label}</h1>
        ${downloads.count > 0 ? `
          <button type="button" class="badge topbar-dl-pill" data-nav="languages" title="${escapeHtml(downloads.names.join(", "))}">
            ${spinnerSvg(11)}
            <span class="ltr-isolate">Downloading ${downloads.avgPct}%</span>
          </button>
        ` : ""}
      </div>

      <div class="topbar-actions">
        ${hasFloatingHud(state) ? `<button type="button" class="btn btn-sm btn-ghost topbar-icon-btn" data-action="topbar-toggle-hud" aria-pressed="${Boolean(state.hudVisible)}" aria-label="Floating HUD" title="Floating HUD">
          ${icon("notch", { size: 15 })}
        </button>` : ""}
        <button type="button" class="btn btn-sm btn-ghost topbar-icon-btn" data-action="toggle-theme" aria-label="Use ${nextTheme} theme" title="Use ${nextTheme} theme">
          ${icon(nextTheme === "dark" ? "moon" : "sun", { size: 14 })}
        </button>
        <button type="button" class="btn btn-sm ${isListening ? "btn-primary" : ""}" data-action="quick-dictate">
          ${isListening
            ? `<span class="rec-dot" aria-hidden="true"></span> Stop <span class="ltr-isolate" data-live-timer>${formatTimer(state.dictation.elapsedMs)}</span>`
            : `${icon("mic", { size: 13 })} Dictate`}
        </button>
        ${state.connectionMode === "http" ? `<button type="button" class="btn btn-sm btn-ghost" data-action="quit-app" title="Quit ${escapeHtml(BRAND.name)}. Closing this page leaves it running.">Quit</button>` : ""}
      </div>
    </header>
  `;
}

function renderSection(section, state, localUi) {
  switch (section) {
    case "history":   return renderHistoryView(state, localUi);
    case "languages": return renderLanguagesView(state, localUi);
    case "style":     return renderStyleView(state, localUi);
    case "settings":  return renderSettingsView(state, localUi);
    default:          return renderDictateView(state, localUi);
  }
}

/* ==========================================================================
   Shared rows: live permissions and the dictation error banner
   ========================================================================== */
const PERMISSIONS = {
  microphone: {
    title: "Microphone",
    hint: "Records speech while you dictate",
    pane: "Privacy & Security › Microphone",
    subHint: "",
  },
  accessibility: {
    title: "Auto-Paste",
    hint: "Optional. Puts the text at your cursor. Without it the text goes to your clipboard.",
    pane: "Privacy & Security › Accessibility. On macOS 27.3 the page is called System & App Protection Override",
    subHint: `Switch ${BRAND.name} on. Not in the list? Press + and choose it in Applications. On macOS 27.3 then press Choose Apps, add the apps you write in and set each one to Always. With Ask First, macOS asks you once a day.`,
    again: `Already in the list? After an update macOS wants it anew: select ${BRAND.name}, press −, then press + and choose it in Applications.`,
  },
  inputMonitoring: {
    title: "Global Hotkeys",
    hint: "Detects your shortcuts in any app",
    pane: "Privacy & Security › Input Monitoring",
    subHint: `Switch ${BRAND.name} on. Not in the list? Press + and choose it in Applications. If macOS wants to quit it, press Quit & Reopen or Later: both work.`,
    again: `Already switched on? After an update macOS wants it anew: select ${BRAND.name}, press −, then press + and choose it in Applications. Off and on is not enough.`,
  },
};

/** What the permission is called, what it is for, and where to give it, in the words of this system. */
function permissionMeta(kind, platform) {
  const mac = PERMISSIONS[kind];
  if (platform === "macos") return { ...mac, how: `Enable ${BRAND.name} in ${mac.pane}`, settings: true };
  const { title, hint } = mac;
  if (kind === "accessibility") {
    // GNOME calls it "Remote Desktop", does not name the app, and "Share" stays grey until its switch is on
    const how = "Your desktop asks once. If you see “Allow Remote Interaction”, turn it on, then press “Share”.";
    return { title, hint, how, before: `To put the text at the cursor: ${how[0].toLowerCase()}${how.slice(1)}`, denied: "Text is copied, and you press Ctrl+V. To paste by itself, allow it here.", settings: false };
  }
  return platform === "windows"
    ? { title, hint, how: "In Windows Settings › Privacy & security › Microphone, switch on “Let desktop apps access your microphone”", settings: true }
    : { title, hint, how: `Allow the microphone for ${BRAND.name} in the privacy settings of your desktop`, settings: false };
}

const systemName = (platform) => ({ macos: "macOS", windows: "Windows" }[platform] || "Your desktop");

function renderPermissionBadge(kind, status) {
  if (status === "granted") {
    return `<span class="badge badge-success">${icon("check", { size: 12 })} Granted</span>`;
  }
  if (status === "chosen_apps") {
    return `<span class="badge">Chosen Apps</span>`;
  }
  if (status === "restricted") {
    return `<span class="badge badge-warning">Restricted</span>`;
  }
  if (status === "denied") {
    // macOS does not distinguish "never asked" from "denied" for Accessibility / Input Monitoring;
    // show a calm neutral "Not Enabled" instead of an alarming red "Denied" for optional auto-paste.
    if (kind === "accessibility" || kind === "inputMonitoring") {
      return `<span class="badge">Not Enabled</span>`;
    }
    return `<span class="badge badge-danger">Denied</span>`;
  }
  return "";
}

/** The permissions this system knows. Outside macOS the key has its own place: Settings, Shortcuts. */
function permissionKinds(state) {
  const kinds = ["microphone", "accessibility", ...(state.platform === "macos" ? ["inputMonitoring"] : [])];
  return kinds.filter((kind) => !["not_required", "not_applicable"].includes(state.permissions?.[kind]));
}

const NO_MICROPHONE = "No microphone found. Connect one.";
const noMicrophoneButton = `<button type="button" class="btn btn-sm" data-action="refresh-mics">Check Again</button>`;

function renderPermissionRows(state, localUi) {
  return permissionKinds(state).map((kind) => {
    const meta = permissionMeta(kind, state.platform);
    const status = state.permissions?.[kind] || "not_determined";
    const allowed = isAllowed(status);
    if (kind === "microphone" && allowed && state.audio.noMicrophone) return `
      <div class="perm-row" data-perm-row="${kind}">
        <div class="row-between"><span class="ui-prose">${meta.title}</span>${noMicrophoneButton}</div>
        <span class="text-xs muted ui-prose" role="status">${NO_MICROPHONE}</span>
      </div>
    `;
    const pending = allowed ? null : (localUi.permPending[kind] || null);
    const note = allowed || pending ? "" : status === "denied" ? meta.denied : meta.before;
    return `
      <div class="perm-row" data-perm-row="${kind}" title="${escapeHtml(meta.hint)}">
        <div class="row-between">
          <span class="ui-prose">${meta.title}</span>
          <div class="row">
            ${renderPermissionBadge(kind, status)}
            ${allowed ? "" : (pending === "listening" ? `
              <button type="button" class="btn btn-sm" data-refresh-perm="${kind}">Check Again</button>
            ` : `
              <button type="button" class="btn btn-sm" data-req-perm="${kind}" ${pending === "opening" ? `aria-busy="true"` : ""}>${pending === "opening" ? "Opening…" : "Grant"}</button>
            `)}
            ${meta.settings ? `<button type="button" class="btn btn-sm btn-ghost" data-open-perm-settings="${kind}">Open Settings</button>` : ""}
          </div>
        </div>
        ${note ? `<span class="text-xs muted ui-prose">${escapeHtml(note)}</span>` : ""}
        ${status === "chosen_apps" ? `
          <span class="text-xs muted ui-prose">Pastes in the apps you set to Always. With Ask First, macOS asks you once a day. In other apps the text goes to your clipboard.</span>
        ` : ""}
        ${pending ? `
          <div class="perm-helper" role="status" aria-live="polite">
            <div class="perm-helper-copy">
              <span class="ui-prose">${escapeHtml(meta.how)}</span>
              ${[meta.subHint, meta.again].filter(Boolean).map((t) => `<span class="perm-helper-sub ui-prose">${escapeHtml(t)}</span>`).join("")}
            </div>
            <div class="row" style="gap:6px;flex-shrink:0">
              <span class="perm-listening"><span class="perm-pulse-dot" aria-hidden="true"></span> Waiting…</span>
              <button type="button" class="btn btn-sm btn-ghost btn-icon" data-cancel-perm="${kind}" aria-label="Dismiss permission helper" title="Dismiss">${icon("x", { size: 13 })}</button>
            </div>
          </div>
        ` : ""}
      </div>
    `;
  }).join("");
}

/** Says so when nobody listens behind this page, or when what it shows is made up. */
function renderConnectionBanner(state) {
  if (state.connectionMode === "offline") {
    return `
      <div class="error-banner" role="alert">
        <div class="row banner-message">${icon("alert", { size: 16 })}<span class="ui-prose">${escapeHtml(OFFLINE_MESSAGE)} Until then nothing is written here.</span></div>
        <button type="button" class="btn btn-sm" data-action="reconnect">Retry</button>
      </div>
    `;
  }
  if (state.openElsewhere) {
    return `<div class="notice-bar" role="status"><span class="ui-prose">${escapeHtml(BRAND.name)} is open in another tab. Click here to go on in this one.</span></div>`;
  }
  if (state.connectionMode === "demo") {
    return `<div class="notice-bar" role="status"><span class="ui-prose">Sample. The app is not connected, and every text here is made up.</span></div>`;
  }
  return "";
}

/** Normalise `lastError` (string or object) into its message, code and the fix-it action to offer. */
function resolveError(err) {
  const obj = typeof err === "string" ? { message: err } : err;
  const code = String(obj.code || "");
  const action = obj.action
    || (/MODEL|SILERO|LANG_PACK|ASR_/i.test(code) ? "open_models" : null)
    || (/PERM|MIC/i.test(code) ? "open_settings" : null);
  return { code, message: obj.message || "Dictation failed", action, lang: obj.lang || "" };
}

/** The language that the button of an error downloads: the missing one, or the first of all when there is none at all. */
function packToInstall(state, lang) {
  const pack = lang
    ? state.models.packs.find((p) => p.languages?.includes(lang))
    : countInstalledPacks(state) === 0 && state.models.packs.find((p) => p.id === STARTER_PACK_ID);
  if (!pack || pack.status === "installed" || isBusyStatus(pack.status)) return null;
  const name = lang ? state.languageOptions.find((l) => l.code === lang)?.labelEn || plainName(pack.nameEn) : "English";
  return { id: pack.id, name };
}

function renderErrorBanner(err, state) {
  const { code, message, action, lang } = resolveError(err);
  const missing = action === "open_models" ? packToInstall(state, lang) : null;
  return `
    <div class="error-banner" role="alert">
      <div class="row banner-message">
        ${icon("alert", { size: 16 })}
        <span class="truncate ui-prose" title="${escapeHtml(code ? `${message} (${code})` : message)}">${escapeHtml(message)}</span>
      </div>
      <div class="row">
        ${action === "open_models" ? `
          ${missing ? `<button type="button" class="btn btn-sm" data-error-action="install" data-pack="${escapeHtml(missing.id)}">Install ${escapeHtml(missing.name)}</button>` : ""}
          <button type="button" class="btn btn-sm btn-ghost" data-error-action="open-models">Languages</button>
        ` : action === "open_settings" ? `
          <button type="button" class="btn btn-sm" data-error-action="open-settings">${permissionKinds(state).length ? "Permissions" : "Settings"}</button>
          ${["macos", "windows"].includes(state.platform) ? `
            <button type="button" class="btn btn-sm btn-ghost" data-error-action="open-os-settings">System Settings</button>
          ` : ""}
        ` : ""}
        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="dismiss-error" aria-label="Dismiss" title="Dismiss">${icon("x", { size: 14 })}</button>
      </div>
    </div>
  `;
}

/* ==========================================================================
   Dictate
   ========================================================================== */
function renderDictateView(state, localUi) {
  const { dictation, captureTab } = state;
  const isListening = isListeningPhase(dictation.phase);
  const error = dictation.lastError;
  // The error banner already offers the install when a missing model is what failed
  const showInstallNotice = state.connectionMode !== "offline" && countInstalledPacks(state) === 0 && !(error && resolveError(error).action === "open_models");
  const canFlipLang = Boolean(state.ui.secondaryLanguage) || countInstalledPacks(state) >= 2;

  return `
    <div class="dictate-toolbar">
      <div class="row-wrap">
        ${segmented("Source", "capture-tab", [["scratchpad", "Live"], ["meeting", "Meeting"], ["files", "Files"]], captureTab, { tabs: true })}
        ${renderLanguagePicker(state, { scope: "capture", query: localUi.langQuery, open: localUi.langOpen === "capture", value: dictation.activeLangSetting || "auto" })}
        ${canFlipLang ? `<button type="button" class="btn btn-sm btn-ghost" data-action="flip-language" title="Flip active language">${icon("rotate-ccw", { size: 13 })} Flip</button>` : ""}
        <select class="select" id="capture-profile-select" aria-label="Profile" title="Profile">
          ${selectOptions([["", `Automatic · ${profileLabel(state, dictation.activeProfileId || getActiveProfile(state).id)}`], ...state.profiles.map((p) => [p.id, profileLabel(state, p.id)])], dictation.pinnedProfileId || "")}
        </select>
      </div>
      <div class="row">
        ${isListening ? `<canvas id="capture-spectrum" width="96" height="22" aria-hidden="true"></canvas>` : ""}
        <button type="button" class="btn btn-primary" data-action="quick-dictate">
          ${isListening ? `<span class="rec-dot" aria-hidden="true"></span> Stop` : `${icon("mic", { size: 14 })} Dictate`}
        </button>
      </div>
    </div>

    ${error ? renderErrorBanner(error, state) : ""}
    ${renderPermissionNotice(state)}
    ${renderNoKeyNotice(state)}
    ${showInstallNotice ? renderInstallNotice(state) : ""}
    ${renderLanguageNotice(state, localUi)}
    ${dictation.clipboardOnlyNotice ? renderClipboardNotice(dictation.clipboardOnlyNotice) : ""}
    ${captureTab === "files" ? renderFilesPanel(state) : renderTranscriptPanel(state, isListening)}
  `;
}

/** What the app cannot do for want of a permission: the key, and pasting if it ever worked. */
function missingPermissions(state) {
  if (state.platform !== "macos" || !["native", "http"].includes(state.connectionMode)) return [];
  const p = state.permissions || {};
  return [
    ...(isAllowed(p.inputMonitoring) ? [] : ["inputMonitoring"]),
    ...(isAllowed(p.accessibility) || !state.hasPasted ? [] : ["accessibility"]),
  ];
}

function renderPermissionNotice(state) {
  const missing = missingPermissions(state);
  if (!missing.length) return "";
  const what = missing.length === 2 ? "The key and pasting do not work" : missing[0] === "accessibility" ? "Pasting does not work" : "The key does not work";
  return `
    <div class="notice-bar" role="status" data-permission-notice>
      <span class="ui-prose">${what}: macOS needs your permission${state.hasPasted ? " again" : ""}.</span>
      <button type="button" class="btn btn-sm" data-action="fix-permissions">Show How</button>
    </div>
  `;
}

/** The guide was left early, or the desktop has lost the key: nothing else says that there can be one. */
function renderNoKeyNotice(state) {
  if (state.keyMode !== "desktop_setup" || state.keyNews || state.showOnboarding || state.connectionMode !== "native") return "";
  return `
    <div class="notice-bar" role="status" data-no-key-notice>
      <span class="ui-prose">No key yet: you can dictate from this window only. With a key it works in any app. If your desktop asks, allow it.</span>
      ${setupKeyButton}
    </div>
  `;
}

/** Something about the language stood in the way of the text. While someone speaks there is no button: it can wait. */
function renderLanguageNotice(state, localUi) {
  const { dictation: d, models } = state;
  const speaking = isListeningPhase(d.phase);
  const sug = d.lidSuggestion && !localUi.langsDeclined.includes(d.lidSuggestion.lang) ? d.lidSuggestion : null;
  const pack = sug && models.packs.find((p) => p.id === sug.packId);
  const name = sug ? escapeHtml(nameOfLang(sug.lang)) : "";
  let text = "";
  let button = "";
  if (d.unopenedLang) {
    text = escapeHtml(languageNews(state));
  } else if (sug && missingLang(state)) {
    text = `Sounds like ${name}, which is not installed.${speaking ? "" : " Some words may be wrong."}`;
    button = isBusyStatus(pack.status) ? "" : `<button type="button" class="btn btn-sm" data-lang-install="${escapeHtml(sug.packId)}">Install ${name}</button>`;
  } else if (pack && !speaking) {
    text = `Sounds like ${name}, which is not in Languages to Detect.`;
    button = `<button type="button" class="btn btn-sm" data-lang-add="${escapeHtml(sug.lang)}">Add ${name}</button>`;
  } else if (d.phase === "committed" && d.finalText && d.activeLangSetting === "auto" && state.asr.enableTinylid && models.core.tinyLid === "available") {
    text = `Language detection is not installed. This is written as ${escapeHtml(nameOfLang(d.detectedLang || "en"))}.`;
    button = `<button type="button" class="btn btn-sm" data-action="install-language-detection">Install</button>`;
  }
  if (!text) return "";
  return `
    <div class="notice-bar" role="status" data-language-notice>
      <span class="ui-prose">${text}</span>
      ${speaking ? "" : `
        <div class="row">
          ${button}
          ${d.unopenedLang || sug ? `<button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="dismiss-language-notice" aria-label="Dismiss notice" title="Dismiss">${icon("x", { size: 13 })}</button>` : ""}
        </div>
      `}
    </div>
  `;
}

function renderClipboardNotice(notice) {
  return `
    <div class="notice-bar" role="status">
      <span class="truncate ui-prose" title="${escapeHtml(notice)}">${escapeHtml(notice)}</span>
      <button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="dismiss-clipboard-notice" aria-label="Dismiss notice" title="Dismiss">${icon("x", { size: 13 })}</button>
    </div>
  `;
}

function renderInstallNotice(state) {
  const english = state.models.packs.find((p) => p.id === STARTER_PACK_ID);
  return `
    <div class="notice-bar" role="status">
      <span class="ui-prose">No language installed</span>
      <div class="row">
        ${english && isBusyStatus(english.status)
          ? renderDownloadProgressControl(english.id, english.status, english.progress, english.speedBps)
          : `<button type="button" class="btn btn-sm" data-action="quick-install-starter">Install English</button>`}
        <button type="button" class="btn btn-sm btn-ghost" data-nav="languages">Languages</button>
      </div>
    </div>
  `;
}

/** The key where one works; elsewhere the button. */
function renderHowToStart(state) {
  if (!state.keyMode) return ""; // not known yet: say nothing that changes a moment later
  if (!keyWorks(state)) return `<span class="ui-prose">Press Dictate and speak</span>`;
  if (!desktopHasKey(state)) return renderStartKey(state);
  return `<span class="row">${renderStartKey(state)}<span class="ui-prose">${state.keyMode === "desktop_hold" ? "Hold and speak" : "Press, speak, press again"}</span></span>`;
}

/* Live-region markup, shared by the full render below and patchDictateLive so the two cannot drift. */
const transcriptDir = ({ dictation, ui }, full) => {
  if (!full) return ui.uiDirection;
  if (dictation.parts?.length > 1) return dictation.parts[0].rtl ? "rtl" : "ltr";
  return dictation.detectedLangRtl ? "rtl" : "auto";
};

const liveHtmlOf = (body, tail) => `<span class="transcript-body">${escapeHtml(body)}</span>${tail ? ` <span class="transcript-tail">${escapeHtml(tail)}</span>` : ""}`;

function transcriptHtml(state) {
  const { body, tail, full } = liveText(state.dictation);
  if (full) {
    const parts = liveParts(state.dictation, liveHtmlOf);
    return parts.length ? partsHtml(parts) : liveHtmlOf(body, tail);
  }
  return `<div class="quiet-empty">${icon("mic", { size: 22 })}${renderHowToStart(state)}</div>`;
}

/** `timer` stays empty while patching: timers are synced on their own, so a clock tick never rewrites the count. */
function liveWordsHtml(dictation, isListening, timer = "") {
  const { full } = liveText(dictation);
  if (!full && !isListening) return "";
  const words = full ? full.split(/\s+/).length : 0;
  return `${words} ${words === 1 ? "word" : "words"}${isListening || dictation.elapsedMs > 0 ? ` · <span data-live-timer>${timer}</span>` : ""}`;
}

const liveLidHtml = (dictation, isListening) => (liveText(dictation).full || isListening ? lidPill(dictation) : "");

function renderTranscriptPanel(state, isListening) {
  const { dictation } = state;
  const { full } = liveText(dictation);

  return `
    <div class="transcript-surface bidi-text" dir="${transcriptDir(state, full)}" tabindex="0" aria-live="polite" data-live-transcript data-keep-scroll="dictate-transcript">${transcriptHtml(state)}</div>

    <div data-live-timestamps>${renderWordChips(dictation.words, { id: TIMESTAMPS_ID })}</div>

    <div class="transcript-footer">
      <div class="row" data-live-meta><span class="ltr-isolate" data-live-words>${liveWordsHtml(dictation, isListening, formatTimer(dictation.elapsedMs))}</span><span data-live-lid>${liveLidHtml(dictation, isListening)}</span></div>
      <div class="row" data-live-actions${full ? "" : " hidden"}>
        <button type="button" class="btn btn-sm" data-action="copy-scratchpad">${icon("copy", { size: 13 })} Copy</button>
        ${state.history.find((h) => h.id === dictation.transcriptId)?.receipt ? `<button type="button" class="btn btn-sm btn-ghost" data-action="open-receipt">Receipt</button>` : ""}
        <button type="button" class="btn btn-sm btn-ghost" data-action="clear-scratchpad">Clear</button>
      </div>
    </div>
  `;
}

/** What this system can read, such as ["wav"]. */
const readableTypes = (state) => state.supportedMediaExtensions.map((ext) => String(ext).trim().toLowerCase().replace(/^\./, "")).filter(Boolean);

/** The same in words: "WAV files", "MP3 and WAV files". */
function readableWords(state) {
  const names = readableTypes(state).map((ext) => ext.toUpperCase());
  return `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]} files`;
}

/** Those of `items` that can be read. The others are named. */
function onlyReadable(items, nameOf) {
  const state = store.getState();
  const types = readableTypes(state);
  const baseName = (item) => String(nameOf(item)).split(/[\\/]/).filter(Boolean).pop() || "";
  const good = items.filter((item) => types.some((ext) => baseName(item).toLowerCase().endsWith(`.${ext}`)));
  const bad = items.filter((item) => !good.includes(item)).map(baseName);
  if (bad.length) {
    const which = bad.length > 2 ? `${bad.length} of these files` : bad.join(" and ");
    store.pushToast(`${BRAND.name} cannot read ${which}. It reads ${readableWords(state)}.`, "error");
  }
  return good;
}

function renderFilesPanel(state) {
  const { fileJobs, connectionMode } = state;
  const exts = readableTypes(state);
  const acceptAttr = exts.map((ext) => `.${ext}`).join(",");
  return `
    <div class="dropzone${fileJobs.length ? " is-slim" : ""}" id="file-dropzone" title="Reads ${escapeHtml(readableWords(state))}">
      ${icon("upload", { size: fileJobs.length ? 18 : 22 })}
      <span class="ui-prose">Drop audio files</span>
      <span class="text-xs muted ui-prose">Reads ${escapeHtml(readableWords(state))}</span>
      <div class="row">
        ${connectionMode === "native" ? `
          <button type="button" class="btn" data-action="browse-audio-files">Choose Files</button>
        ` : `
          <label class="btn">
            Choose Files
            <input type="file" id="file-picker" accept="${escapeHtml(acceptAttr)}" multiple class="sr-only" />
          </label>
        `}
        ${connectionMode === "demo" ? `<button type="button" class="btn btn-ghost" data-action="demo-file-job">Sample</button>` : ""}
      </div>
    </div>
    ${fileJobs.length ? `<div class="inset-group" data-recordings></div>` : ""}
  `;
}

/* ==========================================================================
   History
   ========================================================================== */
const HISTORY_PAGE = 50;

const historyWish = (localUi) => JSON.stringify([localUi.historyQuery.trim(), localUi.historySource]);
const historyKey = (state, localUi) => JSON.stringify([historyWish(localUi), localUi.historyLimit, state.history.length, state.history[0]?.id]);

const historyEntry = (state, localUi, id) => state.history.find((h) => h.id === id) || localUi.historyFound?.items.find((h) => h.id === id);

/** Asks the app for what the History page shows: it knows every entry, the page only the newest. */
function findHistory(state, localUi) {
  const key = historyKey(state, localUi);
  if (!isLiveBackend() || !state.history.length || localUi.historyFound?.key === key || localUi.historyAsked === key) return;
  localUi.historyAsked = key;
  clearTimeout(localUi.historyTimer);
  localUi.historyTimer = setTimeout(async () => {
    const source = localUi.historySource === "all" ? {} : { source: localUi.historySource };
    let answer = null;
    try {
      answer = await rpc("history.query", { q: localUi.historyQuery.trim(), ...source, newestFirst: true, limit: localUi.historyLimit });
    } catch { /* the entries that the page holds stay */ }
    if (localUi.historyAsked !== key) return;
    const items = Array.isArray(answer?.items) ? answer.items.map(normalizeRecord) : null;
    localUi.historyAsked = "";
    if (!items) return;
    localUi.historyFound = { wish: historyWish(localUi), key, items, total: answer.totalMatched ?? items.length };
    localUi.historySeq = (localUi.historySeq || 0) + 1;
    store.update(() => {});
  }, localUi.historyQuery.trim() ? 120 : 0);
}

/** Date and time the way the person's system writes them. */
const whenLabel = (ms) => (ms > 0 ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(ms) : "");

const sourceFile = (item) => item.sourceFile || item.unfinishedFile || "";

/** Sorts by date in any folder, and every system accepts it: "2027-01-02 14-05 interview.txt" */
function exportName(item, format) {
  const d = new Date(item.createdAtMs || Date.now());
  const two = (n) => String(n).padStart(2, "0");
  const when = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}`;
  const chars = [...sourceFile(item).replace(/\.[^.]*$/, "").replace(/[\\/<>:"|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim()];
  while (new TextEncoder().encode(chars.join("")).length > 180) chars.pop(); // file systems count bytes, and stop at 255
  return `${[when, chars.join("").trim()].filter(Boolean).join(" ")}.${format}`;
}

function renderHistoryView(state, localUi) {
  if (!state.history.length) {
    return `
      <div class="quiet-empty">
        ${icon("history", { size: 22 })}
        <span class="ui-prose">No recordings</span>
        <button type="button" class="btn" data-nav="dictate">Dictate</button>
      </div>
    `;
  }

  // The page holds only the newest entries. The app searches all of them (findHistory); until it answers, these do
  const found = localUi.historyFound?.wish === historyWish(localUi) ? localUi.historyFound : null;
  const waits = !found && isLiveBackend();
  const q = localUi.historyQuery.trim().toLowerCase();
  const filtered = found?.items || state.history.filter((item) => {
    if (localUi.historySource !== "all") {
      if (localUi.historySource === "dictation" || localUi.historySource === "mic") {
        if (item.source !== "mic" && item.source !== "dictation") return false;
      } else if (item.source !== localUi.historySource) {
        return false;
      }
    }
    if (!q) return true;
    return (
      item.cleanedText.toLowerCase().includes(q) ||
      sourceFile(item).toLowerCase().includes(q) ||
      item.rawText.toLowerCase().includes(q) ||
      langsOf(item).some((l) => l.toLowerCase().includes(q)) ||
      item.profileId.toLowerCase().includes(q)
    );
  });
  const selected = filtered.find((h) => h.id === localUi.selectedHistoryId) || filtered[0] || null;
  if (selected) localUi.selectedHistoryId = selected.id;
  // The list names the recording where the profile would stand; the text beside it has room for both
  const metaLine = (item, full) => [
    whenLabel(item.createdAtMs) ? `<bdi>${escapeHtml(whenLabel(item.createdAtMs))}</bdi>` : "",
    sourceFile(item) ? `<bdi class="history-file" title="${escapeHtml(sourceFile(item))}">${escapeHtml(sourceFile(item))}</bdi>` : "",
    full || !sourceFile(item) ? escapeHtml(profileLabel(state, item.profileId)) : "",
    `<span title="${escapeHtml(langNames(langsOf(item)))}">${escapeHtml(langMark(langsOf(item)))}</span>`, lengthWords(durSec(item) * 1000, true).replaceAll(" ", "\u00a0"), item.unfinishedFile ? "Not finished" : "",
  ].filter(Boolean).join(" · ");

  return `
    <div class="history-split">
      <div class="col">
        <input type="search" class="input" id="history-search" placeholder="Search" value="${escapeHtml(localUi.historyQuery)}" aria-label="Search history" />
        ${segmented("Source", "history-source", [["all", "All"], ["dictation", "Dictation"], ["meeting", "Meeting"], ["file", "Files"]], localUi.historySource, { tabs: true })}
        <div class="history-list" data-keep-scroll="history-list" role="listbox" aria-label="Recordings">
          ${filtered.map((item) => `
            <button type="button" class="history-row" role="option" aria-selected="${selected?.id === item.id}" data-history-id="${escapeHtml(item.id)}">
              <span class="bidi-text truncate" dir="${item.parts.length ? (item.parts[0].rtl ? "rtl" : "ltr") : item.rtl ? "rtl" : "auto"}">${escapeHtml(item.cleanedText || sourceFile(item))}</span>
              <span class="text-xs muted ltr-isolate">${metaLine(item, false)}</span>
            </button>
          `).join("")}
        </div>
        ${found && found.total > filtered.length ? `
          <div class="row-between">
            <span class="text-xs muted ui-prose">${filtered.length} of ${found.total}</span>
            <button type="button" class="btn btn-sm btn-ghost" data-action="history-more">Show More</button>
          </div>
        ` : ""}
      </div>

      ${selected ? `
        <section class="history-detail" aria-label="Transcript">
          <div class="row-between">
            ${segmented("View", "history-mode", [["cleaned", "Cleaned"], ["diff", "Diff"], ["raw", "Raw"]], localUi.historyViewMode, { tabs: true })}
            <span class="text-xs muted ltr-isolate">${metaLine(selected, true)}</span>
          </div>

          ${selected.unfinishedFile ? `
            <div class="notice-bar" role="status">
              <span class="ui-prose">Not finished: <span class="ltr-isolate">${escapeHtml(selected.unfinishedFile)}</span>. ${selected.cleanedText ? `The text ends at <span class="ltr-isolate">${placeIn(selected.durationMs)}</span>. Add the recording again to get all of it.` : "Nothing was written yet. Add the recording again."}</span>
            </div>
          ` : ""}
          <div class="transcript-surface bidi-text" dir="${selected.rtl ? "rtl" : "auto"}" tabindex="0" data-keep-scroll="history-${escapeHtml(selected.id)}-${localUi.historyViewMode}">${historyTextHtml(selected, localUi.historyViewMode)}</div>

          <div class="history-details">
            ${renderWordChips(selected.words, { id: "history-timestamps" })}
            ${receiptHtml(selected)}
          </div>

          <div class="transcript-footer">
            <div class="row-wrap">
              <button type="button" class="btn btn-sm" data-export-copy="${escapeHtml(selected.id)}">${icon("copy", { size: 13 })} Copy</button>
              ${["txt", "md", "srt", "vtt", "json"].map((fmt) => `
                <button type="button" class="btn btn-sm btn-ghost ltr-isolate" data-export-fmt="${fmt}" data-export-id="${escapeHtml(selected.id)}" title="Export ${fmt.toUpperCase()}">.${fmt}</button>
              `).join("")}
            </div>
            <button type="button" class="btn btn-sm btn-ghost btn-danger" data-delete-history="${escapeHtml(selected.id)}">${icon("trash", { size: 13 })} Delete</button>
          </div>
        </section>
      ` : `<div class="quiet-empty"><span class="ui-prose">${waits ? "Searching…" : "No matches"}</span></div>`}
    </div>
  `;
}

/** A text by its languages; without parts each paragraph takes its direction from its own first letters. */
function historyTextHtml(item, view) {
  if (view === "diff") return `<span class="transcript-body">${renderWordDiffHtml(item.rawText, item.cleanedText)}</span>`;
  const parts = item.parts.map((p) => (view === "raw" ? { ...p, text: p.raw || p.text } : p)).filter((p) => p.text);
  if (parts.length) return partsHtml(parts);
  return `<span class="transcript-body">${escapeHtml(view === "raw" ? item.rawText : item.cleanedText)}</span>`;
}

/* ==========================================================================
   Languages: packs, downloads, core engines
   ========================================================================== */
const CORE_STATE_KEYS = { silero_vad: "sileroVad", tinylid: "tinyLid", tinypar: "tinyPar" };
const STARTER_PACK_ID = "en-ru-uk";

const isBusyStatus = (status) => status === "downloading" || status === "verifying";
const coreStatus = (state, id) => state.models.core?.[CORE_STATE_KEYS[id]] || "available";
const countInstalledPacks = (state) => state.models.packs.filter((p) => p.status === "installed").length;
const toPct = (progress) => Math.max(0, Math.min(100, Math.round((progress || 0) * 100)));

function spinnerSvg(size = 12) {
  return `<svg class="dl-spinner" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6" stroke="currentColor" stroke-opacity="0.24" stroke-width="2"/><path d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
}

function getActiveDownloads(state) {
  const items = [
    ...CORE_MODELS
      .filter((cm) => isBusyStatus(coreStatus(state, cm.id)))
      .map((cm) => ({ name: plainName(cm.name), pct: toPct(state.models.coreProgress?.[cm.id]) })),
    ...state.models.packs
      .filter((p) => isBusyStatus(p.status))
      .map((p) => ({ name: plainName(p.nameEn), pct: toPct(p.progress) })),
  ];
  return {
    count: items.length,
    avgPct: items.length ? Math.round(items.reduce((acc, it) => acc + it.pct, 0) / items.length) : 0,
    names: items.map((it) => it.name),
  };
}

function renderDownloadProgressControl(id, status, progress, speedBps = 0) {
  const pct = toPct(progress);
  const label = status === "verifying" ? "Verifying…" : pct === 0 ? "Starting…" : `${pct}%`;
  return `
    <div class="btn-dl-wrap">
      <button type="button" class="btn btn-sm btn-dl-progress" style="--dl-pct:${pct}%" data-dl-id="${escapeHtml(id)}" data-dl-status="${escapeHtml(status)}" aria-busy="true" aria-label="Downloading ${pct}%" title="${escapeHtml(formatSpeed(speedBps))}">
        <span class="btn-dl-content">
          ${spinnerSvg(12)}
          <span class="mono ltr-isolate">${label}</span>
        </span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost btn-dl-cancel" data-model-cancel="${escapeHtml(id)}" aria-label="Cancel download" title="Cancel download">
        ${icon("x", { size: 12 })}
      </button>
    </div>
  `;
}

function renderDownloadButton(id, status) {
  return `<button type="button" class="btn btn-sm" data-model-download="${escapeHtml(id)}">${icon("download", { size: 13 })} ${status === "error" ? "Retry" : "Download"}</button>`;
}

function startOptimisticModelDownload(packId) {
  if (!packId) return;
  mutate("model.download", { packId }, {
    optimistic: (s) => {
      const coreKey = CORE_STATE_KEYS[packId];
      if (coreKey) {
        if (s.models.core[coreKey] !== "installed" && !isBusyStatus(s.models.core[coreKey])) {
          s.models.core[coreKey] = "downloading";
          s.models.coreProgress = s.models.coreProgress || {};
          s.models.coreProgress[packId] = 0;
        }
        return;
      }
      const p = s.models.packs.find((x) => x.id === packId);
      if (p && p.status !== "installed" && !isBusyStatus(p.status)) {
        p.status = "downloading";
        p.progress = 0;
        p.speedBps = 0;
      }
      // The backend downloads Silero VAD alongside the first language pack
      if (s.models.core?.sileroVad !== "installed" && !isBusyStatus(s.models.core?.sileroVad)) {
        s.models.core.sileroVad = "downloading";
        s.models.coreProgress = s.models.coreProgress || {};
        s.models.coreProgress.silero_vad = 0;
      }
    },
  });
}

function cancelOptimisticModelDownload(packId) {
  if (!packId) return;
  mutate("model.cancelDownload", { packId }, {
    optimistic: (s) => {
      const coreKey = CORE_STATE_KEYS[packId];
      if (coreKey) {
        s.models.core[coreKey] = "available";
        if (s.models.coreProgress) s.models.coreProgress[packId] = 0;
        return;
      }
      const p = s.models.packs.find((x) => x.id === packId);
      if (p) {
        p.status = "available";
        p.progress = 0;
        p.speedBps = 0;
      }
    },
  });
}

function getIdleMissingCore(state) {
  return CORE_MODELS.filter((cm) => {
    const status = coreStatus(state, cm.id);
    return status !== "installed" && !isBusyStatus(status);
  });
}

function downloadMissingCore() {
  for (const cm of getIdleMissingCore(store.getState())) startOptimisticModelDownload(cm.id);
}

function installPack(localUi, id = STARTER_PACK_ID) {
  downloadMissingCore();
  startOptimisticModelDownload(id);
  goTo(localUi, "languages");
}

function wireDownloadControls(container) {
  container.querySelectorAll("[data-model-download]").forEach((btn) => {
    btn.addEventListener("click", () => startOptimisticModelDownload(btn.dataset.modelDownload));
  });
  container.querySelectorAll("[data-model-cancel]").forEach((btn) => {
    btn.addEventListener("click", () => cancelOptimisticModelDownload(btn.dataset.modelCancel));
  });
}

/** Why the last download of this file stopped; its button says Retry. */
const renderDownloadError = (id, status) => (status === "error"
  ? `<div class="text-xs pack-error ui-prose">${escapeHtml(store.getState().models.errors?.[id] || DOWNLOAD_FAILED)}</div>`
  : "");

function renderPackName(p) {
  return `
    <div>
      <div class="row-wrap">
        <span class="ui-prose">${escapeHtml(plainName(p.nameEn))}</span>
        ${p.rtl ? `<span class="badge">RTL</span>` : ""}
        ${p.legacy ? `<span class="badge">Legacy</span>` : ""}
      </div>
      <div class="text-xs muted bidi-text" dir="auto">${escapeHtml(p.nameNative)}</div>
      ${renderDownloadError(p.id, p.status)}
    </div>
    <span class="text-xs mono muted ltr-isolate">${formatBytes(p.sizeBytes)}</span>
  `;
}

const packTooltip = (p) => escapeHtml(`${p.filename} · ${p.languages.join(", ")}`);

function renderPackRow(p, localUi) {
  const name = escapeHtml(plainName(p.nameEn));
  const actions = p.status === "installed" && localUi.packAsked === p.id ? `
      <span class="ui-prose" id="pack-question">Delete it? To get it back you download <span class="ltr-isolate">${formatBytes(p.sizeBytes)}</span> again.</span>
      <button type="button" class="btn btn-sm btn-danger" data-model-delete-yes="${escapeHtml(p.id)}" aria-label="Delete ${name}">Delete</button>
      <button type="button" class="btn btn-sm" data-model-keep aria-describedby="pack-question">Keep</button>
    ` : isBusyStatus(p.status)
    ? renderDownloadProgressControl(p.id, p.status, p.progress, p.speedBps)
    : p.status === "installed" ? `
      <button type="button" class="btn btn-sm" aria-pressed="${Boolean(p.pinnedInRam)}" data-model-pin="${escapeHtml(p.id)}" title="Keep in memory">${icon("pin", { size: 13 })} ${p.pinnedInRam ? "Pinned" : "Pin"}</button>
      <button type="button" class="btn btn-sm btn-ghost btn-icon" data-model-delete="${escapeHtml(p.id)}" aria-label="Delete ${name}" title="Delete">${icon("trash", { size: 13 })}</button>
    ` : `
      ${p.status === "error" ? `<span class="badge badge-danger">Failed</span>` : ""}
      ${renderDownloadButton(p.id, p.status)}
    `;
  // A tooltip would lie over the buttons of the question
  return `<div class="pack-row" ${localUi.packAsked === p.id ? "" : `title="${packTooltip(p)}"`}>${renderPackName(p)}<div class="row">${actions}</div></div>`;
}

function renderCoreModelCard(state, cm) {
  const status = coreStatus(state, cm.id);
  const note = status === "installed"
    ? `<span class="badge badge-success">Ready</span>`
    : status === "error"
      ? `<span class="badge badge-danger">Failed</span>`
      : `<span class="text-xs mono muted ltr-isolate">${formatBytes(cm.sizeBytes)}</span>`;
  const action = status === "installed"
    ? ""
    : isBusyStatus(status)
      ? renderDownloadProgressControl(cm.id, status, state.models.coreProgress?.[cm.id])
      : renderDownloadButton(cm.id, status);
  return `
    <div class="card-subtle col" title="${escapeHtml(cm.purpose)}">
      <div class="row-between"><span class="ui-prose">${escapeHtml(plainName(cm.name))}</span>${note}</div>
      ${renderDownloadError(cm.id, status)}
      ${action ? `<div class="row">${action}</div>` : ""}
    </div>
  `;
}

function renderLanguagesView(state, localUi) {
  const q = localUi.modelQuery.trim().toLowerCase();
  const packs = state.models.packs.filter((p) => {
    if (localUi.modelRegion === "installed" && p.status !== "installed") return false;
    if (localUi.modelRegion !== "all" && localUi.modelRegion !== "installed" && getPackRegion(p) !== localUi.modelRegion) return false;
    if (!q) return true;
    return (
      p.id.toLowerCase().includes(q) ||
      p.nameEn.toLowerCase().includes(q) ||
      p.nameNative.toLowerCase().includes(q) ||
      (p.languages || []).some((l) => l.toLowerCase().includes(q))
    );
  });

  return `
    <div class="languages-toolbar">
      <input type="search" class="input" id="model-search" placeholder="Search languages" value="${escapeHtml(localUi.modelQuery)}" aria-label="Search languages" />
      ${renderLanguagePicker(state, { scope: "models", query: localUi.langQuery, open: localUi.langOpen === "models", value: state.dictation.activeLangSetting || "auto" })}
      <span class="text-xs mono muted ltr-isolate" title="Disk usage">${formatBytes(state.models.totalDiskBytes)}</span>
    </div>

    ${renderLanguagesToDetect(state)}

    <div class="region-pills" role="group" aria-label="Region">
      ${PACK_REGIONS.map((r) => `
        <button type="button" aria-pressed="${localUi.modelRegion === r.id}" data-model-region="${escapeHtml(r.id)}">${escapeHtml(REGION_LABELS[r.id] || r.label)}</button>
      `).join("")}
    </div>

    ${packs.length
      ? `<div class="inset-group">${packs.map((p) => renderPackRow(p, localUi)).join("")}</div>`
      : `<div class="quiet-empty"><span class="ui-prose">No matches</span></div>`}

    ${disclosure("languages-advanced", "Advanced", `
      <section>
        <div class="row-between">
          <h2 class="group-label ui-prose">Core Engines</h2>
          ${getIdleMissingCore(state).length ? `<button type="button" class="btn btn-sm" data-action="download-all-core">Download All</button>` : ""}
        </div>
        <div class="core-grid">
          ${CORE_MODELS.map((cm) => renderCoreModelCard(state, cm)).join("")}
        </div>
      </section>
      <section>
        <h2 class="group-label ui-prose">Engine</h2>
        ${renderAsrControls(state)}
      </section>
    `)}
  `;
}

/* ==========================================================================
   Style: live stage, presets, appearance, custom HUD
   ========================================================================== */
const PT_DOT = `<span class="pt-dot"></span>`;
const PT_FILL = `<span class="pt-fill"></span>`;
const PT_CHIP = `<span class="pt-chip"></span>`;
const PT_CAP = `<span class="pt-cap"></span>`;
const PT_EOU = `<span class="pt-eou"></span>`;
const ptWave = (bars) => `<span class="pt-wave">${"<span></span>".repeat(bars)}</span>`;
const ptText = (pct, cls = "") => `<span class="pt-text ${cls}" style="inline-size:${pct}%"></span>`;

/** Miniature HUD silhouettes: static decorative markup, one per built-in preset. */
const PRESET_THUMBS = {
  "glass-pill": `<span class="pt-hud pt-pill">${PT_DOT}${ptWave(5)}${PT_FILL}${PT_CHIP}${PT_CHIP}${PT_CAP}</span>`,
  "notch-island": `
    <span class="pt-bezel"></span>
    <span class="pt-hud pt-notch">
      <span class="pt-row">${PT_DOT}${ptWave(7)}${PT_FILL}${PT_CHIP}${PT_CAP}</span>
      <span class="pt-rule"></span>
      ${ptText(78)}
    </span>`,
  "kinetic-orb": `
    <span class="pt-orb-set">
      <span class="pt-hud pt-orb"><span class="pt-core"></span></span>
      <span class="pt-hud pt-drawer">
        <span class="pt-row">${PT_CHIP}${PT_FILL}${PT_EOU}</span>
        ${ptText(92)}
        ${ptText(58, "is-tail")}
      </span>
    </span>`,
  "caption-bar": `
    <span class="pt-hud pt-caption">
      <span class="pt-row">${PT_DOT}${ptText(16)}${PT_CHIP}${PT_FILL}${PT_EOU}${PT_CAP}</span>
      ${ptText(94)}
      ${ptText(52, "is-tail")}
    </span>`,
  "studio-dock": `
    <span class="pt-hud pt-dock">
      <span class="pt-row">${PT_DOT}${ptText(22)}${PT_FILL}${PT_CHIP}${PT_CAP}</span>
      <span class="pt-well">${ptWave(18)}</span>
      <span class="pt-well">${ptText(88)}${ptText(46, "is-tail")}</span>
      <span class="pt-row">${ptText(26, "is-tail")}${PT_FILL}${PT_EOU}</span>
    </span>`,
  stealth: `
    <span class="pt-desktop">
      <span class="pt-menubar">
        ${ptText(9)}${ptText(6, "is-tail")}${ptText(7, "is-tail")}${PT_FILL}
        <span class="pt-tray">${PT_DOT}${icon("wave", { size: 10 })}</span>
        ${ptText(8, "is-tail")}
      </span>
    </span>`,
};

function presetThumb(id) {
  return `<span class="preset-thumb" aria-hidden="true">${PRESET_THUMBS[id] || ""}</span>`;
}

/** The stage a live HUD is mounted into; the notch preset hangs from a drawn display edge. */
function renderPreviewStage(state, hudId, actions = "") {
  const preset = activePreset(state);
  const isNotch = preset === "notch-island";
  return `
    <div class="preview-stage ${isNotch ? "is-notch-stage" : ""}" data-stage-preset="${escapeHtml(preset)}" role="group" aria-label="HUD preview">
      ${isNotch ? `<div class="preview-stage-bezel" aria-hidden="true"></div>` : ""}
      <div id="${hudId}" class="hud-stage"></div>
      ${actions ? `<div class="preview-stage-actions">${actions}</div>` : ""}
    </div>
  `;
}

function renderTestButton(isTesting) {
  return `
    <button type="button" class="btn btn-sm ${isTesting ? "btn-primary" : ""}" data-action="test-dictation">
      ${isTesting ? `<span class="rec-dot" aria-hidden="true"></span> Stop` : `${icon("mic", { size: 13 })} Test`}
    </button>
  `;
}

/** The slider stands at the colour in use: that of the dot, until somebody moves it. */
function accentHue(ui) {
  const dot = ui.accent !== "custom" && ACCENT_PRESETS.find((a) => a.id === ui.accent);
  if (!dot) return ui.customAccentHsl?.h ?? 351;
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(dot.hex.slice(at, at + 2), 16));
  const max = Math.max(r, g, b);
  const span = max - Math.min(r, g, b) || 1;
  const sixth = max === r ? (g - b) / span : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return Math.round(sixth * 60 + 360) % 360;
}

function renderStyleView(state, localUi) {
  const { ui, customHud } = state;
  const isWeb = state.connectionMode === "http" || state.connectionMode === "demo";

  return `
    ${renderPreviewStage(state, "appearance-live-hud", `
      ${renderTestButton(isListeningPhase(state.dictation.phase))}
      ${hasFloatingHud(state) ? `<button type="button" class="btn btn-sm" data-action="preview-live-hud">Show HUD</button>` : ""}
      ${isWeb ? `<a class="btn btn-sm btn-ghost btn-icon" href="./hud.html" target="_blank" rel="noopener" aria-label="Open HUD window" title="Open HUD window">${icon("external-link", { size: 13 })}</a>` : ""}
    `)}

    <div class="preset-grid" role="group" aria-label="HUD">
      ${HUD_PRESETS.map((p) => `
        <button type="button" class="preset-tile" aria-pressed="${!customHud.enabled && ui.preset === p.id}" data-set-preset="${escapeHtml(p.id)}">
          <span class="preset-check" aria-hidden="true">${icon("check", { size: 12 })}</span>
          ${presetThumb(p.id)}
          <span class="ui-prose">${escapeHtml(presetLabel(p.id))}</span>
        </button>
      `).join("")}
    </div>

    ${group("Appearance", `
      ${settingRow("Theme", segmented("Theme", "set-theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"], ["oled", "OLED"], ["blood", "Blood"], ["cyberpunk", "Cyberpunk"]], ui.theme))}
      ${settingRow("Accent", `
        <div class="row" role="group" aria-label="Accent">
          ${ACCENT_PRESETS.map((a) => `
            <button type="button" class="swatch-btn" style="background:${escapeHtml(a.hex)}" aria-label="${escapeHtml(a.name)}" title="${escapeHtml(a.name)}" aria-pressed="${ui.accent === a.id}" data-set-accent="${escapeHtml(a.id)}"></button>
          `).join("")}
        </div>
      `)}
      <div class="inset-row-col">
        ${rangeField({
          id: "custom-hue-slider", label: "Accent Hue", value: accentHue(ui), min: 0, max: 360,
          format: "deg", hue: "studio", hueSl: ui.accent === "custom" ? ui.customAccentHsl : undefined,
        })}
      </div>
      ${settingRow("Density", segmented("Density", "set-density", [["compact", "Compact"], ["comfortable", "Default"], ["spacious", "Spacious"]], ui.density))}
      ${settingRow("Motion", segmented("Motion", "set-motion", [["system", "System"], ["full", "Full"], ["reduced", "Reduced"]], ui.motion))}
      ${switchRow("HUD Blur", ui.transparency, `data-toggle-pref="transparency"`, "Blur what is behind the HUD")}
      ${switchRow("HUD Preview", ui.hudShowLivePreview, `data-toggle-pref="hudShowLivePreview"`, "Show live text in the HUD")}
    `)}

    ${disclosure("style-customize", "Customize", renderCustomHudControls(customHud, localUi), customHud.enabled ? "Active" : "")}
  `;
}

const CUSTOM_BASES = [["pill", "Pill"], ["island", "Notch"], ["orb", "Orb"], ["bar", "Bar"], ["dock", "Dock"]];
const CUSTOM_BORDERS = [["hairline", "Hairline"], ["acoustic-glow", "Glow"], ["double", "Double"], ["none", "None"]];
const CUSTOM_WAVES = [["bars", "Bars"], ["mirror", "Mirror"], ["orb", "Orb"], ["stepped-vu", "VU"], ["minimal-dot", "Dot"]];
const CUSTOM_MODULES = [["preview", "Preview"], ["eou", "End of Speech"], ["profile", "Profile"], ["lang", "Language"], ["timer", "Timer"], ["actions", "Actions"]];

function renderCustomHudControls({ enabled, config: cfg }, localUi) {
  return `
    <div class="inset-group">
      ${switchRow("Custom HUD", enabled, `data-action="toggle-custom-hud"`)}
      ${settingRow("Base", segmented("Base", "custom-base", CUSTOM_BASES, cfg.base))}
      ${settingRow("Border", segmented("Border", "custom-border", CUSTOM_BORDERS, cfg.border))}
      ${settingRow("Waveform", segmented("Waveform", "custom-wave", CUSTOM_WAVES, cfg.waveform))}
    </div>

    <div class="grid-2">
      ${rangeField({ id: "custom-radius-slider", label: "Radius", value: cfg.radius, min: 0, max: 32, format: "px", data: { "custom-range": "radius" } })}
      ${rangeField({ id: "custom-opacity-slider", label: "Opacity", value: Math.round(cfg.opacity * 100), min: 55, max: 100, format: "pct", data: { "custom-range": "opacity" } })}
      ${rangeField({ id: "custom-blur-slider", label: "Blur", value: cfg.blur, min: 0, max: 32, format: "px", data: { "custom-range": "blur" } })}
      ${rangeField({ id: "custom-hud-hue-slider", label: "Hue", value: cfg.accentHue, min: 0, max: 360, format: "deg", hue: "hud", data: { "custom-range": "accentHue" } })}
    </div>

    <div class="custom-hud-modules" role="group" aria-label="Modules">
      ${CUSTOM_MODULES.map(([key, label]) => `
        <button type="button" class="custom-mod-toggle" role="switch" aria-checked="${Boolean(cfg.modules[key])}" data-custom-module="${key}" ${key === "eou" ? `title="Shows when you have finished speaking"` : ""}>
          <span class="ui-prose">${label}</span>
          <span class="switch switch-face" aria-hidden="true"></span>
        </button>
      `).join("")}
    </div>

    <div class="row-wrap">
      <button type="button" class="btn btn-sm" data-action="copy-custom-json">${icon("copy", { size: 13 })} Copy JSON</button>
      <button type="button" class="btn btn-sm" data-action="toggle-custom-import" aria-expanded="${localUi.customImportOpen}">${icon("upload", { size: 13 })} Import</button>
      <button type="button" class="btn btn-sm btn-ghost" data-action="reset-custom-hud">${icon("rotate-ccw", { size: 13 })} Reset</button>
    </div>

    ${localUi.customImportOpen ? `
      <div class="col">
        <textarea class="textarea mono ltr-isolate" id="custom-hud-import-text" rows="4" aria-label="Custom HUD JSON" placeholder="Paste JSON">${escapeHtml(localUi.customImportText)}</textarea>
        <div class="row">
          <button type="button" class="btn btn-sm" data-action="apply-custom-import">Apply</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="toggle-custom-import">Cancel</button>
        </div>
      </div>
    ` : ""}
  `;
}

/* ==========================================================================
   Settings: General, Shortcuts, Profiles, Vocabulary, Receipt
   ========================================================================== */
const SETTINGS_TABS = [["general", "General"], ["shortcuts", "Shortcuts"], ["profiles", "Profiles"], ["vocabulary", "Vocabulary"], ["receipt", "Receipt"]];

function renderSettingsView(state, localUi) {
  const panels = {
    general: renderGeneralSettings,
    shortcuts: renderShortcutSettings,
    profiles: renderProfileSettings,
    vocabulary: renderVocabularySettings,
    receipt: (st, ui) => appReceiptHtml(st, ui.app, disclosure),
  };
  return `
    ${segmented("Settings", "settings-tab", SETTINGS_TABS, localUi.settingsTab, { tabs: true, className: "settings-tabs" })}
    ${panels[localUi.settingsTab](state, localUi)}
  `;
}

function renderGeneralSettings(state, localUi) {
  const { audio, ui } = state;
  const avoidBt = (ui.micPolicy || audio.micPolicy || "prefer_non_bluetooth") === "prefer_non_bluetooth";
  const selectedDev = audio.micDevices.find((d) => d.id === audio.selectedMicId);
  const effectiveDev = audio.micDevices.find((d) => d.id === audio.effectiveMicId);
  const btFallbackText = audio.effectiveMicId && audio.effectiveMicId !== audio.selectedMicId
    ? `Using ${effectiveDev?.name || audio.effectiveMicId} instead of ${selectedDev?.name || audio.selectedMicId}`
    : "";
  const sliderHtml = rangeField({
    id: "clipboard-delay-slider", label: "Clipboard Restore", value: ui.clipboardRestoreMs, min: 80, max: 450, step: 10, format: "ms",
    hint: ui.keepOnClipboard ? "Disabled while Keep on clipboard is on" : "Wait before your previous clipboard is restored",
  });
  const finalSliderHtml = ui.keepOnClipboard
    ? sliderHtml.replace("<input ", "<input disabled aria-disabled=\"true\" ")
    : sliderHtml;
  return `
    ${group("Audio", `
      ${audio.noMicrophone ? settingRow("Microphone", `<span class="row"><span class="text-xs muted ui-prose">${NO_MICROPHONE}</span>${noMicrophoneButton}</span>`) : settingRow("Microphone", `
        <div class="col" style="align-items:flex-end;gap:4px">
          <div class="row">
            <canvas id="settings-mic-meter" width="80" height="18" aria-hidden="true"></canvas>
            <select class="select" id="mic-device-select" aria-label="Microphone">
              ${selectOptions(audio.micDevices.map((d) => [d.id, d.name]), audio.selectedMicId)}
            </select>
          </div>
          ${btFallbackText ? `<span class="text-xs muted mic-fallback-note" title="${escapeHtml(btFallbackText)}">${escapeHtml(btFallbackText)}</span>` : ""}
        </div>
      `, btFallbackText)}
      ${switchRow("Avoid Bluetooth Mic", avoidBt, `data-action="toggle-avoid-bt"`, "Prefer built-in or wired microphones over Bluetooth headsets")}
      ${switchRow("Sound Effects", ui.earconsEnabled, `data-toggle-pref="earconsEnabled"`, "Play a sound on start and stop")}
    `)}

    ${permissionKinds(state).length ? group("Permissions", renderPermissionRows(state, localUi)) : ""}

    ${group("Paste & Layout", `
      ${state.platform === "macos" || state.connectionMode === "native" ? `${switchRow("Keep on clipboard", Boolean(ui.keepOnClipboard), `data-toggle-pref="keepOnClipboard"`, "Leave dictated text on the clipboard instead of restoring it")}
      <div class="inset-row-col${ui.keepOnClipboard ? " is-disabled" : ""}">
        ${finalSliderHtml}
      </div>
      ${switchRow("Launch at Login", Boolean(ui.launchAtLogin), `data-action="toggle-launch-at-login"`, "Start automatically when you sign in")}` : ""}
      ${settingRow("Layout", segmented("Layout", "set-dir", [["ltr", "LTR"], ["rtl", "RTL"]], ui.uiDirection))}
      ${settingRow("Setup", `<button type="button" class="btn btn-sm" data-action="open-onboarding">Run Again</button>`)}
      ${state.connectionMode === "native" && state.platform !== "macos"
        ? settingRow(BRAND.name, `<button type="button" class="btn btn-sm" data-action="quit-app">Quit</button>`, "Closing the window leaves it running, ready for the key")
        : ""}
    `)}
  `;
}

const PLATFORM_OPTIONS = [["macos", "macOS"], ["windows", "Windows"], ["linux_x11", "Linux X11"], ["linux_wayland", "Linux Wayland"]];

/** The page is drawn anew for many reasons, also when a toast goes away. What is being recorded, and the word about a key that
 * was refused, must outlive that: as long as the key is the same, the recorder moves to its new place as it is. */
function keepRecorder(host, state, localUi, mount) {
  const key = host && JSON.stringify([selectedShortcut(state, localUi), state.shortcuts, state.shortcutsTaken, state.platform]);
  const last = localUi.recorder;
  if (last && last.key === key) {
    host.replaceWith(last.host);
    return;
  }
  localUi.recorder = null;
  last?.end();
  if (host) localUi.recorder = { key, host, end: mount() };
}

function selectedShortcut(state, localUi) {
  return state.shortcuts.find((s) => s.actionId === localUi.selectedActionId) || state.shortcuts[0];
}

function renderShortcutSettings(state, localUi) {
  const selected = selectedShortcut(state, localUi);
  return `
    ${state.connectionMode === "demo" ? `
      <div class="inset-group">
        ${settingRow("OS", `<select class="select" id="platform-preview-select" aria-label="OS">${selectOptions(PLATFORM_OPTIONS, state.platform)}</select>`)}
      </div>
    ` : ""}
    ${state.keyMode === "raw" ? renderShortcutList(state, selected) : renderDesktopKey(state)}
  `;
}

/** The one button that asks the desktop for a key: in the guide and in Settings. */
const setupKeyButton = `<button type="button" class="btn btn-sm btn-primary" data-action="setup-key">Set Up the Key</button>`;

/** Once, for somebody who used the version in which no key worked and nothing was pasted. The guide tells everybody else.
 * It sets up nothing by itself: that is what the buttons are for. */
function renderKeyNews(state, localUi) {
  const canSetUp = state.keyMode === "desktop_setup";
  if (!state.keyNews || state.showOnboarding || !(keyWorks(state) || canSetUp)) return "";
  const mode = desktopHasKey(state) ? state.keyMode : state.shortcuts[0].mode;
  const how = canSetUp ? "New: a key to dictate with, in any app. If your desktop asks, allow it."
    : !["desktop_hold", "hold", "hybrid"].includes(mode) ? `New: press ${startKeyLabel(state)}, speak, and press it again, in any app.`
      : `New: hold ${startKeyLabel(state)} and speak, in any app.`;
  const canPaste = permissionKinds(state).includes("accessibility") && !isAllowed(state.permissions.accessibility);
  const busy = localUi.permPending.accessibility === "opening";
  return `
    <div class="notice-bar" role="status" data-key-news>
      <span class="ui-prose">${escapeHtml(how)}</span>
      <div class="row-wrap">
        ${canSetUp ? setupKeyButton : ""}
        ${canPaste ? `<button type="button" class="btn btn-sm" data-req-perm="accessibility" title="${escapeHtml(permissionMeta("accessibility", state.platform).how)}" ${busy ? `aria-busy="true"` : ""}>Allow Auto-Paste</button>` : ""}
        <button type="button" class="btn btn-sm btn-ghost btn-icon" data-action="key-news-read" aria-label="Dismiss notice" title="Dismiss">${icon("x", { size: 13 })}</button>
      </div>
      ${canPaste ? `<span class="text-xs muted ui-prose">Auto-Paste puts the text at your cursor. ${escapeHtml(permissionMeta("accessibility", state.platform).how)}</span>` : ""}
    </div>
  `;
}

/** Where the desktop hears the keys, or nobody does: what works, what does not, and how to change it. */
function renderDesktopKey(state) {
  if (!state.keyMode) return "";
  if (desktopHasKey(state)) {
    const holds = state.keyMode === "desktop_hold";
    return `
      <div class="inset-group">
        ${settingRow("Dictate", `<span class="row">${renderStartKey(state)}<button type="button" class="btn btn-sm" data-action="setup-key">Change</button></span>`)}
        <div class="inset-row-col ui-prose">${holds
          ? "Hold it while you speak. Or tap it to start, and tap again to stop."
          : "Press it to start, and press it again to stop. Holding works only while Repeat Keys is on, in the accessibility settings of your desktop, under Typing."}</div>
      </div>
      <p class="text-xs muted ui-prose">Your desktop listens for this key, so it is also in the keyboard settings of your desktop, where Change leads. On GNOME, go there to “View and Customize Shortcuts”, then “Custom Shortcuts”. ${escapeHtml(BRAND.name)} hears no other keys here: cancel and stop with the buttons.</p>
    `;
  }
  if (state.keyMode === "desktop_setup") {
    return `
      <div class="notice-bar" role="status">
        <span class="ui-prose">No key yet. ${escapeHtml(BRAND.name)} can get one from your desktop. If it asks, allow it.</span>
        ${setupKeyButton}
      </div>
    `;
  }
  return `
    <div class="notice-bar" role="status"><span class="ui-prose">${state.platform.startsWith("linux")
      ? `This desktop gives apps no key. Start and stop with the Dictate button. Or open the keyboard settings of your desktop and give a key to the command <code class="ltr-isolate">bloodhush --toggle</code>.`
      : "The key does not work here. Start and stop with the Dictate button."}</span></div>
  `;
}

function renderShortcutList(state, selected) {
  return `
    <div id="active-shortcut-recorder"></div>

    <div class="inset-group">
      ${state.shortcuts.map((sc) => `
        <button type="button" class="shortcut-row" data-select-action="${escapeHtml(sc.actionId)}" aria-pressed="${sc.actionId === selected?.actionId}" title="${escapeHtml(sc.label || sc.actionId)}">
          <span class="row">
            <span class="ui-prose">${escapeHtml(SHORTCUT_LABELS[sc.actionId] || plainName(sc.label) || sc.actionId)}</span>
            <span class="text-xs muted ui-prose">${escapeHtml(SHORTCUT_MODES[modeOf(sc)])}</span>
          </span>
          ${renderKeycaps(sc.keys, modeOf(sc), state.platform)}
        </button>
      `).join("")}
    </div>
  `;
}

const CLEANUP_RULES = [
  ["removeFillers", "Remove fillers", "Drops um, uh, you know. English only"],
  ["selfCorrection", "Self-correction", "Applies spoken corrections such as “scratch that”"],
  ["smartPunctuation", "Smart punctuation", "Punctuation and capitalization"],
  ["autoParagraph", "Auto-paragraph", "Splits long transcripts into paragraphs"],
  ["spokenCommands", "Spoken commands", "Formats on “new paragraph” or “bullet”"],
  ["asciiQuotesOnly", "ASCII quotes", "Straight quotes only, safe for code"],
  ["noTrailingPeriod", "No trailing period", "Drops the final period on short phrases"],
];

const PASTE_MODES = [["auto", "Automatic"], ["clipboard_paste", "Clipboard"], ["terminal_paste", "Terminal"], ["none", "Off"]];

function renderRewriteTestStatus(rt) {
  if (!rt || rt.status === "testing") return "";
  if (rt.status === "ok") {
    const label = typeof rt.latencyMs === "number" ? `Ready · ${rt.latencyMs} ms` : "Ready";
    const tip = rt.reply ? `Reply: ${rt.reply}` : label;
    return `<span class="badge badge-success rewrite-status-pill ltr-isolate" role="status" title="${escapeHtml(tip)}">${icon("check", { size: 12 })} ${escapeHtml(label)}</span>`;
  }
  return `<span class="badge badge-danger ui-prose" aria-hidden="true">${icon("alert", { size: 12 })} Failed</span>`;
}

/** What went wrong, in full: it says what to do. */
function renderRewriteTestError(rt) {
  const msg = rt?.status === "error" ? String(rt.error || "").trim() : "";
  return msg && msg !== "Failed" ? `<div class="inset-row-col ui-prose" role="status" data-rewrite-error>${escapeHtml(msg)}</div>` : "";
}

function renderProfileSettings(state, localUi) {
  const profile = state.profiles.find((p) => p.id === localUi.selectedProfileId) || state.profiles[0];
  const { rewriteConfig } = state;
  const pid = escapeHtml(profile.id);
  const testingRewrite = localUi.rewriteTest?.status === "testing";
  return `
    <div class="profile-pills" role="group" aria-label="Profile">
      ${state.profiles.map((p) => `
        <button type="button" data-select-profile="${escapeHtml(p.id)}" aria-pressed="${p.id === profile.id}">${icon(p.icon, { size: 13 })} ${escapeHtml(profileLabel(state, p.id))}</button>
      `).join("")}
    </div>

    <div class="inset-group">
      ${settingRow("Apps", `<div class="app-chips">${friendlyAppList(profile.matchApps, state.platform).map((app) => `<span class="badge ltr-isolate">${escapeHtml(app)}</span>`).join("")}</div>`, "Used automatically in these apps")}
      ${settingRow("Paste Mode", `<select class="select" data-profile-injection="${pid}" aria-label="Paste Mode">${selectOptions(PASTE_MODES, profile.injectionMode)}</select>`)}
    </div>

    ${group("Cleanup", [
      ...CLEANUP_RULES.map(([key, label, title]) => switchRow(label, profile.cleanup?.[key], `data-profile-toggle="${pid}:${key}"`, title)),
      switchRow("Spoken punctuation", Boolean(profile.cleanup?.spokenPunctuationEnabled), `data-profile-spoken-punct="${pid}"`, "Convert spoken punctuation words like comma and period"),
    ].join(""))}

    ${group("Local Rewrite", `
      ${switchRow("Enabled", rewriteConfig.enabled, `data-action="toggle-rewrite"`, "Rewrites text with a local OpenAI-compatible server, such as Ollama", "Local Rewrite")}
      ${rewriteConfig.enabled ? `
        ${settingRow("Endpoint", `<input class="input mono ltr-isolate" value="${escapeHtml(rewriteConfig.endpoint)}" data-rewrite-field="endpoint" aria-label="Endpoint" autocorrect="off" autocapitalize="off" spellcheck="false" />`)}
        ${settingRow("Model", `<input class="input mono ltr-isolate" value="${escapeHtml(rewriteConfig.model)}" data-rewrite-field="model" aria-label="Model" autocorrect="off" autocapitalize="off" spellcheck="false" />`)}
        ${settingRow("Connection", `
          <div class="row rewrite-test-controls">
            ${renderRewriteTestStatus(localUi.rewriteTest)}
            <button type="button" class="btn btn-sm" data-action="test-rewrite" ${testingRewrite ? `disabled aria-busy="true"` : ""}>
              ${testingRewrite ? `${spinnerSvg(11)} Testing…` : "Test"}
            </button>
          </div>
        `)}
        ${renderRewriteTestError(localUi.rewriteTest)}
      ` : ""}
    `)}
  `;
}

function renderVocabularySettings(state, localUi) {
  return `
    ${segmented("Vocabulary", "dict-tab", [["terms", "Terms"], ["snippets", "Snippets"]], localUi.dictTab, { tabs: true, className: "settings-tabs" })}
    ${localUi.dictTab === "terms" ? renderTerms(state) : renderSnippets(state)}
  `;
}

function renderTerms(state) {
  return `
    <form id="dict-term-form" class="vocab-form">
      <input class="input" name="spoken" placeholder="Spoken" aria-label="Spoken" autocorrect="off" autocapitalize="off" spellcheck="false" required />
      <input class="input" name="replacement" placeholder="Replacement" aria-label="Replacement" autocorrect="off" autocapitalize="off" spellcheck="false" required />
      <select class="select" name="scope" aria-label="Profile">
        ${selectOptions([["all", "All Profiles"], ...state.profiles.map((p) => [p.id, profileLabel(state, p.id)])], "all")}
      </select>
      <button type="submit" class="btn">Add</button>
    </form>

    ${state.dictionary.length ? `
      <div class="inset-group">
        ${state.dictionary.map((d) => `
          <div class="inset-row">
            <div class="row-wrap">
              <span class="muted bidi-text" dir="auto">${escapeHtml(d.spoken)}</span>
              ${icon("chevron-right", { size: 13 })}
              <span class="bidi-text" dir="auto">${escapeHtml(d.replacement)}</span>
              ${d.scopeProfileId && d.scopeProfileId !== "all" ? `<span class="badge">${escapeHtml(profileLabel(state, d.scopeProfileId))}</span>` : ""}
            </div>
            <button type="button" class="btn btn-sm btn-ghost btn-icon" data-del-term="${escapeHtml(d.id)}" aria-label="Delete ${escapeHtml(d.replacement)}" title="Delete">${icon("trash", { size: 13 })}</button>
          </div>
        `).join("")}
      </div>
    ` : `
      <div class="quiet-empty">
        ${icon("book", { size: 22 })}
        <span class="ui-prose">No terms</span>
        <button type="button" class="btn btn-sm" data-action="seed-dict-example">Add example</button>
      </div>
    `}
  `;
}

function renderSnippets(state) {
  return `
    <form id="snippet-form" class="vocab-form">
      <input class="input" name="trigger" placeholder="Spoken trigger" aria-label="Spoken trigger" autocorrect="off" autocapitalize="off" spellcheck="false" required />
      <textarea class="textarea" name="template" placeholder="Text" aria-label="Text" title="Supports {{date}}, {{time}} and {{clipboard}}" required></textarea>
      <button type="submit" class="btn">Add</button>
    </form>

    ${state.snippets.length ? `
      <div class="inset-group">
        ${state.snippets.map((sn) => `
          <div class="inset-row">
            <div class="snippet-text">
              <div class="bidi-text" dir="auto">${escapeHtml(sn.trigger)}</div>
              <div class="text-xs muted bidi-text" dir="auto">${escapeHtml(sn.template)}</div>
            </div>
            <button type="button" class="btn btn-sm btn-ghost btn-icon" data-del-snippet="${escapeHtml(sn.id)}" aria-label="Delete ${escapeHtml(sn.trigger)}" title="Delete">${icon("trash", { size: 13 })}</button>
          </div>
        `).join("")}
      </div>
    ` : `
      <div class="quiet-empty">
        ${icon("file-text", { size: 22 })}
        <span class="ui-prose">No snippets</span>
      </div>
    `}
  `;
}

/* ==========================================================================
   Onboarding sheet: Permissions, Language, Ready
   ========================================================================== */
const ONBOARDING_STARTER_PACK_IDS = [STARTER_PACK_ID, "fa", "en-es-it-pt", "fr-de", "ar", "zh"];

function getOnboardingStarterPacks(state) {
  const byId = new Map(state.models.packs.map((p) => [p.id, p]));
  const picked = ONBOARDING_STARTER_PACK_IDS.map((id) => byId.get(id)).filter(Boolean);
  return picked.length ? picked : state.models.packs.slice(0, 6);
}

function renderOnboardingModal(state, localUi) {
  const first = permissionKinds(state).length ? 1 : 2;
  localUi.onboardingStep = Math.max(first, localUi.onboardingStep);
  const step = localUi.onboardingStep;
  const body = step === 1
    ? renderOnboardPermissions(state, localUi)
    : step === 2
      ? renderOnboardLanguage(state)
      : renderOnboardReady(state, localUi);

  return `
    <div id="onboarding-root" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="onboard-title">
      <div class="modal-dialog" tabindex="-1" data-keep-scroll="onboarding-${step}">
        <div class="row-between">
          <div class="row">
            <div class="brand-mark">${icon("bloodhush-mark", { size: 18 })}</div>
            <h2 id="onboard-title" class="topbar-title">${escapeHtml(BRAND.name)}</h2>
            <span class="text-xs muted ui-prose">Step ${step - first + 1} of ${4 - first}</span>
          </div>
          <button type="button" class="btn btn-sm btn-ghost btn-icon" data-onboard-close aria-label="Close" title="Close">${icon("x", { size: 15 })}</button>
        </div>

        <div class="stepper" aria-hidden="true">
          ${[1, 2, 3].slice(first - 1).map((n) => `<div class="step-pill ${step >= n ? "active" : ""}"></div>`).join("")}
        </div>

        ${body}

        <div class="row-between">
          <button type="button" class="btn btn-ghost" data-onboard-prev ${step === first ? "disabled" : ""}>Back</button>
          ${step < 3
            ? `<button type="button" class="btn btn-primary" data-onboard-next>Continue</button>`
            : `<button type="button" class="btn btn-primary" data-onboard-finish>Done</button>`}
        </div>
      </div>
    </div>
  `;
}

function renderOnboardPermissions(state, localUi) {
  return `
    <h3 class="view-title ui-prose">Permissions</h3>
    <div class="inset-group">${renderPermissionRows(state, localUi)}</div>
  `;
}

function renderOnboardLanguage(state) {
  return `
    <h3 class="view-title ui-prose">Language</h3>
    <div class="inset-group">
      ${getOnboardingStarterPacks(state).map((p) => `
        <div class="pack-row" data-onboard-pack="${escapeHtml(p.id)}" title="${packTooltip(p)}">
          ${renderPackName(p)}
          ${p.status === "installed"
            ? `<span class="badge badge-success">${icon("check", { size: 12 })} Ready</span>`
            : isBusyStatus(p.status)
              ? renderDownloadProgressControl(p.id, p.status, p.progress, p.speedBps)
              : renderDownloadButton(p.id, p.status)}
        </div>
      `).join("")}
    </div>
    <p class="text-xs muted ui-prose">Yours is not here? There are many more under Languages, when this guide is done.</p>
  `;
}

function renderOnboardReady(state, localUi) {
  const installedPacks = countInstalledPacks(state);
  const isTesting = isListeningPhase(state.dictation.phase);
  const floating = hasFloatingHud(state);
  const noKey = state.keyMode === "raw" && !keyWorks(state);
  const canSetUp = state.keyMode === "desktop_setup";
  return `
    <h3 class="view-title ui-prose">${noKey || canSetUp || installedPacks === 0 ? "Almost Ready" : "Ready"}</h3>
    ${canSetUp ? `
      <div class="notice-bar" role="status">
        <span class="ui-prose">One thing is left: a key to start with. If your desktop asks, allow it.</span>
        ${setupKeyButton}
      </div>
    ` : ""}
    ${noKey ? `
      <div class="notice-bar" role="status">
        <span class="ui-prose">The key does not work yet: macOS has not allowed Input Monitoring.</span>
        <button type="button" class="btn btn-sm" data-onboard-goto="1">Permissions</button>
      </div>
    ` : ""}
    ${installedPacks === 0 ? `
      <div class="notice-bar" role="status">
        ${state.models.packs.some((p) => isBusyStatus(p.status))
          ? `<span class="ui-prose">Your language is still being downloaded. After that you can dictate.</span>`
          : `<span class="ui-prose">No language is installed yet.</span>
            <button type="button" class="btn btn-sm" data-onboard-goto="2">Download a Language</button>`}
      </div>
    ` : ""}
    ${floating ? `<div class="onboard-presets" role="group" aria-label="HUD">
      ${HUD_PRESETS.map((p) => `
        <button type="button" aria-pressed="${!state.customHud.enabled && state.ui.preset === p.id}" data-set-preset="${escapeHtml(p.id)}">${escapeHtml(presetLabel(p.id))}</button>
      `).join("")}
    </div>` : ""}
    ${renderPreviewStage(state, "onboard-live-hud")}
    ${state.dictation.lastError ? renderErrorBanner(state.dictation.lastError, state) : ""}
    <div class="row-between">
      ${renderHowToStart(state)}
      <div class="row">
        ${floating ? `<button type="button" class="btn btn-sm" data-action="preview-live-hud" title="Show the HUD on screen">Preview</button>` : ""}
        ${installedPacks > 0 ? renderTestButton(isTesting) : ""}
      </div>
    </div>
  `;
}

/* ==========================================================================
   Event wiring
   ========================================================================== */
function wireShellEvents(root, state, localUi) {
  root.querySelectorAll("[data-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.update((s) => { s.activeRoute = btn.dataset.nav; });
    });
  });

  root.querySelector('[data-action="open-onboarding"]')?.addEventListener("click", () => {
    localUi.onboardingStep = 1;
    store.update((s) => { s.showOnboarding = true; });
  });

  root.querySelector('[data-action="toggle-theme"]')?.addEventListener("click", () => {
    const nextTheme = store.resolveEffectiveTheme() === "light" ? "dark" : "light";
    setUiPref({ theme: nextTheme });
  });

  root.querySelector('[data-action="topbar-toggle-hud"]')?.addEventListener("click", () => {
    setHudVisible(!store.getState().hudVisible);
  });

  root.querySelector('[data-action="quit-app"]')?.addEventListener("click", () => {
    quitApp().catch((err) => store.pushToast(failText("Quit failed", err), "error"));
  });

  // The Mac window has no title bar of its own: the top of the page moves it. Linux and Windows draw theirs.
  const interactiveSelector = "button, a, input, select, textarea, [role='button']";
  const drags = document.documentElement.dataset.windowChrome === "custom" ? root.querySelectorAll("[data-window-drag]") : [];
  drags.forEach((el) => {
    el.addEventListener("mousedown", (ev) => {
      if (ev.button !== 0 || ev.detail !== 1) return;
      if (ev.target instanceof Element && ev.target.closest(interactiveSelector)) return;
      rpc("window.action", { action: "drag" }).catch(() => {});
    });
    el.addEventListener("dblclick", (ev) => {
      if (ev.target instanceof Element && ev.target.closest(interactiveSelector)) return;
      rpc("window.action", { action: "zoom" }).catch(() => {});
    });
  });

  root.querySelectorAll('[data-action="quick-dictate"]').forEach((btn) => {
    btn.addEventListener("click", () => toggleDictation(state.captureTab === "meeting" ? "meeting" : "mic"));
  });
}

function wirePermissionControls(container, localUi) {
  container.querySelectorAll('[data-action="setup-key"]').forEach((btn) => btn.addEventListener("click", async () => {
    try {
      const res = await rpc("shortcut.setupKey");
      if (!res?.ok) store.pushToast("Open the keyboard settings of your desktop to set the key.", "info");
    } catch (err) {
      store.pushToast(failText("The key could not be set up", err), "error");
    }
  }));

  container.querySelectorAll("[data-req-perm]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.reqPerm;
      if (!kind) return;
      localUi.permPending[kind] = "opening";
      store.update(() => {});
      try {
        const res = await rpc("permissions.request", { kind });
        const cur = store.getState().permissions?.[kind];
        if (isAllowed(res?.status) || isAllowed(cur)) {
          delete localUi.permPending[kind];
          store.update((s) => { if (!isAllowed(cur)) s.permissions[kind] = res.status; });
        } else {
          localUi.permPending[kind] = "listening";
          store.update(() => {});
        }
      } catch (err) {
        localUi.permPending[kind] = "listening";
        store.update(() => {});
        // Late answers are normal here: the app waits while macOS shows its question
        if (!err.timedOut) store.pushToast(failText("Request failed", err), "error");
      }
    });
  });

  container.querySelectorAll('[data-action="refresh-mics"]').forEach((btn) => {
    btn.addEventListener("click", () => { rpc("audio.refreshMics").catch((err) => store.pushToast(failText("The list could not be read", err), "error")); });
  });

  container.querySelectorAll("[data-refresh-perm]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.refreshPerm;
      if (!kind) return;
      try {
        const next = await rpc("permissions.refresh", {});
        if (next && typeof next === "object") {
          if (isAllowed(next[kind])) {
            delete localUi.permPending[kind];
            store.pushToast(`${PERMISSIONS[kind]?.title || "Permission"} enabled.`, "success");
          } else {
            store.pushToast(`${systemName(store.getState().platform)} still says no.`, "info");
            // Linux: a second no changes nothing the app could hear of, so the button to ask comes back here
            if (next[kind] === "denied" && String(store.getState().platform).startsWith("linux")) delete localUi.permPending[kind];
          }
          store.update((s) => Object.assign(s.permissions, next));
        }
      } catch (err) {
        store.pushToast(failText("Refresh failed", err), "error");
      }
    });
  });

  container.querySelectorAll("[data-cancel-perm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.cancelPerm;
      if (!kind) return;
      delete localUi.permPending[kind];
      store.update(() => {});
    });
  });

  container.querySelectorAll("[data-open-perm-settings]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const kind = btn.dataset.openPermSettings;
      if (!kind) return;
      if (!isAllowed(store.getState().permissions?.[kind])) {
        localUi.permPending[kind] = "listening";
        store.update(() => {});
      }
      try {
        await rpc("permissions.openSettings", { kind });
      } catch (err) {
        store.pushToast(failText("System Settings failed", err), "error");
      }
    });
  });
}

function wireErrorBannerEvents(container, localUi, { closeOnboarding = false } = {}) {
  const clearError = (s) => {
    s.dictation.lastError = null;
    if (s.dictation.phase === "error") s.dictation.phase = "idle";
  };
  container.querySelector('[data-action="dismiss-error"]')?.addEventListener("click", () => {
    store.update(clearError);
  });
  container.querySelectorAll("[data-error-action]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.errorAction;
      store.update((s) => {
        clearError(s);
        if (closeOnboarding) s.showOnboarding = false;
      });
      if (action === "install") {
        installPack(localUi, btn.dataset.pack);
      } else if (action === "open-models") {
        goTo(localUi, "languages");
      } else if (action === "open-settings") {
        goTo(localUi, "settings");
      } else if (action === "open-os-settings") {
        rpc("permissions.openSettings", { kind: "microphone" }).catch((err) => {
          store.pushToast(failText("System Settings failed", err), "error");
        });
      }
    });
  });
}

function wireViewEvents(root, state, localUi, cleanups) {
  /** Click on [data-<hook>] stores its value in localUi and re-renders. */
  const wireLocalPick = (hook, key) => {
    root.querySelectorAll(`[data-${hook}]`).forEach((btn) => {
      btn.addEventListener("click", () => {
        localUi[key] = btn.getAttribute(`data-${hook}`);
        store.update(() => {});
      });
    });
  };

  wireWordChips(root);
  wireErrorBannerEvents(root, localUi);
  root.querySelector('[data-action="fix-permissions"]')?.addEventListener("click", () => {
    for (const kind of missingPermissions(store.getState())) localUi.permPending[kind] = "listening";
    goTo(localUi, "settings");
    document.querySelector("[data-perm-row]")?.scrollIntoView({ block: "center" });
  });
  root.querySelector('[data-action="reconnect"]')?.addEventListener("click", async () => {
    if (!(await reconnect())) store.pushToast(OFFLINE_MESSAGE, "error");
  });
  wireDownloadControls(root);

  // Dictate
  root.querySelectorAll("[data-capture-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.update((s) => {
        s.captureTab = btn.dataset.captureTab;
        s.dictation.meetingMode = btn.dataset.captureTab === "meeting";
      });
    });
  });
  root.querySelector('[data-action="quick-install-starter"]')?.addEventListener("click", () => installPack(localUi));
  root.querySelector('[data-action="flip-language"]')?.addEventListener("click", () => {
    mutate("dictation.flipLanguage", {});
  });
  const closeLanguageNotice = () => store.update((s) => { s.dictation.lidSuggestion = null; s.dictation.unopenedLang = null; });
  root.querySelector("[data-lang-install]")?.addEventListener("click", (ev) => {
    installPack(localUi, ev.currentTarget.dataset.langInstall);
    closeLanguageNotice();
  });
  root.querySelector("[data-lang-add]")?.addEventListener("click", (ev) => {
    addLidLanguage(ev.currentTarget.dataset.langAdd);
    closeLanguageNotice();
  });
  root.querySelector('[data-action="install-language-detection"]')?.addEventListener("click", downloadMissingCore);
  root.querySelector('[data-action="dismiss-language-notice"]')?.addEventListener("click", () => {
    const heard = store.getState().dictation.lidSuggestion?.lang;
    if (heard) localUi.langsDeclined.push(heard); // not offered again until the app is opened anew
    closeLanguageNotice();
  });
  root.querySelector('[data-action="data-notice-read"]')?.addEventListener("click", () => {
    mutate("data.noticeRead", {}, { optimistic: (s) => { s.dataNotice = ""; } });
  });
  root.querySelector('[data-action="key-news-read"]')?.addEventListener("click", () => {
    mutate("shortcut.newsRead", {}, { optimistic: (s) => { s.keyNews = false; } });
  });
  root.querySelector('[data-action="dismiss-clipboard-notice"]')?.addEventListener("click", () => {
    dismissClipboardNotice();
  });

  wireLanguagePickers(root, localUi, {
    onPick: (_scope, code) => { setDictationLanguage(code); },
    rerender: () => store.update(() => {}),
  });
  wireAsrControls(root);

  root.querySelector("#capture-profile-select")?.addEventListener("change", (ev) => {
    const pid = ev.target.value;
    mutate("profile.pin", { profileId: pid, scope: "manual" }, { optimistic: (s) => { s.dictation.pinnedProfileId = pid || null; } });
  });
  root.querySelector('[data-action="copy-scratchpad"]')?.addEventListener("click", async () => {
    const said = liveText(store.getState().dictation).full;
    const copied = await copyText(said);
    // The copied text is safe now, so "Not saved" has done its work
    const now = store.getState().dictation;
    if (copied && isNotSaved(now.clipboardOnlyNotice) && liveText(now).full === said) dismissClipboardNotice();
  });
  root.querySelector('[data-action="clear-scratchpad"]')?.addEventListener("click", () => {
    store.update((s) => { clearLiveText(s); });
  });

  const captureCanvas = root.querySelector("#capture-spectrum");
  if (captureCanvas) mountMeter(captureCanvas, 16, state.dictation.phase, localUi, cleanups);

  // Files
  const dz = root.querySelector("#file-dropzone");
  if (dz) {
    dz.addEventListener("dragover", (ev) => { ev.preventDefault(); dz.classList.add("is-dragover"); });
    dz.addEventListener("dragleave", () => dz.classList.remove("is-dragover"));
    dz.addEventListener("drop", (ev) => {
      ev.preventDefault();
      dz.classList.remove("is-dragover");
      // In the app the host takes the files and sends their paths (bloodhush-native-file-drop). Where it did not, a web view may tell them
      if (store.getState().connectionMode === "native") {
        const paths = droppedPaths(ev.dataTransfer?.getData("text/uri-list"));
        if (paths.length) enqueueFiles(paths, state.dictation.activeLangSetting);
        return;
      }
      handleBrowserFiles(ev.dataTransfer?.files, state.dictation.activeLangSetting);
    });
  }
  root.querySelector("#file-picker")?.addEventListener("change", (ev) => {
    handleBrowserFiles(ev.target.files, state.dictation.activeLangSetting);
  });
  root.querySelector('[data-action="browse-audio-files"]')?.addEventListener("click", async () => {
    const st = store.getState();
    const lang = st.dictation.activeLangSetting || "auto";
    const profileId = getActiveProfile(st)?.id || "raw";
    try {
      const res = await rpc("file.pickAndEnqueue", { lang, profileId });
      if (!res || res.cancelled) return;
      const ids = Array.isArray(res.jobIds) ? res.jobIds : [];
      const paths = Array.isArray(res.paths) ? res.paths : [];
      addQueuedJobs(ids, paths.map((p) => String(p).split(/[\\/]/).pop() || String(p)));
    } catch (err) {
      store.pushToast(failText("File picker failed", err), "error");
    }
  });
  // The list outlives a new drawing of the page, and with it the focus and the bars
  const place = root.querySelector("[data-recordings]");
  if (place) {
    if (!localUi.recordings) {
      localUi.recordings = place;
      wireRecordings(place, recordingActions(localUi));
    }
    if (place !== localUi.recordings) place.replaceWith(localUi.recordings);
    patchRecordings(localUi.recordings, state);
  }
  root.querySelector('[data-action="demo-file-job"]')?.addEventListener("click", () => {
    enqueueFiles(["sample.wav"], "auto");
  });

  // History
  root.querySelector("#history-search")?.addEventListener("input", (ev) => {
    localUi.historyQuery = ev.target.value;
    localUi.historyLimit = HISTORY_PAGE;
    store.update(() => {});
  });
  wireLocalPick("history-source", "historySource");
  if (root.querySelector(".history-split")) findHistory(state, localUi);
  root.querySelector('[data-action="history-more"]')?.addEventListener("click", () => {
    localUi.historyLimit += HISTORY_PAGE * 4;
    store.update(() => {});
  });
  wireLocalPick("history-id", "selectedHistoryId");
  wireLocalPick("history-mode", "historyViewMode");
  root.querySelectorAll("[data-export-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = historyEntry(state, localUi, btn.dataset.exportCopy);
      if (!item) return;
      copyText(state.activeRoute === "history" && localUi.historyViewMode === "raw" ? item.rawText : item.cleanedText);
    });
  });
  root.querySelectorAll("[data-export-fmt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = historyEntry(state, localUi, btn.dataset.exportId);
      if (item) exportTranscript(item, btn.dataset.exportFmt);
    });
  });
  root.querySelectorAll("[data-delete-history]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const hid = btn.dataset.deleteHistory;
      const askAgain = () => { if (localUi.historyFound) localUi.historyFound.key = ""; localUi.historyAsked = ""; localUi.historySeq = (localUi.historySeq || 0) + 1; };
      const found = localUi.historyFound;
      if (found?.items.some((h) => h.id === hid)) localUi.historyFound = { ...found, items: found.items.filter((h) => h.id !== hid), total: found.total - 1 };
      mutate("history.delete", { id: hid }, { optimistic: (s) => { s.history = s.history.filter((h) => h.id !== hid); } })
        .then((r) => {
          askAgain();
          if (r === undefined) { store.update(() => {}); return; }
          // Its row in Dictate > Files would offer a text that is gone
          const rows = store.getState().fileJobs;
          const row = rows.find((j) => j.transcriptId === hid);
          if (row) store.update((s) => { s.fileJobs = rows.filter((j) => j !== row); });
          const undo = () => undoDelete(hid, row, () => { localUi.selectedHistoryId = hid; askAgain(); });
          store.pushToast("Deleted", "info", isLiveBackend() ? { label: "Undo", run: undo } : null);
        });
    });
  });

  // Receipt
  root.querySelector("[data-copy-receipt]")?.addEventListener("click", (ev) => {
    const item = historyEntry(state, localUi, ev.currentTarget.dataset.copyReceipt);
    if (item) copyText(receiptText(item), RECEIPT_COPIED);
  });
  root.querySelector('[data-action="open-receipt"]')?.addEventListener("click", () => openReceiptOf(localUi, store.getState().dictation.transcriptId));
  root.querySelector('[data-action="measure-again"]')?.addEventListener("click", () => measure(localUi, true));
  root.querySelector('[data-action="copy-app-receipt"]')?.addEventListener("click", () => copyText(appReceiptText(localUi.app), RECEIPT_COPIED));

  // Languages
  root.querySelector('[data-action="download-all-core"]')?.addEventListener("click", downloadMissingCore);
  root.querySelector("#model-search")?.addEventListener("input", (ev) => {
    localUi.modelQuery = ev.target.value;
    store.update(() => {});
  });
  wireLocalPick("model-region", "modelRegion");
  root.querySelectorAll("[data-model-delete]").forEach((btn) => {
    btn.addEventListener("click", () => {
      localUi.packAsked = btn.dataset.modelDelete;
      store.update(() => {});
      document.querySelector("[data-model-keep]")?.focus();
    });
  });
  const keepPack = () => {
    const id = localUi.packAsked;
    localUi.packAsked = null;
    store.update(() => {});
    [...document.querySelectorAll("[data-model-delete]")].find((b) => b.dataset.modelDelete === id)?.focus();
  };
  root.querySelector("[data-model-keep]")?.addEventListener("click", keepPack);
  root.querySelector("[data-model-keep]")?.closest(".pack-row").addEventListener("keydown", (ev) => { if (ev.key === "Escape") keepPack(); });
  root.querySelector("[data-model-delete-yes]")?.addEventListener("click", (ev) => {
    localUi.packAsked = null;
    mutate("model.delete", { packId: ev.currentTarget.dataset.modelDeleteYes });
    store.update(() => {});
  });
  root.querySelectorAll("[data-model-pin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = state.models.packs.find((x) => x.id === btn.dataset.modelPin);
      if (p) mutate("model.setPinned", { packId: p.id, pinned: !p.pinnedInRam });
    });
  });

  wireStyleEvents(root, state, localUi, cleanups);

  // Settings
  root.querySelectorAll("[data-settings-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      localUi.settingsTab = btn.dataset.settingsTab;
      localUi.lastRoute = "settings";
      store.update((s) => { s.activeRoute = "settings"; });
    });
  });
  wirePermissionControls(root, localUi);
  root.querySelector("#clipboard-delay-slider")?.addEventListener("input", (ev) => {
    const clipboardRestoreMs = Number(ev.target.value);
    store.holdUi({ clipboardRestoreMs });
    rpc("ui.setPreferences", { clipboardRestoreMs }).catch(() => {});
  });
  root.querySelector('[data-action="toggle-avoid-bt"]')?.addEventListener("click", () => {
    const st = store.getState();
    const cur = (st.ui.micPolicy || st.audio.micPolicy || "prefer_non_bluetooth") === "prefer_non_bluetooth";
    const micPolicy = cur ? "system_default" : "prefer_non_bluetooth";
    setUiPref({ micPolicy });
    store.update((s) => { s.audio.micPolicy = micPolicy; });
  });
  root.querySelector('[data-action="toggle-launch-at-login"]')?.addEventListener("click", () => {
    const next = !store.getState().ui.launchAtLogin;
    mutate("system.setLaunchAtLogin", { enabled: next }, {
      optimistic: (s) => { s.ui.launchAtLogin = next; },
    });
  });
  root.querySelector("#mic-device-select")?.addEventListener("change", (ev) => {
    const micId = ev.target.value;
    mutate("audio.selectMic", { micId }, { optimistic: (s) => {
      s.audio.selectedMicId = micId;
      if (!s.dictation.phase.startsWith("listening")) s.audio.effectiveMicId = micId; // a dictation goes on with its own
    } });
  });
  const micMeter = root.querySelector("#settings-mic-meter");
  if (micMeter) mountMeter(micMeter, 12, state.dictation.phase, localUi, cleanups);
  root.querySelectorAll("[data-set-dir]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dir = btn.dataset.setDir;
      setUiPref({ uiDirection: dir, uiLocale: dir === "rtl" ? "fa" : "en" });
    });
  });

  // Settings > Shortcuts
  root.querySelector("#platform-preview-select")?.addEventListener("change", (ev) => {
    store.update((s) => {
      s.platform = ev.target.value;
      Object.assign(s, s.platform === "linux_wayland" ? { keyMode: "desktop_setup" } : { keyMode: "raw" });
      s.shortcuts[0].keys = [s.platform === "macos" ? "AltRight" : "ControlRight"];
    });
  });
  const recorderHost = root.querySelector("#active-shortcut-recorder");
  keepRecorder(recorderHost, state, localUi, () => {
    // The recorder saves `{ ...binding }` back, so it gets the stored binding, not the short display label
    const selected = selectedShortcut(state, localUi);
    return mountShortcutRecorder(recorderHost, selected, {
      platform: state.platform,
      bindings: state.shortcuts,
      taken: state.shortcutsTaken.includes(selected.actionId),
      listenInApp: state.platform === "linux_x11" && isLiveBackend(),
      onSave: (updated) => mutate("shortcut.save", updated).then((r) => {
        if (r === undefined) return false;
        store.pushToast(`Saved ${updated.displayLabel}`, "success");
        return true;
      }),
      onBeginCapture: (actionId) => rpc("shortcut.beginCapture", { actionId }),
      onEndCapture: () => rpc("shortcut.endCapture", {}),
    });
  });
  wireLocalPick("select-action", "selectedActionId");

  // Settings > Profiles
  wireLocalPick("select-profile", "selectedProfileId");
  root.querySelectorAll("[data-profile-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const [pid, key] = btn.dataset.profileToggle.split(":");
      const prof = state.profiles.find((p) => p.id === pid);
      if (!prof) return;
      mutate("profile.upsert", { ...prof, cleanup: { ...prof.cleanup, [key]: !prof.cleanup[key] } });
    });
  });
  root.querySelectorAll("[data-profile-spoken-punct]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.dataset.profileSpokenPunct;
      const prof = state.profiles.find((p) => p.id === pid);
      if (!prof) return;
      const current = Boolean(prof.cleanup?.spokenPunctuationEnabled);
      mutate("profile.upsert", { ...prof, cleanup: { ...prof.cleanup, spokenPunctuationEnabled: !current } });
    });
  });
  root.querySelectorAll("[data-profile-injection]").forEach((sel) => {
    sel.addEventListener("change", (ev) => {
      const prof = state.profiles.find((p) => p.id === sel.dataset.profileInjection);
      if (prof) mutate("profile.upsert", { ...prof, injectionMode: ev.target.value });
    });
  });
  root.querySelector('[data-action="toggle-rewrite"]')?.addEventListener("click", () => {
    const nextEnabled = !store.getState().rewriteConfig.enabled;
    localUi.rewriteTest = null;
    localUi.rewriteTestSeq = (localUi.rewriteTestSeq || 0) + 1;
    mutate("rewrite.setConfig", { enabled: nextEnabled }, {
      optimistic: (s) => { s.rewriteConfig.enabled = nextEnabled; },
    });
  });
  root.querySelectorAll("[data-rewrite-field]").forEach((inp) => {
    inp.addEventListener("change", (ev) => {
      const field = inp.dataset.rewriteField;
      const value = ev.target.value;
      localUi.rewriteTest = null;
      localUi.rewriteTestSeq = (localUi.rewriteTestSeq || 0) + 1;
      mutate("rewrite.setConfig", { [field]: value }, {
        optimistic: (s) => { s.rewriteConfig[field] = value; },
      });
    });
  });
  root.querySelector('[data-action="test-rewrite"]')?.addEventListener("click", async () => {
    const seq = (localUi.rewriteTestSeq || 0) + 1;
    localUi.rewriteTestSeq = seq;
    localUi.rewriteTest = { status: "testing" };
    store.update(() => {});
    const { endpoint, model } = store.getState().rewriteConfig;
    try {
      const res = await rpc("rewrite.test", { endpoint, model });
      if (localUi.rewriteTestSeq !== seq) return;
      if (res?.ok) {
        localUi.rewriteTest = {
          status: "ok",
          latencyMs: typeof res.latencyMs === "number" ? Math.round(res.latencyMs) : null,
          reply: typeof res.reply === "string" ? res.reply : "",
        };
      } else {
        localUi.rewriteTest = { status: "error", error: res?.error || "Failed" };
      }
    } catch (err) {
      if (localUi.rewriteTestSeq !== seq) return;
      localUi.rewriteTest = { status: "error", error: err?.message || "Failed" };
    }
    store.update(() => {});
  });

  // Settings > Vocabulary
  wireLocalPick("dict-tab", "dictTab");
  root.querySelector('[data-action="seed-dict-example"]')?.addEventListener("click", () => {
    mutate("dictionary.upsertTerm", {
      spoken: "graph q l",
      replacement: "GraphQL",
      scopeProfileId: "all",
      caseSensitive: false,
      wholeWord: true,
    });
  });
  root.querySelector("#dict-term-form")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    mutate("dictionary.upsertTerm", {
      spoken: String(fd.get("spoken") || "").trim(),
      replacement: String(fd.get("replacement") || "").trim(),
      scopeProfileId: String(fd.get("scope") || "all"),
      caseSensitive: false,
      wholeWord: true,
    });
  });
  root.querySelectorAll("[data-del-term]").forEach((btn) => {
    btn.addEventListener("click", () => mutate("dictionary.deleteTerm", { id: btn.dataset.delTerm }));
  });
  root.querySelector("#snippet-form")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    mutate("dictionary.upsertSnippet", {
      trigger: String(fd.get("trigger") || "").trim(),
      template: String(fd.get("template") || "").trim(),
      enabled: true,
    });
  });
  root.querySelectorAll("[data-del-snippet]").forEach((btn) => {
    btn.addEventListener("click", () => mutate("dictionary.deleteSnippet", { id: btn.dataset.delSnippet }));
  });
}

function wireStyleEvents(root, state, localUi, cleanups) {
  const liveHudHost = root.querySelector("#appearance-live-hud");
  if (liveHudHost) cleanups.push(mountHud(liveHudHost, { isPreview: true }));

  root.querySelectorAll("[data-set-preset]").forEach((btn) => {
    btn.addEventListener("click", () => selectPreset(btn.dataset.setPreset));
  });
  root.querySelector('[data-action="preview-live-hud"]')?.addEventListener("click", () => setHudVisible(true));
  root.querySelector('[data-action="test-dictation"]')?.addEventListener("click", () => toggleDictation());

  // Appearance
  root.querySelectorAll("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setUiPref({ theme: btn.dataset.setTheme });
    });
  });
  root.querySelectorAll("[data-set-accent]").forEach((btn) => {
    btn.addEventListener("click", () => {
      store.releaseUiHold();
      setUiPref({ accent: btn.dataset.setAccent });
    });
  });
  root.querySelector("#custom-hue-slider")?.addEventListener("input", (ev) => {
    // Paint locally first: a live backend answers asynchronously and must not snap the thumb back on release
    const customAccentHsl = { h: Number(ev.target.value), ...STUDIO_HUE_SL };
    store.holdUi({ accent: "custom", customAccentHsl });
    rpc("ui.setPreferences", { accent: "custom", customAccentHsl }).catch(() => {});
  });
  root.querySelectorAll("[data-set-density]").forEach((btn) => {
    btn.addEventListener("click", () => setUiPref({ density: btn.dataset.setDensity }));
  });
  root.querySelectorAll("[data-set-motion]").forEach((btn) => {
    btn.addEventListener("click", () => setUiPref({ motion: btn.dataset.setMotion }));
  });
  root.querySelectorAll("[data-toggle-pref]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.togglePref;
      const nextVal = !store.getState().ui[key];
      setUiPref({ [key]: nextVal });
      if (key === "earconsEnabled" && nextVal) {
        playEarcon("start", { enabled: true, volume: store.getState().ui.earconsVolume });
      }
    });
  });

  // Customize
  const syncCustomPreset = (cfg) => {
    const mapped = CUSTOM_BASE_TO_PRESET[cfg.base] || "glass-pill";
    setUiPref({ preset: mapped });
  };
  root.querySelector('[data-action="toggle-custom-hud"]')?.addEventListener("click", () => {
    const nextEnabled = !store.getState().customHud.enabled;
    const res = store.setCustomHud(null, { enabled: nextEnabled });
    syncCustomHudToBackend(res, { immediate: true });
    if (nextEnabled) syncCustomPreset(res.config);
  });
  root.querySelectorAll("[data-custom-base]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const res = store.setCustomHud({ base: btn.dataset.customBase }, { enabled: true });
      syncCustomHudToBackend(res, { immediate: true });
      syncCustomPreset(res.config);
    });
  });
  root.querySelectorAll("[data-custom-border]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const res = store.setCustomHud({ border: btn.dataset.customBorder }, { enabled: true });
      syncCustomHudToBackend(res, { immediate: true });
    });
  });
  root.querySelectorAll("[data-custom-wave]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const res = store.setCustomHud({ waveform: btn.dataset.customWave }, { enabled: true });
      syncCustomHudToBackend(res, { immediate: true });
    });
  });
  root.querySelectorAll("[data-custom-range]").forEach((inp) => {
    const apply = (ev, immediate) => {
      const key = inp.dataset.customRange;
      const rawVal = Number(ev.target.value);
      const val = key === "opacity" ? rawVal / 100 : rawVal;
      const res = store.setCustomHud({ [key]: val }, { enabled: true });
      syncCustomHudToBackend(res, { immediate });
    };
    inp.addEventListener("input", (ev) => apply(ev, false));
    inp.addEventListener("change", (ev) => apply(ev, true));
  });
  root.querySelectorAll("[data-custom-module]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.dataset.customModule;
      const cur = Boolean(store.getState().customHud.config.modules[key]);
      const res = store.setCustomHud({ modules: { [key]: !cur } }, { enabled: true });
      syncCustomHudToBackend(res, { immediate: true });
    });
  });
  root.querySelector('[data-action="reset-custom-hud"]')?.addEventListener("click", () => {
    const res = store.resetCustomHud();
    syncCustomHudToBackend(res, { immediate: true });
    syncCustomPreset(res.config);
    store.pushToast("HUD reset", "info");
  });
  root.querySelector('[data-action="copy-custom-json"]')?.addEventListener("click", () => {
    const json = exportCustomHudJson(store.getState().customHud.config);
    copyText(json, "Copied JSON");
  });
  root.querySelectorAll('[data-action="toggle-custom-import"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      localUi.customImportOpen = !localUi.customImportOpen;
      if (localUi.customImportOpen && !localUi.customImportText) {
        localUi.customImportText = exportCustomHudJson(store.getState().customHud.config);
      }
      store.update(() => {});
    });
  });
  root.querySelector("#custom-hud-import-text")?.addEventListener("input", (ev) => {
    localUi.customImportText = ev.target.value;
  });
  root.querySelector('[data-action="apply-custom-import"]')?.addEventListener("click", () => {
    try {
      const res = store.importCustomHudJson(localUi.customImportText);
      syncCustomHudToBackend(res, { immediate: true });
      syncCustomPreset(res.config);
      localUi.customImportOpen = false;
      store.pushToast("HUD imported", "success");
    } catch {
      store.pushToast("This is not a display that was copied here. Use Copy JSON on the other one, and paste all of it.", "error");
    }
  });
}

function wireOnboardingEvents(onboardRoot, state, localUi, cleanups) {
  const hudEl = onboardRoot.querySelector("#onboard-live-hud");
  if (hudEl) cleanups.push(mountHud(hudEl, { isPreview: true }));

  wirePermissionControls(onboardRoot, localUi);
  wireDownloadControls(onboardRoot);
  wireErrorBannerEvents(onboardRoot, localUi, { closeOnboarding: true });

  onboardRoot.querySelectorAll("[data-set-preset]").forEach((btn) => {
    btn.addEventListener("click", () => selectPreset(btn.dataset.setPreset));
  });
  onboardRoot.querySelector('[data-action="preview-live-hud"]')?.addEventListener("click", () => setHudVisible(true));

  onboardRoot.querySelector('[data-action="test-dictation"]')?.addEventListener("click", () => toggleDictation());

  const goToStep = (step) => {
    localUi.onboardingStep = Math.max(1, Math.min(3, step));
    store.update(() => {});
  };
  onboardRoot.querySelectorAll("[data-onboard-goto]").forEach((btn) => {
    btn.addEventListener("click", () => goToStep(Number(btn.dataset.onboardGoto)));
  });
  onboardRoot.querySelector("[data-onboard-prev]")?.addEventListener("click", () => goToStep(localUi.onboardingStep - 1));
  onboardRoot.querySelector("[data-onboard-next]")?.addEventListener("click", () => goToStep(localUi.onboardingStep + 1));
  // Closed is closed: the guide does not come back at the next start. Settings can open it again.
  const complete = () => mutate("onboarding.complete", { completed: true }, {
    optimistic: (s) => { s.showOnboarding = false; s.onboardingCompleted = true; },
  });
  onboardRoot.querySelector("[data-onboard-close]")?.addEventListener("click", complete);
  onboardRoot.querySelector("[data-onboard-finish]")?.addEventListener("click", () => {
    complete().then((r) => {
      const s = store.getState();
      if (r !== undefined && (keyWorks(s) || s.keyMode === "none")) store.pushToast(`${BRAND.name} is ready`, "success");
    });
  });
}

/* ==========================================================================
   File queue + transcript export
   ========================================================================== */
function addQueuedJobs(ids, names, instead = "") {
  if (!ids.length) return;
  store.update((s) => {
    s.fileJobs = s.fileJobs.filter((j) => j.id !== instead);
    ids.forEach((jobId, i) => {
      const rawName = names[i] ? String(names[i]) : "";
      const cleanName = rawName ? (rawName.split(/[\\/]/).pop() || rawName) : String(jobId);
      const existing = s.fileJobs.find((j) => j.id === jobId);
      if (existing) {
        if (!existing.filename || existing.filename === existing.id) {
          existing.filename = cleanName;
        }
        return;
      }
      s.fileJobs.unshift({ id: jobId, filename: cleanName, status: "queued", progress: 0 });
    });
  });
}

/** The same recording as new work. What failed or was cancelled makes room for it in the same step; a text stays. */
async function writeAgain(job, localUi) {
  const res = await mutate("file.again", { jobId: job.id });
  if (!res?.jobId) return;
  addQueuedJobs([res.jobId], [job.filename], job.transcriptId ? "" : job.id);
  focusRecording(localUi.recordings, res.jobId);
}

/** What the buttons of a row do, by the name of their hook. */
const recordingActions = (localUi) => ({
  cancel: (job) => mutate("file.cancel", { jobId: job.id }, { optimistic: (s) => { s.fileJobs.find((j) => j.id === job.id).status = "cancelled"; } }),
  remove: (job) => {
    store.update((s) => { s.fileJobs = s.fileJobs.filter((j) => j.id !== job.id); });
    if (!store.getState().fileJobs.length) document.querySelector("#file-dropzone :is(button, input)")?.focus();
  },
  again: (job) => writeAgain(job, localUi),
  install: (job) => startOptimisticModelDownload(store.getState().models.packs.find((p) => p.languages?.includes(job.missing.lang)).id),
  copy: (job) => copyText(store.getState().history.find((h) => h.id === job.transcriptId)?.cleanedText || ""),
  open: (job) => openEntry(localUi, job.transcriptId),
  receipt: (job) => openReceiptOf(localUi, job.transcriptId),
});

const RECEIPT_COPIED = "Copied. None of your words are in it.";

/** Reads what the app uses now. The old numbers stay until the new ones are there. */
async function measure(localUi, tell = false) {
  if (localUi.app?.isReading) return;
  localUi.app = { ...localUi.app, isReading: true };
  const app = await readAppReceipt(tell);
  if (!localUi.app) return; // the tab was closed meanwhile
  localUi.app = app;
  store.update(() => {});
}

function openEntry(localUi, id) {
  // The last answer of the app may be older than this text
  Object.assign(localUi, { selectedHistoryId: id, historyQuery: "", historySource: "all", historyFound: null });
  goTo(localUi, "history");
}

function openReceiptOf(localUi, id) {
  openEntry(localUi, id);
  openReceipt();
}

async function handleBrowserFiles(fileList, lang) {
  const files = onlyReadable([...(fileList || [])].filter(Boolean), (file) => file.name);
  if (!files.length) return;
  if (store.getState().connectionMode === "http") {
    const uploadedPaths = [];
    for (const file of files) {
      try {
        const res = await fetch("/api/upload-audio", {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-Bloodhush-Upload": "1",
            "X-Filename": encodeURIComponent(file.name || "audio.wav"),
          },
          body: file,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const path = data?.path || data?.stagedPath;
        if (!path) throw new Error("Missing upload path");
        uploadedPaths.push(path);
      } catch (err) {
        store.pushToast(failText(`Upload failed for ${file.name || "audio"}`, err), "error");
      }
    }
    if (uploadedPaths.length) {
      await enqueueFiles(uploadedPaths, lang);
    }
    return;
  }
  await enqueueFiles(files.map((f) => f.name), lang);
}

/** file:///home/me/a%20talk.wav -> /home/me/a talk.wav, file:///C:/talk.wav -> C:/talk.wav */
function droppedPaths(uriList) {
  return (uriList || "").split(/\r?\n/).filter((line) => line.startsWith("file:///")).flatMap((line) => {
    try { return [decodeURIComponent(line.slice(7)).replace(/^\/(?=[A-Za-z]:)/, "")]; } catch { return []; }
  });
}

async function enqueueFiles(dropped, lang) {
  const paths = onlyReadable(dropped, (path) => path);
  if (!paths.length) return;
  const res = await mutate("file.enqueue", { paths, lang });
  addQueuedJobs(Array.isArray(res?.jobIds) ? res.jobIds : [], paths);
}

function durSec(item) {
  return (typeof item.durationMs === "number" ? item.durationMs : (item.durationSec || 0) * 1000) / 1000;
}

async function undoDelete(id, row, askAgain) {
  const record = await mutate("history.undoDelete", { id });
  if (!record) return;
  askAgain();
  store.update((s) => {
    const at = s.history.findIndex((h) => h.createdAtMs <= record.createdAtMs);
    if (!s.history.some((h) => h.id === id)) s.history.splice(at < 0 ? s.history.length : at, 0, normalizeRecord(record));
    if (row) s.fileJobs = [row, ...s.fileJobs];
  });
}

async function exportTranscript(item, format) {
  if (hasNativeBridge() || getTransportMode() === "native") {
    try {
      const res = await rpc("history.export", { id: item.id, format, saveDialog: true, fileName: exportName(item, format) });
      if (res && !res.cancelled) {
        store.pushToast(`Exported .${format}`, "success");
      }
    } catch (err) {
      store.pushToast(failText("Export failed", err), "error");
    }
    return;
  }

  let content = "";
  let mime = "text/plain;charset=utf-8";
  const segs = (item.segments?.length ? item.segments : [{ startMs: 0, endMs: item.durationMs || 5000, text: item.cleanedText }])
    .map((g) => ({ start: (g.startMs ?? (g.start || 0) * 1000) / 1000, end: (g.endMs ?? (g.end || 0) * 1000) / 1000, text: g.text }));

  if (format === "txt") {
    content = item.cleanedText;
  } else if (format === "md") {
    content = `# ${BRAND.name} Transcript (${langMark(langsOf(item))})\n\n- **Date:** ${new Date(item.createdAtMs || Date.now()).toISOString()}\n- **Profile:** ${item.profileId}\n- **Words:** ${item.wordCount}\n\n${item.cleanedText}\n`;
    mime = "text/markdown;charset=utf-8";
  } else if (format === "json") {
    content = JSON.stringify(item, null, 2);
    mime = "application/json;charset=utf-8";
  } else if (format === "srt") {
    content = segs.map((s, idx) => `${idx + 1}\n${fmtSrtTime(s.start)} --> ${fmtSrtTime(s.end)}\n${s.text}\n`).join("\n");
  } else if (format === "vtt") {
    content = "WEBVTT\n\n" + segs.map((s) => `${fmtVttTime(s.start)} --> ${fmtVttTime(s.end)}\n${s.text}\n`).join("\n");
  }

  rpc("history.export", { id: item.id, format }).catch(() => {});

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = exportName(item, format);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  store.pushToast(`Exported .${format}`, "success");
}

function fmtSrtTime(sec) {
  const ms = Math.round((sec || 0) * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, "0");
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, "0");
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, "0");
  const r = String(ms % 1000).padStart(3, "0");
  return `${h}:${m}:${s},${r}`;
}

function fmtVttTime(sec) {
  return fmtSrtTime(sec).replace(",", ".");
}
