/* Gear: the moving parts. Machines that click, turn and flap, printed in the same two inks. Needs ink.js and parts.css.
   Gear.dial, Gear.flap, Gear.iris, Gear.tape, and Gear.blades / Gear.digits for use inside a picture. */
(() => {
  const { clamp, lerp, hash, calm } = Ink;
  const el = (tag, cls, host) => { const n = document.createElement(tag); if (cls) n.className = cls; host?.append(n); return n; };
  const STEP = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 5, PageDown: -5, Home: -1e9, End: 1e9 };

  /* ---- pixel digits, 3 by 5, for numbers printed into a picture ---- */
  const FONT = { 0: "75557", 1: "26227", 2: "71747", 3: "71717", 4: "55711", 5: "74717", 6: "74757", 7: "71111", 8: "75757", 9: "75717" };
  const digits = (p, text, cx, cy, size, tone = 3, ink = "w") => {
    const w = text.length * 4 - 1, x0 = Math.round(cx - (w * size) / 2), y0 = Math.round(cy - 2.5 * size);
    [...text].forEach((c, i) => [...FONT[c]].forEach((row, y) => { for (let b = 0; b < 3; b++) if (+row & (4 >> b)) for (let j = 0; j < size; j++) for (let k = 0; k < size; k++) tone ? p.dotAt(x0 + (i * 4 + b) * size + k, y0 + y * size + j, tone, ink) : p.cut(x0 + (i * 4 + b) * size + k, y0 + y * size + j); }));
  };

  /* ---- an aperture: n blades between a hole of radius a and an outer radius r ---- */
  const blades = (p, cx, cy, r, a, { n = 7, turn = 0, power = 1, inside } = {}) => {
    const N = Array.from({ length: n }, (_, k) => { const t = turn + (k / n) * Math.PI * 2; return [Math.cos(t), Math.sin(t)]; }), R = Math.ceil(r);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      if (x * x + y * y > r * r) continue;
      let hit = -1, far = 0;
      for (let k = 0; k < n; k++) { const d = x * N[k][0] + y * N[k][1] - a, q = (k + n - 1) % n, e = x * N[q][0] + y * N[q][1] - a; if (d > 0 && e <= 0) { hit = k; far = d; break; } }
      if (hit < 0) { inside?.(x, y); continue; }
      // each blade lies over the next one: a bright lip, then its own flat light, darker toward the pivot
      const lip = far < 1.2 ? 0.95 : 0, flat = 0.3 - N[hit][0] * 0.16 - N[hit][1] * 0.2 + 0.22 * Math.exp(-far / 9);
      p.lit(cx + x, cy + y, clamp((lip || flat) * power, 0.03));
    }
  };

  /* ---- dial: turn it, or use the arrow keys. what is taken is solid, what is left is dots ---- */
  function dial(host, { label, min = 0, max = 10, step = 1, value = min, show = String, input } = {}) {
    host.classList.add("dial");
    const knob = el("canvas", "", host), out = el("output", "", host), A = Math.PI * 0.75, many = Math.round((max - min) / step);
    let v = value, seen = value, raf = 0;
    Object.entries({ tabindex: 0, role: "slider", "aria-label": label, "aria-valuemin": min, "aria-valuemax": max }).forEach(([k, x]) => knob.setAttribute(k, x));
    const angle = (x) => -A + ((x - min) / (max - min)) * 2 * A;
    const scr = Ink.screen(knob, { height: 104, live: false, draw(p) {
      const cx = p.w / 2 | 0, cy = p.h / 2 | 0, r = 17, on = angle(seen);
      p.shadow(cx + 3, cy + r - 1, 16, "w", 0.3);
      for (let i = 0; i <= many; i++) { const t = angle(min + i * step), s = Math.sin(t), c = -Math.cos(t), taken = t <= on + 0.02; for (let q = 20; q < (taken ? 25 : 23); q++) p.dotAt(Math.round(cx + s * q), Math.round(cy + c * q), taken ? 3 : 1); }
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
        const d = Math.hypot(x, y); if (d > r) continue;
        const up = (-x * 0.6 - y * 0.75) / r, rim = d > r - 3; p.cut(cx + x, cy + y);
        // knurled edge that turns with the knob, a flat face lit from the top left
        const t = Math.atan2(x, -y) - on, ridge = Math.sin(t * 22) > 0 ? 0.22 : -0.1;
        p.lit(cx + x, cy + y, clamp(rim ? 0.4 + up * 0.45 + ridge : d > r - 4 ? 0.08 : 0.42 + up * 0.24, 0.04));
      }
      for (let q = 4; q < r - 4; q++) for (let w = -1; w <= 1; w++) { const x = Math.round(cx + Math.sin(on) * q + Math.cos(on) * w * 0.6), y = Math.round(cy - Math.cos(on) * q + Math.sin(on) * w * 0.6); if (p.paper) p.dotAt(x, y, 3); else p.cut(x, y); }
    } });
    const tell = () => { out.textContent = show(v); knob.setAttribute("aria-valuenow", v); knob.setAttribute("aria-valuetext", show(v)); };
    const roll = () => { cancelAnimationFrame(raf); let push = 0; const go = () => { push = push * 0.55 + (v - seen) * 0.38; seen = calm.matches || (Math.abs(v - seen) < step / 40 && Math.abs(push) < step / 40) ? v : seen + push; scr.redraw(); if (seen !== v) raf = requestAnimationFrame(go); }; go(); };
    const set = (x, user) => { x = clamp(Math.round((x - min) / step) * step + min, min, max); if (x === v) return; v = x; tell(); roll(); if (user) input?.(v); };
    const point = (e) => { const b = knob.getBoundingClientRect(), t = Math.atan2(e.clientX - b.left - b.width / 2, -(e.clientY - b.top - b.height / 2)); set(min + ((clamp(t, -A, A) + A) / (2 * A)) * (max - min), true); };
    knob.addEventListener("pointerdown", (e) => { knob.setPointerCapture(e.pointerId); point(e); });
    knob.addEventListener("pointermove", (e) => { if (knob.hasPointerCapture(e.pointerId)) point(e); });
    knob.addEventListener("keydown", (e) => { const d = STEP[e.key]; if (d && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); set(v + d * step, true); } });
    tell(); scr.redraw();
    return { set, get value() { return v; } };
  }

  /* ---- flap: a word on split flaps. letters turn one after the other, then stand still ---- */
  function flap(host, { cells = 8, text = "" } = {}) {
    host.classList.add("flap");
    const ear = el("span", "sr", host), row = el("span", "", host); row.setAttribute("aria-hidden", "true");
    const box = Array.from({ length: cells }, () => el("i", "", row)), ABC = "abcdefghijklmnopqrstuvwxyz"; let run = 0, now = "";
    const put = (n, c) => { n.textContent = c; n.classList.toggle("none", c === " "); };
    const set = (to, quick) => {
      to = String(to); if (to === now) return; now = to; ear.textContent = to; const want = [...to.slice(0, cells).padEnd(cells)], id = ++run;
      box.forEach((n, i) => {
        if (n.textContent === want[i]) return;
        if (quick || calm.matches) return put(n, want[i]);
        let left = 3 + (i % 3);
        const turn = () => { if (id !== run) return; n.classList.toggle("turn", left > 0); put(n, left > 0 ? ABC[(hash(i * 7 + left * 3 + id) * 26) | 0] : want[i]); if (left-- > 0) setTimeout(turn, 46); };
        setTimeout(turn, i * 24);
      });
    };
    box.forEach((n) => put(n, " ")); set(text, true);
    return { set, get text() { return now; } };
  }

  /* ---- iris: a busy light that is a machine. shut, open (level 0 to 1), work, done, failed ---- */
  function iris(canvas, mode = "shut") {
    let to = mode, level = 0.5, a = null, turn = 0;
    const scr = Ink.screen(canvas, { height: (w) => w, draw(p, t, dt) {
      const r = p.w / 2 - 1, c = p.w / 2 - 0.5, k = clamp(dt / 90);
      const want = { shut: 0.02, failed: 0.02, done: 0.72, open: 0.2 + level * 0.5, work: calm.matches ? 0.34 : 0.34 + 0.22 * Math.sin(t / 260) }[to] * r;
      a = a === null || calm.matches ? want : lerp(a, want, k); if (to === "work" && !calm.matches) turn += dt / 900;
      blades(p, c, c, r, a, { n: 7, turn: turn + (a / r) * 1.1, inside: (x, y) => { if (to === "open") p.dotAt(c + x, c + y, 2, "r"); } });
      if (to === "failed") for (let q = -r * 0.5; q <= r * 0.5; q++) for (let w = 0; w < 2; w++) { p.dotAt(c + q, c + q + w, 2, "r"); p.dotAt(c - q, c + q + w, 2, "r"); }
      for (let i = 0; i < 90; i++) { const s = (i / 90) * Math.PI * 2; p.dotAt(Math.round(c + Math.cos(s) * r), Math.round(c + Math.sin(s) * r), 2); }
    } });
    canvas.setAttribute("role", "img");
    const NAME = { shut: "shut", open: "listening", work: "working", done: "done", failed: "failed" }, name = () => canvas.setAttribute("aria-label", NAME[to]); name();
    return { set(m, l = level) { if (m !== to) { to = m; name(); } level = l; if (calm.matches) scr.redraw(); }, get mode() { return to; } };
  }

  /* ---- tape: a clip pulled past a fixed head. drag it. behind the head it is cut straight, ahead it is still dots ---- */
  function tape(host, { env, hopMs = 20, marks = [], at = 0, label = "the tape", input, height = 92, wide = 2 }) {
    host.classList.add("tape");
    const c = el("canvas", "", host), LONG = env.length * hopMs; let ms = at, grab = null, speed = 0, spin = 0, mark = [0, 0];
    Object.entries({ tabindex: 0, role: "slider", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": LONG }).forEach(([k, x]) => c.setAttribute(k, x));
    const scr = Ink.screen(c, { height, live: false, draw(p) {
      const head = Math.round(p.w * 0.5), y0 = 2, y1 = p.h - 3, mid = p.h >> 1, room = (y1 - y0) / 2 - 9, x0 = Math.round(head - (ms / hopMs) * wide), x1 = x0 + env.length * wide;
      for (let x = Math.max(0, x0); x < Math.min(p.w, x1); x++) {
        p.dotAt(x, y0, 2); p.dotAt(x, y1, 2);
        const i = Math.floor((x - x0) / wide), h = Math.round((env[i] || 0) * room), past = x < head;
        for (let y = -h; y <= h; y++) p.put(x, mid + y, past ? 0.999 : 0.34);
        if (!h) p.dotAt(x, mid, 1);
      }
      // one hole in the edge of the tape for every tenth of a second
      for (let i = 0; i * 100 < LONG; i++) { const x = Math.round(x0 + (i * 100 / hopMs) * wide + 1); for (let j = 0; j < 3; j++) for (let k = 0; k < (i % 10 ? 3 : 6); k++) { if (x + k < x1) { p.dotAt(x + k, y0 + 3 + j, i % 10 ? 1 : 3); p.dotAt(x + k, y1 - 5 + j, i % 10 ? 1 : 3); } } }
      for (const x of [x0, x1 - 1]) for (let y = y0; y <= y1; y++) p.dotAt(x, y, 2);
      for (let y = 0; y < p.h; y++) { p.dotAt(head, y, 2, "r"); p.dotAt(head + 1, y, 2, "r"); }
      for (let j = 0; j < 4; j++) for (let k = -3 + j; k <= 4 - j; k++) { p.dotAt(head + k, j, 2, "r"); p.dotAt(head + k, p.h - 1 - j, 2, "r"); }
    } });
    const tell = () => { c.setAttribute("aria-valuenow", Math.round(ms)); const w = marks.find((m) => ms >= m.startMs && ms < m.endMs); c.setAttribute("aria-valuetext", `${(ms / 1000).toFixed(2)} seconds${w ? ", " + w.text : ""}`); };
    const set = (x, user) => { if (!user) cancelAnimationFrame(spin); ms = clamp(x, 0, LONG); tell(); scr.redraw(); if (user) input?.(ms); };
    // let go while it moves and it runs on for a moment, like a reel
    const coast = () => { let was = performance.now(); const roll = (t) => { const dt = Math.min(50, t - was); was = t; speed *= 0.93 ** (dt / 16); if (Math.abs(speed) < 0.05 || ms <= 0 || ms >= LONG) return; set(ms + speed * dt, true); spin = requestAnimationFrame(roll); }; spin = requestAnimationFrame(roll); };
    c.addEventListener("pointerdown", (e) => { cancelAnimationFrame(spin); speed = 0; mark = [performance.now(), ms]; c.setPointerCapture(e.pointerId); grab = { x: e.clientX, ms, moved: 0 }; });
    c.addEventListener("pointermove", (e) => { if (!grab) return; grab.moved = Math.max(grab.moved, Math.abs(e.clientX - grab.x)); set(grab.ms - ((e.clientX - grab.x) / scr.p.dot / wide) * hopMs, true); const t = performance.now(); if (t - mark[0] > 24) { speed = clamp((ms - mark[1]) / (t - mark[0]), -12, 12); mark = [t, ms]; } });
    c.addEventListener("pointerup", (e) => { if (grab && grab.moved < 4) { const b = c.getBoundingClientRect(); set(ms + ((e.clientX - b.left - b.width / 2) / scr.p.dot / wide) * hopMs, true); } else if (grab && !calm.matches && performance.now() - mark[0] < 70) coast(); grab = null; });
    c.addEventListener("pointercancel", () => { grab = null; });
    c.addEventListener("keydown", (e) => { const d = STEP[e.key]; if (d && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); set(ms + d * 40, true); } });
    tell();
    return { set, get ms() { return ms; }, get length() { return LONG; } };
  }

  window.Gear = { dial, flap, iris, tape, blades, digits };
})();
