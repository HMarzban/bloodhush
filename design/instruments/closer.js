/* closer.html: enlarge a sound, step by step, until one number is left. Nothing between the numbers is ever made up. */
(() => {
  const $ = (id) => document.getElementById(id), { clamp, lerp, hash, calm } = Ink, S = SPEECH;
  const spec = S.spec.map((r) => Array.from(r, (c) => parseInt(c, 36))), T = spec.length, B = S.bands, TOP = 35;
  const num = (n) => n.toLocaleString("en-US"), esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  // how close: slices of 20 ms across, bands up
  const STEPS = [[T, B, "9.6 s"], [150, B, "3 s"], [48, 32, "960 ms"], [16, 14, "320 ms"], [5, 5, "100 ms"], [1, 1, "20 ms"]], LAST = STEPS.length - 1;
  let depth = 1, aim = { t: 78.5, b: 3.5 }, busy = 0, drift = 0, warned = false;
  const frame = (d, c = aim) => { const [n, m] = STEPS[d], t = clamp(Math.round(c.t - n / 2), 0, T - n), b = clamp(Math.round(c.b - m / 2), 0, B - m); return { t, b, n, m }; };
  // the views that led here, so going back shows what was really seen
  const path = STEPS.map((_, d) => frame(d));
  let view = path[depth], seen = { ...view };
  const cell = () => [clamp(Math.floor(aim.t), 0, T - 1), clamp(Math.floor(aim.b), 0, B - 1)];
  const wordAt = (ms) => S.words.find((w, i) => ms >= w.startMs && ms < (S.words[i + 1]?.startMs ?? S.durationMs) && ms < w.endMs + 260);

  /* one print. cells are flat: near enough, you see each of them and the number it is */
  const print = (p, v, { torn = 0, numbers = true } = {}) => {
    const cw = p.w / v.n, ch = p.h / v.m, gap = cw >= 9 && ch >= 7 ? 1 : 0;
    for (let y = 0; y < p.h; y++) {
      const slip = torn ? Math.round((hash((y >> 3) + torn * 31) - 0.5) * 46) : 0, up = v.m - (y + 0.5) / ch, b = clamp(Math.floor(v.b + up), 0, B - 1), edgeY = gap && y % ch < 1;
      for (let x = 0; x < p.w; x++) {
        const at = v.t + (x + 0.5 + slip) / cw, t = Math.floor(at); if (t < 0 || t >= T || edgeY || (gap && (x + slip) % cw < 1)) continue;
        const e = spec[t][b] / TOP; p.put(x, y, e ** 1.35 * 0.98 + (gap ? 0.03 : 0));
      }
    }
    if (!numbers || torn || cw < 20 || ch < 14) return;
    const size = clamp(Math.floor(Math.min(cw / 13, ch / 9)), 1, 14);
    for (let i = Math.floor(v.t); i < v.t + v.n; i++) for (let j = Math.floor(v.b); j < v.b + v.m; j++) {
      const text = String(spec[i]?.[j] ?? 0), cx = (i - v.t + 0.5) * cw, cy = (v.b + v.m - j - 0.5) * ch, w = ((text.length * 4 - 1) / 2 + 1) * size, h = 3.5 * size;
      for (let y = -h; y < h; y++) for (let x = -w; x < w; x++) p.cut(cx + x, cy + y);
      Gear.digits(p, text, cx, cy, size);
    }
  };
  /* four corners around the part that comes next */
  const corners = (p, x0, y0, x1, y1, ink, tone = 2, l = 9, b = 2) => {
    const box = [x0, y0, x1, y1].map(Math.round), lx = Math.min(l, (x1 - x0) / 2 | 0), ly = Math.min(l, (y1 - y0) / 2 | 0);
    for (let k = 0; k < b; k++) for (const [x, sx] of [[box[0], 1], [box[2] - 1, -1]]) for (const [y, sy] of [[box[1], 1], [box[3] - 1, -1]]) {
      for (let i = 0; i <= lx; i++) p.dotAt(x + i * sx, y + k * sy, tone, ink);
      for (let i = 0; i <= ly; i++) p.dotAt(x + k * sx, y + i * sy, tone, ink);
    }
  };
  const place = (p, v, f) => [((f.t - v.t) / v.n) * p.w, ((v.b + v.m - f.b - f.m) / v.m) * p.h, ((f.t + f.n - v.t) / v.n) * p.w, ((v.b + v.m - f.b) / v.m) * p.h];

  /* the frame lags a little behind the pointer, like a heavy head on a rail, and closes in when you press */
  let rail = null, run = 0, bite = 0;
  const held = (q) => { if (!rail || calm.matches) rail = q; const c = [(rail[0] + rail[2]) / 2, (rail[1] + rail[3]) / 2]; return bite ? rail.map((v, i) => lerp(v, c[i % 2], bite)) : rail; };
  const chase = () => { cancelAnimationFrame(run); if (calm.matches || depth === LAST) return; const go = () => { if (drift || depth === LAST) return; const q = place(big.p, seen, frame(depth + 1)); rail = rail ? rail.map((v, i) => (Math.abs(q[i] - v) < 0.6 ? q[i] : lerp(v, q[i], 0.38))) : q; big.redraw(); if (rail.some((v, i) => v !== q[i])) run = requestAnimationFrame(go); }; go(); };
  const big = Ink.screen($("view"), {
    height: (w) => clamp(Math.round(w * 0.56), 300, 540), live: false,
    draw(p) {
      print(p, seen, { torn: drift });
      if (drift) return;
      // the crosshair, and the place it will go
      const [t, b] = cell(), x = Math.round(((t + 0.5 - seen.t) / seen.n) * p.w), y = Math.round(((seen.b + seen.m - b - 0.5) / seen.m) * p.h);
      if (depth < LAST) {
        const q = held(place(p, seen, frame(depth + 1)));
        // near the numbers only the ends of the cross are drawn, so it never crosses one out
        const ends = depth > 2 ? 9 : 1e4;
        for (let i = 0; i < p.w; i += 4) if ((i < q[0] || i > q[2]) && Math.min(i, p.w - i) < ends) { p.dotAt(i, y, 2); p.dotAt(i + 1, y, 2); }
        for (let i = 0; i < p.h; i += 4) if ((i < q[1] || i > q[3]) && Math.min(i, p.h - i) < ends) { p.dotAt(x, i, 2); p.dotAt(x, i + 1, 2); }
        corners(p, q[0] - 1, q[1] - 1, q[2] + 1, q[3] + 1, "r", 2, 11, 3);
      } else corners(p, 6, 6, p.w - 6, p.h - 6, "r", 2, 26, 3);
    },
  });

  /* the contact prints: how you got here. what is still to come is dots */
  const prints = STEPS.map(([, , name], d) => {
    const li = document.createElement("li"), b = document.createElement("button"), c = document.createElement("canvas"), n = document.createElement("span");
    b.type = "button"; b.className = "aim"; b.setAttribute("aria-label", `${name} across`); n.className = "note"; n.textContent = name; b.append(c); li.append(b, n); $("prints").append(li);
    b.onclick = () => go(d);
    const scr = Ink.screen(c, { height: 58, live: false, draw(p) {
      if (d > depth) { for (let y = 1; y < p.h; y += 3) for (let x = 1; x < p.w; x += 3) p.dotAt(x, y, 1); return; }
      const v = path[d]; print(p, v, { numbers: d === LAST });
      if (d < depth) { const q = place(p, v, path[d + 1]); corners(p, Math.min(q[0], p.w - 5), q[1], Math.max(q[2], q[0] + 5), Math.max(q[3], q[1] + 5), "r", 2, 4, 1); }
    } });
    return { b, scr };
  });

  const words = () => {
    const w = $("view").clientWidth, px = w / view.n, list = [], [t] = cell(), now = wordAt((t + 0.5) * S.hopMs);
    if (depth === 0) for (let s = 0; s < S.durationMs / 1000; s++) list.push([s * 50, `${s} s`, 999]);
    else S.words.forEach((x, i) => list.push([x.startMs / S.hopMs, x.text, ((S.words[i + 1]?.startMs ?? S.durationMs) - x.startMs) / S.hopMs, x === now]));
    $("under").replaceChildren(...list.flatMap(([from, text, long, on]) => {
      const a = Math.max(0, (from - view.t) * px), b = Math.min(w, (from + long - view.t) * px);
      if (b <= 0 || a >= w - 30 || b - a < text.length * 7.4 + 8) return [];
      const n = document.createElement("span"); n.textContent = text; n.style.left = a + "px"; n.classList.toggle("on", !!on); return [n];
    }));
  };
  const read = () => {
    const [t, b] = cell(), v = spec[t][b], ms = t * S.hopMs, w = wordAt(ms + 10);
    $("num").textContent = v;
    $("line").innerHTML = `${w ? `<span class="stamp">${esc(w.text)}</span> ` : ""}${depth === LAST
      ? `<b>${v} of ${TOP}</b>, how loud band ${b + 1} was at ${num(ms)} ms. this is the floor: one measured number.${warned ? " <b>anything closer would be made up.</b>" : ""}`
      : `<b>${v} of ${TOP}</b> under the cross, at <b>${num(ms)} ms</b>, band ${b + 1} of ${B}, counted from the lowest.`}`;
  };
  const cap = () => {
    const n = STEPS[depth][0] * STEPS[depth][1];
    $("cap").innerHTML = `9.6 s of speech is ${num(T * B)} numbers. you are looking at ${num(n)} of them. <b>${depth < LAST ? (matchMedia("(pointer:coarse)").matches ? "tap a spot to go closer." : "point at a spot and click to go closer.") : "go back, or aim with the arrow keys."}</b>`;
    $("in").disabled = depth === LAST; $("out").disabled = depth === 0; $("all").textContent = depth === LAST ? "whole clip" : "all the way in";
    $("closer").classList.toggle("floor", depth === LAST);
    prints.forEach(({ b, scr }, d) => { b.setAttribute("aria-current", d === depth); scr.redraw(); });
  };
  const paint = () => { chase(); big.redraw(); words(); read(); };

  /* four hard steps, never a glide. in between the rows have not lined up yet */
  function go(d, then) {
    d = clamp(d, 0, LAST); if (d === depth && !then) return;
    for (let k = depth + 1; k <= d; k++) path[k] = frame(k);
    const from = { ...seen }, to = path[d]; depth = d; view = to; warned = false; clearTimeout(busy);
    const end = () => { drift = 0; rail = null; seen = { ...view }; cap(); paint(); if (then) busy = setTimeout(then, 420); };
    if (calm.matches) return end();
    let i = 0; cap(); $("under").replaceChildren();
    const step = () => { i++; if (i > 4) return end(); const k = i / 4, z = (a, b) => a * (b / a) ** k, n = z(from.n, to.n), m = z(from.m, to.m), f = from.n === to.n ? k : (from.n - n) / (from.n - to.n);
      seen = { t: lerp(from.t, to.t, f), b: lerp(from.b, to.b, from.m === to.m ? k : (from.m - m) / (from.m - to.m)), n, m }; drift = i < 4 ? i + d * 5 : 0; big.redraw(); busy = setTimeout(step, 78); };
    step();
  }
  const dive = () => { if (depth === LAST) return go(0); const down = () => go(depth + 1, depth + 1 < LAST ? down : undefined); down(); };
  const toward = (e) => { const { x, y } = big.at(e); aim = { t: clamp(view.t + (x / big.p.w) * view.n, 0, T - 0.01), b: clamp(view.b + view.m - (y / big.p.h) * view.m, 0, B - 0.01) }; };
  const deeper = () => { if (depth < LAST) go(depth + 1); else { warned = true; read(); } };
  $("view").addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !drift && depth < LAST) { toward(e); paint(); } });
  $("view").addEventListener("click", (e) => { if (drift) return; if (depth < LAST) toward(e); if (depth === LAST || calm.matches) return deeper(); let i = 0; clearTimeout(busy); const snap = () => { bite = [0.12, 0.3, 0.16][i] || 0; big.redraw(); if (i++ < 3) busy = setTimeout(snap, 34); else deeper(); }; snap(); });
  $("view").addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (d) {
      e.preventDefault(); const s = Math.max(1, Math.round(view.n / 40)), r = Math.max(1, Math.round(view.m / 20));
      aim = { t: clamp(Math.floor(aim.t) + 0.5 + d[0] * s, 0.5, T - 0.5), b: clamp(Math.floor(aim.b) + 0.5 + d[1] * r, 0.5, B - 0.5) };
      // the picture follows the cross when it walks off the edge
      if (aim.t < view.t || aim.t >= view.t + view.n || aim.b < view.b || aim.b >= view.b + view.m) { for (let k = 0; k <= depth; k++) path[k] = frame(k); view = path[depth]; seen = { ...view }; }
      warned = false; prints.forEach((x) => x.scr.redraw()); paint();
    } else if (["Enter", " ", "+", "="].includes(e.key)) { e.preventDefault(); if (!drift) deeper(); }
    else if (["Escape", "-", "Backspace"].includes(e.key)) { e.preventDefault(); go(depth - 1); }
  });
  $("in").onclick = () => { if (!drift) deeper(); }; $("out").onclick = () => go(depth - 1); $("all").onclick = dive;
  new ResizeObserver(words).observe($("view"));
  cap(); paint(); document.fonts.ready.then(words);
  window.CLOSER = { go, get depth() { return depth; }, get aim() { return aim; } };
})();
