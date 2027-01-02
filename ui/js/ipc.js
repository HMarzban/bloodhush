/**
 * Dual JSON-RPC 2.0 Transport Bridge (Blood <-> WebView)
 *
 * Exposes exact contract globals:
 *   - window.__LEDE_IPC__         (outbound request helper & bridge adapter)
 *   - window.__LEDE_ON_MESSAGE__  (inbound JSON-RPC response & push notification handler)
 *
 * Transport resilience:
 *   1. Native WebView Bridge (WKWebView webkit.messageHandlers.bloodhush,
 *      WebView2 chrome.webview, WebKitGTK window.ledeNative)
 *   2. HTTP JSON-RPC + SSE (`POST /rpc` + `GET /events` served by `--ui-server`):
 *      - Connects SSE `/events` BEFORE issuing initial RPC
 *      - Supports BOTH synchronous HTTP 200 JSON-RPC responses AND async HTTP 202 + SSE responses!
 *   3. Sample engine for working on ui/ without the app: only when the address says `?sample` and no app
 *      answers there (see initIpc). A page that loses the app goes "offline"; it never invents text.
 */

import { hasEnded, tellEnd } from "./recordings.js";
import { store, formatTimer, joinTinyAsrWords, CORE_MODELS } from "./store.js";
import { checkShortcutConflict } from "./shortcuts.js";
import { playEarcon } from "./earcons.js";
import { BRAND } from "./brand.js";
import { announce } from "./announce.js";

const isListeningPhase = (ph) => ph === "listening_speech" || ph === "listening_silence" || ph === "arming";
const isBusyPhase = (ph) => isListeningPhase(ph) || ph === "cleaning";

const PENDING = new Map();
// Per-window unique string ids so Studio and HUD (sharing one /rpc server and SSE stream) never collide.
const CLIENT_ID = `${/hud(\.html)?$/.test(window.location?.pathname || "") ? "hud" : "studio"}-${Math.random().toString(36).slice(2, 6)}`;
const PAGE_KIND = CLIENT_ID.split("-")[0];
let nextRpcId = 1;
let transportMode = "offline";
let eventSource = null;
/** When this page took the event stream (see connectSse). */
let streamSince = 0;
/** A dictation was running when this page last heard from the app. */
let lostDictation = false;
/** The pointer is down on the page, and `comeBack` waits for its release. */
let pressed = false;
let wantsBack = false;
let syncChannel = null;
let demoSimTimer = null;
let demoClockTimer = null;
let demoPrevLang = null;
const demoDownloadTimers = new Map();
/** Made up, for the sample mode only */
const SAMPLE_RECEIPT = { version: "sample", processor: "Sample Processor", memoryBytes: 124_000_000, models: ["en-ru-uk"] };

export function hasNativeBridge() {
  return Boolean(
    window.webkit?.messageHandlers?.bloodhush ||
    window.chrome?.webview?.postMessage ||
    window.ledeNative?.postMessage
  );
}

function postToNative(payloadStr) {
  if (window.webkit?.messageHandlers?.bloodhush) {
    window.webkit.messageHandlers.bloodhush.postMessage(payloadStr);
    return true;
  }
  if (window.chrome?.webview?.postMessage) {
    window.chrome.webview.postMessage(payloadStr);
    return true;
  }
  if (window.ledeNative?.postMessage) {
    window.ledeNative.postMessage(payloadStr);
    return true;
  }
  return false;
}

function handleIncomingMessage(raw) {
  let msg = raw;
  if (typeof raw === "string") {
    try { msg = JSON.parse(raw); } catch { return; }
  }
  if (!msg || typeof msg !== "object") return;

  // JSON-RPC 2.0 Response (has id)
  if (msg.id !== undefined && msg.id !== null && PENDING.has(msg.id)) {
    const { resolve, reject, timer } = PENDING.get(msg.id);
    clearTimeout(timer);
    PENDING.delete(msg.id);
    if (msg.error) {
      const rpcErr = new Error(msg.error.message || "JSON-RPC error");
      rpcErr.noFallback = true;
      reject(rpcErr);
    } else {
      resolve(msg.result);
    }
    return;
  }

  // JSON-RPC 2.0 Push Notification (no id)
  if (msg.method) {
    dispatchNotification(msg.method, msg.params || {});
  }
}

export function dispatchNotification(method, params) {
  switch (method) {
    case "audio.spectrum":
      if (typeof params.elapsedMs === "number") {
        const prevSec = Math.floor((store.state.dictation.elapsedMs || 0) / 1000);
        const nextSec = Math.floor(params.elapsedMs / 1000);
        store.state.dictation.elapsedMs = params.elapsedMs;
        if (nextSec !== prevSec && typeof document !== "undefined") {
          const text = formatTimer(params.elapsedMs);
          document.querySelectorAll("[data-live-timer]").forEach((el) => { el.textContent = text; });
        }
      }
      store.emitSpectrum(params);
      break;

    case "dictation.state": {
      const prevPhase = store.getState().dictation.phase;
      store.update((s) => {
        if (params.sessionId && params.sessionId !== s.dictation.sessionId) {
          // New session: never show or append to the previous session's words, nor its notice
          s.dictation.clipboardOnlyNotice = null;
          s.dictation.words = [];
          s.dictation.openText = "";
          s.dictation.tailText = "";
          s.dictation.interimText = "";
          s.dictation.finalText = "";
          s.dictation.parts = [];
          s.dictation.transcriptId = "";
          s.dictation.eouProb = null;
          s.dictation.lidSuggestion = null;
          s.dictation.turnedTo = null;
          s.dictation.explainedLang = null;
          s.dictation.unopenedLang = null;
          // Nothing was heard yet, so the language of last time would be a guess
          if (s.dictation.activeLangSetting === "auto") s.dictation.detectedLang = null;
        }
        if (params.phase) {
          s.dictation.phase = params.phase;
          if (params.phase !== "arming") s.dictation.micConnecting = false;
        }
        if (params.sessionId !== undefined) s.dictation.sessionId = params.sessionId;
        if (typeof params.elapsedMs === "number") s.dictation.elapsedMs = params.elapsedMs;
        if (params.error !== undefined) {
          s.dictation.lastError = params.error;
        } else if (
          params.phase === "idle" ||
          params.phase === "listening_speech" ||
          params.phase === "listening_silence" ||
          params.phase === "arming" ||
          params.phase === "committed"
        ) {
          s.dictation.lastError = null;
        }
        if (params.clipboardOnlyNotice !== undefined) s.dictation.clipboardOnlyNotice = params.clipboardOnlyNotice;
      });
      const s = store.getState();
      const nextPhase = params.phase;
      if (nextPhase && nextPhase !== prevPhase) {
        if (!isListeningPhase(prevPhase) && isListeningPhase(nextPhase)) {
          playEarcon("start", { enabled: s.ui.earconsEnabled, volume: s.ui.earconsVolume });
        } else if (nextPhase === "cancelled") {
          playEarcon("cancel", { enabled: s.ui.earconsEnabled, volume: s.ui.earconsVolume });
        } else if (nextPhase === "error") {
          playEarcon("error", { enabled: s.ui.earconsEnabled, volume: s.ui.earconsVolume });
        }
      }
      break;
    }

    case "dictation.partial":
      store.update((s) => {
        if (typeof params.openText === "string") s.dictation.openText = params.openText;
        if (typeof params.tailText === "string") s.dictation.tailText = params.tailText;
        if (typeof params.interimText === "string") s.dictation.interimText = params.interimText;
        if (typeof params.stableText === "string") s.dictation.finalText = params.stableText;
        if (typeof params.eouProb === "number") s.dictation.eouProb = params.eouProb;
        if (Array.isArray(params.words)) {
          // replaced === false: `words` is a delta to append; otherwise it is the full replacement list
          s.dictation.words = params.replaced === false ? [...s.dictation.words, ...params.words] : params.words;
        }
        if (typeof params.rtl === "boolean") s.dictation.detectedLangRtl = params.rtl;
        s.dictation.parts = params.parts || [];
      });
      break;

    case "dictation.final":
      store.update((s) => {
        s.dictation.phase = "committed";
        s.dictation.micConnecting = false;
        s.dictation.interimText = "";
        s.dictation.openText = "";
        s.dictation.tailText = "";
        const joinedFromWords = Array.isArray(params.words) && params.words.length ? joinTinyAsrWords(params.words) : "";
        const text = params.cleanedText || params.rawText || joinedFromWords || "";
        // The app measures the length; an older clock tick of this page is only a stand-in for it
        const durationMs = params.durationMs ?? s.dictation.elapsedMs ?? 0;
        s.dictation.elapsedMs = durationMs;
        if (params.injected) s.hasPasted = true;
        s.dictation.finalText = text;
        s.dictation.parts = params.parts || [];
        s.dictation.transcriptId = params.transcriptId || "";
        if (Array.isArray(params.words)) s.dictation.words = params.words;
        if (params.lang) s.dictation.detectedLang = params.lang;
        if (typeof params.rtl === "boolean") s.dictation.detectedLangRtl = params.rtl;
        // Without a notice nothing was copied either: Paste Mode is off
        s.dictation.clipboardOnlyNotice = params.notice || (params.injected === false && !params.pasteWaits && text ? "Not pasted: Paste Mode is off for this profile" : null);
        if (params.transcriptId && text) {
          const exists = s.history.some((h) => h.id === params.transcriptId);
          if (!exists) {
            s.history.unshift({
              id: params.transcriptId,
              createdAtMs: Date.now(),
              durationMs,
              source: s.dictation.meetingMode ? "meeting" : "mic",
              profileId: s.dictation.pinnedProfileId || s.dictation.activeProfileId,
              lang: params.lang || s.dictation.detectedLang || "en",
              rtl: Boolean(params.rtl),
              wordCount: params.wordCount || text.trim().split(/\s+/).filter(Boolean).length,
              starred: false,
              rawText: params.rawText || text,
              cleanedText: text,
              parts: params.parts || [],
              segments: [{ startMs: 0, endMs: durationMs, text }],
              words: Array.isArray(params.words) ? params.words : [],
              ...(params.receipt ? { receipt: params.receipt } : {}),
            });
          }
        }
      });
      {
        const s = store.getState();
        playEarcon("commit", { enabled: s.ui.earconsEnabled, volume: s.ui.earconsVolume });
      }
      break;

    case "dictation.language_chosen":
      store.update((s) => {
        s.dictation.activeLangSetting = params.lang;
        s.dictation.lidSuggestion = null;
        if (params.lang === "auto") return;
        s.dictation.detectedLang = params.lang;
        s.dictation.detectedLangRtl = params.rtl;
      });
      break;

    case "dictation.language_detected":
      store.update((s) => {
        if (params.unopened) {
          s.dictation.unopenedLang = params.lang;
          return;
        }
        if (params.lang) s.dictation.detectedLang = params.lang;
        if (typeof params.rtl === "boolean") s.dictation.detectedLangRtl = params.rtl;
        if (params.turned) s.dictation.turnedTo = params.lang;
        if (params.first) s.dictation.explainedLang = params.lang;
      });
      if (params.first) setTimeout(() => store.update((s) => { s.dictation.explainedLang = null; }), 4000);
      break;

    case "dictation.lid_suggestion":
      store.update((s) => {
        s.dictation.lidSuggestion = params.lang ? params : null;
      });
      break;

    case "audio.devices_changed":
      store.update((s) => {
        if (params.micDevices?.length) s.audio.micDevices = params.micDevices;
        s.audio.noMicrophone = Boolean(params.noMicrophone);
      });
      break;

    case "app.file_dialog":
      dialogOpen = Boolean(params.open);
      break;

    case "audio.mic_connecting":
      store.update((s) => {
        s.dictation.micConnecting = Boolean(params.connecting ?? params.active ?? (params.state === "connecting"));
      });
      break;

    case "ui.navigate": {
      const route = typeof params.route === "string" ? params.route.replace(/^\//, "") : "";
      if (route) {
        store.update((s) => { s.activeRoute = route; });
      }
      break;
    }

    case "context.active_app_changed":
      store.update((s) => {
        s.dictation.activeForegroundApp = { id: params.appId, name: params.appName };
        // activeProfileId tracks the foreground-matched profile; a differing effective id means a manual/utterance pin
        const matched = params.matchedProfileId || params.effectiveProfileId;
        if (matched) s.dictation.activeProfileId = matched;
        if ("pinnedProfileId" in params) {
          s.dictation.pinnedProfileId = params.pinnedProfileId || null;
        } else if (params.effectiveProfileId) {
          s.dictation.pinnedProfileId = params.effectiveProfileId !== matched ? params.effectiveProfileId : null;
        }
      });
      break;

    case "ui.hud_menu":
      if (!params.open) window.dispatchEvent(new CustomEvent("bloodhush-close-menu"));
      break;

    case "profile.switched":
      store.tellProfile(params);
      // That style has no display that could say it
      if (store.getState().ui.preset === "stealth" && !document.body.classList.contains("hud-window")) store.pushToast(store.getState().profileNotice.text);
      break;

    case "shortcut.key_mode_changed":
      store.update((s) => { Object.assign(s, { keyMode: params.keyMode, keyLabel: params.keyLabel || "" }); });
      break;

    case "shortcut.key_event":
      store.emitKeyEvent(params);
      break;

    case "shortcut.conflict_report":
      store.emitKeyEvent({ type: "conflict_report", report: params });
      break;

    case "ui.preferences_changed":
      if (params.ui) store.mergeUiPrefsFromServer(params.ui);
      break;

    case "ui.hud_visibility_changed":
      if (typeof params.visible === "boolean") {
        store.update((s) => { s.hudVisible = params.visible; });
      }
      break;

    case "ui.custom_hud_changed":
      store.applyCustomHudSync(params);
      break;

    case "app.quit_refused":
      store.pushToast(`Quit failed: ${params.message}`, "error");
      break;

    case "rewrite.config_changed":
      if (params.rewriteConfig && typeof params.rewriteConfig === "object") {
        store.update((s) => Object.assign(s.rewriteConfig, params.rewriteConfig));
      }
      break;

    case "asr.config_changed":
      if (params.asr) store.update((s) => Object.assign(s.asr, params.asr));
      break;

    case "model.download_progress": {
      let newlyInstalledLabel = null;
      let failedLabel = null;
      store.update((s) => {
        s.models.errors = { ...s.models.errors, [params.packId]: params.status === "error" ? params.error || DOWNLOAD_FAILED : "" };
        if (params.status === "error") {
          failedLabel = CORE_MODELS.find((c) => c.id === params.packId)?.name || s.models.packs.find((p) => p.id === params.packId)?.nameEn || params.packId;
        }
        const coreKey = CORE_MODEL_KEYS[params.packId];
        if (coreKey) {
          s.models.core[coreKey] = params.status;
          s.models.coreProgress = s.models.coreProgress || {};
          s.models.coreProgress[params.packId] = params.totalBytes ? params.downloadedBytes / params.totalBytes : params.progress || 0;
          // A helper that comes along with the language is not news for anybody
        }
        const pack = s.models.packs.find((p) => p.id === params.packId);
        if (pack) {
          const prevStatus = pack.status;
          pack.status = params.status;
          pack.progress = params.totalBytes ? params.downloadedBytes / params.totalBytes : params.progress || 0;
          pack.speedBps = params.speedBps || 0;
          if (params.status === "installed") {
            pack.sha256Verified = true;
            if (prevStatus !== "installed") {
              newlyInstalledLabel = pack.nameEn || pack.id;
            }
          }
        }
        recalcModelUsage(s);
      });
      if (failedLabel) store.pushToast(`${failedLabel}: ${params.error || DOWNLOAD_FAILED}`, "error");
      if (newlyInstalledLabel) {
        const news = `${newlyInstalledLabel} is ready. It works without the internet.`;
        // The guide shows it itself, and a message would lie on its button
        if (store.state.showOnboarding) announce(news);
        else store.pushToast(news, "success");
      }
      break;
    }

    case "file.job_progress":
      store.update((s) => {
        let job = s.fileJobs.find((j) => j.id === params.jobId);
        if (!job) {
          // Progress can outrun the file.enqueue response; create the row on first sight
          job = { id: params.jobId, filename: params.filename || params.jobId, status: "queued", progress: 0 };
          s.fileJobs.unshift(job);
        }
        // A last word about the work can come after Cancel
        if (hasEnded(job) && !hasEnded(params)) return;
        // What is not said is not so any more, but for the beginning of the text, which comes only when it has changed
        const parts = params.text === undefined ? job.parts : params.parts || [];
        Object.assign(job, { minutesLeft: 0, missing: null, readToMs: 0, lost: null, keptToMs: 0 }, params, { id: params.jobId, parts });
      });
      if (hasEnded(params)) tellEnd(params);
      // The app has put the text into History; this page has not seen it yet
      if (params.transcriptId && isLiveBackend()) {
        rpc("state.getSnapshot").then((snap) => store.mergeSnapshot(snap, { skipDictation: true })).catch(() => { /* the next change brings it */ });
      }
      break;

    case "permissions.changed":
      store.update((s) => Object.assign(s.permissions, params));
      break;

    default:
      break;
  }
}

export const DOWNLOAD_FAILED = "The download could not be finished. Try again.";
const CORE_MODEL_KEYS = { silero_vad: "sileroVad", tinylid: "tinyLid", tinypar: "tinyPar" };

function recalcModelUsage(s) {
  let bytes = 0;
  for (const cm of CORE_MODELS) {
    const key = CORE_MODEL_KEYS[cm.id];
    if (key && s.models.core?.[key] === "installed") {
      bytes += cm.sizeBytes;
    }
  }
  let pinnedCount = 0;
  for (const p of s.models.packs) {
    if (p.status === "installed") {
      bytes += p.sizeBytes;
      if (p.pinnedInRam) pinnedCount++;
    }
  }
  s.models.totalDiskBytes = bytes;
  s.models.activeRamBytes = pinnedCount * 46 * 1024 * 1024;
}

const NO_ANSWER = `${BRAND.name} did not answer in time. Try again.`;

/** These open a file dialog, and the answer comes when the person has chosen. */
const asksPerson = (method, params) => method === "file.pickAndEnqueue" || (method === "history.export" && Boolean(params.saveDialog));

/** Of any page: the floating display hears from the app that the Studio has a dialog open. */
let dialogOpen = false;

function awaitPending(id, method, params) {
  return new Promise((resolve, reject) => {
    const entry = { resolve, reject, timer: 0, person: asksPerson(method, params) };
    const expire = () => {
      // The app answers nothing else while its dialog is open
      if (dialogOpen || [...PENDING.values()].some((p) => p.person)) { entry.timer = setTimeout(expire, 15000); return; }
      PENDING.delete(id);
      reject(Object.assign(new Error(NO_ANSWER), { noFallback: true, timedOut: true }));
    };
    if (!entry.person) entry.timer = setTimeout(expire, 15000);
    PENDING.set(id, entry);
  });
}

export async function rpc(method, params = {}) {
  const id = `${CLIENT_ID}-${nextRpcId++}`;
  const req = { jsonrpc: "2.0", id, method, params };

  if (transportMode === "native") {
    const p = awaitPending(id, method, params);
    postToNative(JSON.stringify(req));
    return p;
  }

  if (transportMode === "http") {
    // Pre-register PENDING so an SSE-delivered response can never race the HTTP reply.
    const pendingPromise = awaitPending(id, method, params);
    pendingPromise.catch(() => {}); // avoid unhandled rejection when the 200 path wins
    let res = null;
    let json = null;
    const isSnapshot = method === "state.getSnapshot";
    const send = () => fetch("/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    try {
      // Only the snapshot changes nothing, so only it may be sent twice
      res = await (isSnapshot ? send().catch(send) : send());
      if (res.status !== 202) {
        if (!res.ok) {
          // 4xx/5xx is a server answer, not a transport failure: surface it and stay in http mode.
          const httpErr = new Error(`HTTP ${res.status}`);
          httpErr.noFallback = true;
          throw httpErr;
        }
        // Synchronous HTTP 200 JSON-RPC 2.0 response
        cleanupPending(id);
        json = await res.json();
      }
    } catch (err) {
      cleanupPending(id);
      if (err && err.noFallback) throw err;
      if (isSnapshot) {
        goOffline();
        throw new Error(OFFLINE_MESSAGE);
      }
      // One lost request does not mean that the app is gone: it may be in the middle of a dictation. Ask it.
      await catchUp();
      throw new Error("The answer got lost. Try again.");
    }
    if (res.status === 202) {
      // Async 202 Accepted: response arrives via SSE /events matching req.id (outside fetch catch so RPC errors never drop to demo)
      return pendingPromise;
    }
    // Server-reported JSON-RPC errors are surfaced, never treated as a transport failure
    if (json && json.error) throw new Error(json.error.message || "RPC Error");
    return json ? json.result : undefined;
  }

  if (transportMode === "demo") return handleDemoRpc(method, params);
  throw new Error(OFFLINE_MESSAGE);
}

export const OFFLINE_MESSAGE = `${BRAND.name} does not answer. Open it again.`;

/** The app no longer answers: it has quit, died, or cannot be reached. Words already on the page stay. */
function goOffline() {
  transportMode = "offline";
  lostDictation ||= isBusyPhase(store.getState().dictation.phase);
  closeSse();
  // Nobody is there any more to answer what was still asked
  for (const [id, { reject }] of [...PENDING]) {
    cleanupPending(id);
    reject(Object.assign(new Error(OFFLINE_MESSAGE), { noFallback: true }));
  }
  store.update((s) => {
    s.connectionMode = "offline";
    s.dictation.micConnecting = false;
    if (s.dictation.phase !== "committed") s.dictation.phase = "idle";
  });
}

/** Asks the app how things are. Fails, and goes offline, when it does not answer. */
async function catchUp() {
  takeState(await rpc("state.getSnapshot"));
}

/**
 * Takes over the state of the app after this page missed something. A dictation that still runs is shown with Stop, and one
 * that ended meanwhile with its text. Otherwise the words on the page stay: an app that was started again knows none.
 */
function takeState(snap) {
  const page = store.getState().dictation;
  const app = snap?.dictation || {};
  const runs = isBusyPhase(app.phase);
  const ended = !runs && (lostDictation || isBusyPhase(page.phase));
  lostDictation = false;
  store.mergeSnapshot(snap, { skipDictation: !(runs || (ended && app.finalText)) });
  if (ended && !app.finalText) {
    store.update((s) => { s.dictation.phase = "idle"; });
  }
}

async function connectHttp(merge) {
  transportMode = "http";
  // Connect SSE BEFORE state.getSnapshot so both HTTP 200 and HTTP 202+SSE work reliably
  if (!document.hidden) connectSse();
  try {
    const snap = await rpc("state.getSnapshot");
    if (!snap?.schemaVersion) throw new Error(OFFLINE_MESSAGE);
    store.update((s) => { s.connectionMode = "http"; });
    merge(snap);
    return true;
  } catch {
    goOffline();
    return false;
  }
}

/** Look for the app again at the same address, keeping the words on the page. True when it answered. */
export async function reconnect() {
  return transportMode !== "offline" || connectHttp(takeState);
}

/** End the app itself. Closing its window leaves it running. */
export async function quitApp() {
  await rpc("app.quit").catch((err) => {
    // The app may be gone before its answer arrives
    if (transportMode !== "offline") throw err;
  });
  // The app may have ended a dictation first: its text comes over the event stream, which must stay open for it
  await new Promise((done) => setTimeout(done, 300));
  if (transportMode === "http") goOffline();
}

/** True when a page of ui/ was opened on purpose without the app: `?sample`, and nobody answers /rpc there. */
async function wantsSampleData() {
  if (!new URLSearchParams(window.location.search).has("sample")) return false;
  if (window.location.protocol === "file:") return true;
  try {
    const res = await fetch("/rpc", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    return res.status === 404 || res.status === 405 || res.status === 501; // a plain file server
  } catch {
    return false;
  }
}

/** True when a real Blood backend (native bridge or HTTP server) owns state. */
export function isLiveBackend() {
  return transportMode === "native" || transportMode === "http";
}

export function getTransportMode() {
  return transportMode;
}

/** The dictation did not reach History (a full disk): its text is only in the main window. */
export function isNotSaved(notice) {
  return /^not saved/i.test(notice || "");
}

/** Closes the notice in every window. "Not saved" closed on the floating display stays in the main window, where the text is. */
export function dismissClipboardNotice({ fromDisplay = false } = {}) {
  const hereOnly = fromDisplay && isNotSaved(store.getState().dictation.clipboardOnlyNotice);
  store.update((s) => { s.dictation.clipboardOnlyNotice = null; });
  if (hereOnly) return;
  try {
    syncChannel?.postMessage({ method: "dictation.state", params: { clipboardOnlyNotice: null } });
  } catch { /* cross-window sync unavailable */ }
}

/** What to say about a failed request. A whole sentence of the app speaks for itself. */
export function failText(what, err) {
  const message = String(err?.message || "");
  return /^[A-Z“].*\.$/s.test(message) ? message : `${what}: ${message || "no answer"}`;
}

/**
 * Run a state-mutating RPC. Awaits the response, then re-syncs the store from the backend
 * snapshot (never touching live dictation fields) so UI reflects what the backend really accepted.
 * `optimistic(state)` is applied immediately; on failure a toast is shown and the snapshot restores truth.
 */
export async function mutate(method, params = {}, { optimistic } = {}) {
  if (optimistic) store.update(optimistic);
  try {
    const result = await rpc(method, params);
    if (isLiveBackend()) {
      const snap = await rpc("state.getSnapshot");
      store.mergeSnapshot(snap, { skipDictation: true });
    }
    return result;
  } catch (err) {
    store.pushToast(failText("That did not work", err), "error");
    if (isLiveBackend()) {
      try { store.mergeSnapshot(await rpc("state.getSnapshot"), { skipDictation: true }); } catch { /* offline */ }
    }
    return undefined;
  }
}

function cleanupPending(id) {
  if (PENDING.has(id)) {
    clearTimeout(PENDING.get(id).timer);
    PENDING.delete(id);
  }
}

export async function initIpc() {
  window.__LEDE_ON_MESSAGE__ = handleIncomingMessage;
  window.__LEDE_IPC__ = {
    postMessage: (msg) => {
      if (hasNativeBridge()) return postToNative(msg);
      const parsed = typeof msg === "string" ? JSON.parse(msg) : msg;
      return rpc(parsed.method, parsed.params);
    },
    rpc,
  };

  if ("BroadcastChannel" in window) {
    syncChannel = new BroadcastChannel("bloodhush-sync");
    syncChannel.onmessage = (ev) => {
      if (ev.data?.streamOf === PAGE_KIND) yieldStream(ev.data);
      if (ev.data?.method) dispatchNotification(ev.data.method, ev.data.params);
    };
  }

  if (hasNativeBridge()) {
    transportMode = "native";
    store.update((s) => { s.connectionMode = "native"; });
    try {
      const snap = await rpc("state.getSnapshot");
      store.mergeSnapshot(snap, { initial: true });
    } catch { /* native boot in progress */ }
    return;
  }

  if (await wantsSampleData()) {
    transportMode = "demo";
    store.useSampleData();
    return;
  }

  // The click that brings a window to the front arrives just after its focus. Taking over draws the page anew, and a
  // button that moves or is replaced under the pointer gets no click. So: wait for that press, and for its end.
  window.addEventListener("focus", () => setTimeout(comeBack, 300));
  document.addEventListener("visibilitychange", comeBack);
  document.addEventListener("pointerdown", () => { pressed = true; }, true);
  for (const end of ["pointerup", "pointercancel"]) {
    document.addEventListener(end, () => {
      const wanted = wantsBack || store.getState().openElsewhere;
      pressed = false;
      wantsBack = false;
      if (wanted) setTimeout(comeBack, 0); // after the click itself
    }, true);
  }

  await connectHttp((snap) => store.mergeSnapshot(snap, { initial: true }));
}

function closeSse() {
  if (eventSource) {
    try { eventSource.close(); } catch { /* ignore */ }
    eventSource = null;
  }
}

/** Coming back to the page looks for the app once more, and takes the event stream back from a newer page. */
function comeBack() {
  if (document.hidden) return;
  if (pressed) {
    wantsBack = true;
  } else if (transportMode === "offline") {
    reconnect();
  } else if (transportMode === "http" && (!eventSource || eventSource.readyState === EventSource.CLOSED)) {
    closeSse();
    connectSse();
    catchUp().catch(() => {});
  }
}

/** A newer page of the same kind listens now. */
function yieldStream({ since, from }) {
  if (!eventSource || since < streamSince || (since === streamSince && from < CLIENT_ID)) return;
  closeSse();
  store.update((s) => { s.openElsewhere = true; });
}

/**
 * A browser allows six connections to one address, shared by all its tabs, and an event stream keeps one for good. With
 * six pages listening a seventh does not load and Stop never leaves. So only the page used last listens.
 */
function connectSse() {
  if (eventSource || typeof EventSource === "undefined") return;
  try {
    const stream = new EventSource("/events");
    eventSource = stream;
    streamSince = Date.now();
    syncChannel?.postMessage({ streamOf: PAGE_KIND, since: streamSince, from: CLIENT_ID });
    store.update((s) => { s.openElsewhere = false; });
    eventSource.onmessage = (ev) => handleIncomingMessage(ev.data);
    // EventSource reconnects by itself, but not after a refusal (403, 503): then it is closed for good and we try again.
    // When the app is gone, the question finds out and goes offline.
    eventSource.onerror = () => {
      if (stream.readyState === EventSource.CLOSED) setTimeout(() => { if (eventSource === stream) comeBack(); }, 3000);
      if (transportMode === "http") catchUp().catch(() => {});
    };
  } catch { /* non-fatal in static preview */ }
}

function broadcastLocal(method, params) {
  dispatchNotification(method, params);
  syncChannel?.postMessage({ method, params });
}

/* ==========================================================================
   Sample engine (`?sample` without the app): made-up words for working on the page, labelled as such
   ========================================================================== */

const DEMO_UTTERANCES = {
  en: [
    "Say it out loud and it stays here, in 35 megabytes, with Blood and TinyASR.",
    "Two-pass beam search refines open tokens while the volatile streaming tail updates live.",
  ],
  fa: [
    "تبدیل گفتار به نوشتار کاملاً آفلاین با مدل ۳۵ مگابایتی و پشتیبانی کامل راست‌به‌چپ.",
  ],
  "ar-EG": [
    "التحويل الصوتي شغال محلياً بالكامل بدون إنترنت وبسرعة عالية جداً.",
  ],
  "ja-Hira": [
    "おふらいんで すぴーちにんしき を じっこう します。",
  ],
};

function startDemoDictation(source) {
  stopDemoDictation(false);
  const s = store.getState();
  const sel = s.dictation.activeLangSetting;
  const lang = sel !== "auto" ? sel : (s.ui.uiDirection === "rtl" ? "fa" : "en");
  const opt = s.languageOptions.find((l) => l.code === lang);
  const rtl = opt ? opt.rtl : (lang === "fa" || lang.startsWith("ar") || lang === "he" || lang === "ur");
  const pool = DEMO_UTTERANCES[lang] || (rtl ? DEMO_UTTERANCES.fa : DEMO_UTTERANCES.en);
  const sentence = pool[Math.floor(Math.random() * pool.length)];
  const tokens = sentence.split(" ");
  const sessionId = `sess-${Date.now()}`;
  const startTs = Date.now();
  let idx = 0;

  broadcastLocal("dictation.language_detected", { lang, nameNative: opt?.labelNative || lang, confidence: 0.97, rtl });
  broadcastLocal("dictation.state", { phase: "listening_speech", sessionId, elapsedMs: 0, clipboardOnlyNotice: null });

  demoSimTimer = setInterval(() => {
    const t = (Date.now() - startTs) / 1000;
    const bands = Array.from({ length: 16 }, (_, i) => {
      const env = Math.sin(t * 7.2 + i * 0.62) * 0.45 + 0.55;
      const speech = Math.sin(t * 3.0) > -0.35 ? 1 : 0.16;
      return Math.round(Math.min(255, Math.max(10, env * speech * (190 - Math.abs(i - 6) * 14))));
    });
    const rms = Math.round(bands.reduce((a, b) => a + b, 0) / bands.length);
    broadcastLocal("audio.spectrum", { bands, rms, vad: rms > 50 ? 238 : 35, clip: false });
  }, 33);

  demoClockTimer = setInterval(() => {
    const elapsedMs = Date.now() - startTs;
    idx = Math.min(tokens.length, idx + 1);
    const openWords = tokens.slice(0, Math.max(0, idx - 2));
    const tailWords = tokens.slice(Math.max(0, idx - 2), idx);
    const openText = openWords.join(" ");
    const tailText = tailWords.join(" ");
    const eouProb = idx >= tokens.length ? 0.94 : 0.28 + (idx / tokens.length) * 0.45;
    const words = tokens.slice(0, idx).map((text, wi) => ({
      text, startMs: wi * 320, endMs: wi * 320 + 280, join: false,
    }));
    broadcastLocal("dictation.state", { phase: "listening_speech", sessionId, elapsedMs });
    broadcastLocal("dictation.partial", {
      sessionId, openText, tailText, interimText: tailText, stableText: openText, eouProb, words, rtl,
    });
  }, 360);

  return { sessionId, source };
}

function stopDemoDictation(commit) {
  if (demoSimTimer) { clearInterval(demoSimTimer); demoSimTimer = null; }
  if (demoClockTimer) { clearInterval(demoClockTimer); demoClockTimer = null; }

  const s = store.getState();
  if (!commit) {
    broadcastLocal("dictation.state", { phase: "idle", sessionId: null, elapsedMs: 0 });
    return { ok: true };
  }

  const fullText = [s.dictation.openText || s.dictation.finalText, s.dictation.tailText || s.dictation.interimText]
    .filter(Boolean).join(" ").trim() || "Say it out loud. It stays here.";
  const transcriptId = `tr-${Date.now()}`;
  const clipboardOnly = s.permissions.accessibility !== "granted";

  broadcastLocal("dictation.final", {
    sessionId: s.dictation.sessionId,
    transcriptId,
    rawText: fullText,
    cleanedText: fullText,
    words: s.dictation.words,
    lang: s.dictation.detectedLang || "en",
    rtl: s.dictation.detectedLangRtl,
    wordCount: fullText.split(/\s+/).filter(Boolean).length,
    injected: !clipboardOnly,
    receipt: { ...SAMPLE_RECEIPT, waitMs: 310, put: clipboardOnly ? "copied" : "pasted", processorMs: 1900 },
    notice: clipboardOnly ? `Copied, press ${s.platform === "macos" ? "⌘V" : "Ctrl+V"} where you want the text` : null,
  });

  setTimeout(() => {
    if (store.getState().dictation.phase === "committed") {
      broadcastLocal("dictation.state", { phase: "idle", sessionId: null, elapsedMs: 0 });
    }
  }, 1800);

  return { transcriptId };
}

function handleDemoRpc(method, params) {
  const s = store.getState();
  switch (method) {
    case "state.getSnapshot": return s;
    case "ui.setPreferences":
      broadcastLocal("ui.preferences_changed", { ui: params });
      if (params.micPolicy) store.update((st) => { st.audio.micPolicy = params.micPolicy; });
      return { ui: store.getState().ui };
    case "system.setLaunchAtLogin": {
      const enabled = Boolean(params.enabled);
      broadcastLocal("ui.preferences_changed", { ui: { launchAtLogin: enabled } });
      return { ok: true, enabled };
    }
    case "asr.setConfig":
      broadcastLocal("asr.config_changed", { asr: params });
      return { asr: store.getState().asr };
    case "models.inspectLoaded": {
      const loaded = s.models.packs.filter((p) => p.status === "installed").map((p) => ({
        packId: p.id, chunkMs: 320, modelLangs: p.languages, paraLoaded: s.asr.enableTinypar,
      }));
      store.update((st) => { st.models.loadedInfo = loaded; });
      return { loaded };
    }
    case "ui.setHudGeometry": return { ok: true };
    case "ui.showHud": {
      const wantVis = params.visible !== false;
      let switchedFromStealth = false;
      let targetPreset = params.preset || s.ui.preset;
      if (wantVis && targetPreset === "stealth") {
        targetPreset = "glass-pill";
        switchedFromStealth = true;
      }
      if (targetPreset && targetPreset !== s.ui.preset) {
        broadcastLocal("ui.preferences_changed", { ui: { preset: targetPreset } });
      }
      const effVis = wantVis && targetPreset !== "stealth";
      broadcastLocal("ui.hud_visibility_changed", { visible: effVis, preset: targetPreset });
      return { ok: true, visible: effVis, switchedFromStealth };
    }
    case "ui.setCustomHud": {
      const next = store.setCustomHud(params.config || null, {
        enabled: typeof params.enabled === "boolean" ? params.enabled : undefined,
        broadcast: true,
      });
      return next;
    }
    case "rewrite.setConfig": {
      store.update((st) => Object.assign(st.rewriteConfig, params));
      broadcastLocal("rewrite.config_changed", { rewriteConfig: store.getState().rewriteConfig });
      return { rewriteConfig: store.getState().rewriteConfig };
    }
    case "rewrite.test":
      return { ok: true, latencyMs: 38, reply: "OK" };
    case "ui.openStudio":
      if (params.route) store.update((st) => { st.activeRoute = params.route.replace(/^\//, ""); });
      return { ok: true };
    case "window.action":
      return { ok: true };
    case "dictation.start": return startDemoDictation(params.source || "mic");
    case "dictation.stop": return stopDemoDictation(Boolean(params.commit));
    case "dictation.setLanguage":
      store.update((st) => {
        st.dictation.activeLangSetting = params.lang || "auto";
        st.dictation.lidSuggestion = null;
        const opt = st.languageOptions.find((l) => l.code === params.lang);
        if (opt) {
          st.dictation.detectedLang = opt.code;
          st.dictation.detectedLangRtl = opt.rtl;
        }
      });
      return { ok: true };
    case "dictation.flipLanguage": {
      const installedCodes = [];
      for (const p of s.models.packs) {
        if (p.status !== "installed") continue;
        for (const c of p.languages || []) {
          if (!installedCodes.includes(c)) installedCodes.push(c);
        }
      }
      const cur = s.dictation.activeLangSetting !== "auto"
        ? s.dictation.activeLangSetting
        : (s.dictation.detectedLang || "en");
      const sec = s.ui.secondaryLanguage || "";
      let target = "";
      if (sec && sec !== cur) {
        target = sec;
      } else if (demoPrevLang && demoPrevLang !== cur) {
        target = demoPrevLang;
      } else {
        target = installedCodes.find((c) => c !== cur && c === "en")
          || installedCodes.find((c) => c !== cur)
          || "";
      }
      if (!target) return { ok: false, lang: cur };
      demoPrevLang = cur;
      const opt = s.languageOptions.find((l) => l.code === target);
      store.update((st) => {
        st.dictation.activeLangSetting = target;
        st.dictation.detectedLang = target;
        st.dictation.detectedLangRtl = opt ? Boolean(opt.rtl) : (target === "fa" || target.startsWith("ar") || target === "he" || target === "ur");
        st.dictation.lidSuggestion = null;
      });
      return { ok: true, lang: target };
    }
    case "profile.pin":
      store.update((st) => {
        st.dictation.pinnedProfileId = params.profileId || null;
      });
      return { activeProfileId: store.getState().dictation.activeProfileId };
    case "profile.upsert":
      store.update((st) => {
        const idx = st.profiles.findIndex((p) => p.id === params.id);
        if (idx >= 0) st.profiles[idx] = { ...st.profiles[idx], ...params };
        else st.profiles.push(params);
      });
      return { profile: params };
    case "shortcut.setupKey":
      broadcastLocal("shortcut.key_mode_changed", { keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space" });
      return { ok: true };
    case "shortcut.validate": return checkShortcutConflict(params.keys || [], params.mode || "chord", s.platform, { actionId: params.actionId, bindings: s.shortcuts });
    case "shortcut.save":
      store.update((st) => {
        const idx = st.shortcuts.findIndex((k) => k.actionId === params.actionId);
        if (idx >= 0) st.shortcuts[idx] = { ...st.shortcuts[idx], ...params };
        else st.shortcuts.push(params);
      });
      return { shortcuts: store.getState().shortcuts };
    case "model.download": {
      const coreDef = CORE_MODELS.find((c) => c.id === params.packId);
      const pack = s.models.packs.find((p) => p.id === params.packId)
        || (coreDef ? { id: coreDef.id, filename: coreDef.filename, sizeBytes: coreDef.sizeBytes } : null);
      if (!pack) return { jobId: null };
      if (demoDownloadTimers.has(pack.id)) {
        return { jobId: `dl-${pack.id}` };
      }
      // Mirror backend behavior: auto-download Silero VAD alongside any language pack when missing
      if (!coreDef && s.models.core?.sileroVad !== "installed" && s.models.core?.sileroVad !== "downloading") {
        handleDemoRpc("model.download", { packId: "silero_vad" });
      }
      let downloaded = 0;
      const total = pack.sizeBytes;
      const step = Math.round(total / 10);
      broadcastLocal("model.download_progress", {
        packId: pack.id, status: "downloading",
        downloadedBytes: 0, totalBytes: total, speedBps: 14.2 * 1024 * 1024,
      });
      const timer = setInterval(() => {
        downloaded = Math.min(total, downloaded + step);
        const done = downloaded >= total;
        broadcastLocal("model.download_progress", {
          packId: pack.id, status: done ? "installed" : "downloading",
          downloadedBytes: downloaded, totalBytes: total, speedBps: 14.2 * 1024 * 1024,
        });
        if (done) {
          clearInterval(timer);
          demoDownloadTimers.delete(pack.id);
        }
      }, 150);
      demoDownloadTimers.set(pack.id, timer);
      return { jobId: `dl-${pack.id}` };
    }
    case "model.cancelDownload": {
      const pid = params.packId;
      if (demoDownloadTimers.has(pid)) {
        clearInterval(demoDownloadTimers.get(pid));
        demoDownloadTimers.delete(pid);
      }
      broadcastLocal("model.download_progress", {
        packId: pid, status: "available",
        downloadedBytes: 0, totalBytes: 1, speedBps: 0,
      });
      store.pushToast(`Cancelled download for ${pid}.`, "info");
      return { ok: true };
    }
    case "model.delete":
      store.update((st) => {
        if (CORE_MODEL_KEYS[params.packId]) st.models.core[CORE_MODEL_KEYS[params.packId]] = "available";
        const p = st.models.packs.find((x) => x.id === params.packId);
        if (p) { p.status = "available"; p.pinnedInRam = false; p.sha256Verified = false; p.progress = 0; }
        recalcModelUsage(st);
      });
      return { ok: true };
    case "model.setPinned":
      store.update((st) => {
        const p = st.models.packs.find((x) => x.id === params.packId);
        if (p) p.pinnedInRam = Boolean(params.pinned);
        recalcModelUsage(st);
      });
      return { activeRamBytes: store.getState().models.activeRamBytes };
    case "file.pickAndEnqueue": {
      const samplePath = "voice-memo-16khz.wav";
      const res = handleDemoRpc("file.enqueue", {
        paths: [samplePath],
        lang: params.lang || "auto",
        profileId: params.profileId || "raw",
      });
      return { jobIds: res.jobIds || [], paths: [samplePath], cancelled: false };
    }
    case "file.enqueue": {
      const jobIds = [];
      for (const path of params.paths || []) {
        const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        jobIds.push(jobId);
        const filename = path.split(/[\\/]/).pop() || path;
        const lang = params.lang === "auto" ? "en" : params.lang;
        const words = [
          ["Transcribed", 0, 650], [filename, 680, 1400], ["locally", 1450, 2100], ["with", 2120, 2400], ["TinyASR.", 2440, 3150],
        ].map(([text, startMs, endMs]) => ({ text, startMs, endMs, join: false }));
        const text = joinTinyAsrWords(words);
        const tell = (news) => broadcastLocal("file.job_progress", { jobId, filename, lengthMs: 12400, langs: [lang], ...news });
        let progress = 0;
        tell({ status: "running", progress });
        const t = setInterval(() => {
          progress += 0.3;
          const job = store.getState().fileJobs.find((j) => j.id === jobId);
          if (progress < 1 && job?.status !== "cancelled") return tell({ status: "running", progress, text });
          clearInterval(t);
          if (job?.status === "cancelled") return;
          const transcriptId = `tr-file-${Date.now()}`;
          store.update((st) => {
            st.history.unshift({
              id: transcriptId, createdAtMs: Date.now(), durationMs: 12400, source: "file",
              profileId: params.profileId || "raw", lang, parts: [],
              rtl: false, wordCount: words.length, starred: false, rawText: text, cleanedText: text,
              segments: [{ startMs: 0, endMs: 12400, text }], words,
              receipt: { ...SAMPLE_RECEIPT, writtenMs: 1000, processorMs: 4100 },
            });
          });
          tell({ status: "done", progress: 1, transcriptId, workedMs: 1000, text });
        }, 250);
      }
      return { jobIds };
    }
    case "receipt.read":
      return {
        version: SAMPLE_RECEIPT.version, processor: SAMPLE_RECEIPT.processor, measuredAtMs: Date.now(),
        memoryBytes: 98_000_000, languagesBytes: 152_000_000, historyBytes: 212_000, appBytes: 4_800_000, olderDownloads: true,
        downloads: [
          { atMs: Date.now() - 3_600_000, packId: "fr-de", end: "done", bytes: 32_000_000, servers: ["files.example", "cdn.example"] },
          { atMs: Date.now() - 7_200_000, packId: "fr-de", end: "failed", bytes: 0, servers: ["files.example"] },
        ],
      };
    case "dictionary.upsertTerm":
      store.update((st) => {
        const id = params.id || `d-${Date.now()}`;
        const idx = st.dictionary.findIndex((d) => d.id === id);
        const item = { ...params, id };
        if (idx >= 0) st.dictionary[idx] = item; else st.dictionary.unshift(item);
      });
      return { ok: true };
    case "dictionary.deleteTerm":
      store.update((st) => { st.dictionary = st.dictionary.filter((d) => d.id !== params.id); });
      return { ok: true };
    case "dictionary.upsertSnippet":
      store.update((st) => {
        const id = params.id || `s-${Date.now()}`;
        const idx = st.snippets.findIndex((x) => x.id === id);
        const item = { ...params, id };
        if (idx >= 0) st.snippets[idx] = item; else st.snippets.unshift(item);
      });
      return { ok: true };
    case "dictionary.deleteSnippet":
      store.update((st) => { st.snippets = st.snippets.filter((x) => x.id !== params.id); });
      return { ok: true };
    case "permissions.request":
      if (params.kind && params.kind in s.permissions) {
        broadcastLocal("permissions.changed", { [params.kind]: "granted" });
      }
      store.pushToast(`Verified ${params.kind} permission.`, "success");
      return { status: "granted" };
    case "permissions.openSettings":
      store.pushToast(`Opened System Settings for ${params.kind || "permissions"}.`, "info");
      return { ok: true };
    case "permissions.refresh":
      return { ...s.permissions };
    case "audio.selectMic":
      store.update((st) => {
        st.audio.selectedMicId = params.micId || "default";
        st.audio.effectiveMicId = params.micId || "default";
      });
      return { ok: true };
    case "onboarding.complete":
      store.update((st) => { st.onboardingCompleted = true; st.showOnboarding = false; });
      return { ok: true };
    default: return { ok: true };
  }
}
