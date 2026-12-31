/* Skyline: the 38 language packs as towers on a wet street at night. One floor is about one MB, one column of windows is one language or dialect.
   YOURS stands in front of your tower, ALL 38 steps back until the whole city fits. Your own pack is lit.
   Classic script, needs ink.js, languages.js and tongue.js. Exposes window.Skyline(host) => { state: { own, lit, pan, view, over }, T, pick, point, go }. */
(() => {
  const { clamp, lerp, hash, calm } = Ink, HIGH = 430, WET = 92, NEAR = { c: 14, pad: 9, gap: 27, part: 14, floor: 7 };
  const AREA = { europe: "europe", mena: "middle east", central_asia: "central asia", east_se_asia: "east asia", south_africa: "south asia, africa" };
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), and = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);
  const TWO = /^(no-|ku-)/, name = (code) => LANGS.names[code][0].replace(/ \(.*/, ""), full = (code) => (TWO.test(code) ? LANGS.names[code][0].replace(/ \((.*)\)/, ", $1") : name(code)); // two of them are written in two ways, and count twice
  const native = (code) => LANGS.names[code][1].replace(/ \(.*/, "").replace(" الفصحى", "");

  // a fine woven screen in place of the 8 x 8 squares: the thresholds run in slanting threads, as on a banknote
  const WEAVE = new Float32Array(1 << 16); for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) { const v = 52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1); WEAVE[y << 8 | x] = v - Math.floor(v); }
  // smooth noise that closes on itself every 256 dots
  const CLOUD = (() => { const n = 256, out = new Float32Array(n * n); for (const [step, amp] of [[64, 0.5], [32, 0.3], [16, 0.2]]) { const m = n / step; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const i = x / step | 0, j = y / step | 0; let u = x / step - i, v = y / step - j; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v); const at = (a, b) => hash((a % m) + (b % m) * 37 + step); out[y * n + x] += amp * lerp(lerp(at(i, j), at(i + 1, j), u), lerp(at(i, j + 1), at(i + 1, j + 1), u), v); } } return out; })();

  const T = LANGS.packs.map(([id, bytes, langs, area, old], n) => ({ id, n, langs, area, old, mb: bytes / 1e6, names: [...new Set(langs.map(name))], sign: langs[0], kind: hash(n * 3 + 1) * 3 | 0, back: hash(n * 5 + 2) * 0.5 * (n % 2), seed: n * 131 }));
  const homeOf = (tag) => T.find((k) => k.id === Tongue.pack(tag)?.[0]);

  const CSS = `#ID .bar-top{align-items:baseline}
#ID .pick{width:min(100%,15em)}
#ID .street{position:relative;overflow:hidden;cursor:grab;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:#0000}
#ID .street.pull{cursor:grabbing}#ID .street.far{cursor:default}#ID .street.over{cursor:pointer}
#ID canvas{display:block;width:100%;image-rendering:pixelated}
#ID .hung,#ID .flag{position:absolute;left:0;top:0;white-space:nowrap;pointer-events:none;font-size:var(--fs-small)}
#ID .hung{writing-mode:vertical-rl;width:19px;line-height:19px;color:var(--soft);padding-block:7px}
#ID .hung.on,#ID .flag.on{color:var(--kick)}#ID .hung.over,#ID .flag.over{color:var(--white)}
#ID .flag{line-height:20px;padding-inline:4px;background:var(--ground)}
#ID .parts{position:relative;height:40px;margin-top:-40px}#ID .parts.slim{height:62px;margin-bottom:-22px}#ID .parts.slim+.says{margin-top:46px}#ID .parts button{position:absolute;top:0;font-size:var(--fs-small);line-height:1.35;color:var(--dark);text-align:start}
#ID .parts button::before{content:"";position:absolute;inset:-10px -4px}#ID .parts button:hover{color:var(--white)}
#ID .says{margin-top:var(--g3);min-height:3.3em;color:var(--white);text-wrap:pretty}#ID .says span:not(.stamp){color:var(--dim)}
@media(pointer:coarse){#ID .pick{min-height:44px;background-position:right 5px center,right 0 center}#ID .parts button::before{inset:-14px -6px}}
@media(max-width:640px){#ID .bar-top{flex-wrap:wrap}#ID .says{margin-top:24px;min-height:6.6em}}`;
  let made = 0;

  window.Skyline = (host) => {
    const id = host.id ||= "skyline-" + ++made, style = document.createElement("style"); style.textContent = CSS.replaceAll("#ID", "#" + id); document.head.append(style);
    host.innerHTML = `<div class="bar-top"><div class="tabs" aria-label="how much of the city you see"></div><select class="pick" aria-label="your language"></select></div><p class="cap"></p>
<div class="street" role="listbox" tabindex="0" aria-label="38 language packs. arrow keys walk from one to the next, enter lights it"><canvas aria-hidden="true"></canvas><div aria-hidden="true" class="signs"></div><div class="sr"></div></div><div class="parts"></div><p class="says" aria-live="polite"></p>`;
    const $ = (s) => host.querySelector(s), street = $(".street"), canvas = $("canvas"), says = $(".says"), pick = $(".pick"), parts = $(".parts"), touchy = matchMedia("(pointer:coarse)").matches;
    let own = null, tongue = "en", over = -1, view = 0, to = 0, step = 0, pan = 0, goal = 0, pull = null, thrown = 0, lit = 1, stale = true, G = null, rings = [], bakes = 0, took = 0, frame = 0;

    /* ---- signs ---- */
    $(".signs").innerHTML = T.map((k) => `<span class="hung">${esc(native(k.sign))}</span>`).join("") + '<span class="flag on"></span><span class="flag over"></span>';
    const hung = [...host.querySelectorAll(".hung")], [flagOwn, flagHot] = host.querySelectorAll(".flag"); let long = hung.map(() => 90);
    $(".sr").innerHTML = T.map((k, i) => `<div role="option" id="${id}-${i}" aria-selected="false">${esc(and(k.names))}, ${k.mb.toFixed(1)} MB</div>`).join("");
    parts.innerHTML = Object.entries(AREA).map(([a, n]) => `<button type="button" data-a="${a}">${n}</button>`).join("");

    /* ---- the plan: where every tower stands, near, far, and on the way between them ---- */
    const farPlan = (w) => { for (let c = 6; c >= 1; c--) { const pad = Math.max(1, Math.round(c * 0.5)), part = c > 3 ? c * 3 : Math.round(c * 1.5); let gap = Math.floor((w - 6 - 99 * c - 76 * pad - 4 * part) / 33); if (gap >= Math.min(2, c - 1)) { gap = Math.min(gap, 4); return { c, pad, gap, part, floor: c > 4 ? 6 : c > 2 ? 5 : 4 }; } } return { c: 1, pad: 1, gap: 1, part: 2, floor: 3 }; };
    const plan = (w) => {
      const far = farPlan(w), q = {}; for (const k in NEAR) q[k] = lerp(NEAR[k], far[k], view);
      let x = 0; const xs = [], ws = []; T.forEach((k, i) => { if (i) x += T[i - 1].area === k.area ? q.gap : q.part + q.gap * view; xs.push(x); ws.push(k.langs.length * q.c + q.pad * 2); x += ws[i]; });
      return { ...q, xs, ws, all: x };
    };
    // near, the street closes to a ring: whoever you are, you stand in the middle of it. far, it is laid out flat from west to east
    const ring = () => G.all + G.gap + G.part, raw = (i) => G.xs[i] + G.ws[i] / 2 - G.w / 2 + G.gap / 2, flat = () => (G.all - G.w) / 2;
    const mid = (i) => (to ? flat() : raw(i) + ring() * Math.round((pan - raw(i)) / ring()));
    const X = (i) => { let x = G.xs[i] - pan; if (!view) { const L = ring(), c = x + G.ws[i] / 2 - G.w / 2; x -= L * Math.round(c / L); } return Math.round(x); }, W = (i) => Math.round(G.ws[i]), top = (i) => Math.round(G.ground - T[i].mb * G.floor);

    /* ---- the picture that stands still: light on matter, haze between. baked again only when something moved ---- */
    const bake = (p) => {
      stale = false; bakes++;
      const w = p.w, ground = G.ground, h = p.h, paper = p.paper, V = G.V, R = G.R, near = 1 - view, wx = w / 2, wy = ground - 14; R.fill(0);
      const mine = own.n, ox = X(mine) + W(mine) / 2, oy = lerp(top(mine), ground, 0.45), shine = 0.3 * clamp(lit * 1.2) + 0.04, ow = W(mine) * 0.6 + 70;
      const glow = Float32Array.from({ length: w }, (_, x) => Math.exp(-(((x - ox) / ow) ** 2))), tall = Float32Array.from({ length: h }, (_, y) => Math.exp(-(((y - oy) / 190) ** 2)));
      // the air: thicker toward the street, and lit by your own windows
      for (let y = 0; y < ground; y++) { const up = (ground - y) / (ground - 8), low = (1 - up) ** 2.4 * 0.42, dy = shine * tall[y], o = y * w; for (let x = 0; x < w; x++) { const c = CLOUD[(y * 2 & 255) << 8 | (x + (pan * 0.35 | 0)) & 255], v = low * (0.35 + c * 1.3) + glow[x] * dy * (0.55 + c * 0.7); V[o + x] = (paper ? v * 0.55 : v) * clamp(y / 90); } }
      let mist = 0; const set = (x, y, l, soft) => { if (x < 0 || x >= w || y < 0 || y >= ground) return; const o = y * w + x, haze = clamp(1 - (ground - y) / 120) ** 2 * 0.3; if (paper) V[o] = clamp((1 - clamp(l)) * soft * (1 - haze * 0.9)); else { const m = clamp(mist + haze * 0.8); V[o] = l * (1 - m * 0.8) + (l < 0.55 ? m * 0.3 + 0.08 * glow[x] * tall[y] : 0); } };
      const order = T.map((_, i) => i).filter((i) => X(i) < w + 60 && X(i) + W(i) > -60).sort((a, b) => Math.abs(X(b) + W(b) / 2 - wx) - Math.abs(X(a) + W(a) / 2 - wx));
      const deep = 1 - 0.095 * (0.3 + near * 0.7);
      for (const i of order) {
        const k = T[i]; mist = i === mine || i === over ? 0 : k.back; const x0 = X(i), ww = W(i), x1 = x0 + ww, y0 = top(i), mineNow = i === mine, hot = i === over, soft = mineNow ? 0.98 : hot ? 0.86 : 0.66, f = G.floor;
        // the side that you see from where you stand. its rows run to the vanishing point
        for (const [e, dir] of [[x1, 1], [x0, -1]]) if ((wx - e) * dir > 2) { const far = lerp(wx, e, deep), n = Math.abs(far - e); for (let q = 0; q < n; q++) { const x = dir > 0 ? e + q : e - 1 - q, s = lerp(1, deep, q / n), a = Math.round(wy + (y0 - wy) * s); for (let y = a; y < ground; y++) { const row = (ground - (wy + (y - wy) / s)) / f, fr = row - Math.floor(row); set(x, y, y === a ? 0.34 : (dir < 0 ? 0.13 : 0.035) * (1 - q / n * 0.4) + (fr < 0.16 ? 0.05 : 0) + (near > 0.6 && fr > 0.4 && (q / n * 5 | 0) % 2 && hash(k.seed + (row | 0) * 7 + (q / n * 5 | 0)) > 0.86 ? 0.4 : 0), soft); } } }
        // the front: a wall lit from the top left, slabs between the floors, a pier between the columns
        const done = mineNow ? lit * k.mb : 0, bays = k.langs.length;
        for (let y = y0; y < ground; y++) {
          const at = (ground - y - 0.5) / f, fl = Math.floor(at), fr = at - fl, live = fl < done, now = live && lit < 1 && fl >= done - 1.2;
          for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
            const u = x - x0, b = (u - G.pad) / G.c, bay = Math.floor(b), bf = (b - bay) * G.c;
            let l = 0.035 + 0.1 * (1 - u / ww) ** 1.5 + 0.09 * clamp(1 - (y - y0) / 120) ** 2 + (CLOUD[(y & 255) << 8 | (u * 5 + k.seed) & 255] - 0.4) * 0.07;
            if (y - y0 < 1) l = mineNow || hot ? 1 : 0.62; else if (y - y0 < 3 && near > 0.5) l = 0.03;
            else if (u < 1) l = mineNow || hot ? 0.95 : 0.5; else if (u < 2 && near > 0.5) l = 0.24; else if (u > ww - 2) l = 0.02;
            else {
              if (near > 0.5) { if (k.kind === 1 && fr < 1.01 / f) l += 0.13; if (k.kind === 0 && (u - G.pad) % G.c < 1) l += 0.16; }
              const cw = G.c, wide = cw > 9 ? 2 : cw > 3 ? 1 : 0, hi = near > 0.5 ? [2, 1, 2][k.kind] : 1;
              if (bay >= 0 && bay < bays && bf >= wide / 2 && bf < cw - Math.max(1, wide) + (wide ? 0.01 : 0) && fr * f >= hi && fr * f < f - (f > 5 ? 1.01 : 1)) {
                const s = k.seed + fl * 41 + bay * 17, r = hash(s), v = (fr * f - hi) / (f - hi - 1), bar = cw > 9 && (k.kind === 2 ? Math.floor(bf) % 4 === 0 : Math.abs(bf - cw / 2) < 0.51);
                if (live) { // somebody is in. blinds, a lamp, a head
                  l = now ? 0.9 : bar ? 0.3 : r > 0.86 && v > 0.45 ? 0.55 : cw > 9 && r < 0.09 && Math.hypot(bf - 4 - r * 20, (v - 0.35) * 5) < 1.7 ? 0.12 : 0.93 + 0.07 * r; if (now) { const o = y * w + x; R[o] = 0.85; V[o] = 0; continue; }
                } else l = bar ? 0.05 : r > (hot ? 0.34 : 0.87) ? (near > 0.5 ? 0.3 : 0.24) + 0.3 * hash(s + 3) + (hot ? 0.2 : 0) : 0.012 + (v > 0.6 ? 0.03 : 0);
              }
            }
            set(x, y, l, soft);
          }
        }
        // what stands on the roof: a hut, a tank or a rail, and a mast
        const r = hash(k.seed + 5), z = near > 0.5 ? 1 : 0.55, hx = Math.round(x0 + ww * (0.2 + r * 0.3)), hw = Math.round(Math.min(ww * 0.4, 16) * z), hh = Math.round((4 + r * 5) * z), mx = Math.round(x0 + ww * (0.62 + r * 0.25)), mh = Math.round((9 + hash(k.seed + 9) * 20) * z);
        for (let y = y0 - hh; y < y0; y++) for (let x = hx; x < hx + hw; x++) set(x, y, y === y0 - hh ? 0.5 : x === hx ? 0.4 : k.kind === 1 && (x - hx) % 3 === 1 ? 0.04 : 0.1, soft);
        for (let y = y0 - mh; y < y0; y++) set(mx, y, 0.42, soft); if (near > 0.5) for (const q of [0.35, 0.62]) for (let d = -2; d < 3; d++) set(mx + d, Math.round(y0 - mh * q), 0.36, soft);
      }
      // the plates of the signs, hung on the right edge
      if (near > 0.98) for (const i of order) { const on = i === mine, hot = i === over, x0 = X(i) + W(i) + 3, y0 = top(i) + 16, H = long[i]; for (let y = y0; y < y0 + H; y++) for (let x = x0; x < x0 + 19; x++) { if (x < 0 || x >= w || y >= ground) continue; const rim = y === y0 || x === x0 || y === y0 + H - 1 || x === x0 + 18, o = y * w + x; V[o] = rim && !on ? (hot ? 1 : x === x0 || y === y0 ? 0.5 : 0.24) : 0; R[o] = rim && on ? 0.7 : 0; } for (const y of [y0 + 7, y0 + H - 8]) for (let x = x0 - 3; x < x0; x++) if (x >= 0 && x < w) V[y * w + x] = paper ? 0.7 : 0.6; }
      // the street remembers every column of light, so that the wet ground can smear it
      const C = G.C, D = G.D; for (let x = 0; x < w; x++) C[x] = D[x] = 0;
      for (let y = 0; y < ground; y++) for (let x = 0; x < w; x++) { const o = (y + 1) * w + x, s = ground - 1 - y; C[o] = C[o - w] + V[s * w + x]; D[o] = D[o - w] + R[s * w + x] + (near > 0.98 && x >= X(mine) + W(mine) + 5 && x < X(mine) + W(mine) + 20 && s > top(mine) + 16 && s < top(mine) + 16 + long[mine] ? 0.75 : 0); }
      // print it. the picture has no frame: it ends in the dark
      const N = G.N, side = near > 0.5 ? 46 : w < 620 ? 3 : 12; for (let x = 0; x < w; x++) G.E[x] = clamp((x + 1) / side) * clamp((w - x) / side);
      for (let y = 0; y < ground; y++) for (let x = 0; x < w; x++) { const o = y * w + x, e = G.E[x], g = WEAVE[(y & 255) << 8 | x & 255], r = R[o] * e; N[o] = r > 0 ? 3 + Math.min(3, Math.floor(clamp(r, 0, 0.999) * 3 + g)) : Math.min(3, Math.floor(clamp(V[o] * e, 0, 0.999) * 3 + g)); if (N[o] === 3 && r > 0) N[o] = 0; }
      place();
    };

    /* ---- words over the picture are real words ---- */
    const flagY = () => Math.round(G.ground - 40 * G.floor - 24);
    const place = () => {
      const near = view < 0.02;
      hung.forEach((el, i) => { const x = X(i) + W(i) + 3, show = near && x > 6 && x < G.w - 24; el.hidden = !show; if (show) { el.style.transform = `translate(${x + 6}px,${top(i) + 16}px)`; el.className = "hung" + (i === own.n ? " on" : i === over ? " over" : ""); } });
      const flag = (el, i, up) => { const show = view > 0.98 && i >= 0; el.hidden = !show; if (!show) return; el.textContent = i === own.n ? full(tongue) : and(T[i].names.slice(0, 2)) + (T[i].names.length > 2 ? "…" : ""); const x = clamp(X(i) + W(i) / 2 - el.offsetWidth / 2, 0, G.w - el.offsetWidth); el.style.transform = `translate(${Math.round(x)}px,${flagY() - 20 - up}px)`; };
      flag(flagOwn, own.n, 0); flag(flagHot, over === own.n ? -1 : over, over >= 0 && Math.abs(X(over) - X(own.n)) < 130 ? 24 : 0);
      const slim = G.w < 620; parts.classList.toggle("slim", slim); parts.style.visibility = view < 0.98 ? "hidden" : ""; if (view < 0.98) return; // on a phone the names stand on three steps
      [...parts.children].forEach((b, j, all) => { const is = T.filter((k) => k.area === b.dataset.a), end = j === all.length - 1, x1 = X(is.at(-1).n) + W(is.at(-1).n); b.style.left = end ? "auto" : Math.max(0, X(is[0].n)) + "px"; b.style.right = end ? Math.max(0, G.w - x1) + "px" : "auto"; b.style.top = slim ? [0, 20, 0, 20, 40][j] + "px" : 0; });
    };

    /* ---- what moves: rain, and light on the wet ground ---- */
    const pic = Ink.screen(canvas, {
      dot: 1, height: HIGH,
      draw(p, t, dt) {
        if (!p.w) return; const still = calm.matches, s = dt / 1000;
        if (!G || G.w !== p.w || G.paper !== p.paper) { const n = p.w * p.h, fresh = !G || G.w !== p.w; G = { ...plan(p.w), w: p.w, paper: p.paper, ground: p.h - WET, V: new Float32Array(n), R: new Float32Array(n), C: new Float32Array(n), D: new Float32Array(n), E: new Float32Array(p.w), N: new Uint8Array(n) }; if (fresh) pan = goal = mid(own.n); stale = true; }
        // stepping back and coming near: five hard steps, your place in the street stays under you
        if (view !== to) { step += dt; const n = still ? 1 : clamp(Math.ceil(step / 50) / 5); view = lerp(1 - to, to, n); if (n === 1) view = to; if (from === null) { from = to ? pan - ring() * Math.round((pan - raw(aim)) / ring()) : pan; } Object.assign(G, plan(p.w)); pan = goal = to ? lerp(from, flat(), n) : lerp(from, raw(aim), n); stale = true; }
        else if (!pull) { if (thrown) { goal += thrown * dt; pan = goal; thrown *= 0.94 ** (dt / 16); if (Math.abs(thrown) < 0.02) thrown = 0; stale = true; } if (pan !== goal) { pan = still || Math.abs(goal - pan) < 0.6 ? goal : lerp(pan, goal, clamp(dt / 90)); stale = true; } }
        if (lit < 1) { lit = still ? 1 : Math.min(1, lit + s * 1.15); stale = true; if (lit === 1 && !still) rings.push({ t, n: own.n }); }
        const from0 = performance.now(); if (stale) { bake(p); took = Math.max(took, performance.now() - from0); }
        const { w, ground, N, C, D, E } = G, all = ground * w; for (let o = 0; o < all; o++) { const n = N[o]; if (n) n > 3 ? p.dotAt(o % w, o / w | 0, n - 3, "r") : p.dotAt(o % w, o / w | 0, n); }
        // the street. every row takes a longer smear of what stands above it
        const now = still ? 0 : t / 1000, soft = WET - 1;
        const depth = lerp(soft, soft * 0.62, view); for (let j = 0; j < depth; j++) {
          const y = ground + j, a = Math.round(j * 1.55), b = Math.min(ground - 1, a + 3 + j * 1.5 | 0), long = b - a, out = (1 - j / depth) ** 1.1, sway = Math.sin(j * 0.9 + now * 2.1) * 0.6 + Math.sin(j * 0.37 - now * 1.3) * (0.5 + j * 0.045), kerb = j < 5;
          for (let x = 0; x < w; x++) {
            const rough = CLOUD[((j * 5) & 255) << 8 | (x + (pan | 0)) & 255], xx = clamp(x + sway + (rough - 0.5) * j * 0.13, 0, w - 1) | 0, wet = p.paper ? clamp(0.5 + rough * 0.6, 0, 1) : clamp((rough - 0.16) * 2.6, 0.3, 1.1);
            let v = (C[b * w + xx] - C[a * w + xx]) / long * wet * out * 1.7, r = (D[b * w + xx] - D[a * w + xx]) / long * wet * out * 2.2;
            if (kerb) { v = j === 0 ? 0.5 : j === 4 ? 0.03 : 0.12 + v * 0.35; r *= 0.5; }
            const g = WEAVE[(y & 255) << 8 | x & 255], e = E[x], nr = Math.floor(clamp(r * e, 0, 0.99) * 3 + g); if (nr > 0) p.dotAt(x, y, Math.min(3, nr), "r"); else { const n = Math.floor(clamp(v * e, 0, 0.99) * 3 + g); if (n) p.dotAt(x, y, Math.min(3, n)); }
          }
        }
        walker(p);
        if (view > 0.98) for (const i of [own.n, over]) if (i >= 0) { const x = X(i) + (W(i) >> 1), up = i !== own.n && Math.abs(X(i) - X(own.n)) < 130 ? 24 : 0; for (let y = flagY() - up + 3; y < top(i) - 3; y++) p.dotAt(x, y, i === own.n ? 2 : 3, i === own.n ? "r" : "w"); }
        // rain, all of it from one side. it is only seen where there is light behind it
        const drops = w / 4 | 0; for (let i = 0; i < drops; i++) {
          const far = i % 3, v = 330 - far * 80 + hash(i) * 90, y = (hash(i + 0.3) * 500 + now * v) % (p.h + 60) - 30, x = ((hash(i + 0.7) * (w + 90) - y * 0.13 - pan * (1 - far * 0.25)) % (w + 40) + w + 40) % (w + 40) - 20, n = 15 - far * 4 + hash(i + 0.1) * 9;
          if (y > ground + (view ? 4 : 12) + hash(i) * (view ? 14 : 50)) continue; for (let j = 0; j < n; j++) { const px = x - j * 0.13 | 0, py = y + j | 0; if (px > 0 && px < w && E[px] * clamp(py / 70) > WEAVE[(j & 255) << 8 | i & 255]) p.dotAt(px, py, far || j < n / 2 ? 1 : 2); }
        }
        // where a drop meets the ground
        for (let i = 0; i < w / 22; i++) { const at = now * 2.2 + hash(i), life = still ? 0.4 : at % 1, k = still ? i : i * 7 + Math.floor(at), x = hash(k + 0.5) * w, y = ground + 6 + hash(k + 0.9) * 40, r = 1 + life * 4; if (E[x | 0] > 0.5 && life < 0.7) for (const q of [-1, 1]) { p.dotAt(x + q * r, y, 2); p.dotAt(x + q * r * 0.7, y - (life < 0.3 ? 1 : 0), 2); } }
        rings = rings.filter((k) => t - k.t < 800); for (const k of rings) { const q = (t - k.t) / 800, rx = W(k.n) / 2 + q * 120, n = rx * 5 | 0; for (let i = 0; i < n; i++) if (hash(i) > q) { const a = i / n * Math.PI * 2; p.dotAt(X(k.n) + W(k.n) / 2 + Math.cos(a) * rx, ground + 12 + Math.sin(a) * (3 + q * 22), q < 0.5 ? 3 : 2); } }
        frame = lerp(frame, performance.now() - from0, 0.1);
      },
    });
    // you, at your own door. a floor is three and a half metres, so you are half of one
    const walker = (p) => { const near = view < 0.5, x = X(own.n) + Math.round(W(own.n) * 0.5), y = G.ground + 3, h = near ? 6 : 4, wide = near ? 4 : 2; for (let j = 0; j < h; j++) for (let i = -1; i < 1; i++) p.paper ? p.dotAt(x + i, y - j, 3) : p.cut(x + i, y - j); for (let i = -wide; i < wide; i++) { p.dotAt(x + i, y - h - (Math.abs(i + 0.5) < wide * 0.6 ? 1 : 0), 2, "r"); if (near) p.dotAt(x + i, y - h, 2, "r"); } };

    /* ---- what it says ---- */
    const tell = () => {
      const k = T[over] || own, mine = k === own, few = k.names.length < 4, more = k.names.filter((n) => n !== k.names[0]), first = mine && !few ? name(tongue) : k.names[0], rest = mine ? k.names.filter((n) => n !== first) : more, kinds = k.langs.length - k.names.length;
      const html = `${mine ? "yours: " : ""}<span class="stamp">${esc(few ? k.names.join(", ") : first)}</span>${few ? "" : ` with ${esc(and(rest))}`}, ${k.mb.toFixed(1)} MB. <span>${kinds > 0 && k.names.length === 1 ? `${k.langs.length} dialects or scripts. ` : ""}${k.old ? "an older version. " : ""}${mine ? "" : touchy ? "tap it to make it yours." : "click to make it yours."}</span>`;
      if (says.dataset.was !== html) { says.dataset.was = html; says.innerHTML = html; }
      [...$(".sr").children].forEach((o, i) => o.setAttribute("aria-selected", i === own.n));
    };
    const caption = () => { $(".cap").innerHTML = to ? `all 38 packs, west to east. <b>${touchy ? "tap" : "click"} a tower to stand in front of it.</b>` : `a tower is a pack, a floor about 1 MB. <b>find your language.</b>`; };
    const again = () => { stale = true; if (calm.matches) pic.redraw(); };
    const point = (i) => { if (i === over) return; over = i; street.classList.toggle("over", i >= 0); i >= 0 ? street.setAttribute("aria-activedescendant", `${id}-${i}`) : street.removeAttribute("aria-activedescendant"); tell(); again(); };

    /* ---- whose tower is lit ---- */
    let aim = 0, from = null, hush = false;
    const tab = Ink.tabs($(".tabs"), [["yours", "yours"], ["all", "all 38"]], (v, i, user) => { if (own && user) go(i, own.n); });
    const go = (far, n = own.n) => { aim = n; thrown = 0; if (to !== +far) { to = +far; street.classList.toggle("far", !!to); step = 0; from = null; [...$(".tabs").children].forEach((b, i) => { b.setAttribute("aria-selected", i === to); b.tabIndex = i === to ? 0 : -1; }); } else if (G) goal = mid(n); caption(); again(); };
    const take = (k, tag, quick) => {
      const was = own; own = k; tongue = k.langs.includes(tag) ? tag : k.langs.find((l) => l.split(/[-_]/)[0] === Tongue.split(tag)) || k.langs[0]; k.sign = tongue; hung[k.n].textContent = native(tongue); long[k.n] = measure(k.n); pick.value = full(tongue);
      if (was !== k) { lit = quick ? 1 : 0; aim = k.n; if (G && to === 0) goal = mid(k.n); } tell(); again();
    };
    /** light a tower. where the page knows a sentence in that language, the whole page follows */
    const choose = (k, tag) => { const say = tag ? [Tongue.split(tag)] : k.langs.map(Tongue.split), id = say.find((l) => Tongue.get(l) && homeOf(l) === k); if (id) { hush = true; Tongue.set(id); hush = false; } take(k, tag || id || k.langs[0]); };
    const measure = (i) => { const el = hung[i], was = el.hidden; el.hidden = false; const n = Math.ceil(el.offsetHeight); el.hidden = was; return n || 90; };
    const settle = (quick) => { if (hush) return; const tag = Tongue.byHand ? Tongue.now.id : Tongue.wants.find((w) => homeOf(w)) || "en", k = homeOf(tag); if (k) take(k, Tongue.split(tag), quick); };

    /* ---- the list: all 75, each under its own name ---- */
    const all = new Map(); T.forEach((k) => { if (!k.old) k.langs.forEach((l) => { if (!all.has(full(l))) all.set(full(l), { l, k: homeOf(l) || k }); }); });
    pick.replaceChildren(...[...all].sort((a, b) => a[0].localeCompare(b[0])).map(([n, { l }]) => new Option(native(l).toLowerCase() === n ? n : `${n}, ${native(l)}`, n)));
    pick.onchange = () => { const { l, k } = all.get(pick.value); point(-1); choose(k, l); if (to) go(0, k.n); else goal = mid(k.n); };

    /* ---- pointer and keys ---- */
    const hit = (e) => { const { x, y } = pic.at(e); let best = -1, far = view > 0.5 ? 6 : 3; T.forEach((_, i) => { const a = X(i), b = a + W(i) + (view < 0.02 ? 20 : 0), d = x < a ? a - x : x > b ? x - b : 0; if (d < far && y > top(i) - 24 && y < G.ground + 18) { far = d; best = i; } }); return best; };
    street.addEventListener("pointerdown", (e) => { if (e.button) return; thrown = 0; pull = { x: e.clientX, pan, far: 0, id: e.pointerId, at: performance.now(), was: pan, v: 0 }; });
    street.addEventListener("pointermove", (e) => {
      if (!pull) { if (e.pointerType === "mouse") point(hit(e)); return; }
      pull.far = Math.max(pull.far, Math.abs(e.clientX - pull.x)); if (pull.far < 5) return; street.setPointerCapture(pull.id); street.classList.add("pull"); if (over >= 0) point(-1);
      if (to) return; pan = goal = pull.pan - (e.clientX - pull.x); const t = performance.now(); if (t - pull.at > 24) { pull.v = (pan - pull.was) / (t - pull.at); pull.at = t; pull.was = pan; } again();
    });
    const drop = (e) => { if (!pull) return; const tap = pull.far < 5 && e.type === "pointerup"; if (!tap && !calm.matches && performance.now() - pull.at < 70) thrown = clamp(pull.v, -3, 3); pull = null; street.classList.remove("pull"); if (tap) press(hit(e)); };
    street.addEventListener("pointerup", drop); street.addEventListener("pointercancel", drop);
    street.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !pull && !street.matches(":focus-visible")) point(-1); });
    // from far away a click also brings you there
    const press = (i) => { if (i < 0) return point(-1); if (T[i] !== own) choose(T[i]); if (over >= 0) point(-1); go(0, i); };
    street.addEventListener("keydown", (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; const from = over >= 0 ? over : own.n, d = { ArrowRight: from + 1, ArrowDown: from + 1, ArrowLeft: from - 1, ArrowUp: from - 1, Home: 0, End: T.length - 1 }[e.key];
      if (d !== undefined) { e.preventDefault(); point((d + T.length) % T.length); goal = mid(over); again(); } else if (["Enter", " "].includes(e.key)) { e.preventDefault(); press(from); } else if (e.key === "Escape") point(-1);
    });
    street.addEventListener("blur", () => point(-1));
    parts.addEventListener("click", (e) => { const a = e.target.closest("button")?.dataset.a; if (!a) return; const is = T.filter((k) => k.area === a); go(0, is[is.length >> 1].n); street.focus({ preventScroll: true }); });

    settle(true); caption(); Tongue.on(() => { settle(false); if (!hush && to === 0 && G) goal = mid(own.n); });
    document.fonts.ready.then(() => { long = hung.map((_, i) => measure(i)); again(); if (!calm.matches) pic.redraw(); });
    return { T, pick: (id) => press(T.findIndex((k) => k.id === id)), point: (id) => point(T.findIndex((k) => k.id === id)), go, at: (id) => { const i = T.findIndex((k) => k.id === id); return { x: X(i) + W(i) / 2, y: top(i) + 40 }; }, get state() { return { own: own.id, lit, pan, view: to ? "all" : "yours", over: T[over]?.id || null, tongue, frame, took, bakes }; } };
  };
})();
