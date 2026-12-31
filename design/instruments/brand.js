/* Brand: the mark, the icon and the word. Classic script; needs kit/ink.js. Exposes window.Brand. */
(() => {
  const { BAYER, clamp } = Ink;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

  /* ---- the icon ----
     A height field on the mark's own grid: 1 unit = 1 dot of the 16 px mark. Everything is measured in units,
     so any whole number of dots per unit gives an exact mark. Lit per dot, then printed through 8x8 thresholds. */
  const TONE = { w: [[76, 71, 68], [163, 156, 150], [243, 239, 234]], r: [[110, 13, 30], [220, 31, 58], [255, 106, 120]] };
  const pack = ([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  const INK = { w: TONE.w.map(pack), r: TONE.r.map(pack) }, GROUND = pack([10, 10, 10]);
  const LIGHT = { x: -8, y: -11, z: 11 };
  // strokes as polygons, origin at the centre of the mark; the first one is white above the mitre and red below it
  const STROKES = [
    [[-6, -6], [-4, -6], [-4, 4], [6, 4], [6, 6], [-6, 6]],
    [[-3, -4], [-1, -4], [-1, 1], [4, 1], [4, 3], [-3, 3]],
    [[0, -6], [2, -6], [2, -2], [6, -2], [6, 0], [0, 0]],
  ];
  const HEIGHT = 1.05, BODY = 10.4;
  const lift = (u) => Math.round(u * 0.36) / u; // the pool under the line weighs something, so the mark sits a hair high

  /** distance to the nearest edge inside a stroke, and which way that edge faces; null outside */
  function inside(poly, x, y) {
    let d = 1e9, nx = 0, ny = 0, inn = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[j], [bx, by] = poly[i];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inn = !inn;
      const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey, t = clamp(((x - ax) * ex + (y - ay) * ey) / l2);
      const q = Math.hypot(x - ax - ex * t, y - ay - ey * t);
      if (q < d - 1e-6) { d = q; const l = Math.sqrt(l2); nx = ey / l; ny = -ex / l; }
    }
    return inn ? { d, nx, ny } : null;
  }

  const plans = new Map();
  /** everything that does not depend on the light */
  function plan(n, u) {
    const key = n + ":" + u;
    if (plans.has(key)) return plans.get(key);
    const size = n * n, mat = new Uint8Array(size), H = new Float32Array(size), N = new Float32Array(size * 3), A = new Float32Array(size), R = new Float32Array(size);
    const bevel = Math.max(0.42, 1 / u), c = n / 2, up = lift(u);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, x = (i + 0.5 - c) / u, y = (j + 0.5 - c) / u;
      const s = (Math.abs(x / BODY) ** 5 + Math.abs(y / BODY) ** 5) ** 0.2, my = y + up;
      R[k] = s;
      if (s > 1) continue;
      let hit = null, which = 0;
      STROKES.forEach((p, q) => { if (!hit && (hit = inside(p, x, my))) which = q; });
      const red = hit && which === 0 && my > 4 && x + my > 0;
      let nx = 0, ny = 0, nz = 1;
      if (red) {
        // a wet bead that fills the stroke from edge to edge
        const v = clamp(my - 5, -1, 1), e = Math.max(0, x - 5) ** 2 * 0.8;
        ny = v * 0.86; nx = e; mat[k] = 3; H[k] = HEIGHT + 0.25 * Math.sqrt(1 - v * v * 0.9); A[k] = v;
      } else if (hit) {
        if (hit.d < bevel) { nx = hit.nx * 0.9; ny = hit.ny * 0.9; }
        mat[k] = 2; H[k] = HEIGHT * clamp(hit.d / bevel * 0.7 + 0.3); A[k] = hit.d;
        // the cut between bone and blood
        if (which === 0 && x + my > -1.45 / u && my > 3.9) mat[k] = 4;
      } else {
        // obsidian: nearly flat, with the shallow shell waves of broken glass, and a turned-down rim
        const gx = Math.sign(x) * Math.abs(x / BODY) ** 4, gy = Math.sign(y) * Math.abs(y / BODY) ** 4, g = Math.hypot(gx, gy) || 1, rim = smooth(0.945, 0.985, s);
        const dx = x + 13, dy = y + 15, r = Math.hypot(dx, dy), wave = Math.sin(r * 1.55 + Math.sin(Math.atan2(dy, dx) * 5) * 0.8) * 0.085;
        nx = x * 0.012 + (dx / r) * wave + (gx / g) * rim * 1.1; ny = y * 0.012 + (dy / r) * wave + (gy / g) * rim * 1.1;
        mat[k] = 1; H[k] = -rim * 0.5; A[k] = rim;
      }
      const l = Math.hypot(nx, ny, nz); N[k * 3] = nx / l; N[k * 3 + 1] = ny / l; N[k * 3 + 2] = nz / l;
    }
    const out = { n, u, c, mat, H, N, A, R };
    plans.set(key, out);
    return out;
  }

  /** paints an n x n picture into a Uint32Array. time moves the blood along the line, in seconds */
  function icon(px, n, u, { light = LIGHT, time = 0, shade = true } = {}) {
    const { c, mat, H, N, A, R } = plan(n, u);
    const put = (k, i, j, v, ink, base) => { v = clamp(v, 0, 0.999) * 3; const t = Math.floor(v) + (v % 1 > BAYER[j & 7][i & 7] ? 1 : 0); px[k] = t ? INK[ink][t - 1] : base; };
    const step = 1 / u, up = lift(u), lip = 1 - 1.25 / (BODY * u);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i, x = (i + 0.5 - c) / u, y = (j + 0.5 - c) / u, m = mat[k];
      px[k] = 0;
      if (!m) {
        // the pool under the object: black dots, the ground shows between them
        if (shade && y > BODY * 0.6) { const q = ((x - 0.4) / BODY) ** 2 + ((y - BODY + 0.7) / 2.5) ** 2; if (0.9 * (1 - q) > BAYER[j & 7][i & 7]) px[k] = GROUND; }
        continue;
      }
      if (m === 4) { px[k] = GROUND; continue; }
      const nx = N[k * 3], ny = N[k * 3 + 1], nz = N[k * 3 + 2], h = H[k];
      let lx = light.x - x, ly = light.y - y, lz = light.z - h;
      const far = Math.hypot(lx, ly, lz); lx /= far; ly /= far; lz /= far;
      const diff = Math.max(0, nx * lx + ny * ly + nz * lz), fall = 620 / (620 + far * far);
      const hl = Math.hypot(lx, ly, lz + 1), spec = Math.max(0, (nx * lx + ny * ly + nz * (lz + 1)) / hl);
      if (m === 1) {
        let lit = 1;
        for (let s = step, z; (z = h + (s * lz) / Math.hypot(lx, ly)) < HEIGHT + 0.3 && s < 6; s += step * 0.8) {
          const a = Math.floor((x + (lx / Math.hypot(lx, ly)) * s) * u + c), b = Math.floor((y + (ly / Math.hypot(lx, ly)) * s) * u + c);
          if (a < 0 || b < 0 || a >= n || b >= n) break;
          const o = b * n + a; if (mat[o] > 1 && H[o] > z) { lit = 0; break; }
        }
        const sheen = spec ** 22 * 0.34 + spec ** 12 * 0.09;
        put(k, i, j, A[k] > 0.35 ? Math.max(R[k] > lip ? 0.334 : 0.2, 0.2 + Math.max(0, diff * fall - 0.3) * 1.5) : sheen * lit, "w", GROUND);
        // the polish under the line gives the blood back
        const under = y + up - 6;
        if (u > 3 && under > Math.max(0.18, 0.99 / u) && under < 2.6 && x > -6 && x < 6.2 && A[k] < 0.2) { const v = (1 - under / 2.6) ** 1.6 * 0.3 * smooth(-6.4, -4, x) * (1 - smooth(5, 6.4, x)); if (v * 3 > BAYER[j & 7][i & 7]) px[k] = INK.r[0]; }
      } else if (m === 2) {
        const side = nx * lx + ny * ly, face = clamp(diff * fall * 1.42 + 0.05 + spec ** 30 * 0.25, 0.46);
        put(k, i, j, nz > 0.99 ? face : side > 0 ? face + 0.35 : clamp(face - 0.5, 0.12), "w", GROUND);
      } else {
        const v = A[k], w = x * 0.9 - time * 1.4;
        // slow folds in the liquid, as in a filled glass
        const fold = Math.sin(w + v * 1.7 + Math.sin(w * 0.7 + 1) * 1.2), flow = fold * 0.62 + Math.sin(w * 2.1 - v * 2.2 + 2) * 0.38;
        put(k, i, j, clamp(0.52 + diff * fall * 0.36 + flow * 0.17 - Math.max(0, v - 0.35) * 0.4 - smooth(5.45, 6, x) * 0.2, 0.36), "r", INK.r[0]);
        // one straight streak: its height depends on the light, never on the place along the line
        const g = Math.hypot(light.y - 5, light.z - 1.3), gy = (light.y - 5) / g, gz = (light.z - 1.3) / g;
        const gloss = Math.max(0, (ny * gy + nz * (gz + 1)) / Math.hypot(gy, gz + 1) / Math.hypot(ny, nz)) ** 110 * (0.62 + 0.38 * smooth(17, 7, Math.abs(light.x - x))) * (x < 5.5 ? 1 : 0);
        if (gloss > 0.5) px[k] = gloss > 0.8 ? INK.w[2] : INK.r[2];
      }
    }
    return px;
  }

  // the flat mark for 32 and 16: whole pixels, no light. first the insets of the corner rows
  const CORNER = { 16: [2, 1], 32: [5, 3, 2, 1, 1] };
  function flat(px, n) {
    const u = n / 16, ins = CORNER[n];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const e = Math.min(y, n - 1 - y), cut = ins[e] || 0;
      if (x < cut || x >= n - cut) continue;
      px[y * n + x] = GROUND;
      const X = (x + 0.5) / u - 8, Y = (y + 0.5) / u - 8, q = STROKES.findIndex((p) => inside(p, X, Y));
      if (q < 0) continue;
      const seam = q === 0 && Y > 4 && X < -4 ? X + Y : null;
      px[y * n + x] = q === 0 && Y > 4 && (seam === null || seam >= -1e-6) ? INK.r[1] : INK.w[2];
      if (n === 32 && seam !== null && Math.abs(seam) < 1e-6) px[y * n + x] = GROUND;
    }
  }
  // which picture each size gets: dots across, dots per unit of the mark. size / dots is always a whole number
  const SIZES = { 1024: [256, 10], 512: [128, 5], 256: [128, 5], 128: [128, 5], 64: [64, 3] };
  /** a finished PNG canvas at a true pixel size */
  function png(size) {
    const [n, u] = SIZES[size] || [size, 0], small = document.createElement("canvas"), big = document.createElement("canvas");
    small.width = small.height = n; big.width = big.height = size;
    const g = small.getContext("2d"), im = g.createImageData(n, n), px = new Uint32Array(im.data.buffer);
    u ? icon(px, n, u) : flat(px, n);
    g.putImageData(im, 0, 0);
    const b = big.getContext("2d"); b.imageSmoothingEnabled = false; b.drawImage(small, 0, 0, size, size);
    return big;
  }
  window.Brand = { icon, png, SIZES, LIGHT, STROKES, inside };
})();

/* ---- page ---- */
(() => {
  const { clamp, hash, calm, BAYER } = Ink, { small, mark, tray } = SHAPES, S = SPEECH;
  const $ = (id) => document.getElementById(id), root = document.documentElement;
  const step = (e, fast = 1) => { const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key]; if (!d) return null; e.preventDefault(); return d.map((v) => v * (e.shiftKey ? fast : 1)); };

  const markSvg = (size, extra = "") => `<svg viewBox="0 0 16 16" width="${size}" height="${size}" aria-hidden="true" ${extra}><path fill="var(--ink)" d="${mark[0]}"/><path fill="var(--red)" d="${mark[1]}"/></svg>`;
  const traySvg = (k, size) => `<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path fill-rule="evenodd" d="${tray[k + size]}"/></svg>`;

  /* mark: sound falls into three strokes, turns once, leaves as three lines. `far` is how much of the way is done */
  let far = 1, want = 1;
  const PATHS = Brand.STROKES.map((p) => { const [l, t] = p[0], base = p[4][1], end = p[3][0]; return { l: l + 6, t: t + 6, base: base + 6, end: end + 6, len: base - t + end - l - 2 }; });
  const markPic = Ink.screen($("c-mark"), {
    height: (w) => (w < 560 ? 350 : 470),
    draw(p, t, dt) {
      far = dt && !calm.matches ? far + (want - far) * 0.3 : want;
      const u = p.w < 280 ? 8 : 12, X = 14, Y = p.h - 12 * u - 14, now = calm.matches ? 60 : t / 28;
      p.dust(p.w < 280 ? 16 : 44, 5);
      PATHS.forEach((s, q) => {
        const done = far * (s.len + 2.2);
        // sound above the stroke: real levels of the clip, falling
        for (let y = 0; y < Y + s.t * u - 3; y++) {
          const near = y / (Y + s.t * u), beat = Math.floor(now - y * 0.7 + q * 37 + 9600), v = S.env[beat % S.env.length], wide = u * (0.12 + v * (1.1 + (1 - near) * 0.35)) * (0.62 + hash((beat % 997) + y % 2) * 0.55);
          for (let x = -u; x < 3 * u; x++) { const c = Math.abs(x + 0.5 - u); if (c < wide) p.put(X + s.l * u + x, y, near ** 0.8 * (0.2 + v * 0.75) * (1 - (c / wide) * 0.55)); }
        }
        // what leaves: the same stroke as a line of text
        const red = q === 0, y0 = (s.base - 2) * u;
        for (let x = s.end * u + 3; X + x < p.w; x++) for (let y = 0; y < 2 * u; y++) {
          const fade = 1 - (x - s.end * u) / (p.w - X - s.end * u);
          if (red) { if (far > 0.98) p.put(X + x, Y + y0 + y, 0.32 * fade ** 1.4, "r"); }
          else if (far > 0.98) p.put(X + x, Y + y0 + y, 0.2 * fade ** 1.8);
        }
        for (let y = s.t * u; y < s.base * u; y++) for (let x = s.l * u; x < s.end * u; x++) {
          const a = x / u - s.l, b = s.base - y / u; // from the outer corner
          if (a >= 2 && b >= 2) continue;
          const lies = a + 0.5 / u > b, at = lies ? s.base - s.t - 2 + a : y / u - s.t, ragged = (hash(x * 13 + y * 7 + q) - 0.5) * 2.2 * (lies ? 0.4 : 1);
          const seam = red && Math.abs(a - b + 1 / u) < 0.8 / u && far > 0.98;
          if (seam) continue;
          if (at + ragged < done) p.dotAt(X + x, Y + y, red && lies ? 2 : 3, red && lies ? "r" : "w");
          else p.put(X + x, Y + y, 0.1);
        }
      });
      // the grid it stands on: 12 by 12
      for (let i = 0; i <= 12; i++) { p.dotAt(X + i * u, Y + 12 * u + 6, i % 12 ? 1 : 3); p.dotAt(X - 7, Y + i * u, i % 12 ? 1 : 3); }
    },
  });
  const setFar = (v) => { want = clamp(v); $("c-mark").setAttribute("aria-valuenow", Math.round(want * 100)); if (calm.matches) markPic.redraw(); };
  $("c-mark").addEventListener("pointermove", (e) => { const b = e.currentTarget.getBoundingClientRect(); setFar(((e.clientX - b.left) / b.width - 0.02) / 0.5); });
  $("c-mark").addEventListener("pointerleave", () => setFar(1));
  $("c-mark").addEventListener("keydown", (e) => { const d = step(e, 4); if (d) setFar(want + (d[0] - d[1]) * 0.05); });
  $("sizes").innerHTML = [128, 64, 48, 32, 16].map((n) => `<figure>${markSvg(n, `style="margin-left:-${n / 8}px"`)}<figcaption>${n}</figcaption></figure>`).join("");

  /* icon: the light follows the pointer */
  const ic = $("c-icon"), ig = ic.getContext("2d"), light = { ...Brand.LIGHT }, goal = { ...Brand.LIGHT };
  let n = 0, u = 10, im, px, seen = false, last = 0, time = 0;
  const say = () => { $("where").textContent = `${goal.x < -2.5 ? "left" : goal.x > 2.5 ? "right" : "middle"}, ${goal.y < -2.5 ? "above" : goal.y > 2.5 ? "below" : "level"}`; };
  const paint = () => {
    if (!px) return;
    Brand.icon(px, n, u, { light, time });
    // the lamp itself: a small cross of dots
    const cx = Math.round(clamp(n / 2 + light.x * u, 5, n - 6)), cy = Math.round(clamp(n / 2 + light.y * u, 5, n - 6)), hex = parseInt(Ink.css("--w3").slice(1), 16), ink = (255 << 24) | ((hex & 255) << 16) | (hex & 65280) | (hex >> 16);
    for (const [a, b] of [[0, 0], [2, 0], [-2, 0], [0, 2], [0, -2], [4, 0], [-4, 0], [0, 4], [0, -4]]) px[(cy + b) * n + cx + a] = ink;
    ig.putImageData(im, 0, 0);
  };
  const fit = () => {
    const room = ic.parentElement.clientWidth; if (!room) return;
    const next = room >= 512 ? 10 : 6; if (n && next === u) return;
    u = next; n = u === 10 ? 256 : 154; ic.width = ic.height = n; ic.style.width = ic.style.height = n * 2 + "px";
    im = ig.createImageData(n, n); px = new Uint32Array(im.data.buffer); paint();
  };
  const run = (t) => {
    if (!seen || calm.matches) return;
    requestAnimationFrame(run);
    if (t - last < 38) return;
    time += Math.min(0.1, (t - last) / 1000); last = t;
    light.x += (goal.x - light.x) * 0.22; light.y += (goal.y - light.y) * 0.22; paint();
  };
  const shine = (x, y) => { goal.x = clamp(x, -12, 12); goal.y = clamp(y, -12, 12); say(); if (calm.matches) { Object.assign(light, goal); paint(); } };
  new ResizeObserver(fit).observe(ic.parentElement);
  new IntersectionObserver((e) => { const was = seen; seen = e.at(-1).isIntersecting; if (seen && !was) requestAnimationFrame(run); }).observe(ic);
  calm.addEventListener("change", () => { Object.assign(light, goal); time = 0; paint(); if (seen) requestAnimationFrame(run); });
  new MutationObserver(paint).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  ic.addEventListener("pointermove", (e) => { const b = ic.getBoundingClientRect(); shine(((e.clientX - b.left) / b.width - 0.5) * (n / u), ((e.clientY - b.top) / b.height - 0.5) * (n / u)); });
  ic.addEventListener("pointerleave", () => shine(Brand.LIGHT.x, Brand.LIGHT.y));
  ic.addEventListener("keydown", (e) => { const d = step(e, 3); if (d) shine(goal.x + d[0] * 1.5, goal.y + d[1] * 1.5); if (e.key === "Home") { e.preventDefault(); shine(Brand.LIGHT.x, Brand.LIGHT.y); } });
  say();

  /* wordmark: the pointer decides how far the voice gets before it goes quiet */
  const stage = $("stage"), name = Word(stage, { tail: 60000 }), ENDS = SHAPES.word.ends, FULL = SHAPES.word.loud;
  let loud = FULL, reach = FULL, began = 0, heard = false;
  const sayLoud = () => {
    stage.setAttribute("aria-valuenow", loud);
    stage.setAttribute("aria-valuetext", loud ? `sound reaches ${loud} of 9 letters` : "still");
    $("high").textContent = loud ? `${loud} of 9 letters` : "still";
    $("cut").textContent = loud === FULL ? "this is the logo: the voice dies inside blood, and hush never moves." : loud < FULL ? "quieter than the logo. a still word is right for print and for small sizes." : "too loud: hush must not move. let go and it settles.";
  };
  const setLoud = (v) => { loud = clamp(v, 0, 9); sayLoud(); if (calm.matches) { reach = loud; speak(0); } };
  const speak = (t) => name.shake((i, k) => { const at = calm.matches ? SHAPES.word.still + k + i * 4 : Math.floor((t - began) / 1000 / (S.hopMs / 1000) - i * 3.5 - k * 0.55); return at < 0 && !calm.matches ? 0 : S.env[((at % S.env.length) + S.env.length) % S.env.length]; }, reach);
  let beat = 0;
  const talk = (t) => {
    if (!heard || calm.matches) return;
    requestAnimationFrame(talk);
    if (t - beat < 38) return;
    beat = t; began ||= t; reach += (loud - reach) * 0.3; if (Math.abs(loud - reach) < 0.02) reach = loud; speak(t);
  };
  new IntersectionObserver((e) => { const was = heard; heard = e.at(-1).isIntersecting; if (heard && !was) requestAnimationFrame(talk); }).observe(stage);
  calm.addEventListener("change", () => { speak(0); if (heard) requestAnimationFrame(talk); });
  stage.addEventListener("pointermove", (e) => { const b = stage.getBoundingClientRect(), x = ((e.clientX - b.left) / b.width) * SHAPES.word.w; setLoud(ENDS.filter((v) => v < x).length + (x > 200 && x < ENDS[8] ? 1 : 0)); });
  stage.addEventListener("pointerleave", () => setLoud(FULL));
  stage.addEventListener("keydown", (e) => { const d = step(e); if (d) setLoud(loud + d[0] - d[1]); if (e.key === "Home" || e.key === "End") { e.preventDefault(); setLoud(e.key === "Home" ? 0 : 9); } if (e.key === "Escape") setLoud(FULL); });
  sayLoud(); if (calm.matches) speak(0);
  $("words").innerHTML = `<figure><img src="brand/wordmark-dark.svg" class="on-dark" height="72" alt=""><img src="brand/wordmark-paper.svg" class="on-paper" height="72" alt=""><figcaption>72 and up, with the voice</figcaption></figure>` + [40, 28, 20].map((h) => `<figure>${Word.small(h)}<figcaption>${h}${h === 40 ? ", plain" : ""}</figcaption></figure>`).join("");

  /* tray: every pixel of the 16 and the 32 px drawing, enlarged */
  let on = false, turn = 1;
  const solid = (k, size) => { const c = document.createElement("canvas"); c.width = c.height = size; const g = c.getContext("2d", { willReadFrequently: true }); g.fill(new Path2D(tray[k + size]), "evenodd"); const d = g.getImageData(0, 0, size, size).data; return (x, y) => d[(y * size + x) * 4 + 3] > 127; };
  const BITS = Object.fromEntries(["idle16", "recording16", "idle32", "recording32"].map((k) => [k, solid(k.slice(0, -2), +k.slice(-2))]));
  const trayPic = Ink.screen($("c-tray"), {
    height: (w) => (w < 700 ? 700 : 340),
    draw(p, t, dt) {
      turn = calm.matches ? 1 : Math.min(1, turn + dt / 320);
      const one = (x0, y0, size, cell) => {
        const now = BITS[(on ? "recording" : "idle") + size], was = BITS[(on ? "idle" : "recording") + size];
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          const full = turn >= BAYER[y & 7][x & 7] ? now(x, y) : was(x, y), X = x0 + x * cell, Y = y0 + y * cell;
          if (full) { for (let j = 0; j < cell - 1; j++) for (let i = 0; i < cell - 1; i++) p.dotAt(X + i, Y + j, 3); }
          else p.dotAt(X + (cell >> 1) - 1, Y + (cell >> 1) - 1, 1);
        }
      };
      if (p.w < 350) { const x = (p.w - 160) >> 1; one(x, 4, 16, 10); one(x, 182, 32, 5); }
      else { one(0, 4, 16, 10); one(200, 4, 32, 5); }
    },
  });
  const press = () => {
    on = !on; turn = 0;
    $("c-tray").setAttribute("aria-pressed", on); $("state").textContent = on ? "recording" : "idle"; $("toggle").textContent = on ? "stop" : "start";
    $("means").textContent = on ? "the mark is cut out of a solid tile, so it is seen without colour." : "three open strokes on the bare bar.";
    trayPic.redraw();
  };
  const bars = () => { for (const b of document.querySelectorAll(".bar")) b.innerHTML = [["idle", 16], ["recording", 16], ["idle", 32], ["recording", 32]].map(([k, s]) => traySvg(k, s)).join(""); };
  bars();
  $("c-tray").onclick = $("toggle").onclick = press;
  $("c-tray").onkeydown = (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); press(); } };

  /* rules: clear space as a picture, then true sizes, then four mistakes */
  Ink.screen($("c-clear"), {
    live: false, height: (w) => (w < 700 ? 362 : 250),
    draw(p) {
      const field = (x0, y0, w, h, m, open) => { for (let y = -m; y < h + m; y++) for (let x = -m; x0 + x < (open ? p.w : x0 + w + m); x++) if (x < 0 || y < 0 || x >= w || y >= h) p.put(x0 + x, y0 + y, 0.09); for (const [a, b] of [[0, 0], [w, 0], [0, h], [w, h]]) { if (open && a) continue; for (let i = -3; i <= 3; i++) { p.dotAt(x0 + a + i, y0 + b, 2); p.dotAt(x0 + a, y0 + b + i, 2); } } };
      const narrow = p.w < 350, mu = narrow ? 5 : 6, m = 3 * mu, M = 12 * mu, y0 = narrow ? m : (p.h - M) >> 1;
      field(m, y0, M, M, m);
      for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) { const X = (x + 0.5) / mu - 6, Y = (y + 0.5) / mu - 6, q = Brand.STROKES.findIndex((s) => Brand.inside(s, X, Y)); if (q >= 0) { const r = q === 0 && Y > 4 && X + Y > 0; p.dotAt(m + x, y0 + y, r ? 2 : 3, r ? "r" : "w"); } }
      const x1 = narrow ? 10 : M + 2 * m + 50, W = Math.min(narrow ? p.w - 20 : 300, p.w - x1 - 24), k = W / small.w, H = Math.round(small.h * k), c = Math.round(H / 4), y1 = narrow ? M + 2 * m + 24 + c : (p.h - H) >> 1, g = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      field(x1, y1, Math.round(W), H, c, true);
      g.canvas.width = Math.ceil(W); g.canvas.height = H; g.scale(k, k); g.fill(new Path2D(small.d)); g.fillStyle = "#f00"; g.fill(new Path2D(small.line.replace("{end}", 1e5)));
      const d = g.getImageData(0, 0, g.canvas.width, H).data;
      for (let y = 0; y < H; y++) for (let x = 0; x < g.canvas.width; x++) { const o = (y * g.canvas.width + x) * 4; if (d[o + 3] > 120) { const r = d[o] > 120; p.dotAt(x1 + x, y1 + y, r ? 2 : 3, r ? "r" : "w"); } }
      const line = +small.line.match(/L\d+ (\d+)/)[1];
      for (let y = Math.round(line * k); y < H; y++) for (let x = g.canvas.width; x1 + x < p.w; x++) p.dotAt(x1 + x, y1 + y, 2, "r");
    },
  });
  $("least").innerHTML = [[markSvg(16), "mark, 16 px"], [traySvg("idle", 16), "tray, 16 px"], [Word.small(20), "word, 20 px high"], ['<img src="brand/icon-64.png" width="64" height="64" alt="">', "icon in relief, 64 px"], ['<img src="brand/icon-32.png" width="32" height="32" alt="">', "icon, flat, below that"]].map(([a, b]) => `<figure>${a}<figcaption>${b}</figcaption></figure>`).join("");
  $("nots").innerHTML = [
    [`<svg viewBox="0 0 16 16" width="104" height="104"><path fill="var(--ink)" d="M2 2h2v9H2z${mark[0].slice(mark[0].indexOf("M5"))}"/><path fill="none" stroke="var(--red)" stroke-width="2" d="M2 13.500c2 1.200 4 1.200 6 0s4-1.200 6 0"/></svg>`, "do not bend the line. it is straight, always."],
    [`<svg viewBox="0 0 16 16" width="104" height="104"><path fill="var(--red)" d="${mark[0]}${mark[1]}"/></svg>`, "do not pour red over the rest. one stroke is enough."],
    ['<span id="loudword"></span>', "do not let hush shake. the voice ends at the d."],
    ['<img src="brand/icon-1024.png" width="34" height="34" alt="" style="image-rendering:auto">', "do not shrink the relief. use the file made for that size."],
  ].map(([a, b]) => `<figure><div>${a}</div><figcaption>${b}</figcaption></figure>`).join("");

  Word($("loudword"), { height: 40 }).shake((i, k) => S.env[SHAPES.word.still + k + i * 4], 30);

  /* tabs and actions */
  const SAVE = { mark: [["mark-dark.svg", "white svg"], ["mark-paper.svg", "black svg"]], icon: [["icon-1024.png", "png 1024"], ["icon-128.png", "128"]], wordmark: [["wordmark-dark.svg", "white svg"], ["wordmark-paper.svg", "black svg"]], tray: [["tray-idle-16.svg", "idle svg"], ["tray-recording-16.svg", "recording svg"]], rules: [] };
  const CAP = {
    mark: ["three strokes of sound turn once and become three lines of text.", "point along it, or press the arrow keys."],
    icon: ["the same mark, cut in relief on obsidian. the red line is wet.", "move the light, or press the arrow keys."],
    wordmark: ["a voice goes quiet inside the word, turns the corner and leaves as a line.", "point at the letter where it should stop."],
    tray: ["one ink, every pixel shown: the drawing for 16 px, then the one for 32.", "press the picture to record."],
    rules: ["how much air it needs, how small it goes, and what to leave alone.", "hold yours next to these."],
  };
  Ink.tabs($("tabs"), Object.keys(CAP), (v) => {
    for (const s of document.querySelectorAll("[data-tab]")) s.hidden = s.dataset.tab !== v;
    $("grey").textContent = CAP[v][0]; $("white").textContent = CAP[v][1];
    $("save").innerHTML = SAVE[v].map(([f, l]) => `<a class="act" download href="brand/${f}">${l}</a>`).join("");
    $("toggle").hidden = v !== "tray";
  });
  const themed = () => { $("theme").textContent = root.dataset.theme === "paper" ? "on black" : "on paper"; };
  $("theme").onclick = () => { root.dataset.theme = root.dataset.theme === "paper" ? "dark" : "paper"; };
  new MutationObserver(themed).observe(root, { attributes: true, attributeFilter: ["data-theme"] }); themed();
})();
