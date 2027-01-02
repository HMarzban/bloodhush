/**
 * Short synthesized sounds via Web Audio API, where the host does not play them itself (only on Windows).
 * Zero bundled audio assets; plays strictly in the Studio window so dual Studio+HUD WebViews never double-play.
 */

import { store } from "./store.js";

const HUD_PATH_RE = /hud(\.html)?$/;
const MIN_GAIN = 0.0001;
const MAX_PEAK = 0.14;

/** A sound that waited longer than this for the audio device would come at the wrong moment. */
const LATE_MS = 400;

let sharedCtx = null;
let restTimer = 0;

function isHudWindow() {
  if (typeof window === "undefined") return true;
  return HUD_PATH_RE.test(window.location?.pathname || "");
}

function getAudioContext() {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === "closed") {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedCtx;
}

function scheduleTone(ctx, { freq, endFreq = freq, startOffset = 0, duration, peak, type = "sine", attack = 0.005 }) {
  const t0 = ctx.currentTime + 0.004 + startOffset;
  const tAttack = t0 + Math.min(attack, duration * 0.35);
  const tEnd = t0 + duration;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), tEnd);
  }

  gain.gain.setValueAtTime(MIN_GAIN, t0);
  gain.gain.linearRampToValueAtTime(Math.max(MIN_GAIN, peak), tAttack);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, tEnd);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.onended = () => {
    try { osc.disconnect(); } catch { /* ignore */ }
    try { gain.disconnect(); } catch { /* ignore */ }
  };
  osc.start(t0);
  osc.stop(tEnd + 0.008);
}

function dispatchCue(ctx, kind, peak) {
  switch (kind) {
    case "start":
      // Crisp gentle rising dual-tone (520Hz -> 680Hz, ~70ms)
      scheduleTone(ctx, { freq: 520, endFreq: 680, startOffset: 0, duration: 0.072, peak: peak * 0.95, attack: 0.005 });
      scheduleTone(ctx, { freq: 1040, endFreq: 1360, startOffset: 0, duration: 0.068, peak: peak * 0.16, attack: 0.004 });
      return true;

    case "commit":
      // Warm subtle two-note resolve (660Hz + 880Hz, ~95ms exponential decay)
      scheduleTone(ctx, { freq: 660, startOffset: 0, duration: 0.095, peak: peak * 0.85, attack: 0.005 });
      scheduleTone(ctx, { freq: 880, startOffset: 0.028, duration: 0.095, peak: peak * 0.72, attack: 0.005 });
      return true;

    case "cancel":
      // Muted low soft tap (320Hz -> 240Hz, ~65ms)
      scheduleTone(ctx, { freq: 320, endFreq: 240, startOffset: 0, duration: 0.065, peak: peak * 0.8, attack: 0.004 });
      return true;

    case "error":
      // Gentle soft minor double-pulse (330Hz + 290Hz, ~120ms)
      scheduleTone(ctx, { freq: 330, startOffset: 0, duration: 0.054, peak: peak * 0.8, attack: 0.004 });
      scheduleTone(ctx, { freq: 290, startOffset: 0.064, duration: 0.056, peak: peak * 0.68, attack: 0.004 });
      return true;

    default:
      return false;
  }
}

/**
 * Play a subtle synthesized earcon cue in the Studio window.
 * @param {"start"|"commit"|"cancel"|"error"} kind
 * @param {{ enabled?: boolean, volume?: number }} [opts]
 */
export function playEarcon(kind, { enabled = true, volume = 0.65 } = {}) {
  if (!enabled || isHudWindow()) return false;
  if (store.getState().nativeEarcons) return false;
  const v = Number(volume);
  const scaled = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.65;
  if (scaled <= 0) return false;

  const ctx = getAudioContext();
  if (!ctx) return false;
  const peak = scaled * MAX_PEAK;

  try {
    // An open audio device costs power although nothing sounds: let go of it after the last tone
    clearTimeout(restTimer);
    restTimer = setTimeout(() => { ctx.suspend?.().catch(() => {}); }, 1000);
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      // Avoid queuing tones at t=0 before unlock (which would burst once resumed later).
      const asked = performance.now();
      Promise.resolve(ctx.resume()).then(() => {
        if (ctx.state === "running" && performance.now() - asked < LATE_MS) dispatchCue(ctx, kind, peak);
      }).catch(() => {});
      return true;
    }
    if (ctx.state && ctx.state !== "running") return false;
    return dispatchCue(ctx, kind, peak);
  } catch {
    return false;
  }
}
