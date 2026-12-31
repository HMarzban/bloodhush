/* city.html: the 38 language packs as towers on a wet street at night. Height is the size of the download. */
(() => {
  const $ = (id) => document.getElementById(id), { clamp, lerp, hash, calm } = Ink, MIB = 2 ** 20;
  const FLOOR = 6, COL = 7, DOWN = 46, SPEED = 26; // dots per MiB, dots per column, wet ground, floors a second
  const AREA = [["europe", "europe"], ["mena", "middle east"], ["central_asia", "central asia"], ["east_se_asia", "east asia"], ["south_africa", "south asia, africa"]];
  const plain = (code) => LANGS.names[code][0].replace(/ \(.*/, ""), esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const list = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);

  /* ---- the plan of the city ---- */
  const T = [], edge = {}; let x = 26;
  for (const [area] of AREA) {
    edge[area] = x;
    LANGS.packs.filter((k) => k[3] === area).forEach(([id, bytes, langs, , old], i) => {
      const w = Math.max(22, langs.length * COL + 7), names = [...new Set(langs.map(plain))];
      T.push({ id, langs, area, mib: bytes / MIB, w, x, back: i % 2, name: list(names) + (old ? ", the older version" : ""), many: names.length < langs.length ? langs.length : 0, lit: 0, on: false, sign: langs[0], n: T.length });
      x += w - 3 + hash(T.length) * 7 | 0;
    });
    x += 54;
  }
  const WIDE = x - 28, ends = (a) => { const i = AREA.findIndex((q) => q[0] === a); return i + 1 < AREA.length ? edge[AREA[i + 1][0]] - 54 : WIDE; };
  let pan = 0, goal = 0, over = -1, walk = 0, pull = null, own = null, ground = 0, sized = false, kept = -1, since = 0, thrown = 0, splash = [];

  /* ---- signs: the language in its own letters, hung on the side of the tower ---- */
  const cache = new Map();
  const signOf = (code) => {
    if (cache.has(code)) return cache.get(code);
    const text = LANGS.names[code][1].replace(/ \(.*/, "").replace(" الفصحى", ""), tall = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(text), c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true }), joined = /[\u0590-\u07ff]/.test(text), font = `600 ${tall ? 14 : joined ? 17 : 12}px Open, Vazirmatn, system-ui, sans-serif`;
    g.font = font; const long = tall ? [...text].length * 16 : Math.ceil(g.measureText(text).width); const W = joined ? 25 : 19, mid = W / 2; c.width = W; c.height = long + 10; g.font = font; g.textBaseline = "middle"; g.textAlign = "center";
    if (tall) [...text].forEach((k, i) => g.fillText(k, mid, 13.5 + i * 16)); else { g.translate(mid, c.height / 2); g.rotate(joined ? -Math.PI / 2 : Math.PI / 2); g.textBaseline = "alphabetic"; const m = g.measureText(text); g.fillText(text, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2); }
    const a = g.getImageData(0, 0, c.width, c.height).data, s = { w: c.width, h: c.height, on: (i, j) => a[(j * c.width + i) * 4 + 3] > (joined ? 85 : 110) };
    cache.set(code, s); return s;
  };

  const top = (k) => Math.round(base(k) - k.mib * FLOOR), base = (k) => ground - (k.back ? 9 : 0), at = (k) => Math.round(k.x - pan);
  const tower = (p, k, hot) => {
    const x0 = at(k), y0 = top(k), y1 = base(k), W = k.w; if (x0 > p.w + 24 || x0 + W < -24) return;
    const m = Math.round((W - k.langs.length * COL + 3) / 2), full = k.lit * k.mib;
    // a mast, no light on it: red is for what is live
    const mast = x0 + 5 + (hash(k.n + 7) * (W - 10) | 0); for (let y = y0 - 5 - (hash(k.n) * 11 | 0); y < y0; y++) p.dotAt(mast, y, hot ? 3 : 1);
    for (let y = y0; y < y1; y++) {
      const f = (y1 - 1 - y) / FLOOR, lit = f < full, mist = clamp(1 - (y1 - y) / 70) ** 2 * 0.3;
      for (let i = 0; i < W; i++) {
        p.cut(x0 + i, y);
        const side = i < 1 ? (hot ? 0.99 : 0.46) : i > W - 3 ? 0.02 : 0.05 + 0.13 * (1 - i / W);
        p.put(x0 + i, y, (y === y0 ? (hot ? 0.99 : 0.5) : side) + (lit ? 0.16 : 0) + (hot ? 0.09 : 0) + mist);
      }
    }
    for (let f = 0; f < Math.floor(k.mib); f++) for (let c = 0; c < k.langs.length; c++) {
      const wx = x0 + m + c * COL, wy = y1 - (f + 1) * FLOOR + 2, home = hash(k.n * 97 + f * 13 + c * 5), lit = f + 1 <= full, now = !lit && f < full && k.lit < 1;
      // pointed at, people switch their lights on, one after the other
      const woken = hot && (calm.matches || city.time - since > hash(k.n + f * 7 + c * 31) * 260);
      const tone = now ? 2 : lit ? 3 : woken ? (home > 0.5 ? 3 : 2) : home > 0.82 ? 2 : home > 0.45 ? 1 : 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) tone ? p.dotAt(wx + i, wy + j, tone, now ? "r" : "w") : p.cut(wx + i, wy + j);
    }
  };
  const hang = (p, k) => {
    // a sign that has just come on stutters before it holds
    const age = city.time - (k.spark ?? -1e4), dead = !calm.matches && age >= 0 && (age < 70 || (age > 130 && age < 210) || (age > 250 && age < 420));
    const s = signOf(k.sign), on = k.lit >= 1 && !dead, right = at(k) + k.w + s.w + 3 < p.w, x0 = right ? at(k) + k.w + 2 : at(k) - s.w - 2, y0 = top(k) + 12;
    for (const y of [y0 + 5, y0 + s.h - 6]) for (let i = 0; i < 2; i++) p.dotAt(right ? x0 - 1 - i : x0 + s.w + i, y, 3);
    for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) {
      const rim = !i || !j || i === s.w - 1 || j === s.h - 1, ink = s.on(i, j); p.cut(x0 + i, y0 + j);
      if (on ? !ink : ink || rim) p.dotAt(x0 + i, y0 + j, 3);
    }
  };

  const city = Ink.screen($("city"), {
    height: 620,
    draw(p, t, dt) {
      if (!sized && p.w) { sized = true; if (own) show(own); pan = goal; }
      ground = p.h - DOWN; const s = dt / 1000; goal = clamp(goal, 0, Math.max(0, WIDE - p.w));
      if (!pull) pan = calm.matches || Math.abs(goal - pan) < 0.4 ? goal : lerp(pan, goal, clamp(dt / 170));
      let moved = false; if (thrown && !pull) { goal = pan = clamp(pan + thrown * dt, 0, Math.max(0, WIDE - p.w)); thrown *= 0.94 ** (dt / 16); if (Math.abs(thrown) < 0.02) thrown = 0; }
      for (const k of T) { const to = k.on ? 1 : 0; if (k.lit !== to) { k.lit = calm.matches ? to : to ? Math.min(1, k.lit + (s * SPEED) / k.mib) : 0; if (k.lit === 1) k.spark = t; moved = true; } }
      if (moved) bill();
      const hot = T[over];
      // haze over the roofs, thicker toward the street
      for (let y = 40; y < ground; y++) { const v = ((y - 40) / ground) ** 3 * 0.2; for (let i = 0; i < p.w; i++) p.put(i, y, v + (hash((i + pan * 0.4 >> 5) + (y >> 4) * 7) - 0.5) * 0.03); }
      // a search light finds the tower you point at
      if (hot) { const cx = at(hot) + hot.w / 2, y1 = top(hot) + 4, from = cx + (cx < p.w / 2 ? 90 : -90) + (calm.matches ? 0 : Math.sin(t / 900) * 5); for (let y = 0; y < y1; y++) { const q = y / y1, mid = lerp(from, cx, q), half = lerp(2, hot.w / 2 + 4, q); for (let i = Math.floor(mid - half); i <= mid + half; i++) p.put(i, y, 0.34 * (1 - Math.abs(i - mid) / (half + 1)) + 0.1); } }
      for (const back of [1, 0]) for (const k of T) if (k.back === back) tower(p, k, k === hot);
      for (const k of T) if (k.lit > 0 && k !== hot && at(k) < p.w && at(k) + k.w > 0) hang(p, k);
      if (hot) hang(p, hot);
      // the street: wet, so it says everything twice
      for (let i = 0; i < p.w; i++) p.put(i, ground, 0.4);
      p.mirror(ground + 1, DOWN - 1, (j) => (calm.matches ? Math.sin(j * 0.9) : Math.sin(j * 0.8 + t / 420) + Math.sin(j * 0.31 - t / 700)) * (0.4 + j / 14));
      // rain: thin, all of it from the same side
      const n = p.w / 3.6 | 0, now = calm.matches ? 0 : t / 1000;
      for (let i = 0; i < n; i++) {
        const v = 190 + hash(i) * 150, y = (hash(i + 0.3) * (p.h + 40) + now * v) % (p.h + 40) - 20, x = ((hash(i + 0.7) * (p.w + 90) - y * 0.16 - pan * 0.5) % (p.w + 40) + p.w + 40) % (p.w + 40) - 10, long = 5 + hash(i + 0.1) * 8;
        for (let j = 0; j < long; j++) p.dotAt(x - j * 0.16, y + j, i % 5 ? 1 : 2);
      }
      for (let i = 0; i < 26; i++) { const life = calm.matches ? 0.5 : (now * 1.6 + hash(i)) % 1, k = Math.floor(now * 1.6 + hash(i)), x = hash(i * 3 + (calm.matches ? 0 : k)) * p.w, y = ground + 4 + hash(i * 5 + (calm.matches ? 0 : k)) * (DOWN - 8), r = 1 + life * 4; for (const q of [-1, 1]) p.dotAt(x + q * r, y, life < 0.6 ? 2 : 1); }
      // a tower that wakes up sends a ring over the wet street
      splash = splash.filter((w) => t - w.t < 700); if (!calm.matches) for (const w of splash) { const q = clamp((t - w.t) / 700), rx = w.w / 2 + q * 90, ry = 3 + q * 15; for (let i = 0; i < 160; i++) { const a = (i / 160) * Math.PI * 2; if (hash(i) > q * 0.9) p.dotAt(w.x - pan + Math.cos(a) * rx, ground + 9 + Math.sin(a) * ry * 0.6, q < 0.5 ? 3 : 2); } }
      if (walk !== nearest()) { walk = nearest(); tabs.forEach((b, i) => { b.setAttribute("aria-selected", i === walk); b.tabIndex = i === walk ? 0 : -1; }); }
    },
  });

  /* ---- what it says ---- */
  const bill = () => {
    const on = T.filter((k) => k.on), sum = T.reduce((n, k) => n + k.mib * k.lit * (k.on ? 1 : 0), 0);
    $("sum").textContent = sum.toFixed(2);
    const tell = on.length ? `${on.length === 1 ? "one pack" : on.length + " packs"} to fetch. after that, no connection is needed.` : "every light is out. switch on the languages you speak.";
    if ($("total").textContent !== tell) $("total").textContent = tell;
  };
  const who = () => {
    const k = T[over] || own; if (!k) { $("who").textContent = "point at a tower to read its name."; return; }
    $("who").innerHTML = `<span class="stamp">${esc(k.name)}</span> <b>${k.mib.toFixed(2)} MiB</b>${k.many ? `, ${k.many} dialects or scripts` : ""}. ${over < 0 && k === own && k.on ? (Tongue.byHand ? "lit because you chose this language." : "lit because your browser asks for this language.") : k.on ? "its light is on." : "its light is off."}`;
  };
  $("list").innerHTML = T.map((k, i) => `<div role="option" id="t${i}" aria-selected="false">${esc(k.name)}, ${k.mib.toFixed(2)} MiB</div>`).join("");
  const mark = () => T.forEach((k, i) => $("t" + i).setAttribute("aria-selected", k.on));
  const point = (i) => { if (i === over) return; over = i; since = city.time; $("street").classList.toggle("over", !!T[i]); i >= 0 ? $("street").setAttribute("aria-activedescendant", "t" + i) : $("street").removeAttribute("aria-activedescendant"); who(); if (calm.matches) city.redraw(); };
  const flip = (k, on = !k.on) => { k.on = on; if (on) splash.push({ x: k.x + k.w / 2, t: city.time, w: k.w }); if (!on) k.lit = 0; mark(); bill(); who(); if (calm.matches) city.redraw(); };
  const fly = (to, tab = -1) => { kept = tab; thrown = 0; goal = clamp(to, 0, Math.max(0, WIDE - city.p.w)); if (calm.matches) city.redraw(); };
  const show = (k) => fly(k.x + k.w / 2 - city.p.w / 2);

  /* ---- districts ---- */
  const nearest = () => { if (kept >= 0) return kept; let n = 0; AREA.forEach(([a], i) => { if (edge[a] - 27 <= pan + city.p.w / 2) n = i; }); return n; };
  let ready = false;
  Ink.tabs($("tabs"), AREA, (v, i, user) => { if (ready && user) { point(-1); const w = ends(v) - edge[v]; fly(w < city.p.w - 52 ? edge[v] + (w - city.p.w) / 2 : edge[v] - 26, i); } });
  const tabs = [...$("tabs").children]; ready = true;

  /* ---- pointer and keys ---- */
  const hit = (e) => { const { x, y } = city.at(e); for (const back of [0, 1]) for (const k of T) if (k.back === back && x >= at(k) - 1 && x <= at(k) + k.w && y >= top(k) - 6 && y <= base(k) + 14) return k.n; return -1; };
  const c = $("city");
  c.addEventListener("pointerdown", (e) => { thrown = 0; pull = { x: e.clientX, pan, far: 0, id: e.pointerId, at: performance.now(), was: pan, v: 0 }; });
  c.addEventListener("pointermove", (e) => {
    if (!pull) { if (e.pointerType === "mouse") point(hit(e)); return; }
    pull.far = Math.max(pull.far, Math.abs(e.clientX - pull.x)); if (pull.far < 5) return;
    c.setPointerCapture(pull.id); $("street").classList.add("pull"); kept = -1; goal = pan = clamp(pull.pan - (e.clientX - pull.x) / 2, 0, Math.max(0, WIDE - city.p.w)); const t = performance.now(); if (t - pull.at > 24) { pull.v = (pan - pull.was) / (t - pull.at); pull.at = t; pull.was = pan; } if (calm.matches) city.redraw();
  });
  const drop = (e) => { if (!pull) return; const tap = pull.far < 5 && e.type === "pointerup"; if (!tap && !calm.matches && performance.now() - pull.at < 70) thrown = clamp(pull.v, -3, 3); pull = null; $("street").classList.remove("pull"); if (tap) { const i = hit(e); point(i); if (T[i]) flip(T[i]); } };
  c.addEventListener("pointerup", drop); c.addEventListener("pointercancel", drop);
  c.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !pull && document.activeElement !== $("street")) point(-1); });
  $("street").addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return; const from = over >= 0 ? over : own ? own.n - 1 : -1, d = { ArrowRight: from + 1, ArrowDown: from + 1, ArrowLeft: from - 1, ArrowUp: from - 1, Home: 0, End: T.length - 1 }[e.key];
    if (d !== undefined) { e.preventDefault(); point(clamp(d, 0, T.length - 1)); show(T[over]); }
    else if ((e.key === "Enter" || e.key === " ") && T[over]) { e.preventDefault(); flip(T[over]); }
    else if (e.key === "Escape") point(-1);
  });
  $("clear").onclick = () => { T.forEach((k) => { k.on = false; k.lit = 0; }); mark(); bill(); who(); city.redraw(); };

  /* ---- a language of your own ---- */
  const all = [...new Map(T.flatMap((k) => k.langs.map((l) => [plain(l), k]))).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  $("find").replaceChildren(new Option("go to a language", ""), ...all.map(([n]) => new Option(n, n)));
  const home = (name) => T.find((k) => k.id === Tongue.pack(name)?.[0]);
  $("find").onchange = () => { const k = all.find(([n]) => n === $("find").value)?.[1]; if (k) { const l = k.langs.find((l) => plain(l) === $("find").value); k.sign = l; point(k.n); show(k); } };
  const settle = (now) => {
    const tag = Tongue.byHand ? Tongue.now.id : Tongue.wants.find((w) => Tongue.pack(w)) || "en", k = home(tag); if (!k) return;
    if (own && own !== k && own.auto) { own.on = false; own.lit = 0; }
    own = k; k.auto = true; k.sign = k.langs.find((l) => l === Tongue.split(tag) || l.split(/[-_]/)[0] === Tongue.split(tag)) || k.langs[0];
    if (!k.on) { k.on = true; k.lit = now ? 1 : 0; } mark(); bill(); who(); if (sized) show(k);
  };
  $("how").textContent = matchMedia("(pointer:coarse)").matches ? "pull the street sideways, tap a tower to light it." : "pull the street sideways, click a tower to light it.";
  settle(true); city.redraw(); Tongue.on(() => settle(false));
  document.fonts.ready.then(() => { cache.clear(); city.redraw(); });
  window.CITY = { T, flip: (id) => flip(T.find((k) => k.id === id)), point: (id) => point(T.findIndex((k) => k.id === id)), fly, get pan() { return pan; }, get own() { return own?.id; }, edge };
})();
