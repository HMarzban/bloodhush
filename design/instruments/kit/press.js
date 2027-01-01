/* Press: the take of the film, drawn. A key on a cable, and a press with a sheet of paper. While the key is held, the words are set in
   the window of its head; when the key is let go, the head falls and the text stands on the paper in one piece.
   Nothing here is made up: the guesses and the loudness are read off the film, picture by picture, and the head lands when the text did.
   Who lets go early gets what the app writes for the sentence cut at that moment: it was asked, every tenth of a second (HEARD).
   One dot is one pixel. Press(host, take) -> { show(t, run), heard(t), near(yes), said }. t in seconds. run: { up, text, said } of this time. Classic script, needs ink.js, key.js and place.js (Place.draw). */
window.Press = (host, take, fixed, placed) => { // fixed: sizes of your own instead of plan(), for a still picture (tools/preview.html)
  const { clamp, lerp, hash, ease } = Ink, { RIM, INK, rbox, lit, plate, screw, grain, tone } = Place.draw, { abs, min, max, round, floor, sin, sqrt } = Math;
  // seconds: what the pill showed, and from when on
  const SET = [[3.1, "The harbor was quiet in the"], [3.267, "The harbor was quiet in the morning."], [3.9, "The harbor was quiet in the morning, we met…"], [4.2, "The harbor was quiet in the morning, we mended the knee.…"],
    [4.567, "The harbor was quiet in the morning, we mended the nets and…"], [4.9, "The harbor was quiet in the morning, we mended the nets and talk.…"], [5.233, "The harbor was quiet in the morning, we mended the nets and talked about…"], [5.5, "The harbor was quiet in the morning, we mended the nets and talked about the …"]], GONE = 1.27; // so long after the key is up
  const LOUD = "0002333332332222333335444333100033444444443334422433333212333333333333332210000134444443323333343344442333333321000000000"; // the bars of the pill, every 1/15 second from 1.433 on, 0 to 4
  const TITLE = "Harbor notes", TEXT = "The harbor was quiet in the morning, we mended the nets and talked about the weather, and nobody was in a hurry.";
  // the same voice, cut after so many seconds: how many words of TEXT are right, and what stands after them. bloodhush --transcribe, 2027-01-01
  const VOICE = 1.75, HEARD = [[0.6, 3, " good"], [0.7, 3, " cool"], [0.8, 4], [1.1, 4, " and"], [1.2, 6], [1.3, 7], [2.1, 8, " met"], [2.2, 8, " meant"], [2.3, 8, " mend"], [2.4, 10], [2.5, 10, " net"], [2.7, 11], [2.8, 12], [3, 12, " talk"], [3.1, 13], [3.2, 13, " to"], [3.3, 14], [3.5, 15], [3.6, 15, " way"], [3.7, 16], [4.2, 17], [4.3, 17, " no"], [4.5, 18], [4.7, 19], [4.9, 20], [5, 21], [5.1, 21, " hurt"], [5.3, 22]];
  const heard = (t) => { if (t - VOICE >= 5.7) return TEXT; const h = HEARD.findLast(([s]) => t - VOICE >= s); return h ? TEXT.split(" ").slice(0, h[1]).join(" ").replace(/[.,]$/, h[2] ? "$&" : "") + (h[2] ?? "") + "..." : ""; };
  if (!document.getElementById("pr-style")) { const s = document.createElement("style"); s.id = "pr-style"; s.textContent = `
.pr{position:relative;overflow:hidden}.pr canvas{width:100%;height:100%}.pr p{position:absolute;margin:0;left:var(--x);width:var(--w);font-size:var(--f);line-height:var(--l)}
.pr-paper{color:#141210}.pr-paper i,.pr-set i{font-style:normal}.pr-caret{display:inline-block;width:2px;height:1.15em;vertical-align:-.22em;margin-inline-start:1px;background:var(--red)}.pr-caret.off{visibility:hidden}
.pr-paper .wet{color:#c81a34}.pr-set{color:var(--white)}.pr-set .new{color:var(--kick)}.pr-set .rest{color:var(--dark)}`; document.head.append(s); }
  host.classList.add("pr"); host.innerHTML = `<canvas aria-hidden="true"></canvas><p class="pr-paper" aria-hidden="true"></p><p class="pr-paper" aria-hidden="true"></p><p class="pr-set" aria-hidden="true"></p>`;
  const canvas = host.firstElementChild, g = canvas.getContext("2d"), [title, body, set] = host.querySelectorAll("p");
  let told = "", W = 0, H = 0, L, img, still, head, key, inks, at = take.end, close = 0, run = { ...take, said: TEXT };

  /* ---- the sizes. wide: the key stands beside the press. narrow: in front of it, below ---- */
  const plan = () => {
    const wide = W > 640, f = wide ? 17 : 14, l = wide ? 30 : 23, x0 = wide ? 252 : 0, x1 = W, post = wide ? 22 : 13, rim = wide ? 22 : 11, pad = rim + (wide ? 12 : 7);
    const hx = x0 + post * 2 + 4, hw = x1 - x0 - post * 4 - 8;
    for (const [k, v] of [["--x", hx + pad + "px"], ["--w", hw - pad * 2 + "px"], ["--f", f + "px"], ["--l", l + "px"]]) host.style.setProperty(k, v);
    const high = (text) => { set.textContent = text; told = ""; return max(1, round(set.offsetHeight / l)); }, rows = high(SET.at(-1)[1]), lines = high(TEXT); // as many lines as the words need here
    const hh = 40 + rows * l + (wide ? 32 : 26), top = 36, rest = top + 22, sheet = rest + hh - 26;
    const ty = rest + hh + (wide ? 18 : 9), by = ty + l * (wide ? 1.6 : 1.5), foot = round(by + lines * l + (wide ? 26 : 15)), fall = round(by + lines * l / 2 - hh / 2 - rest);
    return { wide, rim, f, l, x0, x1, post, hx, hw, hh, top, rest, sheet, pad, ty, by, foot, fall, S: wide ? 68 : 38, kx: wide ? 98 : 62, ky: wide ? foot - 6 : foot + 100, h: wide ? foot + 48 : foot + 126 };
  };

  /* ---- what never moves ---- */
  const wood = (x, y) => 0.36 + 0.05 * sin(y * 0.6 + 3 * sin(x * 0.02 + floor(y / 30) * 2)) - (x + y) * 0.0002;
  const thread = (u, y, r) => { if (abs(u) > r) return; if (abs(u) > r - 1) return RIM; const k = (((y + u * 0.55) % 7) + 7) % 7; return k < 2.2 ? INK : clamp(0.12 + 0.95 * lit(u / r, 0) - (k > 5.6 ? 0.25 : 0)); };
  const frame = (x, y) => {
    const { x0, x1, post, top, foot, sheet, hx, hw } = L, mid = (x0 + x1) / 2, half = (x1 - x0) / 2, a = x0 + post, b = x1 - post, u = abs(x - a) < abs(x - b) ? x - a : x - b, r = post * 0.42;
    // the beam on top, held by a nut on each post
    if (y < top + 2) {
      const nut = rbox(u, y - 7, r + 5, 7, 2); if (nut < 0) return nut > -1.1 ? RIM : nut > -2 ? INK : abs(abs(u) - (r + 5) * 0.42) < 0.7 ? INK : 0.1 + 0.85 * lit(clamp(u / (r + 5), -1, 1) * 0.8, -0.2);
      const e = plate(x - mid, y - 25, half - 1, 11, 3, 5); if (e === undefined) return; if (e >= 0) return e; const n = round((x - mid) / 26) * 26; return abs(n) < half - 60 && Math.hypot(x - mid - n, y - 25) < 2.6 ? INK : 0.5 - (y - 25) * 0.02;
    }
    // the bed it stands on, with a scale along its edge
    if (y >= foot) {
      const e = rbox(x - mid, y - foot - 15, half - 1, 15, 3); if (e < 0) { if (e > -1.1) return RIM; if (e > -2.1) return INK; const v = y - foot; if (v < 9) return 0.85 - v * 0.03; if (v < 10) return INK; const k = (((x - mid) % 12) + 12) % 12 < 1; return k && v < (round((x - mid) / 12) % 5 ? 15 : 19) ? RIM : 0.24 - v * 0.004; }
      const f = rbox(abs(x - mid) - half + 40, y - foot - 34, 24, 6, 2); return f > 0 ? undefined : f > -1.1 ? RIM : 0.3 - (y - foot - 34) * 0.03;
    }
    // the posts are screws
    const t = thread(u, y, r); if (t !== undefined) return t;
    // the sheet, in front of a board
    const sx = x - hx - hw / 2, sy = (y - (sheet + foot) / 2), bw = hw / 2 - 2, bh = (foot - sheet) / 2;
    const s = rbox(sx, sy + 4, bw - 9, bh + 2, 1); if (s < 0) return s > -1 ? RIM : 1;
    const q = rbox(sx, sy, bw, bh + 6, 2); if (q < 0) return q > -1.1 ? RIM : q > -2 ? INK : rbox(sx - 4, sy, bw - 9, bh + 2, 1) < 0 ? 0.07 : wood(x, y);
  };
  /* ---- the head, drawn once and then moved ---- */
  const block = (x, y) => {
    const { wide, rim, hw, hh, post } = L, r = post * 0.42, a = -post - 4, b = hw + post + 4, u = abs(x - a) < abs(x - b) ? x - a : x - b, cy = y - hh * 0.42;
    // the collars that run on the posts
    const c = rbox(u, cy, r + 6, 24, 3); if (c < 0) { if (c > -1.1) return RIM; if (c > -2.1) return INK; return abs(abs(cy) - 15) < 0.8 ? INK : 0.08 + 0.95 * lit(clamp(u / (r + 7), -1, 1), 0); }
    if (abs(cy) < 9 && ((x < 1 && x > a) || (x > hw - 1 && x < b))) return abs(cy) > 7.9 ? RIM : 0.4 - cy * 0.03;
    // below: a row of type, face down, wet
    if (y > hh - 13) { const e = rbox(x - hw / 2, y - hh + 7, hw / 2 - 10, 7, 1); if (e > 0) return; const k = ((x % 9) + 9) % 9, long = hh - 1 - floor(hash(floor(x / 9) * 3.7) * 3); return y > long || k < 1.4 ? undefined : y > long - 3 ? -3 : k < 2.4 ? RIM : 0.5 - k * 0.04; }
    const e = plate(x - hw / 2, y - (hh - 13) / 2, hw / 2, (hh - 13) / 2, 5, 7); if (e === undefined) return; if (e >= 0) return e;
    if (wide) for (const [qx, qy, t] of [[13, 13, 0.6], [hw - 13, 13, 2], [13, hh - 26, 1.2], [hw - 13, hh - 26, 2.6]]) { const s = screw(x - qx, y - qy, t, 4.2); if (s !== undefined) return s; }
    const w = rbox(x - hw / 2, y - (hh - 13) / 2, hw / 2 - rim, (hh - 13) / 2 - 10, 3); return w < -1.6 ? -2 : w < 0 ? RIM : w < 1.2 ? INK : 0.42 - (x / hw) * 0.12 - y * 0.0012 + grain(x, y) * 0.6;
  };

  const ready = () => {
    inks = tone(); const bake = (f, w, h, ox = 0) => { const out = new Uint32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x + 0.5 + ox, y + 0.5); out[y * w + x] = v === undefined ? 0 : v === -2 ? inks.ground : v === -3 ? inks.red(floor(x), floor(y), 0.8) : v === RIM ? inks.rim : v === INK ? inks.mark : inks.at(floor(x), floor(y), v); } return { out, w, h, ox }; };
    still = bake(frame, W, H); const o = -L.post * 2 - 4; head = bake(block, L.hw - o * 2, L.hh, o);
    if (key?.S !== L.S) key = { S: L.S, cap: Keycap.bake(L.S, Keycap.capShape, -0.52, 1.4, 1.02), bed: Keycap.bake(L.S, Keycap.bedShape, -0.8, 1.2, Keycap.PLATE + 0.02) }; key.cx = L.kx; key.cy = L.ky;
  };
  const size = () => {
    W = round(host.clientWidth); if (!W) return; L = fixed ?? plan(); H = L.h; host.style.height = H + "px"; canvas.width = W; canvas.height = H; img = g.createImageData(W, H);
    title.style.top = L.ty + "px"; body.style.top = L.by + "px"; ready(); show(at);
    placed?.({ x: round(L.kx - L.S * 1.3), y: round(L.ky - L.S * 1.75), w: round(L.S * 2.6), h: round(L.S * 2.5) });
  };

  /* ---- one moment ---- */
  // how far the head is down: it falls between the key and the text, rests a blink, and goes up again
  const down = (t) => t < run.up || !run.said ? 0 : t < run.text ? ((t - run.up) / (run.text - run.up)) ** 2 : t < run.text + 0.16 ? 1 : 1 - (1 - (1 - clamp((t - run.text - 0.16) / 0.5)) ** 3);
  const loud = (t) => t < 1.433 || t > run.up ? 0 : (LOUD[floor((t - 1.433) * 15)] ?? 0) / 4;
  const words = (s) => s.replace("…", "").trim().split(/\s+/), bare = (w) => w.toLowerCase().replace(/[.,]/g, "");
  const show = (t, now_ = run) => {
    at = t; run = now_; if (!W) return; const px = new Uint32Array(img.data.buffer), held = t >= take.down && t < run.up, k = down(t), hy = round(L.rest + L.fall * k), hit = run.said && !Ink.calm.matches && t >= run.text && t < run.text + 0.1 ? 1 : 0;
    px.set(still.out);
    const dot = (x, y, c) => { x = round(x); y = round(y); if (x >= 0 && y >= 0 && x < W && y < H && c) px[y * W + x] = c; }, red = (x, y, l) => dot(x, y, inks.red(round(x), round(y), l));
    // the shaft the head hangs on
    const mid = round(L.hx + L.hw / 2); for (let y = L.top; y < hy + 4; y++) for (let x = -8; x <= 8; x++) { const v = abs(x) > 7 ? inks.rim : inks.at(mid + x, y, 0.1 + 0.9 * lit(x / 8, 0)); px[y * W + mid + x] = v || inks.ground; }
    // the head's shadow on the paper, and the head
    if (k < 1) for (let y = 0; y < 12; y++) for (let x = 12; x < L.hw - 12; x++) { const yy = hy + L.hh + y; if (yy < L.foot && Ink.BAYER[yy & 7][(L.hx + x) & 7] > 0.35 + y / 16) px[yy * W + L.hx + x] = inks.shade; }
    for (let y = 0; y < head.h; y++) { const yy = y + hy; if (yy >= H) break; for (let x = 0; x < head.w; x++) { const v = head.out[y * head.w + x], xx = L.hx + x + head.ox; if (v && xx >= 0 && xx < W) px[yy * W + xx] = v; } }
    // the window: a lamp, and how loud it was in the last moments
    const lx = L.hx + L.pad + 4, ly = hy + (L.wave?.y ?? 27), lamp = held ? 0.75 + 0.25 * sin(t * 9) : 0; for (let y = -5; y <= 5; y++) for (let x = -5; x <= 5; x++) { const d = Math.hypot(x, y); if (d < 5.2) d > 4 && !held ? dot(lx + x, ly + y, inks.at(x + 5, y, 0.5)) : held && red(lx + x, ly + y, lamp); }
    const bars = min(L.wave?.bars ?? 90, floor((L.hw - L.pad * 2 - 20) / 6)); for (let i = 0; i < bars; i++) { const l = held ? loud(t - i / 15) : 0, h = l ? 1 + round(l * 9) : 0; for (let y = -h; y <= h; y++) for (let x = 0; x < 3; x++) if (held) red(lx + 14 + i * 6 + x, ly + y, l ? 1 - i / bars * 0.55 : 0.4); else if (!h && x < 2) dot(lx + 14 + i * 6 + x, ly + y, inks.at(0, 0, 0.3)); }
    // the key, and the cable from it to the head
    const rest = Keycap.REST - close * 0.06, off = t - run.up, lift = t < take.down ? rest : t < run.up ? lerp(rest, Keycap.DOWN, ease((t - take.down) / 0.07)) : lerp(Keycap.DOWN, rest, ease(off / 0.1)) + 0.07 * sin(max(0, off - 0.05) * 40) * Math.exp(-off * 11); // it springs back a little too far
    const p0 = L.wide ? [L.kx + L.S * 1.25, L.ky + 4] : [L.kx + L.S * 1.25, L.ky + 2], p3 = L.wide ? [L.x0 + 1, L.foot + 14] : [L.x1 - 70, L.foot + 29], p1 = L.wide ? [p0[0] + 34, p0[1] + 34] : [p0[0] + 90, p0[1] + 44], p2 = L.wide ? [p3[0] - 36, p3[1]] : [p3[0], p3[1] + 60];
    if (L.wire) [p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]] = L.wire;
    for (let i = 0; i <= 400; i++) { const a = i / 400, b = 1 - a, x = b ** 3 * p0[0] + 3 * b * b * a * p1[0] + 3 * b * a * a * p2[0] + a ** 3 * p3[0], y = b ** 3 * p0[1] + 3 * b * b * a * p1[1] + 3 * b * a * a * p2[1] + a ** 3 * p3[1]; for (let d = 0; d < 4; d++) red(x + (d & 1), y + (d >> 1), held ? 1 : 0.5); }
    // every push and every letting go runs along the cable as a bead
    for (const [t0, long] of [[take.down, 0.2], [run.up, run.text - run.up]]) { const a = (t - t0) / long; if (!(a >= 0 && a < 1)) continue; const b = 1 - a, x = b ** 3 * p0[0] + 3 * b * b * a * p1[0] + 3 * b * a * a * p2[0] + a ** 3 * p3[0], y = b ** 3 * p0[1] + 3 * b * b * a * p1[1] + 3 * b * a * a * p2[1] + a ** 3 * p3[1]; for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) if (u * u + v * v < 17) dot(x + u, y + v, u * u + v * v < 6 ? inks.rim : inks.red(round(x + u), round(y + v), 1)); }
    Keycap.draw({ paper: inks.paper, cut: (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) px[y * W + x] = 0; }, lit: (x, y, v) => dot(x, y, inks.at(x, y, v * 0.92)), dotAt: (x, y) => dot(x, y, inks.rim), cap: held && ((x, y, v) => red(x, y, 0.1 + v)) }, key, lift);
    // the blow: grains leave the lower edge to both sides
    const since = t - run.text; if (run.said && since >= 0 && since < 0.45) for (let i = 0; i < 90; i++) { const side = i & 1 ? 1 : -1, v = 40 + hash(i * 3) * 150, x = L.hx + (side > 0 ? L.hw : 0) + side * v * since * 1.4, y = hy + L.hh - 6 - hash(i * 7) * 60 * since * 2 + 190 * since * since; if (hash(i * 5) > since * 2) red(x, y, 1); }
    g.putImageData(img, 0, 0);

    // the head hides what is written behind it
    for (const [p, top] of [[title, L.ty], [body, L.by]]) { const end = hy + L.hh; p.style.clipPath = end <= top ? "none" : hy <= top ? `inset(${end - top}px 0 0)` : `inset(0 0 calc(100% - ${hy - top}px))`; }
    // the words
    const none = !run.said && t >= run.text, n = SET.findLastIndex(([from]) => min(t, run.up) >= from), on = (n >= 0 || none) && t < run.up + GONE, wrote = !!run.said && t >= run.text, wet = wrote && t < run.text + 1.1, blink = wrote || !held ? floor(t / 0.53) % 2 : 0;
    const now = [run.said, none, n, on, on && !none && t - SET[n][0] < 0.45, wrote, wet, blink].join(); set.style.top = hy + 41 + "px"; host.style.translate = hit ? "0 2px" : "none"; if (now === told) return; told = now;
    const tag = (cls, text) => { const i = document.createElement("i"); if (cls) i.className = cls; i.textContent = text; return i; };
    if (on && none) set.replaceChildren(tag("rest", "no words were heard")); else if (on) { const is = words(SET[n][1]), was = n ? words(SET[n - 1][1]) : [], young = t - SET[n][0] < 0.45; set.replaceChildren(...is.flatMap((w, i) => [tag(young && n && was[i] !== undefined && bare(was[i]) !== bare(w) ? "new" : "", w), " "]), tag("rest", SET[n][1].includes("…") ? "…" : "")); } else set.replaceChildren();
    const caret = tag("pr-caret" + (blink ? " off" : ""), ""); title.textContent = TITLE; body.replaceChildren(...(wrote ? [tag(wet ? "wet" : "", run.said), caret] : [caret]));
  };
  new ResizeObserver(() => { if (round(host.clientWidth) !== W) size(); }).observe(host);
  new MutationObserver(() => { if (W) { ready(); show(at); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  document.fonts?.ready.then(size); // the lines are counted again in the real letters
  size(); return { show, heard, near: (yes) => { close = +yes; }, said: TEXT, get state() { return { t: at, down: down(at), set: set.textContent, body: body.textContent }; } };
};
