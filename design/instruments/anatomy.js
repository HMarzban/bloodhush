/* anatomy: everything that is downloaded, as an exploded engraving. One hatch line on a side is one MiB. */
(() => {
  const { hash, clamp, lerp, BAYER, css } = Ink, $ = (id) => document.getElementById(id);
  const MIB = 6; // CSS px of thickness per MiB, for every solid in the picture
  const APP = 2.09, CORE = 6.23;
  const PACKS = {
    en: { tab: "english, russian, ukrainian", mib: 31.85, says: "english, russian and ukrainian", fields: ["latin", "cyrillic", "ukrainian"] },
    fa: { tab: "persian", mib: 34.16, says: "persian", fields: ["persian"] },
    ar: { tab: "arabic", mib: 29.84, says: "arabic", fields: ["arabic"] },
    fr: { tab: "french, german", mib: 30.78, says: "french and german", fields: ["french", "german"] },
  };
  // top to bottom, as they lie in the stack
  const SLABS = [
    { id: "app", name: "the app", mib: APP, says: () => "listens for your shortcut, shows the words, and types them where your cursor is." },
    { id: "core", name: "the core", mib: CORE, says: () => "three small models that every language shares: they hear that you speak, hear which language it is, and split paragraphs." },
    { id: "vad", name: "silero vad", mib: 1.85, leaf: 1, says: () => "hears whether someone is speaking: its rings are a test clip, thick for speech and thin for silence." },
    { id: "lid", name: "tinylid", mib: 3.7, leaf: 1, says: () => "hears which of 78 languages is spoken, with one gate for each and one of them open." },
    { id: "par", name: "tinypar", mib: 0.68, leaf: 1, says: () => "splits the finished text into paragraphs." },
    { id: "pack", name: "language pack", mib: 0, says: () => `turns speech into text in ${PACKS[pack].says}, and you download only the packs you speak.` },
  ];
  const SOLID = ["app", "vad", "lid", "par", "pack"];
  let pack = "en", chosen = "pack", hover = "";
  const total = () => APP + CORE + PACKS[pack].mib;
  const num = (v, d = 2) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

  /* ---------- plates: vector strokes in the plane of the slab, cut to hard dots ---------- */
  const NONE = 255, sheet = document.createElement("canvas"), g = sheet.getContext("2d", { willReadFrequently: true });
  function plate(W, layers) {
    const w = 2 * W, out = new Uint8Array(w * W).fill(NONE);
    sheet.width = w; sheet.height = W;
    for (let y = 0; y < W; y++) for (let x = 0; x < w; x++) if (Math.abs(x + 0.5 - W) / W + Math.abs(y + 0.5 - W / 2) / (W / 2) <= 1) out[y * w + x] = 0;
    for (const [tone, draw] of layers) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, W);
      g.setTransform(1, 0.5, -1, 0.5, W, 0); // u runs down to the right, v down to the left, both 0..W
      g.fillStyle = g.strokeStyle = "#fff"; g.lineCap = "butt"; g.lineJoin = "round"; g.lineWidth = 1.2;
      draw(g, W);
      const d = g.getImageData(0, 0, w, W).data;
      for (let i = 0; i < out.length; i++) if (d[i * 4 + 3] > 118 && out[i] !== NONE) out[i] = tone;
    }
    return { W, px: out };
  }
  const seg = (c, a, b, x, y, w) => { c.lineWidth = w; c.beginPath(); c.moveTo(a, b); c.lineTo(x, y); c.stroke(); };
  const arc = (c, x, y, rx, ry, a, b, w, back) => { c.lineWidth = w; c.beginPath(); c.ellipse(x, y, rx, ry, 0, a, b, back); c.stroke(); };
  const spot = (c, x, y, r) => { c.beginPath(); c.ellipse(x, y, r, r, 0, 0, 7); c.fill(); };
  const frame = (c, at, w, W) => { c.lineWidth = w; c.strokeRect(at, at, W - 2 * at, W - 2 * at); };
  const rim = [[3, (c, W) => frame(c, 1.6, 3.2, W)], [2, (c, W) => frame(c, 8, 1.2, W)]];

  function appPlate(W) {
    const m = 16, cu = Math.round(W * 0.6), top = W * 0.17, end = W * 0.83, n = Math.floor((W - 2 * m) / 10.5), step = (W - 2 * m) / n, k = clamp(W / 250, 0.6, 1);
    const lines = Array.from({ length: n }, (_, i) => m + step * (i + 0.5));
    return plate(W, [...rim,
      [2, (c) => lines.forEach((v) => seg(c, m, v + 4.6, W - m, v + 4.6, 1.2))],
      [3, (c) => lines.forEach((v, i) => {
        const stop = i % 5 === 4 ? cu * (0.35 + hash(i) * 0.3) : cu - 13; // a paragraph ends short
        for (let u = m + (i % 5 ? 0 : 12), q = 0; i !== n - 1 && u < stop - 4; q++) { const l = (6 + hash(i * 31 + q) * 24) * k; seg(c, u, v, Math.min(u + l, stop), v, 3.4); u += l + 6; }
      })],
      [0, (c) => { seg(c, cu, top - 9, cu, end + 9, 21 * k); for (const v of [top, end]) seg(c, cu - W * 0.09, v, cu + W * 0.09, v, 15); }],
      [3, (c) => {
        const q = W * 0.06; seg(c, cu, top + 3, cu, end - 3, 7 * k);
        for (const [v, d] of [[top, 1], [end, -1]]) for (const a of [-1, 1]) { c.lineWidth = 5 * k; c.beginPath(); c.moveTo(cu, v + d * 8); c.quadraticCurveTo(cu, v, cu + a * q, v); c.stroke(); }
      }],
    ]);
  }
  function vadPlate(W) {
    const o = W / 2, far = W / 2 - 15, step = 4.6, n = Math.floor((far - 7) / step), env = SPEECH.env;
    const level = (i) => { const a = Math.floor(i / n * env.length), b = Math.floor((i + 1) / n * env.length); let s = 0; for (let k = a; k < b; k++) s += env[k]; return s / (b - a); };
    return plate(W, [...rim,
      [1, (c) => { for (let v = 13; v < W - 12; v += 4) seg(c, 12, v, W - 12, v, 1.1); }],
      [0, (c) => { spot(c, o, o, far + 3); }],
      [2, (c) => { for (let i = 0; i < n; i++) if (level(i) <= 0.2) arc(c, o, o, 9 + i * step, 9 + i * step, 0, 6.3, 1.2); }],
      [3, (c) => { spot(c, o, o, 4); for (let i = 0; i < n; i++) if (level(i) > 0.2) arc(c, o, o, 9 + i * step, 9 + i * step, 0, 6.3, 1.4 + level(i) * 2.6); }],
    ]);
  }
  function lidPlate(W) {
    // 78 gates around the edge, one open: the gate nearest the reader
    const o = W / 2, N = 78, open = 15, ray = (c, i, a, b, w) => {
      const t = (i + 0.5) / N * Math.PI * 2, x = Math.cos(t), y = Math.sin(t), k = 1 / Math.max(Math.abs(x), Math.abs(y)), r = (q) => o * q * k;
      seg(c, o + x * r(a), o + y * r(a), o + x * r(b), o + y * r(b), w);
    };
    return plate(W, [...rim,
      [2, (c) => { for (let i = 0; i < N; i++) if (Math.abs(i - open) > 1) ray(c, i, 0.3, 0.62, 1.2); }],
      [3, (c) => { for (let i = 0; i < N; i++) if (Math.abs(i - open) > 1) ray(c, i, 0.68, 0.9, 2.6); ray(c, open, 0.1, 0.92, 8); spot(c, o, o, o * 0.14); }],
    ]);
  }
  function parPlate(W) {
    return plate(W, [...rim, [3, (c) => {
      for (let u = 15, k = 0; u < W - 14; k++) { // lines run across, so the paragraphs show on the near edge
        const n = 3 + Math.floor(hash(k + 4) * 3);
        for (let j = 0; j < n && u < W - 14; j++, u += 6) seg(c, u, j ? 14 : 30, u, j === n - 1 ? W * (0.45 + hash(k) * 0.4) : W - 14, 2);
        u += 9;
      }
    }]]);
  }

  /* rhythms of writing. a word is one unbroken movement of the burin, never a letter:
     thick strokes stand, a hairline carries the hand to the next one */
  function word(c, u, v, h, n, r, o) {
    let up = r() < 0.5;
    for (let k = 0; k < n; k++) {
      const w = h * o.wide * (0.8 + r() * 0.4), tall = r() < o.tall ? h * 0.75 : 0, deep = !tall && r() < o.deep ? h * 0.5 : 0;
      seg(c, u + (tall + h) * o.slant, v - h - tall, u - deep * o.slant, v + deep, 2.3);
      if (r() < o.points) { const y = v - h - tall - 3.4; if (o.pair) { spot(c, u - 1.6, y, 1.3); spot(c, u + 3.2, y, 1.3); } else if (o.accent) seg(c, u + 1, y + 1, u + 5, y - 3, 1.7); else spot(c, u, y, 1.6); }
      if (k < n - 1) {
        c.lineWidth = 1.25; c.beginPath();
        const y0 = up ? v - h * 0.6 : v - h * 0.4, y1 = up ? v - h - 0.4 : v + 0.4, a = u + (v - y0) * o.slant, b = u + w + (v - y0) * o.slant;
        if (o.square) { c.moveTo(u, up ? v - h + 0.7 : v - 0.7); c.lineTo(u + w, up ? v - h + 0.7 : v - 0.7); } else { c.moveTo(a, y0); c.bezierCurveTo(a, y1, b, y1, b, y0); }
        c.stroke();
        if (r() > o.even) up = !up;
      }
      u += w;
    }
    return u;
  }
  const HANDS = {
    latin: { wide: 0.62, tall: 0.2, deep: 0.12, points: 0.06, slant: 0, even: 0.45, long: 6 },
    cyrillic: { wide: 0.66, tall: 0.03, deep: 0.1, points: 0, slant: 0, even: 0.3, square: 1, long: 8 },
    ukrainian: { wide: 0.6, tall: 0.05, deep: 0.08, points: 0.22, slant: 0, even: 0.3, square: 1, long: 7 },
    french: { wide: 0.74, tall: 0.14, deep: 0.1, points: 0.2, slant: 0.22, even: 0.2, accent: 1, long: 6 },
    german: { wide: 0.5, tall: 0.22, deep: 0.05, points: 0.1, slant: 0, even: 0.7, pair: 1, long: 13 },
  };
  /** right to left: crescents that swell and thin, in the two tempers of the pen */
  function crescent(c, x0, y0, x1, y1, sag, fat) {
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    c.lineWidth = 0.9; c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(mx, my + sag * 2, x1, y1); c.quadraticCurveTo(mx, my + (sag - fat) * 2, x0, y0); c.closePath(); c.fill(); c.stroke();
  }
  function flowing(c, v, h, r, hanging, from, to) {
    for (let u = from; u > to + h * 2.4;) {
      const len = Math.min(u - to, h * (hanging ? 2.2 + r() * 2.6 : 1.8 + r() * 2.4)), end = u - len;
      if (hanging) { // each word starts high and falls to its line, the sweeps lie one behind another
        crescent(c, u, v - h * 0.95, end, v - h * 0.1, h * 0.52, 1.7);
        if (r() < 0.45) crescent(c, u - len * 0.25, v - h * 1.35, u - len * 0.25 - h * 1.5, v - h * 1.05, h * 0.2, 1.3);
        if (r() < 0.4) seg(c, u + 1, v - h * 1.5, u, v - h * 0.7, 1.8);
      } else { // level line, even teeth, round bowls beneath
        seg(c, u, v - h * 0.2, end, v - h * 0.2, 2.6);
        for (let x = u - 1, k = 0; x > end + h; x -= h * 0.62, k++) seg(c, x, v - h * (k % 4 === 0 ? 1.45 : 0.72), x, v - h * 0.2, 1.8);
        crescent(c, end + h * 0.9, v - h * 0.2, end - h * 0.1, v - h * 0.3, h * 0.62, 1.6);
      }
      const n = Math.floor(r() * 4), x = u - len * (0.35 + r() * 0.4), y = r() < 0.5 ? v - h * (hanging ? 1.1 : 1.25) : v + h * 0.62;
      for (let k = 0; k < n; k++) spot(c, x - (k % 2) * 4 - (k === 2 ? -2 : 0), y - (k === 2 ? 3 : 0), 1.35);
      u = end - h * (hanging ? 0.05 : 0.6);
    }
  }
  function packPlate(W, id) {
    const m = 14, { fields } = PACKS[id], F = fields.length, gap = 9, tall = (W - 2 * m - gap * (F - 1)) / F, flows = fields[0] === "persian" || fields[0] === "arabic";
    const pitch = flows ? 17 : 16, rows = Math.max(2, Math.round(tall / pitch)), step = tall / rows, h = flows ? step * 0.42 : step * 0.45;
    const each = (fn) => fields.forEach((f, i) => { for (let j = 0; j < rows; j++) fn(f, m + i * (tall + gap) + step * (j + (flows ? 0.6 : 0.84)), i * 40 + j); });
    return plate(W, [...rim,
      [1, (c) => each((f, v) => { for (const q of [0.35, 0.62, 0.89]) seg(c, m, v + step * (q - 0.75), W - m, v + step * (q - 0.75), 1.1); })],
      [2, (c) => { for (let i = 1; i < F; i++) seg(c, 8, m + i * (tall + gap) - gap / 2, W - 8, m + i * (tall + gap) - gap / 2, 1.3); }],
      ...[[0, 1], [3, 0]].map(([tone, halo]) => [tone, (c) => {
        // the same strokes twice: first a wide cut that clears the ground, then the ink
        const pen = halo ? new Proxy(c, { set: (o, k, v) => { o[k] = k === "lineWidth" ? v + 2.6 : v; return true; }, get: (o, k) => typeof o[k] === "function" ? o[k].bind(o) : o[k] }) : c;
        each((f, v, seed) => {
          let s = seed * 97 + 5; const r = () => hash(s++);
          if (flows) return flowing(pen, v, h, r, f === "persian", W - m - 2 - r() * 8, m + 2);
          const o = HANDS[f], fit = (W - m - 4);
          for (let u = m + 2; u < fit - h * o.wide * 2;) {
            const n = Math.min(2 + Math.floor(r() * o.long), Math.floor((fit - u) / (h * o.wide * 1.1)));
            u = word(pen, u, v, h, n, r, o) + h * 0.55;
          }
        });
      }]),
    ]);
  }
  const PLATES = { app: appPlate, vad: vadPlate, lid: lidPlate, par: parPlate };
  const store = new Map();
  const plateOf = (id, W, p = "") => { const k = id + W + p; if (!store.has(k)) store.set(k, id === "pack" ? packPlate(W, p) : PLATES[id](W)); return store.get(k); };

  /* ---------- printing ---------- */
  const NOISE = Float32Array.from({ length: 4096 }, (_, i) => hash(i * 1.37 + 2));
  const noise = (x, row) => { x += hash(row) * 7; const i = Math.floor(x), f = x - i, o = row * 131; return lerp(NOISE[(i + o) & 4095], NOISE[(i + 1 + o) & 4095], f * f * (3 - 2 * f)); };
  function face(p, a, b, mix, cx, cy, ink) {
    const { W } = a, w = 2 * W, x0 = Math.round(cx - W), y0 = Math.round(cy - W / 2);
    for (let y = 0, i = 0; y < W; y++) for (let x = 0; x < w; x++, i++) {
      const t = (b && BAYER[y & 7][x & 7] > mix ? b : a).px[i];
      if (t === NONE) continue;
      if (t) p.dotAt(x0 + x, y0 + y, t, ink); else p.cut(x0 + x, y0 + y);
    }
  }
  /** the two visible sides. each MiB ends in one burin line that swells and thins; the right side is in shade */
  function sides(p, W, cx, cy, T, ink) {
    const x0 = Math.round(cx), y0 = Math.round(cy), paper = p.paper;
    for (let X = -W; X < W; X++) {
      const left = X < 0, drop = Math.floor((W - Math.abs(X + 0.5)) / 2), top = y0 + drop;
      const edge = X < -W + 2 || X === 0 || X === -1, rightEdge = X >= W - 2;
      for (let d = 0; d < T; d++) {
        const x = x0 + X, y = top + d, row = Math.floor(d / MIB), f = d - row * MIB, along = noise(X * 0.045 + 40, row);
        const f2 = MIB - 1 - f; // the line sits at the end of its MiB
        let tone = 0;
        const lip = 2, seam = T - d <= lip + 2; // a breath of ground above the lower edge
        if (T - d <= lip || edge) tone = left || edge ? 3 : 2;
        else if (rightEdge) tone = 2;
        else if (seam) tone = 0;
        else if (left) {
          const duty = (paper ? 1.35 : 2.7) + (along - 0.5) * 1.9 + (paper ? 0.7 : -0.7) * (X / W + 0.6);
          if (f2 < duty) tone = 3;
        } else {
          const duty = (paper ? 3.1 : 2.1) + (along - 0.5) * 2;
          if (f2 < duty) tone = 2; else if ((X + 2 * d) % 6 < (paper ? 2 : 1)) tone = 1;
        }
        if (ink === "r" && tone && !edge && T - d > 2) tone = left ? (!paper && BAYER[y & 7][x & 7] < 0.34 - (X + W) / W * 0.4 - d / T * 0.1 ? 3 : 2) : f2 < 1 + along * 1.2 ? 2 : 1;
        if (tone) p.dotAt(x, y, tone, ink); else p.cut(x, y);
      }
    }
  }
  function dashes(p, pts, tone = 2, ink = "w", on = 2, off = 4) {
    let k = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i], n = Math.max(1, Math.round(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
      for (let j = 0; j < n; j++, k++) if (k % (on + off) < on) { const x = lerp(ax, bx, j / n), y = lerp(ay, by, j / n); p.dotAt(x, y, tone, ink); if (ax === bx) p.dotAt(x + 1, y, tone, ink); else p.dotAt(x, y + 1, tone, ink); }
    }
  }
  const disc = (p, x, y, r, ink) => { for (let j = -r - 2; j <= r + 2; j++) for (let i = -r - 2; i <= r + 2; i++) { const d = Math.hypot(i, j); if (d <= r + 0.3) p.dotAt(x + i, y + j, 3, ink); else if (d <= r + 2) p.cut(x + i, y + j); } };

  /* ---------- where everything lies ---------- */
  const now = { tp: PACKS.en.mib, mix: 1, sum: 0, lift: Object.fromEntries(SOLID.map((s) => [s, 0])) };
  let was = "en";
  const small = (w) => w <= 760;
  function plan(w, h, tp, lift) {
    const s = small(w), W = Math.floor(s ? Math.min(210, (w - 120) / 2) : Math.min(250, (w - 192) / 3.62)) & ~1, H = W / 2;
    const G = s ? 58 : 88, leaf = s ? 24 : 36, base = h - H - (s ? 104 : 46);
    const L = { s, W, H, base, cx: Math.round(s ? W : w / 2), at: {}, th: {} };
    const thick = { pack: tp, par: 0.68, lid: 3.7, vad: 1.85, app: APP };
    let y = base, raised = 0;
    for (const id of ["pack", "par", "lid", "vad", "app"]) {
      const T = Math.max(3, Math.round(thick[id] * MIB));
      if (id === "par" || id === "app") y -= G; else if (id !== "pack") y -= leaf;
      y -= T; raised += (lift?.[id] || 0);
      L.at[id] = y - raised; raised += (lift?.[id] || 0) * (id === "vad" ? 2.6 : id === "lid" || id === "par" ? 1.6 : 0); L.th[id] = T;
    }
    return L;
  }

  const pic = $("pic"), box = $("plate");
  const live = () => hover || chosen;
  const isRed = (id) => { const a = live(); return a === id || (a === "core" && SLABS.some((s) => s.id === id && s.leaf)); };
  function draw(p) {
    const L = plan(p.w, p.h, now.tp, now.lift), { W, H, cx } = L;
    const order = ["pack", "par", "lid", "vad", "app"];
    for (let y = L.at.app; y < L.at.pack; y++) if ((y | 0) % 6 < 2) for (const x of [cx - W, cx + W - 2]) { p.dotAt(x, y, 2); p.dotAt(x + 1, y, 2); }
    order.forEach((id, i) => {
      const y = L.at[id], T = L.th[id], ink = isRed(id) ? "r" : "w";
      sides(p, W, cx, y, T, ink);
      face(p, plateOf(id, W, id === "pack" ? pack : ""), id === "pack" && now.mix < 1 ? plateOf(id, W, was) : null, now.mix, cx, y, ink);
      const up = order[i + 1];
      if (up) for (let q = L.at[up] + L.th[up] + H; q < y + H - 4; q++) { const on = (q | 0) % 6 < 2; for (let k = -3; k < 3; k++) if (on && (k === -1 || !k)) p.dotAt(cx + k, q, 2); else p.cut(cx + k, q); }
    });
    notes(p, L);
  }

  /* ---------- labels: real buttons laid over the print ---------- */
  const radio = SLABS.map((s) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "slab"; b.setAttribute("role", "radio");
    b.innerHTML = `<b>${s.name}</b><span></span>`;
    b.onclick = () => choose(s.id); b.onfocus = () => choose(s.id);
    b.onpointerenter = (e) => e.pointerType === "mouse" && point(s.id); b.onpointerleave = () => point("");
    b.onkeydown = (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], list = radio.filter((r) => !r.hidden), i = list.indexOf(b);
      const to = d ? (i + d + list.length) % list.length : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : -1;
      if (to >= 0) { e.preventDefault(); list[to].focus(); }
    };
    return b;
  });
  $("slabs").append(...radio);
  const button = (id) => radio[SLABS.findIndex((s) => s.id === id)];
  const put = (el, x, y) => { el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`; };
  function notes(p, L) {
    const { W, H, cx, s } = L;
    box.classList.remove("away");
    const rest = plan(p.w, p.h, PACKS[pack].mib), lineTo = (id, pts) => { const ink = isRed(id) ? "r" : "w"; dashes(p, pts, isRed(id) ? 2 : 2, ink); };
    const tall = 46;
    if (s) {
      let y = 0;
      for (const { id } of SLABS) {
        const el = button(id), k = id === "core" ? "vad" : id, want = rest.at[k] - (id === "core" ? tall + 14 : 14);
        el.classList.remove("end");
        const top = Math.max(want - tall + 14, y); y = top + tall;
        put(el, 2 * W + 12, top);
        if (id !== "core") lineTo(id, [[cx + W * 0.86, L.at[id]], [2 * W + 8, top + tall - 2], [p.w, top + tall - 2]]), disc(p, Math.round(cx + W * 0.86), Math.round(L.at[id]), 2, isRed(id) ? "r" : "w");
      }
    } else {
      const col = Math.round(Math.min(190, cx - W - 24)), side = (ids, right) => {
        const tops = ids.map((id) => (id === "core" ? (rest.at.vad + rest.at.par + rest.th.par) / 2 : rest.at[id]) - tall - (right ? 18 : 14));
        for (let i = 1; i < tops.length; i++) tops[i] = Math.max(tops[i], tops[i - 1] + tall + 14);
        ids.forEach((id, i) => {
          const el = button(id), y = Math.round(tops[i] + tall), hot = isRed(id) || live() === id, ink = hot ? "r" : "w", edge = right ? cx + W : cx - W, k = right ? 1 : -1;
          el.classList.toggle("end", right); put(el, right ? p.w - el.offsetWidth : 0, tops[i]);
          const out = right ? p.w - 1 : 0, bend = edge + k * 26;
          const mid = id === "core" ? (L.at.vad + L.at.par + L.th.par) / 2 : L.at[id];
          if (id === "core") { dashes(p, [[out, y], [bend, y], [edge + k * 8, mid]], 2, ink); disc(p, edge + k * 8, Math.round(mid), 2, ink); }
          else { dashes(p, [[out, y], [bend, y], [edge - k * W * 0.13, L.at[id] - 1]], 2, ink); disc(p, Math.round(edge - k * W * 0.13), Math.round(L.at[id]), 3, ink); }
          if (id === "core") for (let q = L.at.vad; q < L.at.par + L.th.par; q++) p.dotAt(edge - 8, q, 2, ink), (q <= L.at.vad || q + 1 >= L.at.par + L.th.par) && [1, 2, 3, 4].forEach((n) => p.dotAt(edge - 8 + n, q, 2, ink));
        });
      };
      side(["app", "core", "pack"], false);
      side(["vad", "lid", "par"], true);
    }
  }

  const art = Ink.screen(pic, { dot: 1, live: false, height: (w) => small(w) ? Math.round(Math.min(210, (w - 120) / 2)) + 566 : 846, draw });

  /* ---------- settling: draws only while something moves ---------- */
  let raf = 0, last = 0;
  function step(t) {
    const dt = Math.min(60, t - last || 16), still = Ink.calm.matches, k = still ? 1 : 1 - Math.exp(-dt / 85);
    last = t;
    let moving = false;
    const go = (o, key, to, eps) => { if (Math.abs(o[key] - to) <= eps) o[key] = to; else { o[key] += (to - o[key]) * k; if (Math.abs(o[key] - to) <= eps) o[key] = to; else moving = true; } };
    go(now, "tp", PACKS[pack].mib, 0.02); go(now, "sum", total(), 0.004);
    now.mix = still ? 1 : Math.min(1, now.mix + dt / 260); if (now.mix < 1) moving = true;
    for (const id of SOLID) go(now.lift, id, live() === id ? 9 : live() === "core" && id === "par" ? 5 : 0, 0.3);
    $("total").textContent = num(now.sum);
    art.redraw();
    raf = moving ? requestAnimationFrame(step) : 0;
  }
  const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(step); } };

  /* ---------- the words ---------- */
  function read() {
    const el = $("read"), stamp = document.createElement("span"), s = SLABS.find((q) => q.id === live());
    stamp.className = "stamp";
    stamp.textContent = s.name;
    el.replaceChildren(stamp, " ", s.says());
    for (const [i, s] of SLABS.entries()) {
      const b = radio[i], mib = s.mib || PACKS[pack].mib;
      b.lastChild.textContent = `${num(mib)} MiB`; b.setAttribute("aria-checked", chosen === s.id); b.tabIndex = chosen === s.id ? 0 : -1;
      b.classList.toggle("hot", live() === s.id);
    }
    pic.setAttribute("aria-label", `a stack of slabs, thickness to scale: the app ${APP} MiB, the core ${CORE} MiB, the language pack for ${PACKS[pack].says} ${PACKS[pack].mib} MiB. together ${num(total())} MiB.`);
  }
  const refresh = () => { read(); wake(); };
  function choose(id) { if (chosen === id) return; chosen = id; refresh(); }
  function point(id) { if (hover === id) return; hover = id; box.classList.toggle("on", !!id); refresh(); }
  function hit(e) {
    const { x, y } = art.at(e), L = plan(art.p.w, art.p.h, PACKS[pack].mib), X = Math.abs(x - L.cx);
    if (X > L.W) return "";
    const half = L.H * (1 - X / L.W);
    return ["app", "vad", "lid", "par", "pack"].find((id) => y >= L.at[id] - half - 6 && y <= L.at[id] + half + L.th[id]) || "";
  }
  pic.onpointermove = (e) => e.pointerType === "mouse" && point(hit(e));
  pic.onpointerleave = () => point("");
  pic.onclick = (e) => { const id = hit(e); if (id) choose(id); };

  Ink.tabs($("packs"), Object.entries(PACKS).map(([k, v]) => [k, v.tab]), (v) => { if (v !== pack) { was = pack; pack = v; now.mix = 0; } refresh(); });
  document.fonts?.ready.then(() => art.redraw());
})();
