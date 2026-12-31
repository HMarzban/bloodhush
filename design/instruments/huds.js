/* Six HUDs from one population of halftone dots. Every dot has a home in the screen; the chosen HUD borrows them.
   Units are pitches (1 = the distance between two neighbouring dots). Light comes from the top left. */
(() => {
  const { BAYER, hash, clamp, lerp, calm, css, tabs } = Ink;
  const ROW = Math.sqrt(3) / 2, TAU = Math.PI * 2;
  const S = window.SPEECH, STILL = 7290;
  const $ = (id) => document.getElementById(id);

  /* what is said about each hud */
  const HUDS = [
    ["notch", "dynamic notch", "when your eyes stay near the top of the page.",
      "flush with the bezel. sound to the left of the camera, profile, language and time to the right, live text underneath."],
    ["pill", "floating pill", "the everyday one. low in the middle, clear of your text.",
      "a line of sound, then profile, language, time, cancel and done. live text can run underneath; it is left out here."],
    ["orb", "kinetic orb", "when you only need to know that it hears you.",
      "a ring of sound in the bottom right corner, with the language on its rim. a drawer beside it, not drawn here, holds the time and the text."],
    ["captions", "caption bar", "when someone else is reading along.",
      "a wide strip of live text along the bottom, one dot for each letter in this drawing. the newest word is red until the next one arrives."],
    ["dock", "mini-studio dock", "for long dictation, when you want to see all of it.",
      "a panel at the right edge: wide sound, the running text, the word count and the time."],
    ["menu bar", "menu bar", "when nothing should float over your work.",
      "one mark in the menu bar and nothing else. the screen is yours."],
  ];

  /* ---------- sound and words ---------- */
  const level = (t) => { const i = clamp(t / S.hopMs, 0, S.env.length - 1.01), k = Math.floor(i); return t < 0 ? 0 : lerp(S.env[k], S.env[k + 1], i - k); };
  const band = (t, from, to) => {
    const row = S.spec[clamp(Math.round(t / S.hopMs), 0, S.spec.length - 1)];
    let sum = 0, n = 0;
    for (let i = Math.floor(from); i < Math.max(to, from + 1) && i < S.bands; i++) { sum += parseInt(row[i], 36) / 35; n++; }
    return n ? sum / n : 0;
  };
  /** Words set into pages of `lines` lines, `cols` letters each. A new sentence starts a new page. */
  const setPages = (cols, lines, together) => {
    const pages = [];
    let page, row;
    const turn = (at) => { page = { at, rows: [[]] }; row = page.rows[0]; pages.push(page); };
    S.words.forEach((w, i) => {
      const fresh = S.segments.some((s) => s.startMs === w.startMs);
      if (!page || (fresh && !together)) turn(w.startMs);
      if (row.length && row.length + 1 + w.text.length > cols) {
        if (page.rows.length < lines) page.rows.push(row = []); else turn(w.startMs);
      }
      if (row.length) row.push(null);
      for (const ch of w.text) row.push({ ch, at: w.startMs, until: S.words[i + 1]?.startMs ?? S.durationMs });
    });
    return pages;
  };
  const letter = (pages, line, col, t) => { let p = pages[0]; for (const q of pages) if (q.at <= t) p = q; return p.rows[line]?.[col]; };

  /* ---------- shapes ---------- */
  const rrect = (x, y, w, h, r) => { const a = Math.abs(x) - w / 2 + r, b = Math.abs(y) - h / 2 + r; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - r; };
  const soft = (dot) => clamp((0.5 + 0.5 * dot) * 1.08) ** 1.7;
  const across = (x, y, w, h) => lerp(1.25, 0.6, clamp((x / w + y / h) / 2 + 0.5));
  /** light on a slab with a round edge `bevel` wide, from its distance field */
  const lightOf = (sd, x, y, bevel, flat = 0.6) => {
    const e = 0.05, d = -sd(x, y), t = clamp(d / bevel), k = Math.sqrt(1 - t * t) || 0;
    let gx = sd(x + e, y) - sd(x - e, y), gy = sd(x, y + e) - sd(x, y - e);
    const g = Math.hypot(gx, gy) || 1; gx /= g; gy /= g;
    return soft(-(gx * 0.5 + gy * 0.62) * k + Math.sqrt(1 - k * k) * flat);
  };
  /** fills a shape on its own hexagonal lattice, less what `cut` takes out */
  const fill = (w, h, sd, light, cut) => {
    const out = [], rows = Math.round(h / ROW);
    for (let j = 0; j <= rows; j++) for (let i = -Math.ceil(w / 2) - 1; i <= w / 2 + 1; i++) {
      const x = i + (j & 1) * 0.5, y = (j - rows / 2) * ROW;
      if (sd(x, y) > 0.02) continue;
      if (!cut(x, y)) out.push({ x, y, k: "body", l: clamp(light(x, y)) });
    }
    return out;
  };
  /** true where a well is cut out of the body */
  const well = (x, y, cx, cy, w, h, r = Math.min(w, h) / 2) => rrect(x - cx, y - cy, w, h, r) < 0;
  /** a raised part lying in a well: a small block of full dots */
  const block = (cx, cy, n, rows) => {
    const out = [];
    for (let j = 0; j < rows; j++) { const m = n - ((j + (rows >> 1)) & 1); for (let i = 0; i < m; i++) out.push({ x: cx + i - (m - 1) / 2, y: cy + (j - (rows - 1) / 2) * ROW, k: "solid" }); }
    return out;
  };
  const barDots = (x0, x1, y, half, step, gap = 0.94) => {
    const out = [], n = Math.floor((x1 - x0) / step) + 1, m = Math.floor(half / gap);
    x0 += (x1 - x0 - (n - 1) * step) / 2;
    for (let i = 0; i < n; i++) for (let v = -m; v <= m; v++) out.push({ x: x0 + i * step, y: y + v * gap, k: "bar", u: i / n, u2: (i + 1) / n, v: Math.abs(v) / (m + 0.5), one: 1 / (m + 0.5) });
    return out;
  };
  const textDots = (pages, cols, lines, x0, y0, step, lead, big) => {
    const out = [];
    for (let l = 0; l < lines; l++) for (let c = 0; c < cols; c++) out.push({ x: x0 + c * step, y: y0 + l * lead, k: "text", pages, l, c, big });
    return out;
  };

  const shapes = {
    notch(L) {
      const w = L.wide ? 64 : 39, h = 18 * ROW, ear = L.wide ? 8.5 : 5, fall = 6.5, r = 6, top = -h / 2 - ROW;
      const body = (x, y) => rrect(x, y + 10, w, h + 20, r);
      const sd = (x, y) => { // the ears: what is left between the bezel, the side and a circle
        const ex = Math.abs(x) - w / 2, ey = y - top - ROW * 0.75;
        return ex > 0 && ey < fall ? (ex > ear ? 9 : 1 - Math.hypot((ex - ear) / ear, (ey - fall) / fall)) : body(x, y);
      };
      const wave = L.wide ? [-27.4, -9.6] : [-15.8, -7.4], cols = L.wide ? 44 : 30, step = L.wide ? 1.27 : 1.08, mid = top + 5.6, tx = L.wide ? 18.5 : 11.4;
      const cells = fill(w + ear * 2, h, sd, (x, y) => lightOf(body, x, y, 6) * across(x, y, w, h), (x, y) =>
        (Math.abs(x) < (y < top + 2.5 * ROW ? 5.4 : 4.4) && y < top + 3.2 * ROW)
        || well(x, y, (wave[0] + wave[1]) / 2, mid, wave[1] - wave[0] + 2.9, 7.4, 1.4)
        || well(x, y, tx, mid, L.wide ? 20.6 : 11, 3.8)
        || well(x, y, 0, top + 13.2, w - 5, 3.4));
      cells.push(...(L.wide ? [...block(12.6, mid, 7, 2), ...block(19.4, mid, 3, 2), ...block(25, mid, 5, 2)] : [...block(9, mid, 4, 2), ...block(14, mid, 3, 2)]));
      cells.push(...barDots(wave[0], wave[1], mid, 3, L.wide ? 1.78 : 1.66));
      cells.push(...textDots(setPages(cols, 1), cols, 1, -(cols - 1) * step / 2, top + 13.2, step, 0, 0.62));
      return { cells, x: L.cx, y: L.top + ROW + h / 2, w, h };
    },
    pill(L) {
      const w = L.wide ? 68 : 48, h = (L.wide ? 16 : 14) * ROW, sd = (x, y) => rrect(x, y, w, h, h / 2);
      const from = -w / 2 + (L.wide ? 11 : 8.6), to = L.wide ? 6.5 : 4, rec = -w / 2 + (L.wide ? 7.4 : 5.4), end = w / 2 - (L.wide ? 5 : 3.4);
      const mid = (a, b) => [(a + b) / 2, 0, b - a, 5];
      const cells = fill(w, h, sd, (x, y) => lightOf(sd, x, y, h / 2) * across(x, 0, w * 1.5, h), (x, y) => well(x, y, ...mid(rec - 2.6, to + 2.2)) || well(x, y, ...mid(to + 4, end)));
      cells.push({ x: rec, y: 0, k: "rec", r: 1.15 });
      const step = L.wide ? 1.56 : 1.45, n = Math.floor((to - from) / step);
      for (let i = 0; i <= n; i++) cells.push({ x: from + i * step, y: 0, k: "line", back: (n - i) * 45 });
      cells.push(...(L.wide ? [...block(14.2, 0, 5, 3), ...block(20.2, 0, 4, 3), ...block(25.6, 0, 4, 3)] : [...block(11.2, 0, 4, 3), ...block(16.7, 0, 4, 3)]));
      return { cells, x: L.cx, y: L.bottom - h / 2 - 4.2, w, h };
    },
    orb(L) {
      const R = L.wide ? 17.5 : 15.5, cells = [], ringA = R * 0.47, ringB = R * 0.77;
      for (let k = 0; k * 0.97 <= R; k++) {
        const r = k * 0.97, n = k ? Math.round(TAU * k * 0.985) : 1;
        if (Math.abs(r - ringA) < 0.75 || Math.abs(r - ringB) < 0.75) continue;
        for (let i = 0; i < n; i++) {
          const a = i / n * TAU + k * 0.37, x = Math.cos(a) * r, y = Math.sin(a) * r;
          if (rrect(x, y - R + 0.4, 9.6, 4.6, 2.3) < 0) continue;
          const live = r > ringA && r < ringB, ball = r < ringA ? ringA : R, z = Math.sqrt(Math.max(0, 1 - (r / ball) ** 2));
          cells.push(live ? { x, y, k: "ring", a: Math.abs(((a / TAU + 0.25) % 1) * 2 - 1), v: (r - ringA) / (ringB - ringA) }
            : { x, y, k: "body", l: soft((-x * 0.55 - y * 0.62) / ball + z * 0.5), breathe: true });
        }
      }
      for (let j = 0; j < 3; j++) for (let i = 0; i < 7; i++) if (j === 1 || i < 6) cells.push({ x: i - (j === 1 ? 3 : 2.5), y: R - 0.4 + (j - 1) * ROW, k: "solid" });
      return { cells, x: L.right - R - 4.6, y: L.bottom - R - 4.8, w: R * 2, h: R * 2 };
    },
    captions(L) {
      const cols = L.wide ? 36 : 24, step = L.wide ? 2.14 : 1.78, lead = L.wide ? 3.6 : 2.9, lines = L.wide ? 2 : 3;
      const w = L.wide ? 86 : 49, h = (L.wide ? 19 : 20) * ROW, sd = (x, y) => rrect(x, y, w, h, 3.4), top = -h / 2, bar = top + 3.7, y0 = top + (L.wide ? 8.7 : 8.4);
      const cells = fill(w, h, sd, (x, y) => lightOf(sd, x, y, 3) * across(x, y, w, h), (x, y) =>
        well(x, y, 0, y0 + lead * (lines - 1) / 2, w - 4.6, lead * lines + 0.6, 1.8)
        || well(x, y, -w / 2 + 12.4, bar, 20.2, 3.5) || well(x, y, w / 2 - 6.4, bar, 8.2, 3.5));
      cells.push({ x: -w / 2 + 4.4, y: bar, k: "rec", r: 0.85 }, ...block(-w / 2 + 10.4, bar, 7, 2), ...block(-w / 2 + 18, bar, 5, 2), ...block(w / 2 - 8.3, bar, 3, 3), ...block(w / 2 - 4.5, bar, 3, 3));
      cells.push(...textDots(setPages(cols, lines), cols, lines, -(cols - 1) * step / 2, y0, step, lead, L.wide ? 1.04 : 0.86));
      return { cells, x: L.cx, y: L.bottom - h / 2 - 3.8, w, h };
    },
    dock(L) {
      const w = L.wide ? 43 : 39, h = 35 * ROW, sd = (x, y) => rrect(x, y, w, h, 3.6), t = -h / 2, bar = t + 3.7, cols = 34, step = L.wide ? 1.07 : 0.96;
      const cells = fill(w, h, sd, (x, y) => lightOf(sd, x, y, 3) * across(x, y, w, h), (x, y) =>
        well(x, y, -w / 2 + 11.4, bar, 18.2, 3.5) || well(x, y, w / 2 - 6.6, bar, 8.2, 3.5)
        || well(x, y, 0, t + 10.3, w - 5, 8, 1.6) || well(x, y, 0, t + 21, w - 5, 11.2, 1.6));
      cells.push({ x: -w / 2 + 4.4, y: bar, k: "rec", r: 0.85 }, ...block(-w / 2 + 12.8, bar, 12, 2), ...block(w / 2 - 8.5, bar, 3, 3), ...block(w / 2 - 4.7, bar, 3, 3));
      cells.push(...barDots(-w / 2 + 4.5, w / 2 - 4.4, t + 10.3, 3.4, 1.8));
      cells.push(...textDots(setPages(cols, 5, true), cols, 5, -(cols - 1) * step / 2, t + 16.9, step, 2.04, L.wide ? 0.52 : 0.46));
      return { cells, x: L.right - w / 2 - 3.2, y: (L.top + L.bottom) / 2, w, h };
    },
    "menu bar"(L) {
      const cells = [];
      [2, 4, 1, 3].forEach((n, i) => { for (let j = 0; j < n; j++) cells.push({ x: (i - 1.5) * 1.3, y: (j - (n - 1) / 2) * 0.98, k: "mark", i }); });
      return { cells, x: L.right - (L.wide ? 17 : 12), y: L.top + 3.4, w: 5, h: 4, bare: true };
    },
  };

  /* ---------- the sheet: a laptop screen, and a home for every dot ---------- */
  const layout = (px) => {
    const wide = px >= 640, W = wide ? 100 : 56, H = wide ? 60 : 53;
    const L = { wide, W, H, u: px / W, cx: W / 2, left: wide ? 4 : 2.6, top: 3.2, bottom: H - 5.2 };
    L.right = W - L.left;
    const frame = [], w = L.right - L.left, h = L.bottom - L.top, r = 2.6;
    const add = (x, y, l, k = "frame") => frame.push({ x, y, k, l });
    const outline = (grow, only) => {
      const rr = r + grow, a = w + grow * 2 - rr * 2, b = h + grow * 2 - rr * 2, arc = rr * Math.PI / 2, len = 2 * (a + b) + 4 * arc, n = Math.round(len / 1.03);
      const x0 = L.left - grow, y0 = L.top - grow, x1 = L.right + grow, y1 = L.bottom + grow;
      for (let i = 0; i < n; i++) {
        let s = (i / n * len + a / 2) % len, x, y;
        const corner = (cx, cy, from) => { const g = from + s / arc * Math.PI / 2; x = cx + Math.cos(g) * rr; y = cy + Math.sin(g) * rr; };
        if (s < a) { x = x0 + rr + s; y = y0; } else if ((s -= a) < arc) corner(x1 - rr, y0 + rr, -Math.PI / 2);
        else if ((s -= arc) < b) { x = x1; y = y0 + rr + s; } else if ((s -= b) < arc) corner(x1 - rr, y1 - rr, 0);
        else if ((s -= arc) < a) { x = x1 - rr - s; y = y1; } else if ((s -= a) < arc) corner(x0 + rr, y1 - rr, Math.PI / 2);
        else if ((s -= arc) < b) { x = x0; y = y1 - rr - s; } else { s -= b; corner(x0 + rr, y0 + rr, Math.PI); }
        if (!only || y < L.top + 0.1) add(x, y, lerp(1, 0.25, (x / W + y / H) / 2));
      }
    };
    outline(0); outline(0.95, true);
    // the camera housing in the bezel, and the lip of the base under the screen
    for (let j = 1; j < 4; j++) for (let i = -5; i <= 5; i++) if (!(j === 3 && Math.abs(i) > 4) && (j & 1 || i < 5)) if (j !== 2 || Math.abs(i + 0.5) > 1) add(L.cx + i + (j & 1 ? 0 : 0.5), L.top + j * ROW, 0.75, "bump");
    for (let j = 0; j < 2; j++) { const half = w / 2 + (j ? 1.2 : 2.6); for (let x = -Math.floor(half); x <= half; x++) if (j || Math.abs(x) > 5.5) add(L.cx + x + j * 0.5, L.bottom + 2 + j * ROW, j ? 0.12 : 0.6); }

    const homes = [], s = wide ? 2.1 : 1.47, rows = Math.floor((h - 6.8) / (s * ROW)), colsN = Math.floor((w - 4) / s);
    for (let j = 0; j <= rows; j++) for (let i = 0; i < colsN + !(j & 1); i++) {
      const x = L.cx + (i - (colsN + !(j & 1) - 1) / 2) * s, y = L.top + 6.6 + j * s * ROW;
      if (y < L.bottom - 1.6) homes.push({ x, y, k: "rest", b: BAYER[j & 7][i & 7], l: clamp(1.05 - Math.hypot((x - L.left) / w * 0.9, (y - L.top) / h * 0.8)) });
    }
    L.frame = frame; L.homes = homes; L.sets = {};
    for (const [id] of HUDS) {
      const sh = shapes[id](L), near = (c) => rrect(c.x - sh.x, c.y - sh.y, sh.w, sh.h, 3);
      sh.cells.forEach((c) => { c.x += sh.x; c.y += sh.y; c.hud = true; });
      const spare = homes.length - sh.cells.length;
      // the nearest homes empty first, so the hud stands in clear air
      const rest = homes.map((c) => [c, sh.bare ? c.l : near(c) < 2.6 ? -1e3 + near(c) : Math.min(near(c), 24) + c.b * 24]).sort((a, b) => b[1] - a[1]).slice(0, Math.max(0, spare)).map((e) => e[0]);
      if (spare < 0) console.warn(id, "needs", -spare, "more dots");
      L.sets[id] = { ...sh, all: [...sh.cells, ...rest], n: sh.cells.length };
    }
    return L;
  };

  /* ---------- drawing ---------- */
  const canvas = $("pic"), g = canvas.getContext("2d");
  let L, dots = [], cur = 0, on = true, clock = 5200, energy = 1, px = 0, ink = {}, paper = false, finger = null, now = 0, raf = 0, seen = false, last = 0, moving = 0;

  const shade = (l) => (paper ? 1 - l * 0.94 : l);
  const swell = (e, floor) => clamp((e - floor) / (1 - floor));
  /** what a dot should look like at clip time t: [radius, ink] */
  const look = (c, t, e) => {
    switch (c.k) {
      case "body": return [0.14 + 0.35 * shade(c.l), "w3"];
      case "solid": return [0.48, "w3"];
      case "frame": return [0.17 + 0.17 * shade(c.l), "w2"];
      case "bump": return HUDS[cur][0] === "notch" ? [0.14 + 0.35 * shade(0.72), "w3"] : [0.3, "w2"];
      case "rest": return HUDS[cur][0] === "menu bar" ? [0.1 + 0.4 * shade(c.l), "w1"] : [0.12 + 0.16 * shade(c.l), "w1"];
      case "rec": return [c.r * (0.72 + 0.28 * e), energy > 0.02 ? "r2" : "w2"];
      case "line": { const v = level(t - c.back) * energy; return [0.17 + 0.62 * v, energy > 0.02 ? "r2" : "w2"]; }
      case "bar": { const v = clamp(band(t, c.u * 34, c.u2 * 34) * 1.25) * energy; return [0.14 + 0.32 * clamp((v - c.v) / c.one + 0.6), energy > 0.02 ? "r2" : "w2"]; }
      case "ring": { const v = clamp(band(t, c.a * 30, c.a * 30 + 2) * 0.95 + e * 0.3) * energy; return [0.15 + 0.34 * swell(v + 0.32 - c.v * 0.62, 0.02), energy > 0.02 ? "r2" : "w2"]; }
      case "mark": return [0.36 + 0.14 * e, energy > 0.02 ? "r2" : "w3"];
      case "text": {
        const a = letter(c.pages, c.l, c.c, t);
        if (!a) return [0, "w3"];
        if (a.at > t) return [0.13, "w2"];
        const tall = c.big * (/[A-Zbdfhklt]/.test(a.ch) ? 1 : /[.,]/.test(a.ch) ? 0.45 : 0.8), live = t < a.until && c.big > 0.8 && energy > 0.02;
        return [tall * (live ? 0.84 + 0.2 * e : 0.9), live ? "r2" : "w3"];
      }
    }
  };

  const paint = () => {
    if (!L) return;
    const u = L.u * canvas.width / px, bins = {};
    for (const d of dots) (bins[d.ink] ??= []).push(d);
    g.clearRect(0, 0, canvas.width, canvas.height);
    for (const k of ["w1", "w2", "w3", "r2"]) {
      if (!bins[k]) continue;
      g.fillStyle = ink[k]; g.beginPath();
      for (const d of bins[k]) { const r = d.r * u; if (r < 0.12) continue; const x = d.x * u, y = d.y * u; g.moveTo(x + r, y); g.arc(x, y, r, 0, TAU); }
      g.fill();
    }
  };

  /** where a dot wants to be: its place, a little breath, and away from the finger */
  const aim = (d, e) => {
    let { x, y } = d.at;
    if (d.at.breathe || d.at.k === "ring") { const s = L.sets.orb, k = 1 + 0.035 * e; x = s.x + (x - s.x) * k; y = s.y + (y - s.y) * k; }
    if (finger) {
      const dx = x - finger.x, dy = y - finger.y, q = Math.hypot(dx, dy) || 0.01, reach = L.wide ? 8.5 : 7;
      if (q < reach) { const k = (1 - q / reach) ** 2 * 3.4 / q; x += dx * k; y += dy * k; }
    }
    return [x, y];
  };

  const step = (dt) => {
    const want = on ? 1 : 0;
    energy += (want - energy) * (1 - Math.exp(-dt / 130));
    if (Math.abs(want - energy) < 0.004) energy = want;
    if (energy) clock = clock + dt > S.durationMs + 500 ? 0 : clock + dt;
    const e = level(clock) * energy, s = dt / 1000, grow = 1 - Math.exp(-dt / 55);
    moving = 0;
    for (const d of dots) {
      if (d.next && now >= d.go) { d.at = d.next; d.next = null; }
      const [tx, ty] = aim(d, e), [r, k] = look(d.at, clock, e);
      // a critically damped spring, solved exactly: it arrives once and stays
      const f = Math.exp(-d.w * s), ax = d.x - tx, ay = d.y - ty, bx = (d.vx + d.w * ax) * s, by = (d.vy + d.w * ay) * s;
      d.x = tx + (ax + bx) * f; d.y = ty + (ay + by) * f;
      d.vx = (d.vx - d.w * bx) * f; d.vy = (d.vy - d.w * by) * f;
      const far = Math.hypot(d.x - tx, d.y - ty);
      d.r += (r * (far > 1 ? 0.72 : 1) - d.r) * grow;
      if (d.at.hud) d.flew = true; else if (far < 1) d.flew = false;
      d.ink = far > 1 && d.flew ? "w3" : k; // in the air every dot is white; it takes its ink where it lands
      if (d.next || far > 0.03) moving++;
    }
  };
  const still = () => {
    const t = on ? STILL : 0, e = on ? level(t) : 0;
    clock = t || clock; energy = +on;
    for (const d of dots) { if (d.next) { d.at = d.next; d.next = null; } [d.x, d.y] = aim(d, e); d.vx = d.vy = 0; [d.r, d.ink] = look(d.at, clock, e); }
    moving = 0; paint(); count();
  };

  let shown = "";
  const count = () => {
    const n = dots.reduce((s, d) => s + (d.at.hud && !d.next && Math.abs(d.x - d.at.x) + Math.abs(d.y - d.at.y) < 5 ? 1 : 0), 0).toLocaleString("en");
    if (n !== shown) $("n").textContent = shown = n;
  };
  const busy = () => moving || finger || on || energy;
  const loop = (t) => {
    raf = 0;
    if (!seen || calm.matches) return;
    const dt = t - last;
    // full rate while dots travel, about 25 a second while it only listens, nothing at all when quiet
    if (moving || finger || dt >= 38) {
      last = t; now = t; step(Math.min(50, dt)); paint();
      if (moving || shown !== L.sets[HUDS[cur][0]].n.toLocaleString("en")) count();
    }
    if (busy()) raf = requestAnimationFrame(loop);
  };
  const wake = () => {
    if (!L) return;
    if (calm.matches) return still();
    if (!raf && seen) { last = performance.now() - 16; raf = requestAnimationFrame(loop); }
  };

  /* ---------- who goes where ---------- */
  /** Pairs dots with places so that neighbours stay neighbours, then untangles the longest crossings. */
  const pair = (who, where) => {
    const strips = Math.max(1, Math.round(Math.sqrt(who.length / 2))), size = Math.ceil(who.length / strips);
    const slice = (list) => { const out = [], s = [...list].sort((a, b) => a.x - b.x); for (let i = 0; i < s.length; i += size) out.push(...s.slice(i, i + size).sort((a, b) => a.y - b.y)); return out; };
    const a = slice(who), b = slice(where), cost = (d, c) => (d.x - c.x) ** 2 + (d.y - c.y) ** 2, n = a.length;
    for (let k = 0; k < n * 90; k++) {
      const i = Math.floor(hash(k) * n), j = Math.floor(hash(k + 0.5) * n);
      if (cost(a[i], b[i]) + cost(a[j], b[j]) > cost(a[i], b[j]) + cost(a[j], b[i])) [b[i], b[j]] = [b[j], b[i]];
    }
    return a.map((d, i) => [d, b[i]]);
  };
  const send = () => {
    const set = L.sets[HUDS[cur][0]], free = new Set(set.all), idle = [], t = performance.now();
    for (const d of dots) { if (d.fixed) continue; const c = d.next || d.at; if (c.k === "rest" && free.has(c)) { free.delete(c); d.next = null; d.at = c; } else idle.push(d); }
    for (const [d, c] of pair(idle, [...free])) {
      d.next = c;
      const q = Math.hypot(d.x - set.x, d.y - set.y) / L.W; // those nearest the new place leave first
      d.go = t + q * 260 + hash(d.id) * 70;
    }
    moving = idle.length;
  };

  const size = () => {
    const w = canvas.clientWidth, dpr = Math.max(1, Math.min(3, devicePixelRatio || 1));
    if (!w) return;
    const next = layout(w), same = L && L.wide === next.wide;
    px = w;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(next.H * next.u * dpr);
    canvas.style.height = next.H * next.u + "px";
    if (same) { L.u = next.u; return paint(); }
    L = next;
    const set = L.sets[HUDS[cur][0]];
    dots = [...L.frame.map((c) => [c, true]), ...set.all.map((c) => [c, false])].map(([c, fixed], id) => ({ id, at: c, fixed, x: c.x, y: c.y, vx: 0, vy: 0, r: 0, ink: "w1", w: 11 + hash(id * 1.7) * 4, next: null, go: 0 }));
    const e = level(clock);
    for (const d of dots) [d.r, d.ink] = look(d.at, clock, e);
    words(); count(); paint(); wake();
  };
  const colours = () => { paper = document.documentElement.dataset.theme === "paper"; for (const k of ["w1", "w2", "w3", "r2"]) ink[k] = css("--" + k); };

  /* ---------- page ---------- */
  const words = () => {
    const [id, name, when, shows] = HUDS[cur];
    $("name").textContent = name; $("when").textContent = when; $("shows").textContent = shows;
    if (L) $("of").innerHTML = `of <b>${dots.length.toLocaleString("en")}</b> dots are the hud.<br>${id === "menu bar" ? "the rest went home." : "the rest are the screen."}`;
    canvas.setAttribute("aria-label", `drawing in dots of a laptop screen with the ${name}. ${shows} arrow keys push the dots.`);
    $("panel").setAttribute("aria-label", name);
  };
  colours();
  tabs($("tabs"), HUDS.map((h) => h[0]), (_, i) => { cur = i; words(); if (L) { send(); wake(); } });

  const acts = [...$("acts").children];
  const speak = (v) => { on = v; acts.forEach((b) => b.setAttribute("aria-pressed", !!b.dataset.on === v)); wake(); };
  acts.forEach((b) => { b.onclick = () => speak(!!b.dataset.on); });

  const push = (p) => { finger = p; wake(); };
  canvas.addEventListener("pointermove", (e) => { const b = canvas.getBoundingClientRect(); push({ x: (e.clientX - b.left) / b.width * L.W, y: (e.clientY - b.top) / b.height * L.H }); });
  for (const n of ["pointerleave", "pointercancel", "blur"]) canvas.addEventListener(n, () => push(null));
  canvas.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") push(null); });
  canvas.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[e.key];
    if (e.key === "Escape") return push(null);
    if (!d) return;
    e.preventDefault();
    const s = L.sets[HUDS[cur][0]], f = finger || { x: s.x, y: s.y };
    push({ x: clamp(f.x + d[0], 0, L.W), y: clamp(f.y + d[1], 0, L.H) });
  });

  new ResizeObserver(() => { if (canvas.clientWidth !== px) size(); }).observe(canvas.parentElement);
  addEventListener("resize", size);
  new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; wake(); }).observe(canvas);
  new MutationObserver(() => { colours(); if (!L) return; const e = level(clock) * energy; for (const d of dots) [d.r, d.ink] = look(d.at, clock, e); paint(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  calm.addEventListener("change", wake);
  size(); speak(true);
})();
