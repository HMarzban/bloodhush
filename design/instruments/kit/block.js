/* The block: a voice falls on the pins, goes down through the stack and comes out below as exact lines.
   The pale plate under the pins is the speech model, TinyASR. The red body is the program, eight courses for its eight Blood packages.
   2.5D: every solid is an upright prism on a turned square, so one outline per frame draws them all.
   It is painted as light into a buffer of its own and printed once, with a woven screen, so it may be as fine as one CSS px to a dot.
   Classic script, needs ink.js and brand/shapes.js. Exposes window.Block. */
(() => {
  const { clamp, lerp, hash } = Ink, N = 32, M = N * N, TAU = Math.PI * 2;
  // the screen it is printed with: thresholds in slanting threads. and a smooth cloud that closes on itself, for the haze
  const WEAVE = new Float32Array(1 << 16); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const v = 52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1); WEAVE[y << 8 | x] = v - Math.floor(v); }
  const CLOUD = Float32Array.from({ length: 1 << 14 }, (_, o) => { const x = (o & 127) / 128 * TAU, y = (o >> 7) / 128 * TAU; return 0.5 + 0.2 * Math.sin(x + 2 * Math.sin(y)) + 0.16 * Math.sin(2 * y - x * 2 + 1.7 * Math.sin(x)) + 0.14 * Math.sin(3 * x + y * 2 + Math.cos(2 * y)); });
  // the mark, two pins to a pixel. 1 paper, 2 blood
  const MARK = (() => {
    const c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d", { willReadFrequently: true }), out = new Uint8Array(M); g.scale(N / 16, N / 16);
    SHAPES.mark.forEach((d, k) => { g.fillStyle = k ? "#f00" : "#fff"; g.fill(new Path2D(d)); });
    const a = g.getImageData(0, 0, N, N).data; for (let i = 0; i < M; i++) if (a[i * 4 + 3] > 127) out[i] = a[i * 4 + 1] > 127 ? 1 : 2; return out;
  })();
  /** the outline of a turned square, column by column: upper edge, lower edge, light and place on the front faces */
  const outline = (yaw, tilt, half) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [(u * c - v * s) * half, (u * s + v * c) * half * tilt]);
    const x0 = Math.ceil(Math.min(...q.map((k) => k[0])) - 0.5), x1 = Math.floor(Math.max(...q.map((k) => k[0])) + 0.5), n = Math.max(1, x1 - x0 + 1), o = { x0, n, top: new Float32Array(n).fill(1e3), bot: new Float32Array(n).fill(-1e3), lum: new Float32Array(n), at: new Float32Array(n) };
    const normals = [[s, -c], [c, s], [-s, c], [-c, -s]];
    for (let e = 0; e < 4; e++) {
      const a = q[e], b = q[(e + 1) % 4], [nx, ny] = normals[e], front = ny > 0, d = b[0] - a[0]; if (Math.abs(d) < 1e-6) continue;
      for (let i = 0; i < n; i++) {
        const k = clamp((x0 + i - a[0]) / d, 0, 1), x = a[0] + d * k; if (Math.abs(x - x0 - i) > 0.51) continue; const y = lerp(a[1], b[1], k);
        if (front) { if (y > o.bot[i]) { o.bot[i] = y; o.lum[i] = 0.09 + 0.66 * Math.max(0, -nx) + 0.05 * ny; o.at[i] = (e + k) * half * 2; } } else if (y < o.top[i]) o.top[i] = y;
      }
    }
    for (let i = 0; i < n; i++) { if (o.bot[i] < -900) { o.bot[i] = o.top[i]; o.lum[i] = 0.2; } if (o.top[i] > 900) o.top[i] = o.bot[i]; }
    return o;
  };

  window.Block = () => {
    const z = new Float32Array(M), vel = new Float32Array(M), high = new Float32Array(M), heat = new Float32Array(M), past = Array.from({ length: N }, () => new Float32Array(N));
    const me = { N, yaw: Math.PI * 0.75, tilt: 0.6, open: 0, shown: 0, sheet: 0, mark: 1, energy: 0, pull: { tinyasr: 0, blood: 0 }, layer: null }; let owed = 0, since = 0, frame = null, L = null, K = null;
    const cell = (i, j) => i * N + j, sign = (i, j) => MARK[i * N + N - 1 - j]; // reading right runs against j
    /** a push on the pins around (i, j) */
    me.push = (i, j, power, wide = 2) => {
      const r = Math.ceil(wide * 2.2); for (let a = Math.max(0, Math.floor(i - r)); a <= Math.min(N - 1, i + r); a++) for (let b = Math.max(0, Math.floor(j - r)); b <= Math.min(N - 1, j + r); b++) vel[cell(a, b)] += power * Math.exp(-((a - i) ** 2 + (b - j) ** 2) / (wide * wide));
    };
    /** row: N levels 0..1 of the sound of this moment, or null for quiet. touch: {i, j} under the pointer */
    me.step = (t, dt, { row, touch, still, mark = 1, open = 0, sheet = 1 }) => {
      const s = dt / 1000, to = (v, w, k) => (still ? w : v + (w - v) * (1 - Math.exp(-s * k)));
      for (const k in me.pull) me.pull[k] = to(me.pull[k], +(me.layer === k), 14);
      me.mark = to(me.mark, mark, mark > me.mark ? 2.6 : 14); me.open = to(me.open, open, 9); me.sheet = to(me.sheet, sheet, 10);
      since += dt; if (still && row) since = 45; while (since >= 45) { since -= 45; const old = past.pop(); if (row) old.set(row); else old.fill(0); past.unshift(old); }
      if (!still) {
        owed = Math.min(owed + s, 0.05); const h = 1 / 120;
        while (owed >= h) {
          owed -= h;
          for (let i = 0, o = 0; i < N; i++) for (let j = 0; j < N; j++, o++) { const c = z[o], sum = (i ? z[o - N] : c) + (i < N - 1 ? z[o + N] : c) + (j ? z[o - 1] : c) + (j < N - 1 ? z[o + 1] : c); vel[o] += ((sum - 4 * c) * 620 - c * 26 - vel[o] * 2.6) * h; }
          for (let o = 0; o < M; o++) z[o] += vel[o] * h;
        }
      } else { z.fill(0); vel.fill(0); }
      let sum = 0; const time = still ? 0 : t / 1000;
      for (let i = 0, o = 0; i < N; i++) for (let j = 0; j < N; j++, o++) {
        const tone = sign(i, j), swell = 3.2 + 1.7 * Math.sin(i * 0.33 + time * 1.5) + 1.5 * Math.sin(j * 0.27 - time * 1.1 + i * 0.12);
        // the newest sound is at the front edge and moves back, getting lower
        const voice = past[N - 1 - i][N - 1 - j] * (1 - (N - 1 - i) / N * 0.45) * 58, near = touch ? 24 * Math.exp(-((i - touch.i) ** 2 + (j - touch.j) ** 2) / 15) : 0;
        const goal = Math.max(voice, swell * (0.35 + 0.65 * me.mark) + (tone ? 15 : 0) * me.mark, near);
        high[o] = still ? goal : goal > high[o] ? lerp(high[o], goal, 1 - Math.exp(-s * 34)) : lerp(high[o], goal, 1 - Math.exp(-s * 9));
        heat[o] = voice > 2 ? 1 - (N - 1 - i) / 7 : 0; sum += Math.abs(z[o]);
      }
      me.energy = sum / M;
    };
    /** dots of the canvas to a pin */
    me.pick = (x, y) => { if (!frame) return null; const { cx, y0, c, s, size } = frame, a = x - cx, b = (y - y0 + size * 0.8) / me.tilt, u = (a * c + b * s) / size + N / 2 - 0.5, v = (-a * s + b * c) / size + N / 2 - 0.5; return { i: u, j: v, on: u > -1 && v > -1 && u < N && v < N }; };
    /** where a pin's head is, in dots */
    me.head = (i, j) => { if (!frame) return { x: 0, y: 0 }; const { cx, y0, c, s, size, up } = frame, u = (i - N / 2 + 0.5) * size, v = (j - N / 2 + 0.5) * size; return { x: cx + u * c - v * s, y: y0 + (u * s + v * c) * me.tilt - Math.max(0, high[cell(i, j)] + z[cell(i, j)]) * up }; };

    /** g: { cx, cy the middle of the pin bed, size of one pin, t, still, lines: [[{at, wide, on}]], loud 0..1 }. all in dots; made for a screen with dot 1, and a coarser one works too */
    me.draw = (p, g) => {
      const { size, t, still, loud = 0 } = g, wide = p.w, high0 = p.h, big_ = size * p.dot > 10, cy = g.cy - Math.max(me.open, me.pull.tinyasr * 0.7, me.pull.blood * 0.7) * size * (big_ ? 2.4 : 5), c = Math.cos(me.yaw), s = Math.sin(me.yaw), H = size * N / 2, up = Math.sqrt(1 - me.tilt * me.tilt) * size / 6, tick = still ? 0 : t / 1000, bob = (k) => (still ? 0 : Math.sin(tick * 1.25 - k * 0.7) * 0.3 * size);
      if (!L || L.length !== wide * high0) { L = new Float32Array(wide * high0); K = new Uint8Array(wide * high0); } else K.fill(0); // K: 0 nothing, 1 paper, 2 blood, 3 a hole, 4 haze
      const big = outline(me.yaw, me.tilt, H), gap = (6 + me.open * 15) * size / 6;
      const ink = (x, y, l, k) => { if (x < 0 || y < 0 || x >= wide || y >= high0) return; const o = y * wide + x; L[o] = l; K[o] = k; };
      // one plate: a roof you only see the rim of, and two front faces
      const plate = (px, top, thick, k, roof, wall, o = big) => {
        for (let i = 0; i < o.n; i++) {
          const x = Math.round(px) + o.x0 + i, a = Math.round(top + o.top[i]), b = Math.round(top + o.bot[i]); if (x < 0 || x >= wide) continue;
          for (let y = a; y < b; y++) { const l = roof(x, y); if (l === -1) ink(x, y, 0, 3); else if (l > 1) ink(x, y, l - 1, 2); else ink(x, y, l, k); }
          for (let y = 0; y < thick; y++) ink(x, b + y, wall(o.at[i], y, o.lum[i], i / o.n), k);
        }
      };
      // the sheet slides out as far as the picture has room for, and the stack steps aside for it
      const half = H * (Math.abs(c) + Math.abs(s)), edge = size * 0.7, slide = Math.min(Math.abs(c) * H * 0.62, Math.max(0, wide - 2 * (half + edge))), out = me.sheet * Math.min(H * 0.62, slide / Math.max(0.01, Math.abs(c))), least = half + edge + (c < 0 ? slide : 0), cx = Math.min(Math.max(g.cx, least), Math.max(least, wide - half - edge - (c > 0 ? slide : 0)));
      const room = size * 1.5, lone = me.pull.tinyasr * room, solo = me.pull.blood * room, bed = Math.max(3, Math.round(size * 0.7)), course = Math.max(2, Math.round((big_ ? 0.4 : 0.56) * size)), T1 = Math.max(3, Math.round(size * 0.6)), T2 = course * 8;
      const y0 = cy + bob(0), y1 = y0 + bed + gap + lone + bob(1) - bob(0), y2 = y1 + T1 + gap + lone + solo + bob(2) - bob(1), y3 = y2 + T2 + gap * 0.8 + solo + bob(3) - bob(2);
      frame = { cx, y0, c, s, size, up, big, y1, y2, y3, T1, T2, bed };
      // 5. the ground: a low red haze that has no edge, and the dark place under the stack
      const floor = g.floor - size * 2.2, across = Float32Array.from({ length: wide }, (_, x) => { const e = clamp(Math.min(x, wide - x) / (wide * 0.34)); return (0.35 + 0.65 * Math.exp(-(((x - cx) / H) ** 2))) * e * e * (3 - 2 * e); }), under = Float32Array.from({ length: wide }, (_, x) => Math.exp(-(((x - cx) / (H * 1.02)) ** 4)));
      for (let y = Math.max(0, Math.round(floor - size * 13)); y < high0; y++) {
        const d = (y - floor) / size, rise = d < 0 ? Math.exp(-((d / 5.5) ** 2)) : Math.exp(-((d / 2.6) ** 2)) * clamp((high0 - y) / (size * 2)), dark = 0.7 * Math.exp(-(((d + 1) / 1.7) ** 2)); if (rise < 0.01) continue;
        for (let x = 0; x < wide; x++) { const v = across[x] * rise * (0.12 + loud * 0.3 + 0.15 * CLOUD[((y * 4) & 127) << 7 | ((x * 0.6 + tick * 4) & 127)]) * (1 - dark * under[x]); if (v > 0.004) { const o = y * wide + x; L[o] = v; K[o] = 4; } }
      }
      // 4. the sheet: what was said, exact, sliding out
      const sx = cx + c * out, sy = y3 + s * out * me.tilt, row = g.lines, pitch = size * 1.5;
      plate(sx, sy, Math.max(2, Math.round(size * 0.24)), 1, (x, y) => {
        const a = x - sx, b = (y - sy) / me.tilt, u = a * c + b * s, v = -a * s + b * c, q = (H - size * 1.2 - u) / pitch, n = Math.floor(q), f = q - n;
        if (n >= 0 && n < row.length && f < 0.4) { const w = (0.86 - v / H) / 1.72; for (const k of row[n]) if (w >= k.at && w < k.at + k.wide) return k.on ? 1.62 : -1; }
        // the stack stands over it: its shade falls to the lower right
        const a2 = x - cx - H * 0.16, b2 = (y - y3) / me.tilt - H * 0.14, e = Math.max(Math.abs(a2 * c + b2 * s), Math.abs(b2 * c - a2 * s)) / H, near = clamp((1.16 - e) / 0.3);
        return 0.97 - 0.62 * near * near * (3 - 2 * near) - 0.1 * clamp((a / H + 1) / 2.6);
      }, (_, __, l) => l * 0.7);
      // the cords that carry the sound down, one at every corner you can see
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [u * c - v * s, u * s + v * c]).sort((a, b) => a[1] - b[1]).slice(1), inset = H - size * 0.45;
      const cord = (from, to) => { for (const [a, b] of corners) { const x = Math.round(cx + a * inset), y = Math.round(b * inset * me.tilt); for (let k = Math.round(from); k < to; k++) { const run = ((k - cy) / (size * 1.3) - tick * 5) % 1; ink(x, k + y, loud > 0.04 && (run + 1) % 1 < 0.45 ? 0.99 : 0.55, 2); } } };
      cord(y2 + T2, y3 + 1);
      const lip = 1 - 1.7 / H, inside = (x, y, lift) => { const a = x - cx, b = (y - lift) / me.tilt, u = a * c + b * s, v = b * c - a * s, e = Math.max(Math.abs(u), Math.abs(v)) / H; return e > lip ? 2 : 0.05 + 0.3 * clamp((e - 0.62) / 0.38) ** 2 * (a < 0 ? 1 : 0.55) + loud * 0.25; };
      // 3. the heavy part: eight courses, moving while a voice goes through
      plate(cx, y2, T2, 2, (x, y) => { const v = inside(x, y, y2); return v === 2 ? (x < cx ? 0.92 : 0.6) : v; }, (a, y, l, q) => {
        const r_ = y / course | 0, in_ = y % course; if (in_ === course - 1) return 0.02; if (!in_) return clamp(l * 1.5 + 0.12);
        const along = ((a % (H * 2)) + H * 2) % (H * 2) / (H * 2), slip = still ? 0 : Math.sin(tick * 23 + r_ * 2.1) * loud * 0.09, key = 0.16 + r_ * 0.097 + slip; if (along > key && along < key + 0.03) return 0.02;
        return clamp(l * (1.06 + me.pull.blood * 0.35 - r_ * 0.045 - q * 0.42 + (in_ > 1 && course > 4 && in_ === course - 2 ? -0.2 : 0)) + (hash(r_ * 31 + (along * 90 | 0)) - 0.5) * 0.05);
      });
      cord(y1 + T1, y2);
      // 2. a thin pale plate with holes
      const holes = Math.max(3, Math.round(size * 0.52)); plate(cx, y1, T1, 1, (x, y) => { const v = inside(x, y, y1); return v === 2 ? (x < cx ? 0.98 : 0.6) : v * 0.62; }, (a, y, l, q) => (y > 0 && y < T1 - 1 && (Math.floor(a - (still ? 0 : tick * loud * 70)) % holes + holes) % holes < holes * 0.36 ? 0.02 : clamp(l * (1.35 - q * 0.4 + me.pull.tinyasr * 0.5) + (y ? 0 : 0.16))));
      cord(y0 + bed, y1);
      // 1. the bed, and the pins standing on it
      plate(cx, y0, bed, 2, () => 0.05, (a, y, l, q) => (y ? clamp(l * (0.95 - q * 0.35)) : l * 1.2 + 0.1));
      const o = outline(me.yaw, me.tilt, size * 0.455), di = s >= 0 ? 1 : -1, dj = c >= 0 ? 1 : -1;
      // the light comes from the top left, so shade falls this way over the pins
      const lx = 0.86, ly = 0.42 / me.tilt, ku = lx * c + ly * s, kv = ly * c - lx * s, kn = Math.max(Math.abs(ku), Math.abs(kv)), su = ku / kn, sv = kv / kn, fu = Math.sign(Math.round(s - c)), fv = Math.sign(Math.round(s + c)), tallAt = (i, j) => { i = Math.round(i); j = Math.round(j); return i < 0 || j < 0 || i >= N || j >= N ? 0 : Math.max(0, high[i * N + j] + z[i * N + j]); };
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const i = di > 0 ? a : N - 1 - a, j = dj > 0 ? b : N - 1 - b, k = cell(i, j), tone = sign(i, j), h = Math.max(0.5, high[k] + z[k]), u = (i - N / 2 + 0.5) * size, v = (j - N / 2 + 0.5) * size, dx = u * c - v * s, dy = u * s + v * c, x = Math.round(cx + dx), y = y0 + dy * me.tilt, tall = h * up;
        let shade = 0; for (let m = 1; m < 6; m++) shade = Math.max(shade, clamp((tallAt(i - su * m, j - sv * m) - h - 3.4 * m) / 5));
        const white = (tone === 1 && me.mark > 0.5) || heat[k] > 0.35 && h > 12, col = white ? 1 : 2, place = 0.5 - (dx * 0.8 + dy * 0.45) / H * 0.36, grain = (hash(k + 7) - 0.5) * 0.09; // place: nearer to the light, or further from it
        const seam = tallAt(i + fu, j + fv) > h - 2 ? 0.4 : 1, l = clamp((white ? 0.8 + 0.22 * place : (tone === 2 ? 0.2 * me.mark : 0) + 0.22 + 0.4 * place + h / 85 + grain) * (1 - (white ? 0.42 : 0.66) * shade), 0.05);
        for (let q = 0; q < o.n; q++) {
          const X = x + o.x0 + q; if (X < 0 || X >= wide) continue; const t0 = Math.round(y + o.top[q] - tall), b0 = Math.round(y + o.bot[q] - tall), end = Math.round(y + o.bot[q]), lit = o.lum[q] > 0.35, lum = o.lum[q] * (lit ? seam : 1);
          for (let Y = t0; Y < b0; Y++) ink(X, Y, Y === t0 && size > 7 ? l + (white ? 0.1 : 0.13) * (1 - shade) : l, col);
          for (let Y = b0; Y < end; Y++) { const d = (Y - b0) / (size * 4.6); ink(X, Y, clamp((Y === b0 ? 1.2 : 1) * lum * (white ? 1.04 : 0.72 + h / 90) * (1 - d * 0.7) * (lit ? 1 - shade * 0.5 : 0.9), 0.03), col); }
          ink(X, end, 0.02, 2);
        }
      }
      // print it
      const flip = p.paper; for (let y = 0, o_ = 0; y < high0; y++) for (let x = 0; x < wide; x++, o_++) { const k = K[o_]; if (!k) continue; if (k === 3) { if (flip) p.dotAt(x, y, 3); continue; } const l = L[o_] < 0 ? 0 : L[o_] > 0.999 ? 0.999 : L[o_], v = flip ? (k === 1 ? 1 - l * 0.99 : k === 4 ? l * 0.9 : 1 - l * 0.74) : l, n = Math.floor(v * 3 + WEAVE[(y & 255) << 8 | x & 255]); if (n) p.dotAt(x, y, n > 3 ? 3 : n, k === 1 ? "w" : "r"); }
    };
    /** which layer is under a point, in dots. the pins win */
    me.under = (x, y) => { if (!frame) return null; const { cx, big, y1, y2, y3, T2, y0, bed } = frame, i = Math.round(x - cx - big.x0); if (i < 0 || i >= big.n) return null; const b = big.bot[i]; return y < y0 + b + bed ? null : y < (y2 + y1) / 2 + b + 3 ? "tinyasr" : y < y2 + b + T2 + 2 ? "blood" : null; };
    me.high = (i, j) => high[cell(i, j)] + z[cell(i, j)];
    return me;
  };
  window.Block.N = N;
})();
