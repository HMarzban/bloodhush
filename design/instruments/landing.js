/* The landing page. The headline is the engine's own transcript of the clip, so holding the key really dictates it. */
(() => {
  // The one thing to fill in when the release is public. Without it the buttons say so instead of leading nowhere.
  const SITE = { repo: "https://github.com/HMarzban/bloodhush", files: { mac: "Bloodhush-macos-arm64.dmg", linux: "bloodhush-linux-x86_64.tar.gz", windows: "bloodhush-windows-x86_64.zip" } };
  const $ = (id) => document.getElementById(id), { clamp, lerp, hash, ease, calm, move } = Ink, S = SPEECH, W = S.words, N = W.length;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), root = document.documentElement;
  Frames.sheet($("sheet"));

  /* ================= the first screen ================= */
  const say = $("say");
  say.innerHTML = `<span class="sr">${esc(S.text)}</span>` + W.map((w) => `<span class="w" aria-hidden="true">${esc(w.text)}</span>`).join(" ") + '<i id="caret" aria-hidden="true"></i>';
  const word = [...say.querySelectorAll(".w")], caret = $("caret"), spec = S.spec.map((r) => Array.from(r, (c) => parseInt(c, 36) / 35));
  const WIPE = 230, TAP = 220, TAIL = 4;
  let live = false, latched = false, began = 0, down = 0, ms = -1, heard = N, back = 0, pace = 1, art = "mark", own = null, turn = null, coming = null;
  const place = (k) => { // k words are on the page. the last of them is being said
    word.forEach((n, i) => { n.classList.toggle("out", i >= k); n.classList.toggle("on", live && i === k - 1); n.classList.toggle("tail", live && i < k - 1 && i >= k - 1 - TAIL && W[i].endMs > ms - 1100); });
    const at = word[k - 1]; if (at) at.after(caret); else say.prepend(caret);
  };
  const tell = (grey, white) => { $("tell").innerHTML = `${grey} ${white ? `<b>${white}</b>` : ""}`; };
  const LAYER = { tinyasr: "the pale plate is tinyasr, the speech model telegram published. it hears.", blood: "the red body is written in blood, a course for each of its 8 packages. it runs the app." };
  const show = (id) => { if (block.layer === id) return; block.layer = id; if (id) tell(LAYER[id]); else if (!live && art === "mark") idle(); if (calm.matches) rain.redraw(); };
  document.querySelectorAll("[data-layer]").forEach((a) => { const on = () => show(a.dataset.layer), off = () => show(null); a.addEventListener("pointerenter", (e) => e.pointerType !== "touch" && on()); a.addEventListener("pointerleave", off); a.addEventListener("focus", () => a.matches(":focus-visible") && on()); a.addEventListener("blur", off); });
  const finger = matchMedia("(pointer:coarse)").matches, idle = () => tell(own ? "tinyasr is in this page now." : finger ? "touch the block, or turn it." : "push the pins, turn it, or point at a layer.", own ? `hold the key and speak ${TONGUE}.` : finger ? "hold the key to hear it work." : "hold the key, or your own right option.");
  const start = () => {
    if (live) return; if (own) return talk(); clearInterval(back); hush(); hear.stop(); block.layer = null; live = true; latched = false; began = performance.now(); ms = -1; root.classList.add("live"); $("hold").firstElementChild.innerHTML = "let<br>go";
    tell("a real clip and the words tinyasr wrote, at the times it heard them. no sound.", "let go whenever you like."); tick();
  };
  const stop = () => {
    if (!live) return; if (turn) return quiet(); cancelAnimationFrame(raf); raf = 0; live = latched = false; root.classList.remove("live"); $("hold").firstElementChild.innerHTML = "hold<br>me"; place(heard);
    const s = clamp(ms / 1000, 0, S.durationMs / 1000).toFixed(1); tell(`${s} s, ${heard} ${heard === 1 ? "word" : "words"}. it stops the moment you do.`, heard < N ? "the rest comes back by itself." : "again?");
    // what was not said is typed back in, quietly
    back = setTimeout(() => { back = setInterval(() => { if (heard >= N) { clearInterval(back); return idle(); } place(++heard); }, calm.matches ? 1 : 34); }, 1500);
  };
  let raf = 0, told = -1;
  const tick = () => {
    if (!live) return; raf = requestAnimationFrame(tick); const t = performance.now() - began;
    if (t < WIPE && !calm.matches) { heard = Math.ceil(N * (1 - t / WIPE)); return place(heard); }
    ms = t - WIPE; let k = 0; while (k < N && W[k].startMs <= ms) k++;
    const key = k + (ms / 200 | 0) / 1e3; if (key !== told) { if (k !== heard && k) move.play(word[k - 1], [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], move.T.answer, 3, "::before"); heard = k; told = key; place(k); }
    if (ms > S.durationMs) stop();
  };
  const press = () => { if (down) return; down = performance.now(); if (live) { stop(); down = -1; return; } start(); };
  const lift = () => { const was = down; down = 0; if (was <= 0 || !live) return; if (turn && !turn.open) latched = true; /* the browser is still asking */ else if (performance.now() - was < TAP) { latched = true; tell("that was a tap, so it stays on. this is how the app works too.", "tap again to stop."); } else stop(); };
  const hold = $("hold");
  hold.addEventListener("pointerdown", (e) => { if (e.button) return; try { hold.setPointerCapture(e.pointerId); } catch { /* fine without */ } press(); });
  hold.addEventListener("pointerup", lift); hold.addEventListener("pointercancel", lift); hold.addEventListener("contextmenu", (e) => e.preventDefault());
  hold.addEventListener("keydown", (e) => { if ([" ", "Enter"].includes(e.key)) { e.preventDefault(); if (!e.repeat) press(); } });
  hold.addEventListener("keyup", (e) => { if ([" ", "Enter"].includes(e.key)) { e.preventDefault(); lift(); } }); hold.addEventListener("blur", () => down && lift());
  addEventListener("keydown", (e) => { document.querySelectorAll(`[data-key="${e.code}"]`).forEach((n) => n.classList.add("down")); if (e.code === "AltRight" && !e.repeat && scrollY < innerHeight) press(); else if (e.key === "Escape" && live) stop(); else if (e.altKey && e.code !== "AltRight" && down) { down = 0; stop(); } });
  addEventListener("keyup", (e) => { document.querySelectorAll(`[data-key="${e.code}"]`).forEach((n) => n.classList.remove("down")); if (e.code === "AltRight") lift(); });
  addEventListener("blur", () => { if (down) lift(); });

  /* the key itself */
  let G = null, up = Keycap.REST;
  Ink.screen($("key"), { height: 152, draw(p, t, dt) {
    if (!G) { const s = 26; G = { S: s, cx: p.w >> 1, cy: 56, cap: Keycap.bake(s, Keycap.capShape, -0.52, 1.4, 1.02), bed: Keycap.bake(s, Keycap.bedShape, -0.8, 1.2, Keycap.PLATE + 0.02) }; }
    const to = down > 0 || latched ? Keycap.DOWN : Keycap.REST; up = calm.matches ? to : up < to ? Math.min(to, up + dt * 0.006) : Math.max(to, up - dt * 0.013);
    p.shadow(G.cx, G.cy + 17, 36, "w", 0.4); Keycap.draw(p, G, up); hold.style.setProperty("--drop", Math.round((Keycap.REST - up) * Keycap.CE * G.S) * 2 + "px");
  } });

  /* ---- the block, and the rain that falls on it. words are roofs, so whatever is under a word stays dry ---- */
  const STREET = 30, SLOPE = 0.14, NP = Block.N, REST = Math.PI * 0.75, stage = $("stage"), block = Block(), logo = Word($("name"));
  let drops = [], hits = [], roofs = [], spot = { cx: 0, cy: 0, size: 5, floor: 0 }, touch = null, drag = null, spin = 0, loud = 0, arrived = 0, ear = null, born = null;
  const survey = () => {
    const o = $("rain").getBoundingClientRect(), lines = [];
    // a line of text is one roof, gaps and all, so no drop ever crosses a letter
    for (const n of [$("name"), ...(own ? $("you").querySelectorAll(".w") : word), ...document.querySelectorAll(".what, .lead, .desk .press, .go, .words .cap")]) {
      const r = n.getBoundingClientRect(); if (!r.width) continue;
      const text = n.classList.contains("w"), pad = r.height > 90 ? 4 : text ? 3 : 2, box = { a: (r.left - o.left) / 2 - 3, b: (r.right - o.left) / 2 + 3, y: (r.top - o.top) / 2 + pad, z: (r.bottom - o.top) / 2 + 2 }, same = text && lines.find((l) => l.text && Math.abs(l.y - box.y) < 6);
      if (same) { same.a = Math.min(same.a, box.a); same.b = Math.max(same.b, box.b); } else lines.push({ ...box, text });
    }
    roofs = lines;
    const r = stage.getBoundingClientRect(), w = r.width / 2, h = r.height / 2, size = Math.min(w / 51, h / 50, 7.4);
const top = (r.top - o.top) / 2, floor = Math.min(top + h - size * 4, o.height / 2 - STREET - 2); spot = { size, top, floor, cx: (r.left - o.left) / 2 + w * 0.57, cy: Math.max(top + h * 0.5 - size * 2, floor - size * 29) };
  };
  const fresh = (p, i, high) => {
    const big = i % 6 === 0, v = 170 + Math.random() * 150, n = 6 + Math.random() * 9 | 0;
    if (i % 9 === 4) return { aim: [Math.random() * NP | 0, Math.random() * NP | 0], v, n, big: true, y: spot.top - Math.random() * (high ? 300 : 120), x: 0, end: 0 };
    const x = Math.random() * (p.w + 80); let end = p.h - STREET + Math.random() * (STREET - 6), roof = false;
    for (const r of roofs) {
      const top = x - r.y * SLOPE, low = x - r.z * SLOPE;
      if (top >= r.a && top <= r.b) { if (r.y < end) { end = r.y; roof = true; } }
      else if (top > r.b && low < r.b) { const side = (x - r.b) / SLOPE; if (side < end) { end = side; roof = false; } } // blown against the end of a line
    }
    return { x, v, end, roof, y: high ? Math.random() * end : -10 - Math.random() * 90, n, big };
  };
  // the words again, as marks on the sheet below: same lengths, same order
  const lay = (words) => { const all = [[]], per = 38; let at = 0; words.forEach((w, i) => { const wide = w.length / per; if (at + wide > 1) { all.push([]); at = 0; } all.at(-1).push({ i, at, wide }); at += wide + 1 / per; }); return all; }, LINES = lay(W.map((w) => w.text));
  const sheet = () => own ? lay(said.slice(-24)).filter((l) => l.length).map((l) => l.map((k) => ({ ...k, on: live && k.i === Math.min(24, said.length) - 1 }))) : LINES.map((l) => l.filter((k) => k.i < heard).map((k) => ({ ...k, on: live && k.i === heard - 1 }))).filter((l) => l.length);
  // what sounds right now, low to high
  const bands = new Float32Array(NP), listen = (t) => {
    if (coming && !live) { for (let b = 0; b < NP; b++) bands[b] = clamp(coming.part * NP - b) * 0.55; return bands; } // the pins stand up as it arrives
    if (ear?.node) { ear.node.getFloatFrequencyData(ear.bins); const hz = ear.rate / 2 / ear.bins.length; for (let b = 0; b < NP; b++) { const f = 90 * 80 ** (b / NP), g = 90 * 80 ** ((b + 1) / NP); let top = -200; for (let k = Math.floor(f / hz); k <= Math.ceil(g / hz); k++) top = Math.max(top, ear.bins[k] ?? -200); bands[b] = clamp((top + 88 + b * 0.4) / 52); } return bands; }
    const now = live ? ms : art === "clip" ? (calm.matches ? 1560 : t % (S.durationMs + 1200)) : -1, row = spec[Math.floor(now / S.hopMs)]; if (!row) return null;
    for (let b = 0; b < NP; b++) bands[b] = row[Math.floor((b / NP) * S.bands)]; return bands;
  };
  const rain = Ink.screen($("rain"), {
    height: () => $("top").offsetHeight, smooth: true,
    draw(p, t, dt) {
      born ??= t; const still = calm.matches, ground = p.h - STREET, s = still ? 0 : dt / 1000, want = p.w * p.h / 700 | 0;
      if (!roofs.length) survey();
      if (Math.abs(drops.length - want) > 8) drops = Array.from({ length: want }, (_, i) => fresh(p, i, true));
      const row = listen(t), busy = live || art !== "mark" || !!coming; pace = still ? (live ? 0 : 1) : clamp(pace + (busy ? -s / 0.32 : s / 0.7));
      let peak = 0; if (row) for (const v of row) peak += v; loud = still ? peak / NP : lerp(loud, clamp(peak / NP * 2.2), 0.3);
      logo.shake((i, k) => (row && (live || !coming) ? loud * (0.25 + hash(i * 5 + k * 3 + (t / 70 | 0)) * 0.9) : 0), 9);
      // it turns by itself, slowly, until you take it
      if (!drag) { block.yaw += spin * s; spin *= Math.exp(-s * 2.4); block.yaw += still ? 0 : Math.cos(t / 2600) * 0.07 * s; }
      arrived = still ? 1 : Math.min(1, arrived + s / 0.9);
      block.step(t, dt, { row, touch, still, mark: busy ? 0 : ease(arrived), open: busy ? 1 : still ? (spot.size > 5 ? 0.5 : 0) : t - born < 2100 ? ease((t - born - 500) / 500) : drag ? 0.6 : 0, sheet: own ? clamp(said.length / 24) : heard / N });
      const drop = (d, i) => {
        if (d.aim) { const h = block.head(...d.aim); d.end = h.y; d.x = h.x + h.y * SLOPE; }
        d.y += d.v * s * pace;
        if (d.y >= d.end) { if (d.aim) block.push(...d.aim, -95, 1.1); if (hits.length < 160 && (d.aim || d.roof || d.end > ground)) hits.push({ x: d.x - d.end * SLOPE, y: d.end, t, roof: d.roof || d.aim }); d = drops[i] = fresh(p, i); if (d.aim) return; }
        // falling, a drop is a line. held still in the air, it is a bead
        const long = Math.round(d.n * pace), x = d.x - d.y * SLOPE;
        const from = d.aim ? spot.top : 0;
        if (long < 2) { if (d.y > from) { p.dotAt(x, d.y, 2); p.dotAt(x, d.y + 1, d.big ? 3 : 1); if (d.big) { p.dotAt(x + 1, d.y + 1, 2); p.dotAt(x + 1, d.y, 1); } } }
        else for (let j = 0; j < long; j++) if (d.y - j > from) p.dotAt(x + j * SLOPE, d.y - j, d.big ? 2 : 1);
      };
      drops.forEach((d, i) => { if (!d.aim) drop(d, i); });
      block.draw(p, { ...spot, t, still, loud, lines: sheet() });
      drops.forEach((d, i) => { if (d.aim) drop(d, i); });
      if (pace > 0) hits = hits.filter((h) => t - h.t < 200);
      for (const h of hits) { const k = Math.min(1, (t - h.t) / 200); if (h.roof) for (const [dx, dy] of [[-1, -0.9], [1, -1], [0.3, -1.4]]) p.dotAt(h.x + dx * (1 + k * 5), h.y + dy * (1 + k * 4 - k * k * 3), k < 0.5 ? 2 : 1); else for (const dx of [-1, 1]) for (let j = 0; j < 2; j++) p.dotAt(h.x + dx * (1 + k * 6) + j * dx, h.y, k < 0.5 ? 2 : 1); }
      p.mirror(ground + 1, STREET - 1, (j) => (still ? 0 : Math.sin(j * 0.8 + t / 420)) * (0.3 + j / 12));
    },
  });
  // your hand on it: over it pins rise, a click is a wave, a drag turns it
  const under = (e) => { const { x, y } = rain.at(e); return block.pick(x, y); }, spinTo = () => { const deg = Math.round(((block.yaw * 180 / Math.PI) % 360 + 360) % 360); stage.setAttribute("aria-valuenow", deg); stage.setAttribute("aria-valuetext", deg + " degrees"); if (calm.matches) rain.redraw(); };
  const wave = (i = NP / 2, j = NP / 2) => { block.push(i, j, 760, 2.4); };
  stage.addEventListener("pointermove", (e) => {
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y, dt = Math.max(8, e.timeStamp - drag.t); drag.far += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; drag.t = e.timeStamp; if (drag.far > 5) { touch = null; stage.classList.add("held"); block.yaw -= dx * 0.0085; if (e.pointerType === "mouse") block.tilt = clamp(block.tilt + dy * 0.002, 0.42, 0.8); spin = lerp(spin, -dx * 0.0085 / dt * 1000, 0.5); spinTo(); } return; }
    const at = under(e); touch = at?.on ? at : null; if (e.pointerType !== "touch" && !live) { const q = rain.at(e); show(touch ? null : block.under(q.x, q.y)); } if (touch && !calm.matches) block.push(touch.i, touch.j, 12, 2);
  });
  stage.addEventListener("pointerdown", (e) => { if (e.button) return; drag = { x: e.clientX, y: e.clientY, t: e.timeStamp, far: 0 }; spin = 0; try { stage.setPointerCapture(e.pointerId); } catch { /* fine without */ } });
  const loose = (e) => { if (!drag) return; if (drag.far <= 5 && e.type === "pointerup") { const at = under(e); if (at?.on) wave(at.i, at.j); else { const q = rain.at(e); if (!live) show(block.under(q.x, q.y)); } spin = 0; } else if (e.timeStamp - drag.t > 80) spin = 0; drag = null; stage.classList.remove("held"); if (e.pointerType !== "mouse") touch = null; };
  stage.addEventListener("pointerup", loose); stage.addEventListener("pointercancel", loose); stage.addEventListener("pointerleave", (e) => { touch = null; if (e.pointerType !== "touch") show(null); });
  stage.addEventListener("keydown", (e) => { const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key]; if (d) { e.preventDefault(); if (calm.matches) block.yaw += d * 0.2; else spin = clamp(spin + d * 0.9, -5, 5); spinTo(); } else if (["ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); block.tilt = clamp(block.tilt + (e.key === "ArrowUp" ? 0.05 : -0.05), 0.42, 0.8); spinTo(); } else if (["Enter", " "].includes(e.key)) { e.preventDefault(); if (!e.repeat) wave(); } });
  // your own voice, on the same pins. it is looked at and forgotten: nothing is kept, nothing is sent
  const hush = () => { if (art === "mark" || own) return; art = "mark"; ear?.stop?.(); ear = null; $("art").textContent = ASK; if (calm.matches) rain.redraw(); };
  const look = async () => {
    if (art !== "mark") { hush(); return idle(); } if (live) stop(); clearTimeout(back); place(heard = N);
    const mine = ear = {}; art = "asking"; $("art").textContent = "stop"; tell("your browser asks for the microphone.", "nothing is kept or sent.");
    let quit = null, room = null;
    try {
      const flow = await navigator.mediaDevices.getUserMedia({ audio: true });
      quit = () => flow.getTracks().forEach((k) => k.stop());
      if (ear !== mine) return quit();
      mine.stop = quit;
      room = new AudioContext();
      const node = room.createAnalyser(); node.fftSize = 1024; node.smoothingTimeConstant = 0.35; room.createMediaStreamSource(flow).connect(node); room.resume();
      Object.assign(mine, { node, rate: room.sampleRate, bins: new Float32Array(node.frequencyBinCount), stop() { quit(); room.close(); } }); art = "voice"; tell("this is you. low on the left, high on the right.", "it stays in this page and is not kept.");
    } catch { quit?.(); room?.close?.(); if (ear !== mine) return; mine.stop = null; art = "clip"; tell("no microphone here, so this is the clip.", "push the pins while it plays."); if (calm.matches) rain.redraw(); }
  };

  /* ---- and if this browser can: tinyasr itself, here in the page. from then on the red key is the real thing ---- */
  const SPEAKS = { en: "english", ru: "russian", uk: "ukrainian" }, lang = navigator.languages.map((l) => l.slice(0, 2)).find((l) => SPEAKS[l]) || "en", TONGUE = SPEAKS[lang], you = $("you"), able = Ear.able();
  const ASK = able ? `say it yourself, ${((Ear.bytes + 835969) / 2 ** 20).toFixed(1)} MiB` : "use my own voice"; let said = [];
  const write = (final, guess = []) => {
    said = [...final, ...guess]; const from = Math.max(0, said.length - 160); // a long speech keeps its end on the page
    you.innerHTML = said.slice(from).map((w, i) => `<span class="w${live && from + i === said.length - 1 ? " on" : from + i >= final.length ? " tail" : ""}">${esc(w)}</span>`).join(" ") + (said.length ? "" : `<span class="cue">${live ? "speak now." : "your words."}</span>`) + '<i aria-hidden="true"></i>';
    you.scrollTop = you.scrollHeight; if (calm.matches) rain.redraw();
  };
  const talk = () => {
    const me = turn = { open: false }; hear.stop(); block.layer = null; live = true; latched = false; root.classList.add("live"); $("hold").firstElementChild.innerHTML = "let<br>go"; write([]); you.setAttribute("aria-live", "off");
    tell("your browser opens the microphone.", "nothing you say leaves this page.");
    own.start((e) => { if (turn !== me) return; write(e.final, e.guess); if (e.lost) stop(); }, (room, source) => {
      const node = room.createAnalyser(); node.fftSize = 1024; node.smoothingTimeConstant = 0.35; source.connect(node); ear = { node, rate: room.sampleRate, bins: new Float32Array(node.frequencyBinCount) };
    }).then((on) => { if (!on || turn !== me) return; me.open = true; tell("this is you, and tinyasr is writing.", latched ? "tap the key when you are done." : "let go when you are done."); }).catch(() => { if (turn !== me) return; still(); tell("the browser gave no microphone.", "allow it beside the address, then hold the key again."); });
  };
  const still = () => { turn = null; ear = null; live = latched = false; root.classList.remove("live"); $("hold").firstElementChild.innerHTML = "hold<br>me"; };
  const quiet = async () => {
    const engine = own; still(); const after = said; write(after); tell("the microphone is off.", "tinyasr reads the sentence once more.");
    try {
      const text = await engine.stop(), words = text.split(/\s+/).filter(Boolean); if (own !== engine || live) return;
      you.setAttribute("aria-live", "polite"); write(words); survey(); drops = []; const { sound, busy } = engine.stats || {};
      if (words.length) tell(`${words.length} ${words.length === 1 ? "word" : "words"}. ${(sound / 1000).toFixed(1)} s of sound took this browser ${(busy / 1000).toFixed(1)} s of work.`, "hold the key and go on."); else tell("it heard no words.", "come a little closer and try again.");
    } catch { if (own === engine) leave("the engine stopped, so this is the clip again."); }
  };
  const leave = (why) => { if (turn) still(); own?.free(); own = null; said = []; you.hidden = true; $("line").classList.remove("own"); $("art").textContent = ASK; place(heard = N); survey(); drops = []; why ? tell(why, "hold the key to hear it work.") : idle(); if (calm.matches) rain.redraw(); };
  const fetchIt = async () => {
    const me = coming = { part: 0, off: new AbortController() }; let told = -1; $("art").textContent = "stop";
    const say = (n) => { if (!live && n !== told) { told = n; tell(`tinyasr is coming into this page, ${n}%.`, "nothing you say will leave it."); if (calm.matches) rain.redraw(); } }; say(0);
    try {
      const engine = await Ear.load({ base: you.dataset.ear, lang, signal: me.off.signal, onprogress: ({ done, total }) => { me.part = done / total; say(Math.floor(me.part * 100)); } });
      if (coming !== me) return engine.free(); if (live) stop(); clearTimeout(back); clearInterval(back); coming = null; own = engine; you.hidden = false; $("line").classList.add("own"); write([]); $("art").textContent = "back to the clip"; survey(); drops = []; idle();
    } catch { if (coming !== me) return; coming = null; $("art").textContent = ASK; tell("it did not arrive.", "check your connection and try again."); }
  };
  $("art").textContent = ASK; $("art").className = able ? "btn" : "act";
  $("art").onclick = () => { if (!able) return look(); if (own) return leave(); if (coming) { const c = coming; coming = null; c.off.abort(); $("art").textContent = ASK; return idle(); } if (live) stop(); fetchIt(); };
  addEventListener("pagehide", () => own && turn && stop());
  document.addEventListener("visibilitychange", () => { if (document.hidden && turn) { down = 0; stop(); } else if (document.hidden && art !== "mark") { hush(); idle(); } });
  new ResizeObserver(() => { survey(); drops = []; rain.resize(); }).observe($("top"));
  if (calm.matches) setInterval(() => { if (live) rain.redraw(); }, 160);
  idle(); document.fonts.ready.then(() => { survey(); drops = []; if (calm.matches) rain.redraw(); });

  /* ================= one breath, five places ================= */
  // Every result was made by post_process in packages/core_context, run on this sentence with each profile.
  const TOKENS = "um |rename |the |branch |to |main |no |wait |rename |the |branch |to |release, |uh |and |push |it |before |lunch|.".split("|"), FILL = [0, 13], TWICE = [1, 2, 3, 4, 5, 6, 7], STOP = TOKENS.length - 1;
  const PLACES = {
    code: ["code editor", { cut: [...FILL, ...TWICE, STOP], cap: 1 }, "only the correction is left, and no full stop."],
    shell: ["terminal", { cut: [...FILL, ...TWICE, STOP], cap: 0 }, "the same, without the capital. a shell would mind."],
    chat: ["chat, mail", { cut: [...FILL, ...TWICE], cap: 1 }, "a whole sentence, for people."],
    notes: ["meeting notes", { cut: FILL, cap: 1 }, "in minutes a change of mind stays on the record."],
    raw: ["word for word", { cut: [], cap: 0 }, "just as you said it, um and all."],
  };
  $("spoken").textContent = TOKENS.join(""); $("typed").innerHTML = TOKENS.map((t, i) => `${i === STOP - 1 ? '<span style="white-space:nowrap">' : ""}<span class="tok" data-i="${i}">${t}</span>`).join("") + "</span>" + '<i id="caret2" aria-hidden="true"></i>';
  const toks = [...$("typed").querySelectorAll(".tok")], measure = () => toks.forEach((n) => { n.style.maxWidth = "none"; const cut = n.classList.contains("cut"); n.classList.remove("cut"); n.style.setProperty("--w", Math.ceil(n.scrollWidth + 1) + "px"); n.classList.toggle("cut", cut); n.style.maxWidth = ""; });
  let later = 0;
  const go = (id, quick) => {
    const [, { cut, cap }, rule] = PLACES[id], first = TOKENS.findIndex((_, i) => !cut.includes(i)); clearTimeout(later);
    $("rule").textContent = rule; for (const k in stand) stand[k].live(k === id);
    const settle = () => { toks.forEach((n, i) => { n.classList.remove("gone"); n.classList.toggle("cut", cut.includes(i)); n.setAttribute("aria-hidden", cut.includes(i)); n.textContent = cap && i === first ? TOKENS[i][0].toUpperCase() + TOKENS[i].slice(1) : TOKENS[i]; }); };
    // first you see what goes, struck out. then it goes
    if (quick || calm.matches) return settle(); toks.forEach((n, i) => { if (!cut.includes(i)) n.classList.remove("cut"); n.classList.toggle("gone", cut.includes(i) && !n.classList.contains("cut")); }); later = setTimeout(settle, 420);
  };
  document.fonts.ready.then(measure); let first = true; const stand = {};
  Ink.tabs($("where"), Object.entries(PLACES).map(([k, v]) => [k, v[0]]), (v) => { go(v, first); first = false; });
  // the cursor, the red bar, stands on the thing you chose
  for (const b of $("where").children) { const c = document.createElement("canvas"); b.prepend(c); stand[b.dataset.v] = Things.mount(c, b.dataset.v); } stand.code.live(true);
  new ResizeObserver(measure).observe($("typed").parentElement);

  /* ================= how it hears ================= */
  $("whole").textContent = "in the end it wrote: " + S.text;
  const hear = Hearing({ canvas: $("hear"), slider: $("bed"), text: $("wrote"), fixes: $("fixes"), button: $("again"), tell: $("heard") }); $("bed").setAttribute("aria-valuemax", TAKE.steps.length - 1); hear.onplay = () => stop();

  /* ================= what it is built of ================= */
  const PK = Holes.PACKS, box = $("packs"), REST_SAY = `every cord is something a package declared. a course of stone is 100 lines of code. <b>${finger ? "touch a package, or drag the plug to one." : "pick a package, or drag the plug to one."}</b>`;
  box.innerHTML = PK.map((k, i) => `<button type="button" role="option" aria-selected="false" data-id="${k.id}" tabindex="${i ? -1 : 0}"><b>${k.id}</b><span>${k.does}</span><em${k.may?.length ? "" : ' class="none"'}>${k.may ? k.may.join(", ") || "nothing" : "not stated"}</em></button>`).join("");
  const rows = [...box.children], rowOf = (id) => rows.find((n) => n.dataset.id === id), sayPack = (k, tried) => {
    const lines = `<b class="plain">${k.id}</b>, ${k.lines.toLocaleString("en")} lines. it ${k.does}. `;
    $("touch").innerHTML = lines + (k.may === null ? "it stands under the others and states no limits of its own." : tried ? (k.may.length ? `it declares ${k.may.join(" and ")}, but not the network. the plug finds no hole.` : "it declares nothing, so the plug finds no hole.") : k.may.length ? `it declares ${k.may.join(" and ")}.` : "it declares nothing: no files, no clock, no network.");
  };
  let mine = null;
  const holes = Holes($("holes"), { pick(id, sure) { rows.forEach((n) => n.classList.toggle("over", n.dataset.id === id)); if (sure) take(id); else if (id) sayPack(PK.find((k) => k.id === id)); else mine ? sayPack(PK.find((k) => k.id === mine), true) : ($("touch").innerHTML = REST_SAY); }, tried(id) { if (mine === id || !mine) sayPack(PK.find((k) => k.id === id), true); } });
  const take = (id, focus) => { mine = id; rows.forEach((n) => { const on = n.dataset.id === id; n.setAttribute("aria-selected", on); n.tabIndex = on ? 0 : -1; if (on && focus) n.focus(); }); holes.show(id); sayPack(PK.find((k) => k.id === id)); holes.knock(id); };
  box.addEventListener("click", (e) => { const n = e.target.closest("button"); if (n) take(n.dataset.id); });
  box.addEventListener("keydown", (e) => { const i = rows.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key]; if (to === undefined) { if (e.key === "Escape" && mine) { mine = null; rows.forEach((n) => n.setAttribute("aria-selected", false)); holes.show(null); $("touch").innerHTML = REST_SAY; } return; } e.preventDefault(); take(rows[(to + rows.length) % rows.length].dataset.id, true); });
  $("touch").innerHTML = REST_SAY;
  const count = Gear.flap($("count"), { cells: 1, text: "0" });
  const foreign = () => performance.getEntriesByType("resource").filter((r) => { try { const u = new URL(r.name); return /^(https?|wss?):$/.test(u.protocol) && u.host !== location.host; } catch { return false; } }).length;
  const net = () => { count.set(String(Math.min(9, foreign()))); $("net").textContent = navigator.onLine ? "" : "you are offline right now, and it all works."; };
  net(); addEventListener("online", net); addEventListener("offline", net); try { new PerformanceObserver(net).observe({ type: "resource" }); } catch { /* old browser: the first count stands */ }

  /* ================= take it ================= */
  const link = (f) => `${SITE.repo.replace(/\/+$/, "")}/releases/latest/download/${f}`, MIB = 2 ** 20, CORE = (1936861 + 3877996 + 714826) / MIB, APP = 2187130 / MIB;
  $("state").textContent = SITE.repo ? "one app and one language pack, nothing to sign up for." : "one app and one language pack, nothing to sign up for. it is not released yet.";
  const get = (k, main) => (SITE.repo ? `<a class="btn ${main}" href="${link(SITE.files[k])}">download</a>` : `<button class="btn ${main}" type="button" disabled>not out yet</button>`);
  Things.mount($("mac"), "laptop", { size: 240, near: $("take") });
  $("files").innerHTML = get("mac", "main") + "<span>for mac: apple silicon, macos 15 or later, 2.19&nbsp;MB.</span>";
  $("others").innerHTML = "linux and windows, x86_64: built, but never run on a real machine." + (SITE.repo ? ` <a href="${link(SITE.files.linux)}">linux</a> <a href="${link(SITE.files.windows)}">windows</a>` : "");
  $("toget").textContent = SITE.repo ? "get bloodhush" : "see the download"; $("offer").textContent = "free and open source. 2.19 MB for mac, plus your language." + (SITE.repo ? "" : " not out yet.");
  let shown = 0, roll = 0;
  const bill = () => {
    const k = Tongue.pack(Tongue.byHand ? Tongue.now.id : Tongue.wants.find((w) => Tongue.pack(w)) || "en") || Tongue.pack("en"), names = [...new Set(k[2].map((l) => LANGS.names[l][0].replace(/ \(.*/, "")))], pack = k[1] / MIB, to = APP + CORE + pack;
    $("bill").innerHTML = `is the whole download. ${APP.toFixed(2)} for the app, ${CORE.toFixed(2)} for three small models, and <b>${pack.toFixed(2)}</b> for ${names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0]}.`;
    // the figure runs to its new value in a few hard steps
    clearInterval(roll); const was = shown; let i = 0; const put = (v) => { shown = v; $("total").textContent = v.toFixed(2); }; if (!was || calm.matches) return put(to); roll = setInterval(() => { i++; put(i > 7 ? to : lerp(was, to, ease(i / 8))); if (i > 7) clearInterval(roll); }, 45);
  };
  Tongue.picker($("mine")); Tongue.on((t) => { bill(); Frames.speak(t.id); }); bill();

  $("ask").innerHTML = [
    ["is this made by telegram?", "no. telegram published the speech model, tinyasr, in december 2026 under apache 2.0, and telegram for android uses it. bloodhush is a separate app that uses the same open model. telegram did not make it and does not endorse it."],
    ["why blood?", "the project had two goals: build an app in blood, and use tinyasr in it. blood is memory-safe and has no garbage collector. our blood code uses no <b>std.Unsafe</b>, and its 114 tests also run under the address sanitizer. the language is still early, and so is this app."],
    ["how do i open it the first time?", "drag bloodhush to applications and open it. apple has not checked this build, so macos stops it once: allow it in system settings, under privacy &amp; security. then it asks for the microphone, for input monitoring to notice the key, and for accessibility to put the text at your cursor."],
    ["can it write down a recording?", "yes. on a mac it reads mp3, m4a, flac, wav and more, elsewhere wav. it gives you plain text, markdown, subtitles or json with a time for every word."],
    ["when is it not the right tool?", "when you say many rare names and do not want to list them. on a clip of 17 words, full of technical names, it got 41.18% of the words wrong. with those names in its vocabulary, 5.88%. we have only measured this in english, with a computer voice. it also needs a mac with apple silicon today."],
  ].map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("");

  /* ================= the end: the name, still listening ================= */
  const last = Word($("last"), {}), svg = last.svg; let push = 0, run = 0;
  const shake = () => { push *= 0.93; last.shake((i, k) => (hash(i * 9 + k + (performance.now() / 70 | 0)) * 1.6 - 0.3) * push, 5); if (push > 0.02) run = requestAnimationFrame(shake); else { run = 0; last.shake(() => 0); } };
  svg.addEventListener("pointermove", (e) => { if (calm.matches) return; push = Math.min(1, push + Math.hypot(e.movementX, e.movementY) / 220); if (!run) run = requestAnimationFrame(shake); });
  const reach = () => last.tail(SHAPES.word.w + 6000); reach();

  window.LANDING = { repo: SITE.repo, press, lift, get state() { return { own: !!own, coming: coming?.part ?? null, said: said.length, live, latched, heard, ms, pace, art, layer: block.layer, total: shown, yaw: block.yaw, tilt: block.tilt, energy: block.energy, open: block.open, cost: rain.cost, spot }; }, block, hear, holes };
})();
