/* The block: a voice falls on the pins, goes down through the stack and comes out below as exact lines.
   The pale plate under the pins is the speech model, TinyASR. The red body is the program, eight courses for its eight Blood packages.
   2.5D: every solid is an upright prism on a turned square, so one outline per frame draws them all.
   Classic script, needs ink.js and brand/shapes.js. Exposes window.Block. */
(() => {
  const { clamp, lerp, hash } = Ink, N = 32, M = N * N, TAU = Math.PI * 2;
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
        if (front) { if (y > o.bot[i]) { o.bot[i] = y; o.lum[i] = 0.24 + 0.5 * Math.max(0, -nx) + 0.1 * ny; o.at[i] = (e + k) * half * 2; } } else if (y < o.top[i]) o.top[i] = y;
      }
    }
    for (let i = 0; i < n; i++) { if (o.bot[i] < -900) { o.bot[i] = o.top[i]; o.lum[i] = 0.3; } if (o.top[i] > 900) o.top[i] = o.bot[i]; }
    return o;
  };

  window.Block = () => {
    const z = new Float32Array(M), vel = new Float32Array(M), high = new Float32Array(M), heat = new Float32Array(M), past = Array.from({ length: N }, () => new Float32Array(N));
    const me = { N, yaw: Math.PI * 0.75, tilt: 0.6, open: 0, shown: 0, sheet: 0, mark: 1, energy: 0, pull: { tinyasr: 0, blood: 0 }, layer: null }; let owed = 0, since = 0, frame = null;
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
    me.pick = (x, y) => { if (!frame) return null; const { cx, y0, c, s, size } = frame, a = x - cx, b = (y - y0 + 6) / me.tilt, u = (a * c + b * s) / size + N / 2 - 0.5, v = (-a * s + b * c) / size + N / 2 - 0.5; return { i: u, j: v, on: u > -1 && v > -1 && u < N && v < N }; };
    /** where a pin's head is, in dots */
    me.head = (i, j) => { if (!frame) return { x: 0, y: 0 }; const { cx, y0, c, s, size, up } = frame, u = (i - N / 2 + 0.5) * size, v = (j - N / 2 + 0.5) * size; return { x: cx + u * c - v * s, y: y0 + (u * s + v * c) * me.tilt - Math.max(0, high[cell(i, j)] + z[cell(i, j)]) * up }; };

    /** g: { cx, cy the middle of the pin bed, size of one pin, t, still, lines: [[{at, wide, on}]], loud 0..1 } */
    me.draw = (p, g) => {
      const { cx, size, t, still, loud = 0 } = g, cy = g.cy - Math.max(me.open, me.pull.tinyasr * 0.7, me.pull.blood * 0.7) * size * (size > 5 ? 2.4 : 5), c = Math.cos(me.yaw), s = Math.sin(me.yaw), H = size * N / 2, up = Math.sqrt(1 - me.tilt * me.tilt) * size / 6, tick = still ? 0 : t / 1000, bob = (k) => (still ? 0 : Math.sin(tick * 1.25 - k * 0.7) * 2.2);
      const gap = (6 + me.open * 15) * size / 6, big = outline(me.yaw, me.tilt, H), flip = p.paper;
      const ink = (x, y, l, k) => { p.cut(x, y); p.put(x, y, flip && k !== "r" ? 1 - l * 0.97 : flip ? 1 - l * 0.72 : l, k); };
      // one plate: a roof you only see the rim of, and two front faces
      const plate = (px, top, thick, k, roof, wall, o = big) => {
        for (let i = 0; i < o.n; i++) {
          const x = Math.round(px) + o.x0 + i, a = Math.round(top + o.top[i]), b = Math.round(top + o.bot[i]);
          for (let y = a; y < b; y++) { const l = roof(x, y); if (l === null) flip ? p.dotAt(x, y, 3) : p.cut(x, y); else if (typeof l === "string") ink(x, y, 0.62, "r"); else ink(x, y, l, k); }
          for (let y = 0; y < thick; y++) { const l = wall(o.at[i], y, o.lum[i]); if (l === null) p.cut(x, b + y); else ink(x, b + y, l, k); }
        }
      };
      const y0 = cy + bob(0), bed = 5, room = size * 1.5, lone = me.pull.tinyasr * room, solo = me.pull.blood * room, y1 = y0 + bed + gap + lone + bob(1) - bob(0), T1 = Math.max(3, Math.round(4 * size / 6)), y2 = y1 + T1 + gap + lone + solo + bob(2) - bob(1), course = size > 5 ? 3 : 2, T2 = course * 8, y3 = y2 + T2 + gap * 0.8 + solo + bob(3) - bob(2);
      frame = { cx, y0, c, s, size, up, big, y1, y2, y3, T1, T2, bed };
      // light under the stack, on the wet street
      const floor = g.floor, wide = H * 1.5, deep = size * 4.6; for (let y = -10; y < deep; y++) for (let x = -wide | 0; x < wide; x++) { const d = (x / wide) ** 2 + (y / deep) ** 2; if (d < 1) p.put(cx + x, floor + y, (0.3 + loud * 0.3) * (1 - d) ** 1.6, "r"); }
      // 4. the sheet: what was said, exact, sliding out
      const out = me.sheet * H * 0.62, sx = cx + c * out, sy = y3 + s * out * me.tilt, row = g.lines;
      plate(sx, sy, 2, "w", (x, y) => {
        const a = x - sx, b = (y - sy) / me.tilt, u = a * c + b * s, v = -a * s + b * c, r = (H - 7 - u) / (size * 1.5), n = Math.floor(r), f = r - n; if (n >= 0 && n < row.length && f < 0.46) { const w = (0.86 - v / H) / 1.72; for (const k of row[n]) if (w >= k.at && w < k.at + k.wide) return k.on ? "r" : null; }
        return 0.98;
      }, (_, __, l) => l * 0.75);
      // the cords that carry the sound down, one at every corner you can see
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [u * c - v * s, u * s + v * c]).sort((a, b) => a[1] - b[1]).slice(1);
      const cord = (from, to) => { for (const [a, b] of corners) { const x = Math.round(cx + a * (H - 3)), y = b * (H - 3) * me.tilt; for (let k = Math.round(from); k < to; k++) { const run = ((k - cy) / 9 - tick * 5) % 1; p.dotAt(x, k + y, loud > 0.04 && (run + 1) % 1 < 0.45 ? 3 : 1, "r"); } } };
      cord(y2 + T2, y3 + 1);
      const inside = (lift) => (x, y) => { const a = x - cx, b = (y - lift) / me.tilt, e = Math.max(Math.abs(a * c + b * s), Math.abs(-a * s + b * c)) / H; return e > 0.965 ? 0.9 : 0.12 + 0.3 * Math.max(0, e - 0.6) + loud * 0.25; };
      // 3. the heavy part: torn rows, moving while a voice goes through
      plate(cx, y2, T2, "r", inside(y2), (a, y, l) => { const r = y / course | 0, lit = (0.95 + me.pull.blood * 0.4) * l; if (y < 1) return 0.95; if (y % course === course - 1) return 0.05; const along = ((a % (H * 2)) + H * 2) % (H * 2) / (H * 2), slip = still ? 0 : Math.sin(tick * 23 + r * 2.1) * loud * 0.09, key = 0.16 + r * 0.097 + slip; return along > key && along < key + 0.035 ? 0.04 : lit * (r % 2 ? 1.05 : 1.45); });
      cord(y1 + T1, y2);
      // 2. a thin pale plate with holes
      plate(cx, y1, T1, "w", (x, y) => { const v = inside(y1)(x, y); return v === 0.9 ? 0.85 : v * 0.6; }, (a, y, l) => (y > 0 && y < T1 - 1 && (Math.floor(a - (still ? 0 : tick * loud * 70)) % 6 + 6) % 6 < 2 ? 0.05 : l * (1.3 + me.pull.tinyasr * 0.5)));
      cord(y0 + bed, y1);
      // 1. the bed, and the pins standing on it
      plate(cx, y0, bed, "r", () => 0.08, (a, y, l) => (y ? l * 0.9 : 0.8));
      const o = outline(me.yaw, me.tilt, size * 0.45), di = s >= 0 ? 1 : -1, dj = c >= 0 ? 1 : -1;
      for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
        const i = di > 0 ? a : N - 1 - a, j = dj > 0 ? b : N - 1 - b, k = cell(i, j), tone = sign(i, j), h = Math.max(0.5, high[k] + z[k]), u = (i - N / 2 + 0.5) * size, v = (j - N / 2 + 0.5) * size, x = Math.round(cx + u * c - v * s), y = y0 + (u * s + v * c) * me.tilt, tall = h * up;
        const white = (tone === 1 && me.mark > 0.5) || heat[k] > 0.35 && h > 12, col = white ? "w" : "r", l = white ? 0.99 : clamp((tone === 2 ? 0.16 * me.mark : 0) + 0.4 + h / 58);
        for (let q = 0; q < o.n; q++) {
          const X = x + o.x0 + q, t0 = Math.round(y + o.top[q] - tall), b0 = Math.round(y + o.bot[q] - tall), end = Math.round(y + o.bot[q]), shade = o.lum[q];
          for (let Y = t0; Y < b0; Y++) ink(X, Y, l, col);
          for (let Y = b0; Y < end; Y++) { const d = (Y - b0) / 34; ink(X, Y, Y === b0 ? shade * 1.15 : clamp(shade * (white ? 0.9 : 0.55 + h / 70) * (1 - d * 0.55), 0.08), col); }
          for (let Y = Math.max(end, b0); Y <= end; Y++) ink(X, Y, 0.03, "r");
        }
      }
    };
    /** which layer is under a point, in dots. the pins win */
    me.under = (x, y) => { if (!frame) return null; const { cx, big, y1, y2, y3, T2, y0, bed } = frame, i = Math.round(x - cx - big.x0); if (i < 0 || i >= big.n) return null; const b = big.bot[i]; return y < y0 + b + bed ? null : y < (y2 + y1) / 2 + b + 3 ? "tinyasr" : y < y2 + b + T2 + 2 ? "blood" : null; };
    me.high = (i, j) => high[cell(i, j)] + z[cell(i, j)];
    return me;
  };
  window.Block.N = N;
})();
