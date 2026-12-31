/* reading.html: a sheet of sound, the text written from it, and the vein between them. */
(() => {
  const $ = (id) => document.getElementById(id), { clamp, lerp, ease, hash, calm, BAYER } = Ink;
  const S = SPEECH, W = S.words, G = S.segments, N = W.length, LAST = G.length - 1;
  const segOf = W.map((w) => G.findIndex((g) => w.startMs >= g.startMs && w.endMs <= g.endMs));
  const num = (n) => n.toLocaleString("en-US");
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const stacked = matchMedia("(max-width:820px)");
  let now = 0, moved = -1e4, format = "md", playing = false, heard = Infinity, list = 0;

  /* ---------- the five formats, in the shapes the app exports ---------- */
  const two = (n, l = 2) => String(n).padStart(l, "0");
  const stamp = (ms, dot) => `${two(ms / 36e5 | 0)}:${two((ms / 6e4 | 0) % 60)}:${two((ms / 1e3 | 0) % 60)}${dot}${two(ms % 1e3, 3)}`;
  const cue = (g, dot) => `${stamp(g.startMs, dot)} --> ${stamp(g.endMs, dot)}`;
  const seconds = Math.floor(S.durationMs / 1000);
  const file = {
    txt: () => S.text,
    md: () => `# Transcript\n\n- **Language:** en\n- **Duration:** ${seconds}s\n- **Words:** ${N}\n\n---\n\n${S.text}\n`,
    srt: () => G.map((g, i) => `${i + 1}\n${cue(g, ",")}\n${g.text}\n\n`).join(""),
    vtt: () => "WEBVTT\n\n" + G.map((g) => `${cue(g, ".")}\n${g.text}\n\n`).join(""),
    json: () => JSON.stringify({ durationMs: S.durationMs, lang: "en", wordCount: N, segments: G, words: W }, null, 2),
  };

  const word = (i) => `<span class="w" role="button" tabindex="-1" data-i="${i}">${esc(W[i].text)}</span>`;
  const say = (s) => W.map((_, i) => i).filter((i) => s == null || segOf[i] === s).map(word).join(" ");
  const line = (html, d, more = "") => `<p${d == null ? "" : ` class="in" style="--d:${d}"`}${more}>${html}</p>`;
  const cues = (dot, index) => G.map((g, s) => `<div data-s="${s}">${index ? line(`<s>${s + 1}</s>`) : ""}${line(`<u>${stamp(g.startMs, dot)}</u> <s>--&gt;</s> <u>${stamp(g.endMs, dot)}</u>`)}${line(say(s))}${s < LAST ? line("") : ""}</div>`).join("");
  const key = (k, v) => `<u>"${k}"</u><s>:</s> ${v}`, lit = (v) => `<em>${v}</em>`, comma = "<s>,</s>";
  const view = {
    txt: () => line(say()),
    md: () => line("<s>#</s> <b>Transcript</b>") + line("") + [["Language", "en"], ["Duration", seconds + "s"], ["Words", N]].map(([k, v]) => line(`<s>- **</s>${k}:<s>**</s> ${v}`)).join("") + line("") + line("<s>---</s>") + line("") + line(say()),
    srt: () => cues(",", true),
    vtt: () => line("<s>WEBVTT</s>") + line("") + cues(".", false),
    json: () => line("<s>{</s>") + line([key("durationMs", lit(S.durationMs)), key("lang", '"en"'), key("wordCount", lit(N))].join(comma + " ") + comma, 1)
      + line(`<u>"segments"</u><s>: [</s>`, 1)
      + G.map((g, s) => `<div data-s="${s}">${line(`<s>{</s> ${key("startMs", lit(g.startMs))}${comma} ${key("endMs", lit(g.endMs))}${comma} <u>"text"</u><s>:</s>`, 2)}${line(`"${say(s)}" <s>}${s < LAST ? "," : ""}</s>`, 3)}</div>`).join("")
      + line("<s>],</s>", 1) + line(`<u>"words"</u><s>: [</s>`, 1) + `<div id="rows"></div>` + line("<s>]</s>", 1) + line("<s>}</s>"),
  };
  /* json prints three of the thirty word records and says how many it leaves out */
  const rows = () => {
    const box = $("rows"); if (!box) return;
    list = clamp(list, now - 2, now); list = clamp(list, 0, N - 3);
    const left = (n, where, also = "") => line(`<u>${n ? `… ${n} more ${where}.` : `… none ${where}.`}${also}</u>`, 2);
    box.innerHTML = left(list, "above") + [0, 1, 2].map((k) => { const i = list + k, w = W[i]; return line(`<s>{</s> ${key("text", `"${esc(w.text)}"`)}${comma} ${key("startMs", lit(w.startMs))}${comma} ${key("endMs", lit(w.endMs))} <s>}${i < N - 1 ? "," : ""}</s>`, 2, ` data-i="${i}"`).replace('class="in', `class="row in${i === now ? " on" : ""}${W[i].startMs > heard ? " late" : ""}`); }).join("") + left(N - 3 - list, "below", " \"join\" is not shown.");
  };

  /* ---------- the sheet ---------- */
  const TOP = 5, GAP = 7, TAB = 7, EDGE = 5;
  const CUT = [0, ...G.slice(1).map((g, i) => (G[i].endMs + g.startMs) / 2), S.durationMs];
  const spec = S.spec.map((r) => Array.from(r, (c) => parseInt(c, 36) / 35));
  let scale = 1, field, blank, pic = { w: 0, h: 0 };
  const segAt = (ms) => { let s = 0; while (s < LAST && ms >= CUT[s + 1]) s++; return s; };
  const yOf = (ms, s = segAt(ms)) => TOP + s * GAP + ms / scale;
  const msOf = (y) => { for (let s = LAST; s > 0; s--) if (y >= yOf(CUT[s], s) - GAP / 2) return Math.max(CUT[s], (y - TOP - s * GAP) * scale); return Math.max(0, (y - TOP) * scale); };
  const level = (ms, u) => {
    const f = clamp(ms / S.hopMs, 0, spec.length - 1), b = clamp(u) * (S.bands - 1), i = f | 0, j = b | 0, a = spec[i], c = spec[Math.min(i + 1, spec.length - 1)], k = Math.min(j + 1, S.bands - 1);
    return lerp(lerp(a[j], a[k], b - j), lerp(c[j], c[k], b - j), f - i);
  };
  const press = (e) => 1.3 * e ** 1.55;
  const rough = (n, seed) => { const a = n / 5 | 0, t = n / 5 - a; return lerp(hash(a + seed), hash(a + 1 + seed), t) * 4.4 + hash(n * 3 + seed) * 1.6; };
  /* shade of a sheet lit from the top left: only near its edges, so the print stays readable */
  const shade = (l, t, r, b, k = document.documentElement.dataset.theme === "paper" ? 0.6 : 1) => k * (0.3 * Math.exp(-l / 2.5) + 0.2 * Math.exp(-t / 2) + 0.75 * Math.exp(-r / 7) + 0.6 * Math.exp(-b / 4) + 0.7 * Math.exp(-(r + b * 1.5) / 26)) + (k < 1 && Math.min(t, b) < 1 ? 0.5 : 0);
  /* a dot of a printed sheet: ink 0..1 is dark on white in both themes */
  const print = (p, x, y, ink) => { const on = ink > BAYER[y & 7][x & 7]; if (p.paper ? on : !on) p.dotAt(x, y, 3); };
  const build = (p) => {
    pic = { w: p.w, h: p.h, paper: p.paper };
    scale = S.durationMs / (p.h - TOP - 12 - LAST * GAP);
    const x1 = p.w - TAB; field = new Float32Array(p.w * p.h).fill(-1); blank = new Float32Array(p.w * p.h);
    for (let s = 0; s <= LAST; s++) {
      const a = yOf(CUT[s], s), b = yOf(CUT[s + 1], s);
      for (let x = EDGE; x < x1; x++) {
        const top = Math.round(s ? a + rough(x, s * 90) : a), end = Math.round(s < LAST ? b - rough(x, s * 90 + 40) : b);
        for (let y = top; y < end; y++) {
          const u = (x - EDGE - 10) / (x1 - EDGE - 20), e = u < 0 || u > 1 ? 0 : level((y - TOP - s * GAP) * scale, u);
          const dim = shade(x - EDGE, y - top, x1 - 1 - x, end - 1 - y);
          blank[y * p.w + x] = clamp(dim, 0, 0.97); field[y * p.w + x] = clamp(press(e) + dim * (1 - e), 0, 0.97);
        }
      }
    }
    marks();
  };
  const span = (i) => { const a = Math.round(yOf(W[i].startMs, segOf[i])); return [a, Math.max(a + 2, Math.round(yOf(W[i].endMs, segOf[i])))]; };
  const sound = Ink.screen($("sound"), {
    height: () => (stacked.matches ? 520 : 776), live: false,
    draw(p) {
      if (pic.w !== p.w || pic.h !== p.h || pic.paper !== p.paper) build(p);
      const x1 = p.w - TAB, stop = playing && !calm.matches ? yOf(Math.min(heard, S.durationMs)) : playing ? span(now)[1] : Infinity;
      // thin shadow under the last piece, then the paper with its print
      p.shadow(p.w * 0.54, p.h - 11, p.w * 0.44 | 0, "w", p.paper ? 0.5 : 0.34);
      for (let y = 0; y < p.h; y++) for (let x = EDGE; x < x1; x++) {
        const v = field[y * p.w + x];
        if (v >= 0) { p.cut(x, y); print(p, x, y, y > stop ? blank[y * p.w + x] : v); }
      }
      // one tab per word on the edge of the sheet, as long as the word
      for (let i = 0; i < N; i++) {
        if (W[i].startMs > heard) continue;
        const [a, b] = span(i), n = b - a > 3 ? b - 1 : b;
        for (let y = a; y < n; y++) for (let x = x1 + 1; x < x1 + 4; x++) p.dotAt(x, y, 2, i === now ? "r" : "w");
      }
      // the chosen word: the same print on red
      const [a, b] = span(now), run = calm.matches ? 1 : ease((performance.now() - moved) / 260);
      for (let y = a; y < Math.min(b, Math.max(stop, a + 2)); y++) {
        const from = 1 + hash(y * 5 + now) * 3, to = lerp(from, p.w - 1, run);
        for (let x = from | 0; x < to; x++) {
          const v = x >= EDGE + 10 && x < x1 - 10 ? level((y - TOP - segOf[now] * GAP) * scale, (x - EDGE - 10) / (x1 - EDGE - 20)) : 0;
          if (press(v) * 0.86 <= BAYER[y & 7][x & 7]) p.dotAt(x, y, 2, "r");
          else if (p.paper) p.dotAt(x, y, 3); else p.cut(x, y);
        }
      }
      if (playing && !calm.matches) for (let x = 0; x < p.w; x++) { p.dotAt(x, stop, 3, "r"); p.dotAt(x, stop + 1, 2, "r"); }
    },
  });
  /* seconds, down the left side */
  function marks() {
    const box = $("sheet"); box.querySelectorAll("i").forEach((n) => n.remove());
    for (let s = 0; s * 1000 < S.durationMs; s++) { const n = document.createElement("i"); n.ariaHidden = "true"; n.textContent = s + " s"; n.style.top = yOf(s * 1000) * 2 + (s ? 0 : 5) + "px"; box.append(n); }
  }

  /* ---------- the vein ---------- */
  /* ends(): x0,y0 on the sheet; x1,y1 where the text column begins; x2 the near edge of the word. It runs under the line, never over a word. */
  function vein(stage, ends) {
    let from = null, to = null, cur = null, t0 = 0, path = [], known = "";
    const trace = (e) => {
      const id = Object.values(e).map((v) => v.toFixed(1)).join(); if (id === known) return; known = id;
      const k = (e.x1 - e.x0), q = [[e.x0, e.y0], [e.x0 + k * 0.62, e.y0], [e.x0 + k * 0.38, e.y1], [e.x1, e.y1]], raw = [];
      for (let i = 0; i <= 160; i++) { const t = i / 160, m = 1 - t; raw.push([0, 1].map((c) => m * m * m * q[0][c] + 3 * m * m * t * q[1][c] + 3 * m * t * t * q[2][c] + t * t * t * q[3][c])); }
      raw.push([e.x2, e.y1]);
      path = []; let [x, y] = raw[0], s = 0;
      for (const [nx, ny] of raw) { const d = Math.hypot(nx - x, ny - y), n = Math.ceil(d * 2) || 1; for (let i = 1; i <= n; i++) path.push([lerp(x, nx, i / n), lerp(y, ny, i / n), s + d * i / n]); s += d; x = nx; y = ny; }
    };
    const scr = Ink.screen(stage.querySelector(".vein"), {
      height: () => stage.offsetHeight,
      draw(p, t) {
        if (!to || stacked.matches) return;
        const k = calm.matches || !from ? 1 : ease((performance.now() - t0) / (playing ? 150 : 280));
        cur = {}; for (const n in to) cur[n] = k === 1 ? to[n] : lerp(from[n], to[n], k);
        trace(cur);
        const lo = Math.min(cur.x0, cur.x1) + 8, wide = Math.abs(cur.x1 - cur.x0) - 14;
        for (let i = 0; i < p.h / 16; i++) p.dotAt(lo + hash(i * 3 + 2) * wide, hash(i * 7 + 5) * p.h, 1);
        const full = path.at(-1)?.[2] || 1, beat = calm.matches ? -99 : (t / 1000) * 46;
        for (const pass of [0, 1]) for (const [x, y, s] of path) {
          const near = ((s - beat) % 110 + 110) % 110, swell = calm.matches ? 0 : Math.exp(-(((near - 55) / 9) ** 2));
          const r = lerp(1.7, 1.1, clamp(s / Math.min(full, 160))) + swell * lerp(0.9, 0.4, clamp(s / 160));
          if (pass === 0) { for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (i * i + j * j <= r * r) p.dotAt(Math.round(x + i), Math.round(y + j), 2, "r"); }
          else if (swell > 0.45) p.dotAt(Math.round(x), Math.round(y), 3, "r");
        }
      },
    });
    const measure = (glide = true) => {
      const e = ends(stage.getBoundingClientRect()); if (!e) return;
      for (const n in e) e[n] /= 2;
      from = glide ? cur : null; to = e; t0 = performance.now(); scr.redraw();
    };
    return { measure, fit() { scr.resize(); measure(false); } };
  }
  const doc = $("doc"), at = (i) => doc.querySelector(`.w[data-i="${i}"]`);
  const main = vein($("stage"), (o) => {
    const w = at(now)?.getBoundingClientRect(), c = $("sound").getBoundingClientRect(), d = doc.getBoundingClientRect(); if (!w || !field) return;
    const [a, b] = span(now);
    return { x0: c.right - o.left - 3, y0: c.top - o.top + (playing ? a * 2 + 2 : a + b - 1), x1: Math.min(d.left, w.left) - o.left - 12, y1: w.bottom - o.top - 3, x2: w.left - o.left - 3 };
  });

  /* ---------- choosing a word ---------- */
  let raf = 0;
  const wipe = () => { cancelAnimationFrame(raf); const step = () => { sound.redraw(); if (!playing && !calm.matches && performance.now() - moved < 300) raf = requestAnimationFrame(step); }; step(); };
  const paintWords = () => doc.querySelectorAll(".w").forEach((n) => {
    const i = +n.dataset.i, on = i === now;
    n.classList.toggle("on", on); n.tabIndex = on ? 0 : -1; n.setAttribute("aria-pressed", on);
    n.classList.toggle("late", W[i].startMs > heard); n.classList.toggle("tail", playing && i > settled() && W[i].startMs <= heard);
  });
  /* in the replay the last four words heard are the tentative tail; a closed segment is settled */
  const settled = () => { let i = -1; W.forEach((w, k) => { if (w.startMs <= heard) i = k; }); const open = segAt(heard); return i < 0 ? -1 : heard >= G[open].endMs + 200 ? i : Math.max(i - 4, segOf.indexOf(open) - 1); };
  const report = () => {
    const w = W[now]; $("len").textContent = num(w.endMs - w.startMs);
    $("line").innerHTML = `<span class="stamp">${esc(w.text)}</span> starts at <b>${num(w.startMs)} ms</b>, ends at <b>${num(w.endMs)} ms</b><span class="sr">, lasts ${num(w.endMs - w.startMs)} ms</span>.`;
    const c = $("sound"); c.setAttribute("aria-valuemin", 1); c.setAttribute("aria-valuemax", N); c.setAttribute("aria-valuenow", now + 1); c.setAttribute("aria-valuetext", `${w.text} ${w.startMs} to ${w.endMs} milliseconds`);
  };
  function choose(i, focus) {
    i = clamp(i, 0, N - 1);
    if (i !== now) { now = i; moved = performance.now(); paintWords(); rows(); report(); wipe(); main.measure(); }
    if (focus) at(now).focus({ preventScroll: false });
  }
  const nearest = (ms) => { const s = segAt(ms); let best = 0, d = Infinity; W.forEach((w, i) => { if (segOf[i] !== s) return; const k = Math.max(w.startMs - ms, ms - w.endMs, 0); if (k < d) { d = k; best = i; } }); return best; };
  const onSheet = (e) => nearest(msOf(sound.at(e).y));
  const pick = (e) => { const n = e.target.closest("[data-i]"); return n ? +n.dataset.i : -1; };
  $("sound").addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !playing) choose(onSheet(e)); });
  $("sound").addEventListener("click", (e) => { halt(); choose(onSheet(e)); });
  doc.addEventListener("pointerover", (e) => { const i = pick(e); if (e.pointerType === "mouse" && !playing && i >= 0) choose(i); });
  doc.addEventListener("click", (e) => { const i = pick(e); if (i >= 0) { halt(); choose(i, true); } });
  doc.addEventListener("focusin", (e) => { const i = pick(e); if (i >= 0 && !playing) choose(i); });
  /* up and down in the text go to the nearest word on the line above or below */
  const jump = (d) => {
    const here = at(now).getBoundingClientRect(), mid = (here.left + here.right) / 2; let best = now, cost = Infinity;
    doc.querySelectorAll(".w").forEach((n) => { const r = n.getBoundingClientRect(), dy = (r.top - here.top) * d; if (dy < 8) return; const c = dy * 50 + Math.abs((r.left + r.right) / 2 - mid); if (c < cost) { cost = c; best = +n.dataset.i; } });
    return best;
  };
  const keys = (e, updown) => {
    const go = { ArrowRight: () => now + 1, ArrowLeft: () => now - 1, ArrowDown: () => updown(1), ArrowUp: () => updown(-1), Home: () => 0, End: () => N - 1 }[e.key];
    if (!go || e.metaKey || e.ctrlKey || e.altKey) return null;
    e.preventDefault(); halt(); return go();
  };
  $("sound").addEventListener("keydown", (e) => { const i = keys(e, (d) => now + d); if (i !== null) choose(i); });
  doc.addEventListener("keydown", (e) => { const i = keys(e, jump); if (i !== null) choose(i, true); });

  /* ---------- replay, in real time ---------- */
  const cap = () => { $("cap").innerHTML = playing ? "each word at its measured time, no audio. dim is the first pass. the second settles it, and that delay is illustrative." : `9.6 s of synthetic speech, and the text the engine wrote from it. <b>${stacked.matches ? "tap a word, or the sheet." : "point at a word on either side, or use the arrow keys."}</b>`; };
  stacked.addEventListener("change", cap);
  let clock = 0, tick = 0;
  const show = () => { doc.classList.toggle("play", playing); doc.querySelectorAll("[data-s]").forEach((n) => n.classList.toggle("late", G[n.dataset.s].startMs > heard)); paintWords(); };
  function halt() {
    if (!playing) return;
    cancelAnimationFrame(tick); playing = false; heard = Infinity; $("replay").textContent = "replay"; cap(); $("line").setAttribute("aria-live", "polite");
    show(); rows(); report(); sound.redraw(); main.measure();
  }
  function replay() {
    if (playing) return halt();
    playing = true; heard = 0; clock = performance.now(); $("replay").textContent = "stop"; cap(); $("line").setAttribute("aria-live", "off");
    now = 1; choose(0); let stage = "";
    const step = () => {
      heard = performance.now() - clock;
      if (heard > S.durationMs + 300) return halt();
      let i = 0; W.forEach((w, k) => { if (w.startMs <= heard) i = k; });
      const next = i + ":" + settled(), turn = next !== stage;
      if (i !== now) choose(i);
      if (turn) { stage = next; show(); rows(); }
      if (turn || !calm.matches) sound.redraw();
      tick = requestAnimationFrame(step);
    };
    show(); step();
  }
  $("replay").onclick = replay;
  addEventListener("keydown", (e) => { if (e.key === "Escape") halt(); });

  let back = 0;
  $("copy").onclick = async () => {
    const text = file[format](); let ok = true;
    try { await navigator.clipboard.writeText(text); } catch {
      const a = document.createElement("textarea"); a.value = text; a.className = "sr"; document.body.append(a); a.select(); ok = document.execCommand("copy"); a.remove(); $("copy").focus();
    }
    $("copy").textContent = ok ? "copied" : "not copied"; $("said").textContent = ok ? `the whole ${format} file is copied` : "copying was refused";
    clearTimeout(back); back = setTimeout(() => { $("copy").textContent = "copy"; $("said").textContent = ""; }, 1600);
  };

  /* ---------- the same, in the visitor's language ---------- */
  const ZWNJ = "\u200c", own = $("ownline"), END = /[.。।۔]$/, bare = (w) => w.replace(END, "");
  let tongue = Tongue.now, one = 0;
  const say2 = () => {
    tongue = Tongue.now; const { words, id, rtl, solid } = tongue, dir = rtl ? "rtl" : "ltr";
    one = words.length - 1; own.lang = id; own.dir = $("own").dir = dir; own.classList.toggle("solid", solid);
    own.innerHTML = words.map((w, i) => `<span class="w" role="button" tabindex="-1" data-i="${i}">${esc(w).replace(END, rtl ? "<i>$&</i>" : "$&")}</span>`).join(solid ? "" : " ");
    $("why").textContent = Tongue.why();
    ownPick(one); second.fit();
  };
  const FACE = (px) => `500 ${px}px ${tongue.rtl && tongue.id !== "he" ? "Vazirmatn" : "Open"}, Vazirmatn, ui-monospace, Menlo, system-ui, sans-serif`;
  const slip = Ink.screen($("slip"), {
    height: (w) => (w < 400 ? 150 : 190), live: false,
    draw(p) {
      const x0 = 5, x1 = p.w - 5, y0 = 4, y1 = p.h - 12, w = bare(tongue.words[one] || ""), { rtl } = tongue;
      const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true }); c.width = p.w; c.height = p.h;
      const big = p.h * 0.56, room = p.w - 44;
      g.direction = rtl ? "rtl" : "ltr"; g.textAlign = rtl ? "right" : "left"; g.textBaseline = "alphabetic"; if ("fontStretch" in g) g.fontStretch = "condensed";
      g.font = FACE(big); const wide = g.measureText(w).width; if (wide > room) g.font = FACE(big * room / wide);
      const m = g.measureText(w), start = Math.round((p.w + (rtl ? m.width : -m.width)) / 2), base = Math.round((y0 + y1 + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
      g.fillText(w, start, base);
      const a = g.getImageData(0, 0, p.w, p.h).data;
      p.shadow(p.w / 2, p.h - 11, p.w * 0.46 | 0, "w", p.paper ? 0.5 : 0.34);
      for (let x = x0; x < x1; x++) { const top = y0 + (rough(x, 7) | 0), end = y1 - (rough(x, 61) | 0); for (let y = top; y < end; y++) { p.cut(x, y); print(p, x, y, a[(y * p.w + x) * 4 + 3] > 120 ? 1 : clamp(shade(x - x0, y - top, x1 - 1 - x, end - 1 - y), 0, 0.97)); } }
      if (w.includes(ZWNJ)) { const x = Math.round(start - g.measureText(w.slice(0, w.indexOf(ZWNJ) + 1)).width); for (let y = y0 + 10; y < y1 - 10; y++) if (y % 4 < 2) p.dotAt(x, y, 2, "r"); }
      // the red edge faces the text
      for (let y = y0 + 8; y < y1 - 8; y++) for (let x = 0; x < 3; x++) p.dotAt(rtl ? x : p.w - 1 - x, y, 2, "r");
    },
  });
  const ownAt = (i) => own.children[i];
  const second = vein($("own"), (o) => {
    const w = ownAt(one)?.getBoundingClientRect(), c = $("slip").getBoundingClientRect(), d = own.getBoundingClientRect(); if (!w) return;
    const y0 = c.top - o.top + (c.height - 16) / 2 + 4, y1 = w.bottom - o.top - (tongue.rtl ? 8 : 4);
    return tongue.rtl ? { x0: c.left - o.left + 3, y0, x1: d.right - o.left + 12, y1, x2: w.right - o.left + 3 }
      : { x0: c.right - o.left - 3, y0, x1: d.left - o.left - 12, y1, x2: w.left - o.left - 3 };
  });
  function ownPick(i, focus) {
    const { words, id, rtl, solid } = tongue, dir = rtl ? "rtl" : "ltr"; one = clamp(i, 0, words.length - 1);
    [...own.children].forEach((n, k) => { n.classList.toggle("on", k === one); n.tabIndex = k === one ? 0 : -1; n.setAttribute("aria-pressed", k === one); });
    const w = bare(words[one]), more = w.includes(ZWNJ) ? " the red line marks its half-space, kept as written." : solid ? " the gaps only show the words, the text itself has none." : "";
    $("ownread").innerHTML = `<span class="stamp${rtl ? " fa" : ""}" lang="${id}" dir="${dir}">${esc(w)}</span> &nbsp;word <b>${one + 1}</b> of <b>${words.length}</b>, counted from the ${rtl ? "right" : "left"}.${more}`;
    slip.redraw(); second.measure(); if (focus) ownAt(one).focus();
  }
  own.addEventListener("pointerover", (e) => { const i = pick(e); if (e.pointerType === "mouse" && i >= 0 && i !== one) ownPick(i); });
  own.addEventListener("click", (e) => { const i = pick(e); if (i >= 0) ownPick(i, true); });
  own.addEventListener("keydown", (e) => { const on = tongue.rtl ? -1 : 1, d = { ArrowRight: on, ArrowLeft: -on, ArrowDown: 1, ArrowUp: -1, Home: -99, End: 99 }[e.key]; if (d) { e.preventDefault(); ownPick(one + d, true); } });
  Tongue.picker($("which")); Tongue.on(say2);

  /* ---------- start ---------- */
  const settle = () => { main.fit(); second.fit(); };
  cap();
  now = 23; list = 22;
  Ink.tabs($("tabs"), ["txt", "md", "srt", "vtt", "json"], (v) => { format = v; doc.dataset.f = v; doc.innerHTML = view[v](); rows(); show(); report(); requestAnimationFrame(settle); }, 1);
  say2();
  new ResizeObserver(settle).observe($("stage"));
  Promise.all([document.fonts.load("500 60px Vazirmatn", "س"), document.fonts.load("500 60px Open", "sł"), document.fonts.ready]).then(() => { slip.redraw(); settle(); });
  window.READING = { file, choose: (i) => choose(i) };
})();
