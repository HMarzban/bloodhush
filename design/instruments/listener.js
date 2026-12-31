/* listener.html: an eye that hears. The pupil opens for a voice, and each of its 78 fibres is a language it can tell apart. */
(() => {
  const $ = (id) => document.getElementById(id), { clamp, lerp, hash, calm } = Ink, S = SPEECH, H = LANGS.heard, N = H.length, TAU = Math.PI * 2;
  const EN = H.findIndex((l) => l[0] === "en"), esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const spec = S.spec.map((r) => Array.from(r, (c) => parseInt(c, 36) / 35)), at = (code) => H.findIndex((l) => l[0] === code);
  let ms = 1560, playing = false, begun = 0, picked = -1, held = false, gaze = [0, 0], want = [0, 0], open = null, lid = -1e4, next = 5200;
  const speaking = () => S.segments.some((s) => ms >= s.startMs && ms < s.endMs);
  const loud = () => S.env[Math.floor(ms / S.hopMs)] ?? 0;
  const wordNow = () => S.words.filter((w) => w.startMs <= ms).at(-1);

  /* what does not move is worked out once: the angle and distance of every dot of the iris */
  let map = null;
  const build = (R) => {
    const n = 2 * R + 1, fibre = new Int16Array(n * n).fill(-1), base = new Float32Array(n * n);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const d = Math.hypot(x, y), q = d / R; if (q > 1) continue;
      const turn = ((Math.atan2(x, -y) / TAU + 1) % 1) * N, k = Math.floor(turn), f = turn - k, strand = Math.floor(f * 3), seed = k * 3 + strand;
      const run = q * 13 + hash(seed) * 9, i = Math.floor(run), grain = lerp(hash(seed * 7 + i), hash(seed * 7 + i + 1), run - i);
      // light falls in from the top left and lands on the far side of the bowl
      const bowl = 0.5 + 0.5 * ((x * 0.62 + y * 0.72) / (d || 1)), ring = 0.5 + 0.035 * hash(k + 40), frill = Math.exp(-(((q - ring) / 0.026) ** 2));
      let v = (0.1 + 0.52 * grain * (0.45 + 0.55 * hash(seed + 3))) * (0.42 + 0.95 * bowl) + frill * 0.42 * (0.4 + bowl);
      if (d * TAU / N > 3.4 && (f < 0.09 || f > 0.91)) v *= 0.25;
      if (q < ring) v = v * 0.75 + 0.1 * bowl;
      fibre[(y + R) * n + x + R] = k; base[(y + R) * n + x + R] = v * clamp((1 - q) / 0.09) ** 0.7;
    }
    map = { R, n, fibre, base };
  };

  const eye = Ink.screen($("eye"), {
    height: (w) => clamp(Math.round(w * 0.86), 300, 600),
    draw(p, t, dt) {
      if (playing) step();
      const cx = p.w >> 1, cy = (p.h >> 1) - 3, L = Math.min(p.w, p.h - 10) / 2 - 12 | 0, R = Math.round(L * 0.92); if (map?.R !== R) build(R);
      const talk = speaking(), v = talk ? 0.2 + 0.2 * clamp(loud() * 1.1) : 0.085, k = calm.matches ? 1 : clamp(dt / (v > (open ?? 0) ? 70 : 190));
      open = open === null ? v : lerp(open, v, k);
      gaze = gaze.map((g, i) => (calm.matches ? 0 : lerp(g, want[i], clamp(dt / 160))));
      const ox = cx + Math.round(gaze[0] * L * 0.075), oy = cy + Math.round(gaze[1] * L * 0.075);
      p.dust(16, 9);
      p.shadow(cx, p.h - 10, L * 0.8 | 0, "w", 0.3);

      // the housing: a turned metal ring with one notch for every language
      const O = L + 10;
      for (let y = -O; y <= O; y++) for (let x = -O; x <= O; x++) {
        const d = Math.hypot(x, y); if (d > O || d < L - 1) continue;
        const up = (-x * 0.6 - y * 0.75) / d, q = (d - L) / 10;
        p.lit(cx + x, cy + y, clamp(q < 0.12 ? 0.04 : q > 0.86 ? 0.3 + up * 0.5 : q > 0.5 ? 0.24 - up * 0.2 : 0.34 + up * 0.36, 0.03));
      }
      const near = picked >= 0 ? H[picked][3].map(at) : [];
      for (let i = 0; i < N; i++) { const a = ((i + 0.5) / N) * TAU, on = i === picked || (picked < 0 && talk && i === EN), sx = Math.sin(a), sy = -Math.cos(a); for (let r = L + (on ? 1 : 3); r < O - (on ? 0 : 3); r++) for (let w = 0; w <= (on ? 1 : 0); w++) { const X = Math.round(cx + sx * r - sy * w), Y = Math.round(cy + sy * r + sx * w); if (on) p.dotAt(X, Y, picked < 0 ? 2 : 3, picked < 0 ? "r" : "w"); else p.cut(X, Y); } }

      // the iris, seen through the lens
      for (let y = -L + 2; y <= L - 2; y++) for (let x = -L + 2; x <= L - 2; x++) {
        if (x * x + y * y > (L - 2) ** 2) continue;
        const ix = cx + x - ox + R, iy = cy + y - oy + R; if (ix < 0 || iy < 0 || ix >= map.n || iy >= map.n) continue;
        const f = map.fibre[iy * map.n + ix], b = map.base[iy * map.n + ix]; if (f < 0) continue;
        if (f === picked) p.put(cx + x, cy + y, 0.55 + b * 1.3);
        else if (near.includes(f)) p.put(cx + x, cy + y, 0.3 + b * 1.05);
        else if (picked < 0 && talk && f === EN) p.put(cx + x, cy + y, 0.4 + b * 1.2, "r");
        else p.put(cx + x, cy + y, picked >= 0 ? b * 0.62 : b);
      }
      // the shutter, and behind it the voice itself: forty bands, low at the bottom, never straight
      const a = open * R, row = spec[Math.floor(ms / S.hopMs)] || [];
      Gear.blades(p, ox, oy, a + R * 0.085, a, { n: 9, turn: open * 5, power: 0.92, inside: (x, y) => {
        p.cut(ox + x, oy + y); if (!talk) return;
        const u = clamp((a - y) / (2 * a), 0, 0.999), band = Math.floor(u * 26), e = row[band] || 0;
        if (Math.abs(x + (hash(band * 5 + (ms / 40 | 0)) - 0.5) * a * 0.3) < e * a * 1.02 && Math.floor(y + a) % 4 < 3) p.dotAt(ox + x, oy + y, e > 0.72 ? 3 : 2, "r");
      } });
      // a tall window somewhere behind you, twice in the glass
      for (const [x0, x1, y0, y1, pow] of [[-0.56, -0.4, -0.6, -0.22, 0.96], [-0.36, -0.29, -0.66, -0.3, 0.8]]) for (let y = y0 * L; y < y1 * L; y++) for (let x = x0 * L; x < x1 * L; x++) {
        const bend = (y / L) ** 2 * 0.34 * L, pane = Math.abs(((y - y0 * L) / ((y1 - y0) * L)) - 0.55) < 0.025; if (!pane) p.put(cx + x + bend, cy + y, pow);
      }
      // it blinks: when you pin a fibre, and now and then by itself. two steel lids, shut for an instant
      if (!calm.matches) {
        if (t > next) { lid = t; next = t + 5000 + hash(t) * 6000; }
        const b = (t - lid) / 230, shut = b < 0 || b > 1 ? 0 : Math.sin(b * Math.PI) ** 0.6;
        if (shut) for (let y = -L + 1; y < L; y++) { const w = Math.sqrt(L * L - y * y) | 0, gap = (1 - shut) * L * 1.02, d = Math.abs(y) - gap; if (d < 0) continue; for (let x = -w + 1; x < w; x++) { p.cut(cx + x, cy + y); p.lit(cx + x, cy + y, d < 2 ? 0.95 : 0.2 - (y / L) * 0.12 - (x / L) * 0.08 + (Math.floor(d) % 9 < 1 ? 0.16 : 0)); } }
      }
      for (let i = 0; i < 200; i++) { const s = 0.35 + (i / 200) * 0.95; for (let w = 0; w < 4; w++) p.put(cx + Math.cos(s) * (L - 7 - w), cy + Math.sin(s) * (L - 7 - w), 0.42 * Math.sin((i / 200) * Math.PI)); }
    },
  });

  /* ---- the words beside it ---- */
  const voice = Gear.flap($("voice"), { cells: 6 }), lang = Gear.flap($("lang"), { cells: 11 });
  const list = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a.at(-1);
  const short = (l) => l[1].replace("kurdish, ", ""), full = (l) => l[1].includes("kurdish") ? `${short(l)} kurdish` : l[1];
  let said = "";
  const report = () => {
    const talk = speaking(), key = [talk, picked].join(); if (playing || key !== said) voice.set(talk ? "speech" : "quiet");
    const l = H[picked >= 0 ? picked : EN]; lang.set(picked >= 0 || talk ? short(l) : "");
    if (key !== said) {
      const near = l[3].map((c) => full(H[at(c)])), has = Tongue.pack(l[0]);
      $("close").innerHTML = picked < 0 ? (talk ? "the red fibre is english, the language of this clip." : "nothing to name while it is quiet.")
        : `<b>${esc(l[2])}</b>. ${near.length ? `sounds close to ${list(near)}. if you only have ${near.length > 1 ? "one of those" : "that one"}, it counts as ${near.length > 1 ? "the likeliest of them" : "that"}.` : "no other language here is close enough to be taken for it."}${has ? "" : " <b>it can hear this one, but there is no pack to write it with yet.</b>"}`;
    }
    said = key;
    const w = wordNow(), inside = talk && w && ms < w.endMs + 280;
    $("line").innerHTML = `${inside ? `<span class="stamp">${esc(w.text)}</span> ` : ""}<b>${(ms / 1000).toFixed(2)} s</b>, ${talk ? "the shutter is open, and the red rows are the sound of this moment." : "nobody speaks, so the shutter closes and nothing is written."}`;
    const c = $("eye"); c.setAttribute("aria-valuenow", (picked < 0 ? EN : picked) + 1); c.setAttribute("aria-valuetext", picked < 0 ? (talk ? "speech, english" : "quiet") : `${full(l)}${l[3].length ? ", close to " + list(l[3].map((c) => full(H[at(c)]))) : ""}`);
  };
  const cap = () => { $("cap").innerHTML = `the part that waits for a voice, drawn as an eye. the clip is real, the eye is not. <b>${playing ? "stop it, or point at a fibre." : matchMedia("(pointer:coarse)").matches ? "play the clip, pull the tape, or tap a fibre." : "play the clip, pull the tape, or point at a fibre."}</b>`; $("play").textContent = playing ? "stop" : "play"; };

  /* ---- the tape ---- */
  const tape = Gear.tape($("tape"), { env: S.env, hopMs: S.hopMs, marks: S.words, at: ms, label: "the clip, in time", input: (x) => { halt(); ms = x; report(); eye.redraw(); } });
  let timer = 0;
  const step = () => { ms = performance.now() - begun; if (ms >= tape.length) { ms = tape.length - 1; halt(); } tape.set(ms); report(); };
  function halt() { if (!playing) return; playing = false; clearInterval(timer); cap(); }
  $("play").onclick = () => {
    if (playing) return halt();
    playing = true; ms = 0; picked = -1; held = false; begun = performance.now(); cap(); report();
    // calm: the picture changes a few times a second and nothing glides
    if (calm.matches) timer = setInterval(() => { step(); eye.redraw(); }, 250);
  };

  /* ---- fibres ---- */
  const under = (e) => { const { x, y } = eye.at(e), dx = x - (eye.p.w >> 1), dy = y - ((eye.p.h >> 1) - 3), L = Math.min(eye.p.w, eye.p.h - 10) / 2 - 12, d = Math.hypot(dx, dy) / L; return d > 1.14 || d < 0.4 ? -1 : Math.floor(((Math.atan2(dx, -dy) / TAU + 1) % 1) * N); };
  const choose = (i) => { if (i === picked) return; picked = i; report(); if (calm.matches || playing === false) eye.redraw(); };
  $("eye").addEventListener("pointermove", (e) => { if (e.pointerType === "mouse" && !held) choose(under(e)); });
  $("eye").addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !held) choose(-1); });
  $("eye").addEventListener("click", (e) => { const i = under(e); held = i >= 0 && !(held && i === picked); choose(held || e.pointerType === "mouse" ? i : -1); if (i >= 0) lid = eye.time; });
  $("eye").addEventListener("keydown", (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (d) { e.preventDefault(); held = true; choose(((picked < 0 ? EN - d : picked) + d + N) % N); } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); held = true; choose(e.key === "Home" ? 0 : N - 1); } else if (e.key === "Escape") { held = false; choose(-1); }
  });
  // it looks where you point, a little
  addEventListener("pointermove", (e) => { const b = $("eye").getBoundingClientRect(), x = (e.clientX - b.left - b.width / 2) / b.width, y = (e.clientY - b.top - b.height / 2) / b.height, d = Math.max(1, Math.hypot(x, y)); want = [x / d, y / d]; });
  document.addEventListener("pointerleave", () => { want = [0, 0]; });
  cap(); report();
  window.LISTENER = { choose, seek: (x) => { ms = x; tape.set(x); report(); eye.redraw(); }, get state() { return { ms, playing, picked: picked < 0 ? null : H[picked][0], voice: voice.text, lang: lang.text }; } };
})();
