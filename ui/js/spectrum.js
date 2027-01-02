/**
 * 60fps Canvas2D Audio Spectrum & Reduced-Motion Stepped VU Renderer
 * Consumes 30Hz 16-band FFT + RMS + Silero VAD frames from Blood.
 * Supports 5 modes: "bars", "mirror", "orb", "stepped-vu", "minimal-dot".
 * Guarantees 0-leak destroy() and 0% idle CPU by halting requestAnimationFrame on "idle".
 */

const BAND_COUNT = 16;
// Critically damped spring rates (rad/s): quick to rise with a syllable, slower to settle after it
const ATTACK_RATE = 62;
const RELEASE_RATE = 21;

// Cyberpunk duotone. sRGB cyan -> magenta passes through grey, so gradients go by way of a saturated violet.
const NEON_CYAN = "#00f0ff";
const NEON_VIOLET = "#7a5cff";
const NEON_MAGENTA = "#ff2a85";
const NEON_YELLOW = "#fcee0a";

export class SpectrumRenderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ mode?: "bars" | "mirror" | "orb" | "stepped-vu" | "minimal-dot", barCount?: number, energyTargets?: Iterable<HTMLElement> }} options
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.dpr = 1;
    this.w = 0;
    this.h = 0;
    this.ctx = canvas.getContext("2d");
    this.mode = options.mode || "bars";
    this.barCount = options.barCount || 16;
    this.energyTargets = [...(options.energyTargets || [])];
    this.targetBands = new Float32Array(BAND_COUNT);
    this.smoothBands = new Float32Array(BAND_COUNT);
    this.bandVelocity = new Float32Array(BAND_COUNT);
    this.energy = 0;
    this.targetRms = 0;
    this.smoothRms = 0;
    this.rmsVelocity = 0;
    this.vad = 0;
    this.phase = "idle";
    this.active = false;
    this.reducedMotion = false;
    this.rafId = 0;
    this.lastDrawTs = 0;
    this.lastEnergyTs = 0;
    this.destroyed = false;
    this.colors = null;
    this._pinCssSize();
    this._observeTokens();
    this._resize();
    this._drawFrame(0);
    this._observeSize();
  }

  /**
   * Fix the CSS box before touching the backing store. Without an explicit size, canvas.width = w * dpr
   * also becomes the layout width, doubling the strip on Retina and pushing the HUD past its window.
   */
  _pinCssSize() {
    const { canvas } = this;
    if (!canvas?.style) return;
    if (!canvas.style.inlineSize) canvas.style.inlineSize = `${canvas.clientWidth || parseInt(canvas.getAttribute("width") || "120", 10)}px`;
    if (!canvas.style.blockSize) canvas.style.blockSize = `${canvas.clientHeight || parseInt(canvas.getAttribute("height") || "28", 10)}px`;
  }

  /** Fluid strips (studio dock) re-rasterise when their box changes instead of stretching. */
  _observeSize() {
    if (typeof ResizeObserver === "undefined") return;
    this._ro = new ResizeObserver(() => {
      if (this.destroyed || !this.canvas.clientWidth || (this.canvas.clientWidth === this.w && this.canvas.clientHeight === this.h)) return;
      this._resize();
      if (!this.rafId) this._drawFrame(0);
    });
    this._ro.observe(this.canvas);
  }

  /** Smoothed levels that let a replacement renderer continue where this one stopped. */
  snapshotLevels() {
    return {
      target: this.targetBands, smooth: this.smoothBands, velocity: this.bandVelocity,
      targetRms: this.targetRms, smoothRms: this.smoothRms, rmsVelocity: this.rmsVelocity,
      vad: this.vad, energy: this.energy,
    };
  }

  restoreLevels(levels) {
    if (!levels) return;
    this.targetBands.set(levels.target);
    this.smoothBands.set(levels.smooth);
    this.bandVelocity.set(levels.velocity);
    this.targetRms = levels.targetRms;
    this.smoothRms = levels.smoothRms;
    this.rmsVelocity = levels.rmsVelocity;
    this.vad = levels.vad;
    this._setEnergy(levels.energy);
  }

  _resize() {
    if (!this.canvas || !this.ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth || parseInt(this.canvas.getAttribute("width") || "120", 10);
    const h = this.canvas.clientHeight || parseInt(this.canvas.getAttribute("height") || "28", 10);
    if (w > 0 && h > 0) {
      this.w = w;
      this.h = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  setReducedMotion(reduced) {
    this.reducedMotion = Boolean(reduced);
    if (!this.active) {
      this._drawFrame(0);
    }
  }

  setPhase(phase) {
    const prev = this.phase;
    this.phase = phase;
    this.active = phase === "listening_silence" || phase === "listening_speech" || phase === "arming" || phase === "processing" || phase === "cleaning";
    if (!this.active) {
      this.targetBands.fill(0);
      this.smoothBands.fill(0);
      this.bandVelocity.fill(0);
      this.targetRms = 0;
      this.smoothRms = 0;
      this.rmsVelocity = 0;
      this.vad = 0;
      this._setEnergy(0);
      this._stopLoop();
      this._drawFrame(0);
    } else if (!this.rafId || prev === "idle") {
      this._startLoop();
    }
  }

  /**
   * Push a 30Hz spectrum frame: { bands: number[16] (0..255), rms: 0..255, vad: 0..255 }
   */
  pushFrame(frame) {
    if (!frame) return;
    const bands = frame.bands || [];
    for (let i = 0; i < BAND_COUNT; i++) {
      this.targetBands[i] = Math.max(0, Math.min(1, (bands[i] || 0) / 255));
    }
    this.targetRms = Math.max(0, Math.min(1, (frame.rms || 0) / 255));
    this.vad = Math.max(0, Math.min(1, (frame.vad || 0) / 255));
    // Late frames after commit/cancel/error must not restart the loop: only active phases animate
    if (this.active && !this.rafId) {
      this._startLoop();
    }
  }

  _setEnergy(val) {
    this.energy = val;
    for (const el of this.energyTargets) el.style.setProperty("--hud-energy", val.toFixed(2));
  }

  _startLoop() {
    if (this.destroyed || this.rafId) return;
    const tick = (ts) => {
      if (this.destroyed || !this.active) {
        this.rafId = 0;
        return;
      }
      // Reduced motion throttles cleanly to ~6 Hz stepped VU updates
      if (this._isReduced() && ts - this.lastDrawTs < 165) {
        this.rafId = requestAnimationFrame(tick);
        return;
      }
      const dt = this.lastDrawTs ? Math.min(180, ts - this.lastDrawTs) : 16.7;
      this.lastDrawTs = ts;
      this._stepPhysics(dt);
      if (this.energyTargets.length && ts - this.lastEnergyTs >= 50) {
        this.lastEnergyTs = ts;
        const energy = this.phase === "listening_speech" ? Math.min(1, this.smoothRms * 0.85 + this.vad * 0.35) : 0.12;
        this._setEnergy(energy);
      }
      this._drawFrame(ts);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  /** Stands still with the picture it has. The next frame that comes in moves it again. */
  rest() {
    this._stopLoop();
  }

  _stopLoop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  /**
   * Closed-form critically damped spring. Exact for any step, so 60 Hz, 120 Hz and the 6 Hz reduced mode
   * all settle at the same speed and a long frame can never make it diverge.
   */
  _spring(value, velocity, target, t) {
    const rate = target > value ? ATTACK_RATE : RELEASE_RATE;
    const offset = value - target;
    const drift = velocity + rate * offset;
    const decay = Math.exp(-rate * t);
    return [
      Math.max(0, Math.min(1, target + (offset + drift * t) * decay)),
      (velocity - rate * drift * t) * decay,
    ];
  }

  _stepPhysics(dt) {
    const t = dt / 1000;
    for (let i = 0; i < BAND_COUNT; i++) {
      [this.smoothBands[i], this.bandVelocity[i]] = this._spring(this.smoothBands[i], this.bandVelocity[i], this.targetBands[i], t);
    }
    [this.smoothRms, this.rmsVelocity] = this._spring(this.smoothRms, this.rmsVelocity, this.targetRms, t);
  }

  /**
   * Re-read blood-lang.org tokens (--color-accent / --bs-red, --ink-muted, --ink-primary)
   * whenever <html> or ancestor custom HUD attributes/styles change.
   */
  _observeTokens() {
    if (typeof MutationObserver === "undefined") return;
    this._mo = new MutationObserver(() => {
      this.colors = null;
      if (!this.destroyed && !this.rafId) this._drawFrame(0);
    });
    this._mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-accent", "data-motion", "data-density", "style", "class"],
    });
  }

  _resolveColors() {
    if (this.colors) return this.colors;
    // Read from the canvas itself: the island scopes its own ink scale below .hud-root
    const target = this.canvas?.isConnected ? this.canvas : document.documentElement;
    const cs = getComputedStyle(target);
    const read = (...names) => {
      for (const n of names) {
        const v = cs.getPropertyValue(n).trim();
        if (v) return v;
      }
      return "";
    };
    const accent = read("--color-accent", "--accent", "--bs-red") || "#dc1f3a";
    const recording = read("--color-recording", "--bs-red") || accent;
    const muted = read("--ink-muted", "--bs-ink-3") || "#898989";
    const primary = read("--ink-primary", "--bs-head-ink") || "#f2f2f2";
    const ground = read("--bs-ground") || "#0a0a0a";
    const hot = read("--color-accent-ink", "--bs-kick-ink") || "#ff4258";
    this.colors = { accent, recording, muted, primary, ground, hot };
    return this.colors;
  }

  _theme() {
    return document.documentElement?.dataset?.theme || "";
  }

  /**
   * Inks for the two themes with their own flat, square-cut renderers; null means the standard rounded ones.
   * `level` colours a meter segment by its position (0 = first, 1 = last).
   * Blood reads tokens, so a Custom HUD hue still applies; the Cyberpunk duotone is fixed.
   */
  _skin() {
    switch (this._theme()) {
      case "blood": {
        const { recording, hot, muted } = this._resolveColors();
        return {
          neon: false, ink: recording, tip: hot, core: hot, rest: muted, restAlpha: 0.38, tipFloor: 0,
          level: (t) => (t >= 0.75 ? hot : recording),
        };
      }
      case "cyberpunk":
        return {
          neon: true, ink: NEON_CYAN, tip: NEON_YELLOW, core: NEON_MAGENTA, rest: NEON_CYAN, restAlpha: 0.34, tipFloor: 0.22,
          level: (t) => (t >= 1 ? NEON_YELLOW : t > 0.5 ? NEON_MAGENTA : NEON_CYAN),
        };
      default:
        return null;
    }
  }

  _isReduced() {
    if (this.reducedMotion) return true;
    const root = document.documentElement;
    const motion = root.getAttribute("data-motion");
    if (motion === "reduced" || motion === "off" || motion === "none") return true;
    if (motion && motion !== "full" && motion !== "system") return true;
    if (motion === "system" || !motion) {
      return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
    }
    return false;
  }

  _drawFrame(ts) {
    if (!this.ctx || !this.w || !this.h) return;
    const ctx = this.ctx;
    const { accent, recording, muted } = this._resolveColors();
    ctx.clearRect(0, 0, this.w, this.h);

    const skin = this._skin();
    if (skin) {
      this._drawSkinned(ctx, ts, skin);
      return;
    }

    if (this._isReduced() || this.mode === "stepped-vu") {
      this._drawReducedVU(ctx, accent, muted);
      return;
    }

    switch (this.mode) {
      case "orb":
        this._drawOrb(ctx, ts, accent, recording, muted);
        break;
      case "mirror":
        this._drawMirror(ctx, ts, accent, recording, muted);
        break;
      case "minimal-dot":
        this._drawMinimalDot(ctx, ts, accent, recording, muted);
        break;
      case "bars":
      default:
        this._drawBars(ctx, ts, accent, recording, muted);
        break;
    }
  }

  /** Snap a CSS-pixel length to the device pixel grid. */
  _snap(v) {
    return Math.round(v * this.dpr) / this.dpr;
  }

  /** Linear interpolation between FFT bands, so strips with more bars than bands never stair-step. */
  _bandAt(bands, t) {
    const pos = Math.max(0, Math.min(1, t)) * (BAND_COUNT - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(BAND_COUNT - 1, lo + 1);
    return bands[lo] + (bands[hi] - bands[lo]) * (pos - lo);
  }

  _sampleAmp(i, count, ts) {
    if (this.phase === "processing" || this.phase === "cleaning") {
      return 0.22 + 0.22 * Math.sin(ts * 0.008 + i * 0.55);
    }
    if (!this.active) return 0;
    const amp = this._bandAt(this.smoothBands, count > 1 ? i / (count - 1) : 0);
    if (this.phase === "listening_silence" || this.phase === "arming") {
      return Math.max(amp, 0.09 + 0.045 * Math.sin(ts * 0.004 + i * 0.6));
    }
    return amp;
  }

  _activeColor(accent, recording, muted) {
    if (!this.active) return muted;
    return this.vad > 0.45 || this.phase === "listening_speech" ? recording : accent;
  }

  /**
   * Whole-device-pixel bar layout shared by bars and mirror; never wider than the canvas.
   * The requested barCount is exact unless it would leave a wide strip sparse; then bars are added to fill it.
   */
  _barGrid() {
    const wanted = this.w / this.barCount > 8 ? Math.floor(this.w / 6) : this.barCount;
    const count = Math.max(1, Math.min(wanted, Math.floor(this.w / 3)));
    const pitch = Math.max(3, Math.floor((this.w / count) * this.dpr) / this.dpr);
    const barW = Math.max(1, Math.min(3, this._snap(pitch * 0.5)));
    const x0 = this._snap((this.w - (count * pitch - (pitch - barW))) / 2);
    return { count, pitch, barW, x0 };
  }

  /** Fill a fully rounded pill; a square box becomes a circle. */
  _fillPill(ctx, x, y, w, h) {
    const r = Math.min(w, h) / 2;
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }
    ctx.fill();
  }

  /** The stepped meter bent around the orb, so its centre icon never covers the level. */
  _drawReducedRing(ctx, accent, muted) {
    const segs = 12;
    const step = (Math.PI * 2) / segs;
    const lit = !this.active ? 0 : Math.min(segs, Math.ceil(this.smoothRms * segs + (this.vad > 0.35 ? 1 : 0)));
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    for (let i = 0; i < segs; i++) {
      const from = i * step - Math.PI / 2 + step * 0.25;
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, Math.min(this.w, this.h) / 2 - 11, from, from + step * 0.5);
      ctx.strokeStyle = i < lit ? accent : muted;
      ctx.globalAlpha = i < lit ? 1 : 0.32;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  _drawReducedVU(ctx, accent, muted) {
    if (this.mode === "orb") {
      this._drawReducedRing(ctx, accent, muted);
      return;
    }
    const segs = this.w >= 180 ? 12 : 6;
    const gap = 4;
    const w = Math.max(4, Math.min(28, Math.floor((this.w - gap * (segs - 1)) / segs)));
    const segH = Math.min(6, Math.max(4, Math.round(this.h * 0.25)));
    const x0 = Math.floor((this.w - (segs * w + gap * (segs - 1))) / 2);
    const y = Math.round((this.h - segH) / 2);
    const lit = !this.active ? 0 : Math.min(segs, Math.ceil(this.smoothRms * segs + (this.vad > 0.35 ? 1 : 0)));

    for (let i = 0; i < segs; i++) {
      const on = i < lit;
      ctx.fillStyle = on ? accent : muted;
      ctx.globalAlpha = on ? 1 : 0.32;
      this._fillPill(ctx, x0 + i * (w + gap), y, w, segH);
    }
    ctx.globalAlpha = 1;
  }

  _drawBars(ctx, ts, accent, recording, muted) {
    const { count, pitch, barW, x0 } = this._barGrid();
    const midY = this._snap(this.h / 2);
    const maxH = this.h - 2 / this.dpr;
    ctx.fillStyle = this._activeColor(accent, recording, muted);

    for (let i = 0; i < count; i++) {
      const amp = this._sampleAmp(i, count, ts);
      // Never shorter than wide, so a resting bar is a round dot on the midline
      const h = Math.max(barW, Math.min(maxH, amp * maxH));
      ctx.globalAlpha = this.active ? 0.62 + Math.min(0.38, amp * 0.6) : 0.42;
      this._fillPill(ctx, x0 + i * pitch, midY - h / 2, barW, h);
    }
    ctx.globalAlpha = 1;
  }

  _drawMirror(ctx, ts, accent, recording, muted) {
    const { count, pitch, barW, x0 } = this._barGrid();
    const midY = this._snap(this.h / 2);
    const gap = 1;
    const maxH = midY - gap;
    ctx.fillStyle = this._activeColor(accent, recording, muted);

    const animated = this.active && this.phase !== "listening_speech";
    for (let i = 0; i < count; i++) {
      const x = x0 + i * pitch;
      if (!this.active) {
        ctx.globalAlpha = 0.42;
        this._fillPill(ctx, x, midY - barW / 2, barW, barW);
        continue;
      }
      // Symmetrical frequency mirror from the centre outward, over a softer reflection
      const sym = Math.abs((i / (count - 1 || 1)) * 2 - 1);
      const amp = animated ? this._sampleAmp(i, count, ts) : this._bandAt(this.smoothBands, sym);
      const h = Math.max(barW, Math.min(maxH, amp * maxH));
      ctx.globalAlpha = 0.66 + Math.min(0.34, amp * 0.5);
      this._fillPill(ctx, x, midY - gap / 2 - h, barW, h);
      ctx.globalAlpha = 0.24 + Math.min(0.16, amp * 0.24);
      this._fillPill(ctx, x, midY + gap / 2, barW, Math.max(barW, h * 0.7));
    }
    ctx.globalAlpha = 1;
  }

  _drawMinimalDot(ctx, ts, accent, recording, muted) {
    const cx = this.w / 2;
    const cy = this.h / 2;
    const maxR = Math.min(cx, cy) - 2;
    const color = this._activeColor(accent, recording, muted);
    const pulse = !this.active ? 0 : (0.35 + this.smoothRms * 0.65 + Math.sin(ts * 0.005) * 0.08);

    // Outer acoustic halo ring
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(4, Math.min(maxR, 5 + pulse * (maxR - 5))), 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = !this.active ? 0.28 : 0.42;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Second, tighter ring appears only with real voice energy
    if (this.active && this.smoothRms > 0.12 && maxR > 10) {
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(maxR, 5.5 + this.smoothRms * (maxR - 6) * 0.5), 0, Math.PI * 2);
      ctx.globalAlpha = Math.min(0.7, this.smoothRms);
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Inner core dot
    ctx.beginPath();
    ctx.arc(cx, cy, Math.min(4.5, maxR * 0.45), 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = !this.active ? 0.5 : 0.95;
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  _drawOrb(ctx, ts, accent, recording, muted) {
    const cx = this.w / 2;
    const cy = this.h / 2;
    const baseR = Math.min(cx, cy) - 12;
    const color = this._activeColor(accent, recording, muted);

    // 1. Ambient RMS halo: stacked wide, faint strokes read as one soft glow
    if (this.active) {
      ctx.strokeStyle = color;
      for (const spread of [12, 8, 4]) {
        ctx.beginPath();
        ctx.arc(cx, cy, baseR + 3 + this.smoothRms * 2, 0, Math.PI * 2);
        ctx.globalAlpha = 0.025 + this.smoothRms * 0.045;
        ctx.lineWidth = spread;
        ctx.stroke();
      }
    }

    // 2. Closed quadratic-spline polar FFT ring
    this._traceOrbRing(ctx, cx, cy, baseR, ts);

    ctx.fillStyle = color;
    ctx.globalAlpha = !this.active ? 0.04 : 0.06 + this.smoothRms * 0.06;
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.globalAlpha = !this.active ? 0.36 : 0.92;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /** Leave the closed polar FFT spline as the current path; the caller fills and strokes it. */
  _traceOrbRing(ctx, cx, cy, baseR, ts) {
    const points = 24;
    const pts = [];
    for (let i = 0; i < points; i++) {
      // Mirror bands smoothly around the circle so seam at 0/2π is seamless
      const halfIdx = i <= points / 2 ? i : points - i;
      const band = this._bandAt(this.smoothBands, halfIdx / (points / 2));
      const angle = (i / points) * Math.PI * 2 - Math.PI / 2;
      const idleWave = !this.active ? 0 : Math.sin(ts * 0.004 + i * 0.52) * 1.1;
      const r = baseR + band * 7.2 + idleWave;
      pts.push({ x: cx + Math.cos(angle) * r, y: cy + Math.sin(angle) * r });
    }

    ctx.beginPath();
    const firstMidX = (pts[points - 1].x + pts[0].x) / 2;
    const firstMidY = (pts[points - 1].y + pts[0].y) / 2;
    ctx.moveTo(firstMidX, firstMidY);
    for (let i = 0; i < points; i++) {
      const next = pts[(i + 1) % points];
      const midX = (pts[i].x + next.x) / 2;
      const midY = (pts[i].y + next.y) / 2;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    ctx.closePath();
  }

  /* ------------------------------------------------------------------------
     Blood and Cyberpunk: flat, square-cut marks on whole device pixels.
     Same levels, phases and loop as the standard renderers; only the ink differs.
     ------------------------------------------------------------------------ */
  _drawSkinned(ctx, ts, skin) {
    const orb = this.mode === "orb";
    if (this._isReduced() || this.mode === "stepped-vu") {
      if (orb) this._drawFlatRing(ctx, skin);
      else this._drawFlatVU(ctx, skin);
    } else if (orb) {
      this._drawSkinnedOrb(ctx, ts, skin);
    } else if (this.mode === "minimal-dot") {
      this._drawSkinnedDot(ctx, ts, skin);
    } else {
      this._drawFlatBars(ctx, ts, skin, this.mode === "mirror");
    }
    ctx.globalAlpha = 1;
  }

  /** Vertical duotone, cyan on the midline and magenta at both edges, so louder bars reach further into the heat. */
  _midlineGradient(ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, this.h);
    // Speech mostly fills half to two thirds of the strip, so magenta is already full at 60% of the way out
    g.addColorStop(0.2, NEON_MAGENTA);
    g.addColorStop(0.34, NEON_VIOLET);
    g.addColorStop(0.46, NEON_CYAN);
    g.addColorStop(0.54, NEON_CYAN);
    g.addColorStop(0.66, NEON_VIOLET);
    g.addColorStop(0.8, NEON_MAGENTA);
    return g;
  }

  _drawFlatBars(ctx, ts, skin, mirrored) {
    // The shared grid with bars cut to whole pixels, which leaves a slightly wider gutter
    const { count, pitch, barW: gridW } = this._barGrid();
    const barW = Math.max(1, Math.floor(gridW));
    const x0 = this._snap((this.w - ((count - 1) * pitch + barW)) / 2);
    const midY = this._snap(this.h / 2);

    if (!this.active) {
      ctx.fillStyle = skin.rest;
      ctx.globalAlpha = skin.restAlpha;
      for (let i = 0; i < count; i++) ctx.fillRect(x0 + i * pitch, midY - 1, barW, 2);
      return;
    }

    const body = skin.neon ? this._midlineGradient(ctx) : skin.ink;
    const spectral = mirrored && this.phase === "listening_speech";
    const maxH = mirrored ? midY - 1 : this.h - 2 / this.dpr;
    for (let i = 0; i < count; i++) {
      const x = x0 + i * pitch;
      const amp = spectral
        ? this._bandAt(this.smoothBands, Math.abs((i / (count - 1 || 1)) * 2 - 1))
        : this._sampleAmp(i, count, ts);
      const h = this._snap(Math.max(2, Math.min(maxH, amp * maxH)));
      const y = mirrored ? midY - h : this._snap(midY - h / 2);

      ctx.fillStyle = body;
      ctx.globalAlpha = 0.8 + Math.min(0.2, amp * 0.4);
      ctx.fillRect(x, y, barW, h);
      if (mirrored) {
        ctx.globalAlpha = 0.24 + Math.min(0.16, amp * 0.24);
        ctx.fillRect(x, midY + 1, barW, this._snap(Math.max(1, h * 0.7)));
      }
      if (h >= 5 && amp > skin.tipFloor) {
        ctx.fillStyle = skin.tip;
        ctx.globalAlpha = 1;
        ctx.fillRect(x, y, barW, 2);
      }
    }
  }

  _litSegments(segs) {
    return !this.active ? 0 : Math.min(segs, Math.ceil(this.smoothRms * segs + (this.vad > 0.35 ? 1 : 0)));
  }

  _drawFlatVU(ctx, skin) {
    const segs = this.w >= 180 ? 12 : 6;
    const gap = 4;
    const w = Math.max(4, Math.min(28, Math.floor((this.w - gap * (segs - 1)) / segs)));
    const segH = Math.min(6, Math.max(4, Math.round(this.h * 0.25)));
    const x0 = Math.floor((this.w - (segs * w + gap * (segs - 1))) / 2);
    const y = Math.round((this.h - segH) / 2);
    const lit = this._litSegments(segs);
    for (let i = 0; i < segs; i++) {
      ctx.fillStyle = i < lit ? skin.level(i / (segs - 1)) : skin.rest;
      ctx.globalAlpha = i < lit ? 1 : skin.restAlpha;
      ctx.fillRect(x0 + i * (w + gap), y, w, segH);
    }
  }

  _drawFlatRing(ctx, skin) {
    const segs = 12;
    const step = (Math.PI * 2) / segs;
    const lit = this._litSegments(segs);
    ctx.lineWidth = 4;
    ctx.lineCap = "butt";
    for (let i = 0; i < segs; i++) {
      const from = i * step - Math.PI / 2 + step * 0.16;
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, Math.min(this.w, this.h) / 2 - 11, from, from + step * 0.68);
      ctx.strokeStyle = i < lit ? skin.level(i / (segs - 1)) : skin.rest;
      ctx.globalAlpha = i < lit ? 1 : skin.restAlpha;
      ctx.stroke();
    }
  }

  _strokeCircle(ctx, cx, cy, r, color, alpha, width) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  _drawSkinnedOrb(ctx, ts, skin) {
    const cx = this.w / 2;
    const cy = this.h / 2;
    const edge = Math.min(cx, cy);
    const baseR = edge - 12;
    const rms = this.smoothRms;

    let ink = this.active ? skin.ink : skin.rest;
    if (skin.neon && this.active) {
      ink = ctx.createLinearGradient(cx - baseR, cy - baseR, cx + baseR, cy + baseR);
      ink.addColorStop(0.1, NEON_CYAN);
      ink.addColorStop(0.5, NEON_VIOLET);
      ink.addColorStop(0.9, NEON_MAGENTA);
      for (const spread of [12, 8, 4]) this._strokeCircle(ctx, cx, cy, baseR + 3 + rms * 2, NEON_CYAN, 0.03 + rms * 0.05, spread);
    } else if (this.active) {
      this._strokeCircle(ctx, cx, cy, edge - 2, skin.ink, 0.2 + rms * 0.25, 1);
    }

    this._traceOrbRing(ctx, cx, cy, baseR, ts);
    ctx.fillStyle = ink;
    ctx.globalAlpha = this.active ? 0.06 + rms * 0.06 : 0.04;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.globalAlpha = this.active ? 0.95 : skin.restAlpha;
    ctx.lineWidth = skin.neon ? 1.75 : 1.5;
    ctx.lineJoin = "round";
    ctx.stroke();
    if (!this.active) return;

    if (!skin.neon) {
      // A bright filament along the same path that burns in with the voice
      ctx.strokeStyle = skin.tip;
      ctx.globalAlpha = Math.min(1, 0.3 + rms * 0.9);
      ctx.lineWidth = 0.75;
      ctx.stroke();
    } else if (rms > 0.35) {
      this._strokeCircle(ctx, cx, cy, edge - 2, skin.tip, Math.min(0.95, 0.2 + (rms - 0.35) * 2), 1.25);
    }
  }

  _drawSkinnedDot(ctx, ts, skin) {
    const cx = this.w / 2;
    const cy = this.h / 2;
    const maxR = Math.min(cx, cy) - 2;
    const coreR = Math.min(4.5, maxR * 0.36);
    const rms = this.smoothRms;
    const pulse = !this.active ? 0 : 0.35 + rms * 0.65 + Math.sin(ts * 0.005) * 0.08;
    const outerR = Math.max(4, Math.min(maxR, 5 + pulse * (maxR - 5)));

    this._strokeCircle(ctx, cx, cy, outerR, this.active ? skin.ink : skin.rest, this.active ? 0.6 : 0.28, 1.25);
    // The voice ring stays between core and halo, so all three read even in an 18px strip
    if (this.active && rms > 0.12) {
      const innerR = Math.min(outerR - 1.5, coreR + 1.5 + rms * (maxR - coreR) * 0.4);
      this._strokeCircle(ctx, cx, cy, innerR, skin.neon ? skin.tip : skin.ink, Math.min(0.95, 0.35 + rms), 1);
    }

    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fillStyle = this.active ? skin.core : skin.rest;
    ctx.globalAlpha = this.active ? 1 : 0.5;
    ctx.fill();
  }

  destroy() {
    this.destroyed = true;
    this._mo?.disconnect();
    this._ro?.disconnect();
    this._stopLoop();
    this._setEnergy(0);
    this.energyTargets = [];
  }
}
