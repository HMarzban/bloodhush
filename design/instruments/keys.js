/* One key, two meanings. The rules below mirror packages/core_shortcuts/src/shortcuts.blood. */
(() => {
  const { clamp, lerp, hash, calm } = Ink;
  const GATE = 220, TWICE = 320, BRUSH = 120, LONG = 5000, KEEP = 5;
  const $ = (s) => document.querySelector("#keys " + s);
  const pic = $(".pic"), canvas = $("canvas"), key = $(".key"), big = $(".big"), unit = $("#unit"), stamp = $(".stamp"), say = $("#say"), list = $(".rows"), ticks = pic.querySelectorAll(".tick"), up = $(".up"), lo = $(".lo");

  const { REST, DOWN, PLATE, CE, bake, capShape, bedShape } = Keycap;

  /* ---------- where everything stands, in dots ---------- */
  let G = null;
  const tall = (w) => w < 470, small = (w) => clamp(w * 0.25, 45, 60);
  const heightOf = (w) => (tall(w) ? Math.round(small(w) * 3.02) + 213 : 278);
  function layout(w) {
    const g = tall(w)
      ? { S: small(w), cx: Math.round(small(w) * PLATE) + 2, cy: Math.round(small(w) * 2.27), x0: 26, xg: Math.round(26 + (w - 26) * 0.36), D: 38, r: w < 260 ? 13 : 17, step: 12, R: 5, V: w < 260 ? 13 : 16 }
      : { S: clamp(w * 0.125, 44, 70), cy: 164, y0: 112, D: 43, r: 21, rows: 200, step: 12, R: 6, V: 19 };
    if (!tall(w)) { g.cx = Math.round(PLATE * g.S) + 2; g.x0 = Math.round(g.cx + PLATE * g.S + w * 0.066); g.xg = Math.round(g.x0 + (w - g.x0) * 0.35); }
    if (g.tall = tall(w)) { g.y0 = Math.round(g.S * 3.02) + 71; g.rows = g.y0 + 66; }
    pic.classList.toggle("tall", g.tall);
    Object.assign(g, { w, tall: tall(w), bx: w - g.r - 3 });
    g.xm = w - (w < 260 ? 48 : 78);
    g.cap = bake(g.S, capShape, -0.52, 1.4, 1.02);
    g.bed = bake(g.S, bedShape, -0.8, 1.2, PLATE + 0.02);
    G = g;
    // the pipes: every dot knows how far along (s, in x) and how far across (q, -1 top to 1 bottom) it lies
    const span = (a, b, y) => { const o = []; for (let x = a; x <= b; x += 0.5) o.push([x, y(x), x]); return o; };
    if (g.tall) {
      const x = 12, c = 9, o = [];
      for (let y = g.cy + 0.72 * g.S; y < g.y0 - c; y += 0.5) o.push([x, y, 0]);
      for (let a = 0; a <= 1; a += 0.04) o.push([x + c - c * Math.cos(a * Math.PI / 2), g.y0 - c + c * Math.sin(a * Math.PI / 2), 0]);
      g.lead = laid(o.concat(span(x + c, g.x0, () => g.y0).map(([a, b]) => [a, b, 0])));
    } else {
      const xa = g.cx + PLATE * g.S - 2, yb = g.cy + 4;
      g.lead = laid(span(xa, g.x0, (x) => lerp(yb, g.y0, bend((x - xa - 4) / (g.x0 - xa - 8)))));
    }
    g.main = laid(span(g.x0, g.xg - g.V + 2, () => g.y0));
    g.way = { "-1": laid(span(g.xg + g.V * 0.6, g.bx - g.r + 1, wayY(-1))), 1: laid(span(g.xg + g.V * 0.6, g.bx - g.r + 1, wayY(1))) };
    const px = (n, v) => pic.style.setProperty(n, v * 2 + "px");
    const top = g.cy - (1.3 + REST * CE) * g.S, face = 1.06 * g.S;
    px("--kx", g.cx - g.S * 0.98); px("--kw", g.S * 1.96); px("--ky", top); px("--kh", 1.78 * g.S); px("--dish", face);
    px("--x0", g.tall ? g.cx + PLATE * g.S + 5 : g.x0); px("--ny", g.tall ? g.cy - 14 : g.y0 - 14);
    px("--wx", g.xg + g.V + (g.tall ? (w < 260 ? 14 : 32) : 46)); px("--ww", g.tall ? w - g.xg - g.V - 14 : g.bx - g.r - g.xg - g.V - 50); px("--ty", g.rows + g.step * (KEEP - 1) + 15);
    [0, GATE, 1000, LONG].forEach((ms, i) => { ticks[i].style.left = (i ? X(ms) : g.x0) * 2 + "px"; ticks[i].hidden = i === 2 && X(ms) - g.xg < 40; });
    px("--uy", g.y0 - g.D - (g.tall ? g.r : g.R) - 3); px("--ly", g.y0 + g.D - (g.tall ? g.r + 3 : g.R) - 3);
    rowsHtml();
  }
  function laid(line) {
    const R = G.R, best = new Map(), n = line.length;
    line.forEach(([cx, cy, s], i) => {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)], tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty);
      for (let y = Math.floor(cy - R - 1); y <= cy + R + 1; y++) for (let x = Math.floor(cx - R - 1); x <= cx + R + 1; x++) {
        const dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
        if (d > R + 0.5 || Math.abs(dx * tx + dy * ty) / tl > 0.75) continue;
        const k = y * 4096 + x, was = best.get(k);
        if (!was || d < was[3]) best.set(k, [x, y, s, d, (-dx * ty + dy * tx) / tl / R]);
      }
    });
    return [...best.values()].map(([x, y, s, , q]) => [x, y, s, q]);
  }
  const X = (ms) => (ms <= GATE ? lerp(G.x0, G.xg, ms / GATE) : lerp(G.xg, G.xm, clamp(Math.log(ms / GATE) / Math.log(LONG / GATE))));
  const bend = (u) => { u = clamp(u); return u * u * (3 - 2 * u); };
  const wayY = (dir) => (x) => G.y0 + dir * G.D * bend((x - G.xg - G.V * 0.6) / (G.tall ? 26 : 50));

  /* ---------- state ---------- */
  let mode = "hybrid", down = 0, role = "", rec = "", dir = -1, wait = 0, lastUp = 0, lastTap = false, rows = [], demo = 0, joined = 0, source = "";
  // what the picture is doing: front and tail of the red in dots, level while draining, fill of each bulb
  const V = { front: 0, tail: 0, level: 1, end: "", bulb: { "-1": 0, 1: 0 }, turn: -1, lift: REST, ink: "r" };
  let timers = [];
  const later = (ms, f) => timers.push(setTimeout(f, ms));
  const sec = (ms) => (ms / 1000).toFixed(2) + " s";
  const len = (ms) => (ms < GATE ? Math.round(ms) + " ms" : sec(ms));
  const tell = (a, b) => { stamp.textContent = a; say.textContent = b; };
  const num = (n, u = "ms") => { big.textContent = Math.round(n); unit.textContent = u; };

  const TEXT = {
    hybrid: ["one key, two meanings. how long you press decides.", "tap it, or hold it down. your own option key works too.",
      ["tap", "stays on until the next tap"], ["hold", "only while the key is down"],
      "a short press starts a recording and leaves it on. a long one records only while you hold.", [GATE, "ms decides"]],
    hold: ["hold to talk, like a walkie-talkie.", "hold the key, then let go.",
      ["tap", "not used in this mode"], ["hold", "only while the key is down"],
      "the app records while the key is down and stops when you let go. there is nothing to remember.", [0, "ms"]],
    toggle: ["press to start, press to stop. length does not matter.", "press it once, then once more.",
      ["press", "stays on until the next press"], ["hold", "not used in this mode"],
      "the first press starts a recording, the next one stops it, however long you lean on the key.", [0, "ms"]],
    double: ["two taps start it, so one stray tap never does.", "tap the key twice, quickly.",
      ["tap, tap", "stays on until the next tap"], ["tap, hold", "while the key is down"],
      "one tap alone does nothing. a second one within 320 ms starts the recording.", [TWICE, "ms at most"]],
  };
  const still = () => { const T = TEXT[mode]; tell("ready", T[4]); num(...T[5]); };

  function start(kind, d) { rec = kind; dir = d; V.end = ""; V.level = 1; V.ink = "r"; V.tail = G.x0; V.front = G.x0; V.bulb[-1] = V.bulb[1] = 0; }
  function finish(how) { if (!rec) return; if (rec === "armed") V.front = X(performance.now() - down); rec = ""; V.end = how; V.tail = G.x0; }
  const kill = () => { timers.forEach(clearTimeout); timers = []; };

  function press(ts, from) {
    if (down || !G) return;
    kill();
    down = ts; source = from;
    const gap = ts - lastUp, quick = lastTap && gap <= TWICE;
    joined = 0;
    const arm = () => { start("armed", -1); later(GATE - (performance.now() - ts), () => { if (rec === "armed") { rec = "hold"; dir = 1; tell("hold", "recording for as long as you hold the key."); redraw(); } }); };
    if (rec === "latched") {
      role = "stop"; finish("commit");
      if (quick && mode === "hybrid") joined = gap;
      joined ? tell("double tap", `two taps, ${Math.round(gap)} ms apart. the first started a recording, the second stopped it.`) : tell("key down", "that stops the recording, the moment the key goes down.");
    } else if (mode === "hybrid") { role = "start"; arm(); tell("key down", "recording already. let go now and it stays on."); }
    else if (mode === "hold") { role = "start"; start("hold", 1); tell("key down", "recording for as long as you hold the key."); }
    else if (mode === "toggle") { role = "start"; start("latched", -1); tell("key down", "recording. you can let go."); }
    else if (wait && ts - wait <= TWICE) { role = "second"; joined = ts - wait; if (rows[0]) rows[0].note = ""; arm(); tell("double tap", `${Math.round(joined)} ms apart, so the recording is on. let go and it stays on.`); }
    else { role = "first"; V.end = ""; V.ink = "w"; V.level = 1; tell("key down", "nothing is recorded yet. one tap is not enough here."); }
    wait = 0;
    redraw(); beat();
  }

  function release(ts) {
    if (!down) return;
    const ms = Math.max(1, ts - down), tap = ms < GATE, was = role;
    kill(); num(ms);
    let word = tap ? "tap" : "hold", note = "";
    if (was === "stop") {
      note = "stopped it";
      word = tap && mode !== "toggle" ? "tap" : "press";
      if (joined) { tell(`double tap ${Math.round(joined)} ms`, "the first tap started a recording, the second stopped it. two quick taps cancel out in this mode."); note = "double tap"; }
      else tell(`${word} ${len(ms)}`, "that stopped the recording. the text goes in where your cursor is.");
    } else if (mode === "toggle") {
      word = "press"; note = "started it";
      tell(`press ${len(ms)}`, "the recording is on and your hand is free. press again to stop.");
    } else if (mode === "hold") {
      if (ms < BRUSH) { finish("cancel"); word = "brush"; note = "ignored"; tell(`too short, ${Math.round(ms)} ms`, "that looks like a brush of the key, so the app lets it go."); }
      else { finish("commit"); word = "hold"; tell(`hold ${sec(ms)}`, "you let go, so the recording stopped. the text goes in where your cursor is."); }
    } else if (was === "first") {
      if (ms <= TWICE) {
        wait = ts; note = "waiting"; word = "tap"; tell(`tap ${Math.round(ms)} ms`, "one tap does nothing here. tap again within 320 ms.");
        later(TWICE, () => { wait = 0; rows[0] && (rows[0].note = "nothing"); rowsHtml(); num(...TEXT.double[5]); tell("one tap", "no second tap came within 320 ms, so nothing happened."); redraw(); });
      } else { note = "nothing"; tell(`hold ${sec(ms)}`, "a hold does nothing here until you have tapped once."); }
    } else if (tap) {
      if (rec) { V.front = X(ms); rec = "latched"; dir = -1; }
      note = was === "second" ? "double tap" : "started it";
      was === "second" ? tell(`double tap ${Math.round(joined)} ms`, "that was the gap between them. the recording is on and your hand is free. one tap stops it.") : tell(`tap ${Math.round(ms)} ms`, "the recording is on and your hand is free. tap again to stop.");
    } else {
      if (rec === "armed") { rec = "hold"; dir = 1; V.bulb[1] = 1; V.front = G.bx; }
      finish("commit"); if (was === "second") note = "double tap";
      tell(`hold ${sec(ms)}`, "you let go, so the recording stopped. the text goes in where your cursor is.");
    }
    log(ms, word, note);
    lastUp = ts; lastTap = tap && was !== "stop"; down = 0; role = "";
    redraw();
  }
  function cancel(why) {
    if (!down && !rec && !wait) return;
    kill();
    const had = !!rec;
    finish("cancel");
    if (down) { const ms = performance.now() - down; num(ms); log(ms, "press", "cancelled"); }
    else if (had && rows[0]) rows[0].note = "cancelled";
    down = wait = 0; role = ""; lastTap = false;
    tell("cancelled", why || (had ? "the recording is thrown away. nothing is written." : "nothing was recorded, and nothing is written."));
    redraw();
  }
  function log(ms, word, note) { rows.unshift({ ms, word, note, gap: joined, shown: source === "demo" }); rows.length = Math.min(rows.length, KEEP); rowsHtml(); }
  function rowsHtml() {
    if (!G) return;
    const li = (i, x, html) => `<li style="left:${x * 2}px;top:${(G.rows + i * G.step) * 2}px">${html}</li>`;
    const gap = G.tall ? 4 : 7;
    if (!rows.length && !down) {
      const s = { hybrid: ["a tap ends before the gate", "a hold goes past it"], hold: ["", "it ends when you let go"], toggle: ["any length will do", ""], double: ["the first tap", "the second, tap or hold"] }[mode];
      if (G.w < 260) { if (mode === "hybrid") s.splice(0, 2, "a tap stops short", "a hold goes past"); if (mode === "double") s[1] = "then tap or hold"; if (mode === "hold") s[1] = "until you let go"; }
      list.innerHTML = s.map((t, i) => (t ? li(i, (i && mode !== "double" ? X(900) : G.xg) + gap, t) : "")).join("");
      return;
    }
    const off = down ? 1 : 0;
    list.innerHTML = rows.slice(0, KEEP - off).map((r, i) => li(i + off, Math.max(X(r.ms), G.xg) + gap, `<b>${r.word} ${len(r.ms)}</b>${r.note && !(G.w < 260 && r.ms > 400) ? " " + r.note : ""}${r.shown && G.w >= 260 ? " (shown)" : ""}`)).join("");
  }

  /* ---------- drawing ---------- */
  function pipe(p, dots, fluid, dim) {
    const wall = 1 - 1.1 / G.R;
    for (const [x, y, s, q] of dots) {
      if (dim) { if (Math.abs(q) > wall && ((x + 4096) & 3) < 2) p.dotAt(x, y, 1); continue; }
      if (q < -wall) p.dotAt(x, y, 3);
      else if (q > wall) p.dotAt(x, y, p.paper ? 3 : 2);
      else { const f = fluid && fluid(s, x, y, q); f ? p.put(x, y, f[0], f[1]) : p.put(x, y, q < -0.4 ? 0.22 : q > 0.5 ? 0.16 : 0.05); }
    }
  }
  function collar(p, x, y, w, h) { p.box(x, Math.round(y - h / 2), w, h, (u, v) => (p.paper ? 0.35 + v * 0.6 : 0.95 - v * 0.75 - u * 0.1)); }
  function bulb(p, d, t, dim) {
    const { bx, r } = G, y0 = G.y0 + d * G.D, fill = V.bulb[d];
    // the hold bulb has a spout, so it only stays full while the key feeds it
    if (d > 0 && !dim) { p.box(bx - 2, y0 + r, 5, 5, (u) => (p.paper ? 0.4 + u * 0.5 : 0.9 - u * 0.7)); if (fill > 0.5) for (let k = 0; k < 2; k++) { const f = ((t / 420 + k / 2) % 1), y = y0 + r + 6 + f * f * 13; p.dotAt(bx, y, 2, "r"); p.dotAt(bx, y + 1, 2, "r"); p.dotAt(bx + 1, y + 1, 2, "r"); } }
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const q = Math.hypot(x, y) / r, X0 = bx + x, Y0 = y0 + y;
      if (q > 1.02) continue;
      const face = -x / r * 0.55 - y / r * 0.5;
      if (dim) { if (q > 0.94 && ((x + y) & 3) < 2) p.dotAt(X0, Y0, 1); continue; }
      if (q > 0.93) { p.dotAt(X0, Y0, face > -0.15 ? 3 : 2); continue; }
      const surf = r - 2 * r * fill + (fill < 0.98 ? Math.sin(x / 4 + t / 90) * 1.4 : 0);
      if (fill > 0.02 && y > surf) p.put(X0, Y0, red(p, 0.5 + face * 0.42 + Math.sin(x * 0.22 + Math.sin(y * 0.2 + t / 500) * 2 + t / 700) * 0.09 + (y - surf < 1.5 ? 0.3 : 0)), "r");
      else p.put(X0, Y0, clamp(0.05 + (q ** 3) * 0.26 - face * 0.08));
    }
    if (!dim) for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (x * x + y * y * 1.3 < (r > 15 ? 11 : 4)) p[p.paper ? "cut" : "dotAt"](bx - r * 0.42 + x, y0 - r * 0.45 + y, 3);
  }
  // the gate
  function valve(p, t) {
    const { xg, y0, V: r } = G, wet = (rec && rec !== "armed") || (V.end && V.front > xg), a = V.turn * 0.7, shut = mode === "double" && !rec && !V.end, W = G.R - 1.5;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const q = Math.hypot(x, y) / r, X0 = xg + x, Y0 = y0 + y;
      if (q > 1.02) continue;
      // the plug inside turns: open to the left, and to one of the two ways out. shut, it stands across the pipe
      const along = x * Math.cos(a) + y * Math.sin(a), off = Math.abs(-x * Math.sin(a) + y * Math.cos(a));
      const bore = shut ? Math.abs(x) < W && q < 0.72 : (x <= 0 && Math.abs(y) < W) || (along > 0 && off < W) || Math.hypot(x, y) < W;
      p.cut(X0, Y0);
      if (bore) wet && !shut && (V.end !== "cancel" || y / W > 1 - 2 * V.level) && !(V.end === "commit" && V.tail > xg) ? p.put(X0, Y0, red(p, 0.55 + Math.sin(along * 0.33 - t / 85) * 0.16 - y * 0.02), "r") : p.put(X0, Y0, 0.05);
      else if (q > 0.92) p.dotAt(X0, Y0, x + y < 4 ? 3 : 2);
      else if (q > 0.8) p.lit(X0, Y0, 0.3 - (x + y) / r * 0.15);
      else p.lit(X0, Y0, clamp(0.62 - (x * 0.42 + y * 0.48) / r));
    }
    collar(p, xg - r - 3, y0, 5, G.R * 2 + 8);
  }

  // red has its own light: on paper the shade is the darker ink, so the ramp turns round
  const red = (p, v) => clamp(p.paper ? 0.76 - (v - 0.5) * 0.75 : v);
  const near = (v, to, step) => (v < to ? Math.min(to, v + step) : Math.max(to, v - step));
  function draw(p, t, dt) {
    if (!G || G.w !== p.w) layout(p.w);
    const now = performance.now(), held = down ? Math.max(0, now - down) : 0, jump = calm.matches, g = G, step = jump ? 1e6 : dt;
    // key travel
    V.lift = jump ? (down ? DOWN : REST) : near(V.lift, down ? DOWN : REST, dt * (down ? 0.012 : 0.005));
    pic.style.setProperty("--drop", Math.round((REST - V.lift) * CE * g.S) * 2 + "px");
    // the red
    const run = (g.bx - g.x0) / 280 * step;
    if (rec === "armed") V.front = Math.min(X(held), g.xg - g.V + 2);
    else if (rec) { V.front = Math.min(g.bx, V.front + run); if (V.front >= g.bx - g.r) V.bulb[dir] = near(V.bulb[dir], 1, step / 130); }
    else if (V.end === "commit") { V.tail += run * 1.2; if (V.tail > g.bx - g.r * 2) V.bulb[dir] = near(V.bulb[dir], 0, step / 90); if (V.tail >= g.bx && !V.bulb[dir]) V.end = ""; }
    else if (V.end === "cancel") { V.level = near(V.level, 0, step / 800); V.bulb[dir] = Math.min(V.bulb[dir], V.level); if (!V.level) V.end = ""; }
    const aim = mode === "hold" || ((rec || V.end) && dir > 0) ? 1 : -1;
    V.turn = near(V.turn, aim, step / 45);
    if (down) num(held); else if (wait) num(now - wait, "ms gap");

    p.dust(g.tall ? 26 : 54, 4, 1);
    /* key: bed, stem and cap */
    p.shadow(g.cx, g.cy + 0.72 * g.S | 0, g.S * 1.42 | 0, "w", 0.4);
    Keycap.draw(p, g, V.lift);

    /* the wire */
    const wetAt = (s, x, y, q) => {
      const live = rec || V.end === "commit" || V.end === "cancel";
      if (live) {
        if (s > V.front || (V.end === "commit" && s < V.tail)) return 0;
        if (V.end === "cancel" && q < 0.72 - 1.45 * V.level) return 0;
        const tip = s > g.x0 && V.front - s < 2 && V.front < g.bx - g.r;
        return [red(p, tip ? 0.95 : 0.55 - q * 0.22 + Math.sin(x * 0.33 + y * 0.8 - t / 85) * 0.16), "r"];
      }
      const plain = role === "first" ? X(Math.min(held, GATE)) : wait ? lerp(g.x0, g.xg, 1 - (now - wait) / TWICE) : 0;
      return s < plain ? [role === "first" ? 0.8 : 0.42, "w"] : 0;
    };
    pipe(p, g.lead, (s, x, y, q) => wetAt(g.x0, x, y, q));
    if (g.tall) collar(p, 4, g.cy + 0.72 * g.S + 3 | 0, 17, 5); else collar(p, g.cx + PLATE * g.S - 4 | 0, g.cy + 4, 5, 19);
    const noUp = mode === "hold", noLo = mode === "toggle";
    pipe(p, g.way[-1], (s, x, y, q) => dir < 0 && wetAt(s, x, y, q), noUp);
    pipe(p, g.way[1], (s, x, y, q) => dir > 0 && wetAt(s, x, y, q), noLo);
    pipe(p, g.main, wetAt);
    collar(p, g.x0 - 2, g.y0, 4, g.R * 2 + 7);
    for (const [d, dim] of [[-1, noUp], [1, noLo]]) { if (!dim) collar(p, g.bx - g.r - 3, g.y0 + d * g.D, 5, g.R * 2 + 6); bulb(p, d, t, dim); }
    // 20 ms marks, and the line of the gate down through the rows
    for (let ms = 20; ms < 180; ms += 20) { const x = Math.round(X(ms)); for (let k = 0; k < (ms % 100 ? 3 : 6); k++) p.dotAt(x, g.y0 + g.R + 3 + k, 2); }
    const end = g.rows + g.step * (KEEP - 1) + 6;
    for (let y = g.y0 + g.V + 4; y < end; y++) if ((y & 3) < 2) p.dotAt(g.xg, y, 2);
    for (const ms of [0, 1000, LONG]) p.line(X(ms), end + 1, X(ms), end + 4, 2);
    valve(p, t);
    if (V.end === "cancel") for (let k = 0; k < 7; k++) { const f = clamp((1 - V.level) * 1.9 - k * 0.13), x = g.xg - 5 + hash(k) * 11; if (f > 0 && f < 1) { const y = g.y0 + g.V + 2 + f * f * 46; for (const [i, j] of [[0, 0], [0, 1], [1, 1], [0, 2], [1, 2]]) p.dotAt(x + i, y + j, 2, "r"); } }

    /* your hand, press by press */
    const trace = (i, ms, power, inkOf, open) => {
      const y = g.rows + i * g.step, x1 = Math.max(g.x0 + 2, X(ms)), h = 3;
      for (let x = g.x0; x < x1; x++) for (let j = -h; j <= h; j++) p.put(x, y + j, power * (0.75 - j * 0.08), inkOf);
      for (let j = -h - 1; j <= h + 1; j++) { p.dotAt(g.x0, y + j, power > 0.6 ? 3 : 2); if (!open) p.dotAt(x1, y + j, power > 0.6 ? 3 : 2, inkOf); }
    };
    if (!rows.length && !down) {
      const s = { hybrid: [140, 900], hold: [0, 900], toggle: [140, 0], double: [90, 110] }[mode];
      s.forEach((ms, i) => ms && trace(i, ms, 0.4));
    } else {
      const off = down ? 1 : 0;
      if (down) trace(0, held, 0.95, rec ? "r" : "w", true);
      rows.slice(0, KEEP - off).forEach((r, i) => {
        trace(i + off, r.ms, [0.9, 0.62, 0.46, 0.36, 0.28][i + off]);
        if (r.gap && i + off + 1 < KEEP) { const y = g.rows + (i + off) * g.step; for (let k = 0; k <= g.step; k++) p.dotAt(g.x0 - 6, y + k, 2); p.line(g.x0 - 6, y, g.x0 - 3, y, 2); p.line(g.x0 - 6, y + g.step, g.x0 - 3, y + g.step, 2); }
      });
    }
  }
  const scr = Ink.screen(canvas, { height: (w) => heightOf(Math.ceil(w / 2)) * 2, draw });
  const redraw = () => { rowsHtml(); scr.redraw(); };
  // with reduced motion nothing loops, but the measured bar is information, so it still prints while the key is down
  function beat() { if (!calm.matches || !(down || wait)) return; scr.redraw(); setTimeout(beat, 80); }

  /* ---------- hands ---------- */
  const stopDemo = () => { if (!demo) return; clearInterval(demo); demo = 0; kill(); if (down || rec || wait) { finish("cancel"); down = wait = 0; role = ""; } };
  let seen = false, by = "", clicked = 0;
  new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; if (!seen) { stopDemo(); if (down) cancel(); } }, { threshold: 0.35 }).observe(pic);
  const go = (e, who) => { stopDemo(); if (down) return; by = who; clicked = e.timeStamp; press(e.timeStamp, "you"); };
  const let_ = (e, who) => { if (by !== who) return; by = ""; clicked = e.timeStamp; release(e.timeStamp); };
  const drop = (why) => { if (by || (down && !demo)) { by = ""; cancel(why); } };
  key.addEventListener("pointerdown", (e) => { if (e.button || e.altKey) return; try { key.setPointerCapture(e.pointerId); } catch {} go(e, "pointer"); });
  addEventListener("pointerdown", () => by === "alt" && drop("the pointer joined in, so this is some other shortcut. the app steps aside."), true);
  key.addEventListener("pointerup", (e) => let_(e, "pointer"));
  key.addEventListener("pointercancel", () => by === "pointer" && drop());
  key.addEventListener("contextmenu", (e) => e.preventDefault());
  // a click with no press behind it comes from a screen reader or voice control: count it as one tap
  key.addEventListener("click", (e) => { if (e.detail || e.timeStamp - clicked < 700 || down) return; stopDemo(); const s = performance.now(); press(s, "you"); setTimeout(() => release(s + 120), 120); });
  key.addEventListener("blur", () => by === "key" && drop());
  const plain = (e) => !e.ctrlKey && !e.metaKey && !e.shiftKey;
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") { if (down || rec || wait) { clearInterval(demo); demo = 0; by = ""; cancel(); } return; }
    if (e.repeat) { if (by === "key" && document.activeElement === key && (e.key === " " || e.key === "Enter")) e.preventDefault(); return; }
    if (by === "alt" || (by === "key" && e.key !== "Tab")) return drop("another key joined in, so this is some other shortcut. the app steps aside.");
    if (e.key === "Alt") { if (seen && plain(e) && !e.target.closest?.("input,textarea,select,[contenteditable]")) go(e, "alt"); return; }
    if (document.activeElement === key && plain(e) && !e.altKey && (e.key === " " || e.key === "Enter")) { e.preventDefault(); go(e, "key"); }
  });
  addEventListener("keyup", (e) => {
    if (e.key === "Alt" && by === "alt") { e.preventDefault(); let_(e, "alt"); }
    else if ((e.key === " " || e.key === "Enter") && document.activeElement === key) { e.preventDefault(); let_(e, "key"); }
  });
  addEventListener("blur", () => drop("the window lost focus, so the key press was dropped."));

  const PLAY = { hybrid: [[140, 1500], [110, 1100], [860, 0]], hold: [[70, 1100], [860, 0]], toggle: [[140, 1500], [420, 0]], double: [[95, 150], [110, 1500], [100, 1100], [95, 150], [860, 0]] };
  function play() {
    stopDemo(); wipe();
    // own clock, so that press() clearing its timers never stops the show
    const plan = []; let at = performance.now() + 250;
    for (const [ms, rest] of PLAY[mode]) { plan.push([at, press], [at + ms, release]); at += ms + rest; }
    demo = setInterval(() => { const n = performance.now(); while (plan.length && n >= plan[0][0]) { const [, f] = plan.shift(); f(performance.now(), "demo"); } if (!plan.length) { clearInterval(demo); demo = 0; } }, 4);
  }
  function wipe() { kill(); down = wait = 0; rec = role = by = ""; lastTap = false; rows = []; V.end = ""; V.bulb[-1] = V.bulb[1] = 0; V.level = 1; still(); redraw(); }
  $("#show").onclick = play;
  $("#clear").onclick = () => { stopDemo(); wipe(); };
  Ink.tabs($(".tabs"), ["hybrid", "hold", "toggle", ["double", "double tap"]], (v) => {
    stopDemo(); mode = v;
    const T = TEXT[v], lab = (el, [a, b], off) => { el.innerHTML = `<b>${a}</b> ${b}`; el.classList.toggle("off", off); };
    $("#cap").innerHTML = `${T[0]} <b>${T[1]}</b>`;
    lab(up, T[2], v === "hold"); lab(lo, T[3], v === "toggle");
    wipe();
  });
})();
