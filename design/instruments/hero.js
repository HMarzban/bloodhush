/* The hero: a voice shakes a wire and the first half of a name, a steel block pulls it straight, words are set as slugs of type.
   The block and the post are solids, modelled once and lit once, then printed in dots every frame. */
(() => {
  const { clamp, lerp, ease, hash, BAYER, calm } = Ink, SP = SPEECH, TAU = Math.PI * 2;
  const $ = (id) => document.getElementById(id), canvas = $("wire");
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };

  /* ---------- the voice: level gives the swing, the spectrum gives the pitch of the ripple ---------- */
  const FLOW = 118;                                   // dots per second the sound runs along the wire
  const HOP = SP.hopMs / 1000, N = SP.env.length;
  const level = new Float32Array(N), turn = new Float32Array(N + 1);
  for (let i = 0; i < N; i++) {
    const e = (k) => SP.env[clamp(k, 0, N - 1)];
    level[i] = (e(i - 1) + 2 * e(i) + e(i + 1)) / 4;
    let sum = 0, at = 0;
    for (let b = 0; b < SP.bands; b++) { const v = parseInt(SP.spec[i][b], 36) ** 2; sum += v; at += v * b; }
    const high = sum ? at / sum / SP.bands : 0.3;     // where the energy sits, low hum to hiss
    turn[i + 1] = turn[i] + (TAU * FLOW * HOP) / lerp(44, 15, clamp((high - 0.1) * 2));
  }
  const read = (arr, s, max) => { const f = s / HOP; if (f <= 0) return arr[0]; const i = Math.min(max, f | 0), j = Math.min(max, i + 1); return lerp(arr[i], arr[j], f - i); };
  const loud = (s) => (s < 0 || s > N * HOP - HOP ? 0 : read(level, s, N - 1));
  const voice = (s) => {
    const e = loud(s);
    if (!e) return 0;
    const a = read(turn, s, N);
    return e ** 1.25 * (Math.sin(a) + 0.3 * Math.sin(a * 0.53 + 1.1) + 0.08 * Math.sin(a * 1.9 + 0.4)) / 1.15;
  };

  /* ---------- solids: signed distances, in units of one dot at scale 1. x right, y up, z away ---------- */
  const R2 = Math.SQRT1_2, hyp = Math.hypot, abs = Math.abs, max = Math.max, min = Math.min;
  // a box with every edge cut at 45 degrees; `c` is the big corner cut in the front view, `e` the small one
  const slab = (x, y, z, hx, hy, hz, c, e) => {
    const a = abs(x) - hx, b = abs(y) - hy, d = abs(z) - hz;
    return max(a, b, d, (a + b + c) * R2, (a + d + e) * R2, (b + d + e) * R2);
  };
  const rod = (r, along, R, h, e) => { const a = r - R, b = abs(along) - h; return max(a, b, (a + b + e) * R2); };
  const hex = (x, z, along, R, h, e) => { x = abs(x); z = abs(z); const a = max(x * 0.866 + z * 0.5, z) - R, b = abs(along) - h; return max(a, b, (a + b + e) * R2); };

  const block = (x, y, z) => {
    let d = slab(x, y - 2, z - 11, 52, 45, 27, 17, 3);
    // the slot, with a wide countersunk lip, and the parting line of the two jaws
    d = max(d, -slab(x, y - 3.5, z + 6, 35, 10, 20, 6, 0));
    d = max(d, -slab(x, y - 3.5, z + 22, 47, 20, 14, 10, 14));
    d = max(d, -max(abs(y - 3.5) - 0.8, -z - 40, z + 12.5));
    // the bore that lets the wire in and out
    d = max(d, -max(hyp(y, z) - 8, x + 20)); d = max(d, -max(hyp(y, z) - 3.4, 20 - x));
    // four sunk cap screws
    const sx = abs(x) - 34, sy = abs(y - 2) - 32, sr = hyp(sx, sy);
    d = max(d, -max(sr - 8.6, z + 12));
    d = min(d, max(rod(sr, z + 10, 7, 6.5, 2), -hex(sx, sy, z + 17, 3.3, 5, 0)));
    // cooling cuts between the screws, above the slot and below it
    if (abs(x) < 21) d = max(d, -max(abs(((x + 24) % 8) - 4) - 1.3, abs(abs(y - 2) - 33.5) - 6.5, z + 11));
    // cap, two studs with nuts
    d = min(d, slab(x, y - 52, z - 11, 38, 5.5, 20, 4, 2));
    const nx = abs(x) - 22, nr = hyp(nx, z - 9);
    d = min(d, rod(nr, y - 59, 12.5, 1.8, 1), hex(nx, z - 9, y - 65.5, 9.6, 5, 2.2), rod(nr, y - 70, 5, 8, 2));
    // foot, bolted down
    d = min(d, slab(x, y + 52, z - 11, 68, 9.5, 35, 7, 3));
    const fx = abs(x) - 60, fr = hyp(fx, z + 6);
    d = min(d, rod(fr, y + 42, 7, 1.2, 0.6), hex(fx, z + 6, y + 38.5, 5, 3, 1.4));
    // the mouth: a turned horn that takes the shaking wire
    const r = hyp(y, z), t = clamp((-52 - x) / 34);
    d = min(d, rod(r, x + 54, 20, 3.5, 1.5));
    d = min(d, max(abs(r - (10.5 + 15 * t * t)) - 1.9, -x - 86, x + 50) * 0.75);
    d = min(d, hyp(r - 26, x + 86) - 3.2);
    // the way out: a stepped nose
    d = min(d, rod(r, x - 55, 17, 4, 1.5), rod(r, x - 62, 11, 5, 2), max(r - lerp(8.5, 3.6, clamp((x - 66) / 13)), 60 - x, x - 79) * 0.85);
    return d;
  };
  const post = (x, y, z) => {
    let d = slab(x, y + 24, z - 9, 7.5, 32, 7, 3, 2);                       // the upright
    d = min(d, slab(x, y - 1, z - 9, 12, 15, 11, 6, 2.4));                  // the head
    d = max(d, -max(abs(y) - 1.0, z + 0.5));                                // its parting line
    const r = hyp(x, y);
    d = min(d, rod(r, z + 3, 8, 3, 1.4), max(rod(r, z + 8, 4.4, 5, 1.4), -hex(x, y, z + 13, 2, 2.5, 0))); // the pin that holds the wire
    d = min(d, slab(x, y + 52, z - 9, 19, 9.5, 24, 5, 3));
    const fx = abs(x) - 13, fr = hyp(fx, z + 6);
    return min(d, hex(fx, z + 6, y + 40.5, 3.6, 3, 1.2), rod(fr, y + 42, 5, 1, 0.4));
  };

  // the horn swallows light: dark inside, darker the deeper
  const throat = (x, y, z) => (x < -50 && x > -88 && hyp(y, z) < 10.5 + 15 * clamp((-52 - x) / 34) ** 2 ? lerp(0.62, 0.1, smooth(-86, -66, x)) : 1);

  // the eye looks a little down and from the left: fronts keep their true shape, depth slides up and to the left
  const SX = 0.5, SY = 0.42;
  const LAMP = [-0.46, 0.76, -0.46];
  /** light and depth for every dot of a solid */
  function cast(solid, scale, [x0, x1, y0, y1], shade = () => 1) {
    const w = Math.ceil((x1 - x0) * scale), h = Math.ceil((y1 - y0) * scale), light = new Float32Array(w * h).fill(-1), depth = new Float32Array(w * h).fill(1e9), face = new Uint8Array(w * h);
    const len = hyp(SX, SY, 1);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = x0 + (i + 0.5) / scale, v = y1 - (j + 0.5) / scale;
      let z = -34, x, y, d = 1, n = 0;
      for (; n < 90 && z < 56; n++) { x = u + SX * z; y = v - SY * z; d = solid(x, y, z); if (d < 0.05) break; z += max(d, 0.05) / len; }
      if (d >= 0.05) continue;
      const q = 0.35, k = j * w + i;
      let nx = solid(x + q, y, z) - solid(x - q, y, z), ny = solid(x, y + q, z) - solid(x, y - q, z), nz = solid(x, y, z + q) - solid(x, y, z - q);
      const nl = hyp(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const lit = max(0, nx * LAMP[0] + ny * LAMP[1] + nz * LAMP[2]);
      let sun = 1;
      if (lit > 0) for (let s = 1.6, m = 0; s < 70 && m < 26; m++) {
        const g = solid(x + nx * 0.5 + LAMP[0] * s, y + ny * 0.5 + LAMP[1] * s, z + nz * 0.5 + LAMP[2] * s);
        sun = min(sun, (9 * g) / s); if (sun < 0.02) { sun = 0; break; } s += clamp(g, 0.8, 8);
      }
      let shut = 0;
      for (const s of [1.5, 4, 8]) shut += max(0, s - solid(x + nx * s, y + ny * s, z + nz * s)) / s;
      const open = 1 - clamp(shut / 3) * 0.85;
      // half vector between lamp and eye gives the machined glint
      const gl = max(0, (nx * (LAMP[0] - SX / len) + ny * (LAMP[1] + SY / len) + nz * (LAMP[2] - 1 / len)) / 1.75);
      const fall = clamp(1.5 - ((u - x0) / (x1 - x0)) * 0.6 - ((y1 - v) / (y1 - y0)) * 0.62, 0.42, 1.08);
      light[k] = clamp((0.15 + lit * lerp(0.16, 1, clamp(sun)) * 0.86) * open * fall + gl ** 26 * 0.55 * clamp(sun), 0.03, 1);
      light[k] *= shade(x, y, z);
      depth[k] = z;
      face[k] = abs(nz) > 0.9 ? 1 : ny > 0.8 ? 2 : 3;
    }
    // the burin: a bright cut on edges that face the lamp, a dark one on edges that turn away
    const out = light.slice(), rim = new Uint8Array(w * h), at = (i, j) => (i < 0 || j < 0 || i >= w || j >= h ? 1e9 : depth[j * w + i]);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i, z = depth[k];
      if (z > 1e8) continue;
      const up = at(i, j - 1), lf = at(i - 1, j), dn = at(i, j + 1), rt = at(i + 1, j), step = 5 / scale + 2;
      if ((up - z > step || lf - z > step) && dn < 1e8) out[k] = max(light[k], light[k] > 0.3 || up > 1e8 || lf > 1e8 ? 0.99 : light[k] * 1.3);
      else if (dn > 1e8 || rt > 1e8) out[k] = max(0.3, light[k] * 0.6);
      else if (z - dn > step || z - rt > step || z - up > step || z - lf > step) out[k] = light[k] * 0.35;
      if (up > 1e8 || lf > 1e8 || dn > 1e8 || rt > 1e8) rim[k] = 1;
    }
    return { w, h, light: out, depth, rim, x: Math.round(x0 * scale), y: Math.round(-y1 * scale), scale };
  }

  /* ---------- layout, in dots ---------- */
  const DIE = [-108, 86, -78, 92], PEG = [-34, 26, -78, 36];
  let L = null;
  function layout(p) {
    const small = p.w < 330, s = small ? clamp(p.w / 360, 0.46, 0.8) : clamp(p.w / 500, 0.72, 1.16);
    const ay = small ? Math.round(p.h * 0.53) : Math.round(p.h * 0.5), bx = Math.round(p.w * (small ? 0.525 : 0.535));
    const ax = Math.round((small ? 24 : 30) * s) + 2;
    const block_ = cast(block, s, DIE, throat), post_ = cast(post, s, PEG);
    const floor = ay + Math.round(61.5 * s), out = bx + Math.round(79 * s);
    L = { s, ay, bx, ax, floor, out, small, block: block_, post: post_, mouth: bx - Math.round(86 * s), gate: bx - Math.round(52 * s) };
    L.swing = small ? 36 : 54 * s; L.thick = small ? 2.7 : 4.1; L.keep = small ? 2 : 3;
    // slugs: a word is as long as its letters
    const x0 = out + (small ? 5 : 17), x1 = p.w - (small ? 1 : 5), unit = small ? 2 : (x1 - x0) / 47, gap = small ? 5 : 6;
    L.h = small ? 6 : p.w < 520 ? 9 : 13; L.deep = p.w < 520 ? 2 : 3; L.pitch = L.h + L.deep + (small ? 3 : 4); L.x0 = x0; L.x1 = x1;
    const travel = (L.gate - ax) / FLOW;
    let x = x0, row = 0; const rows = [];
    L.words = SP.words.map((w) => {
      const wide = Math.max(4, Math.round(w.text.replace(/\W/g, "").length * unit));
      if (x + wide > x1) { x = x0; row++; }
      const at = w.endMs / 1000 + travel, o = { x, w: wide, row, at: max(at + 0.12 + (x - x0) / 420, row ? rows[row - 1] + 0.22 : 0) };   // a new line waits until the old one has dropped
      x += wide + gap; rows[row] = Math.max(rows[row] || 0, o.at + 0.7);
      return o;
    });
    L.rows = rows; L.end = rows.at(-1) + 3.1; L.travel = travel;
    rope = new Float32Array(L.gate - ax + 1); speed = new Float32Array(rope.length); held = null;
  }

  /* ---------- the wire as a string: fixed at the post, swallowed by the block ---------- */
  let rope = new Float32Array(2), speed = new Float32Array(2), held = null, hush = 0;
  const passed = new Float32Array(400); let head = 0;          // what went through the block, as brightness of the red line
  function swing(dt) {
    const n = rope.length, steps = Math.max(1, Math.round(dt / 0.0025)), h = dt / steps, k = 230 ** 2 / 9;   // coarse on purpose, heavy wire
    const G = 3;
    for (let s = 0; s < steps; s++) {
      for (let i = G; i < n - G; i++) {
        const tail = i > n - 30 ? (i - n + 30) / 30 : 0;
        speed[i] += ((rope[i - G] + rope[i + G] - 2 * rope[i]) * k - speed[i] * (3 + tail * 26)) * h;
      }
      for (let i = G; i < n - G; i++) rope[i] += speed[i] * h;
      for (let i = 1; i < G; i++) { rope[i] = rope[G] * i / G; rope[n - 1 - i] = rope[n - 1 - G] * i / G; }
      if (held) bend(held.i, held.y);
    }
    if (!held && rope.every((v) => abs(v) < 0.15) && speed.every((v) => abs(v) < 3)) { rope.fill(0); speed.fill(0); }
  }
  const bend = (i, y) => { const n = rope.length - 1; for (let k = 0; k <= n; k++) { rope[k] = k < i ? y * (k / i) : y * (n - k) / (n - i); speed[k] = 0; } };
  const spot = (x) => clamp(Math.round(x) - L.ax, 8, rope.length - 34);
  const reach = () => L.swing * 1.25;

  /* ---------- the name: shaken by the same clip, a little later in every letter ---------- */
  const name = Word($("word"));
  const speak = (T) => name.shake((i, k) => (loud(T - i * 0.07 - k * 0.011) * 1.15) * (1 - hush));

  /* ---------- printing ---------- */
  const grip = (x) => smooth(L.ax + 2, L.ax + 26 * L.s, x) * (1 - smooth(L.mouth - 46 * L.s, L.mouth + 8, x) * 0.66) * (1 - smooth(L.mouth, L.gate + 4, x) * 0.8);
  function offset(x, t) {
    const i = x - L.ax;
    let y = 0;
    if (i >= 0 && i < rope.length) y = rope[i];
    return y + voice(t - i / FLOW) * L.swing * (1 - hush * 0.75) * grip(x);
  }
  // inside the block the last tremor dies, and white turns to red
  const inner = (x, t) => { const f = (x - L.gate) / (L.out - L.gate); return voice(t - (x - L.ax) / FLOW) * L.swing * 0.07 * (1 - smooth(0.12, 0.5, f)) + rope[rope.length - 6] * 0.35 * (1 - smooth(0.0, 0.4, f)); };
  let hidden = () => false;

  /* a round wire along a curve: every dot keeps the closest point of the curve and is lit as a cylinder there */
  let near2 = new Float32Array(0), nrmX = new Float32Array(0), nrmY = new Float32Array(0);
  function strand(p, x0, x1, f, radius, dim) {
    const size = p.w * p.h, ay = L.ay;
    if (near2.length !== size) { near2 = new Float32Array(size); nrmX = new Float32Array(size); nrmY = new Float32Array(size); }
    near2.fill(9);
    let y = f(x0), lo = y, hi = y;
    for (let x = x0; x < x1; x++) {
      const next = f(x + 1), n = clamp(Math.ceil(abs(next - y) * 1.3), 1, 40);
      for (let k = 0; k < n; k++) {
        const cx = x + k / n, cy = ay + lerp(y, next, k / n), r = radius(x);
        for (let Y = Math.ceil(cy - r); Y <= cy + r; Y++) for (let X = Math.ceil(cx - r); X <= cx + r; X++) {
          if (X < 0 || Y < 0 || X >= p.w || Y >= p.h) continue;
          const dx = (X - cx) / r, dy = (Y - cy) / r, d = dx * dx + dy * dy, i = Y * p.w + X;
          if (d < 1 && d < near2[i]) { near2[i] = d; nrmX[i] = dx; nrmY[i] = dy; }
        }
      }
      y = next; lo = min(lo, y); hi = max(hi, y);
    }
    for (let Y = max(0, (ay + lo - 6) | 0), end = min(p.h, ay + hi + 7); Y < end; Y++) for (let X = max(0, x0 - 6), xe = min(p.w, x1 + 7); X < xe; X++) {
      const i = Y * p.w + X, d = near2[i];
      if (d > 1 || hidden(X, Y)) continue;
      const nz = Math.sqrt(1 - d);
      if (dim) { p.put(X, Y, dim * (0.35 + 0.65 * nz)); continue; }
      const l = clamp(0.1 + max(0, -nrmX[i] * 0.5 - nrmY[i] * 0.62 + nz * 0.62));
      p.cut(X, Y);
      if (p.paper) p.put(X, Y, d > 0.62 ? 0.99 : 0.98 - l * 0.8); else p.put(X, Y, max(0.24, l * 1.12));
    }
  }

  function solid(p, o, x, y, ink) {
    for (let j = 0; j < o.h; j++) for (let i = 0; i < o.w; i++) {
      const k = j * o.w + i, l = o.light[k];
      if (l < 0) continue;
      const X = x + o.x + i, Y = y + o.y + j;
      p.cut(X, Y);
      if (p.paper) { if (o.rim[k]) p.dotAt(X, Y, 3); else p.lit(X, Y, l * 1.04, ink); } else p.put(X, Y, l, ink);
    }
  }
  const depthAt = (o, x, y, X, Y) => { const i = X - x - o.x, j = Y - y - o.y; return i < 0 || j < 0 || i >= o.w || j >= o.h ? 1e9 : o.depth[j * o.w + i]; };

  function pool(p, x0, x1, y, power, ink) {
    const c = (x0 + x1) / 2, r = (x1 - x0) / 2;
    const k = L.small ? 5 : 8;
    for (let j = -k; j < k + 3; j++) for (let x = x0 | 0; x < x1; x++) { const e = 1 - ((x - c) / r) ** 2 - ((j - 2) / k) ** 2; if (e > 0) p.put(x, y + j, power * Math.sqrt(e), ink); }
  }

  // one slug of cast metal: lit top, lit left end, dithered face; `warm` 1 is fresh from the line, 0 is cold
  function slug(p, x, y, w, h, warm, light = 1, seed = 0) {
    const d = min(L.deep, h), ink = (X, Y) => (warm > BAYER[Y & 7][X & 7] ? "r" : "w");
    const dot = (X, Y, l) => { X = Math.round(X); Y = Math.round(Y); if (light < 1 && light <= BAYER[(Y + 3) & 7][(X + 5) & 7]) return; p.cut(X, Y); if (p.paper && l > 0.98) p.dotAt(X, Y, 3, ink(X, Y)); else p.lit(X, Y, l, ink(X, Y)); };
    for (let k = 1; k <= d; k++) { for (let i = 0; i < w; i++) dot(x + i - k, y - h - k + 1, k === d ? 0.99 : 0.88); for (let j = 0; j < h; j++) dot(x - k, y - j - k + 1, k === d && p.paper ? 0.99 : 0.6 - k * 0.04); }
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const u = i / w, v = 1 - j / h;
      let l = 0.62 - v * 0.26 - u * 0.12 + hash(seed) * 0.08;
      if (L.small) l = i === w - 1 || j === 0 ? 0.1 : j === h - 1 ? 0.97 : 0.48;
      else if (j === h - 1 || i === 0) l = 0.97;
      else if (i === w - 1 || j === 0) l = 0.16;
      else if (h > 9 && j === 3) l = 0.12; else if (h > 9 && j === 2) l = 0.8;      // the nick every piece of type carries
      dot(x + i, y - j, l);
    }
  }

  let clock = 0, now = 0, still = false, counted = -1;
  function draw(p) {
    if (!L || L.pw !== p.w || L.ph !== p.h) { layout(p); L.pw = p.w; L.ph = p.h; if (calm.matches && still) clock = stillAt(); }
    const { ay, bx, ax, floor, out, s } = L, T = clock;
    speak(T);
    p.dust(L.small ? 26 : 64, 4, 1);
    pool(p, bx - 92 * s, bx + 84 * s, floor + 5, 0.44); pool(p, ax - 30 * s, ax + 26 * s, floor + 5, 0.34);

    /* the air the wire has just left: a veil, then two ghosts */
    hidden = () => false;
    for (let x = ax + 4; x < L.mouth; x++) {
      const i = x - ax, tt = T - i / FLOW, e = loud(tt), wide = e ** 1.25 * L.swing * grip(x) * (1 - hush * 0.75);
      if (wide < 3) continue;
      const row = SP.spec[clamp((tt / HOP) | 0, 0, N - 1)];
      for (let j = -wide; j <= wide; j++) { const b = parseInt(row[min(39, (abs(j) / wide * 30) | 0)], 36) / 35; p.put(x, ay + j, 0.03 + b * 0.2 * (1 - (abs(j) / wide) ** 3)); }
    }
    for (const [lag, dim] of [[0.11, 0.17], [0.055, 0.32]]) strand(p, ax + 8, L.mouth - 4, (x) => offset(x, T - lag), () => L.thick * 0.85, dim);

    solid(p, L.block, bx, ay); solid(p, L.post, ax, ay);

    /* the wire itself */
    hidden = (X, Y) => depthAt(L.block, bx, ay, X, Y) < -2.5 || (X < ax + 1 && depthAt(L.post, ax, ay, X, Y) < 0);
    strand(p, ax, L.gate, (x) => offset(x, T), (x) => L.thick * lerp(1, 0.78, smooth(L.mouth, L.gate, x)));

    /* in the slot: white in, red out */
    for (let x = L.gate + 1; x < out; x++) {
      const f = (x - L.gate) / (L.out - L.gate), y = inner(x, T), red = smooth(0.18, 0.5, f), r = lerp(L.thick * 0.8, 1.4, smooth(0.1, 0.5, f));
      for (let j = Math.round(y - r); j <= Math.round(y + r); j++) {
        const Y = ay + j; if (hidden(x, Y)) continue;
        p.cut(x, Y);
        const top = j - y < -r * 0.3;
        if (red > BAYER[Y & 7][x & 7]) p.dotAt(x, Y, p.paper ? 2 : top ? 3 : 2, "r"); else p.dotAt(x, Y, top !== p.paper ? 3 : 2);
      }
    }

    /* the line: always straight. loudness only shows as tone */
    for (let x = out; x < p.w; x++) {
      const e = clamp(loud(T - (L.gate - ax) / FLOW - (x - L.gate) / 260) * 0.75 + passed[(head - ((x - out) / 260 * 25 | 0) + 4000) % 400]);
      p.dotAt(x, ay - 1, p.paper ? (e > BAYER[ay & 7][x & 7] ? 3 : 2) : e > BAYER[ay & 7][x & 7] ? 3 : 2, "r"); p.dotAt(x, ay, e * 0.7 > BAYER[(ay + 1) & 7][x & 7] ? 3 : 2, "r"); p.dotAt(x, ay + 1, p.paper ? 2 : 1, "r");
    }

    /* the galley and its lines */
    const rail = floor - 1, gone = smooth(L.end - 1.3, L.end - 0.2, T);
    let sunk = 0; L.rows.forEach((t, r) => { if (r >= L.keep) sunk += ease((T - t) / 0.6); });
    pool(p, L.x0 - 12, p.w + 20, floor + 5, 0.3);
    tray(p, L.x0 - (L.small ? 5 : 8), rail, p.w);
    let n = 0;
    L.words.forEach((w, i) => {
      const age = T - w.at;
      if (age < 0) return;
      n++;
      const land = L.rows[w.row], f = clamp((T - land) / 0.62), fall = f * f * (3 - 2 * f), nth = w.row - sunk;
      const y = lerp(ay - 2, rail - 1 - nth * L.pitch, fall), warm = 1 - smooth(land + 0.2, land + (L.small ? 0.7 : 1.25), T);
      slug(p, w.x, Math.round(y), w.w, max(1, Math.round(L.h * ease(age / 0.3))), warm, clamp(1 + nth) * (1 - gone), i);
    });
    if (n !== counted) { counted = n; $("count").textContent = `${n} of ${SP.words.length} words`; }
  }
  function tray(p, x, y, x1) {
    const d = L.deep, h = L.small ? 3 : 6;
    for (let X = x; X < x1; X++) { for (let k = 1; k <= d; k++) p.lit(X - k, y - k + 1, k === d ? 0.95 : 0.5); for (let j = 0; j < h; j++) p.lit(X, y + 1 + j, j === 0 ? 0.99 : 0.42 - j * 0.05 - (X - x) / (x1 - x) * 0.12); }
  }

  /* ---------- time ---------- */
  // the still: two lines set and cold, the third well under way, the wire at its loudest
  const stillAt = () => {
    const r = min(2, L.rows.length - 1), a = L.rows[r - 1] + 0.9, b = max(a + 0.02, L.rows[r] - 0.3);
    let best = a, top = -1;
    for (let t = a; t < b; t += 0.02) {
      let v = 0;
      for (let x = L.ax + 10; x < L.mouth; x += 3) v += loud(t - (x - L.ax) / FLOW) ** 1.25 * grip(x);
      v *= 0.55 + 0.45 * (t - a) / (b - a);
      if (v > top) { top = v; best = t; }
    }
    return best;
  };
  const scr = Ink.screen(canvas, {
    dot: 2, height: (w) => (w < 660 ? Math.round(w * 0.66) : Math.round(clamp(w * 0.385, 300, 462))),
    draw: (p) => {
      const t = performance.now(), dt = clamp((t - now) / 1000, 0, 0.08); now = t;
      if (L && dt) {
        if (!still) { clock += dt; if (clock > L.end) clock = 0; }
        hush += ((held ? 1 : 0) - hush) * min(1, dt * 9);
        swing(dt);
        head = (head + 1) % 400; passed[head] = clamp(abs(rope[rope.length - 26]) / 7);
      }
      draw(p);
    },
  });
  const button = $("play"), say = () => { button.textContent = still ? "play" : "hold still"; };
  let own = 0;
  const drive = () => { clearInterval(own); if (calm.matches && !still) own = setInterval(scr.redraw, 40); };
  button.onclick = () => { still = !still; say(); drive(); };
  const settle = () => { still = calm.matches; say(); drive(); if (still && L) { clock = stillAt(); scr.redraw(); } };
  calm.addEventListener("change", settle); settle();

  /* ---------- hands ---------- */
  const near = (a) => L && a.x > L.ax && a.x < L.mouth + 4 && abs(a.y - L.ay) < L.swing * 1.15;
  const quiet = () => { if (calm.matches && still) { rope.fill(0); speed.fill(0); passed.fill(0); hush = 0; scr.redraw(); } };
  const pull = (i, y) => { held = { i, y: clamp(y, -reach(), reach()) }; bend(held.i, held.y); if (calm.matches && still) { hush = 1; passed.fill(0.8); scr.redraw(); } };
  const letGo = () => { if (!held) return; held = null; canvas.classList.remove("held"); quiet(); };
  let from = null;
  canvas.addEventListener("pointerdown", (e) => { const a = scr.at(e); if (!near(a)) return; canvas.setPointerCapture(e.pointerId); canvas.classList.add("held"); pull(spot(a.x), a.y - L.ay); });
  canvas.addEventListener("pointermove", (e) => {
    const a = scr.at(e);
    if (held) return pull(spot(a.x), a.y - L.ay);
    canvas.classList.toggle("near", near(a));
    // brushing across the wire is enough to pluck it
    if (from && e.pointerType === "mouse" && near(a) && !calm.matches && (from.y - L.ay) * (a.y - L.ay) < 0) { const c = spot(a.x), v = clamp((a.y - from.y) * 26, -620, 620); for (let k = -14; k <= 14; k++) if (speed[c + k] !== undefined) speed[c + k] += v * Math.cos(k / 14 * Math.PI / 2) ** 2; }
    from = a;
  });
  for (const n of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(n, letGo);
  canvas.addEventListener("pointerleave", () => { from = null; });
  canvas.addEventListener("touchstart", (e) => { if (near(scr.at(e.touches[0]))) e.preventDefault(); }, { passive: false });
  const key = (e) => e.key === " " || e.key === "Enter";
  canvas.addEventListener("keydown", (e) => { if (key(e)) { e.preventDefault(); if (!e.repeat) pull(spot(lerp(L.ax, L.mouth, 0.5)), -reach() * 0.8); } });
  canvas.addEventListener("keyup", (e) => { if (key(e)) { e.preventDefault(); letGo(); } });
  canvas.addEventListener("blur", letGo);
})();
