/* How it hears. Sound stands up as red pins, a needle writes the first guess, and when a sentence is over
   a heavy drum presses it flat: final. One number moves all of it, the time in the recording.
   Classic script, needs ink.js, speech.js and take.js. Exposes window.Hearing. */
(() => {
  const { clamp, lerp, hash, calm, move } = Ink, { steps, final, rest } = TAKE, END = steps.at(-1)[0], ROWS = 20, DEEP = 46, PIN = 5; let SKEW = 22, R = 14;
  const spec = SPEECH.spec.map((r) => Array.from(r, (c) => parseInt(c, 36) / 35)), esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  // what it took back: when, the guess, the words that took its place. tools/check.mjs finds each of them in the recording
  const FIX = [[1760, "pain", "page"], [4160, "save", "say"], [5440, "let's", "let go"], [7360, "your curse", "your cursor"], [8320, "not", "nothing"], [8960, "the", "this"]];
  const at = (ms) => { let k = 0; while (k < steps.length - 1 && steps[k + 1][0] <= ms) k++; return k; };

  window.Hearing = ({ canvas, slider, text, fixes, button, tell }) => {
    let ms = calm.matches ? 8640 : 0, drum = 0, playing = false, until = END + 700, seen = false, shown = -1, held = false, clock = 0;
    const goal = () => { let to = 0; for (const [when, end] of rest) if (ms >= when) to = end; return to; };
    drum = goal();
    text.innerHTML = `<span class="ghost">${esc(final.join(" "))}</span><span class="now"></span>`; const now = text.lastElementChild;
    fixes.innerHTML = FIX.map(([, was, is]) => `<button type="button" class="fix" aria-label="it wrote ${esc(was)}, and corrected it to ${esc(is)}. play this moment"><s>${esc(was)}</s> ${esc(is)}</button>`).join(""); const chips = [...fixes.children];
    const say = (grey, white) => { const h = grey + (white ? ` <b>${white}</b>` : ""); if (tell.innerHTML !== h) tell.innerHTML = h; };
    const write = () => {
      const k = at(ms), [, done, guess] = steps[k], open = guess ? guess.split(" ") : [], hot = playing && ms < 9400 ? open.length - 1 : -1;
      if (k === shown && now.dataset.hot === String(hot)) return; const forward = k === shown + 1; shown = k; now.dataset.hot = hot;
      // where the old word stood, before it is gone
      const fix = FIX.findIndex(([when]) => when === steps[k][0]), from = forward && fix >= 0 ? [...now.querySelectorAll("i")].at(-1)?.getBoundingClientRect() : null;
      now.innerHTML = final.slice(0, done).map(esc).join(" ") + " " + open.map((w, i) => `<i${i === hot ? ' class="on"' : ""}>${esc(w)}</i>`).join(" ");
      chips.forEach((c, i) => { c.classList.toggle("wait", FIX[i][0] > ms); c.classList.toggle("new", i === fix && playing); });
      if (from?.width) { const to = chips[fix].getBoundingClientRect(); move.play(chips[fix], [{ transform: `translate(${from.left - to.left}px,${from.top - to.top}px)` }, { transform: "none" }], 250, 6); }
      const last = FIX.filter(([when]) => when <= ms).at(-1), sentence = rest.find(([when]) => steps[k][0] === when);
      if (sentence) say(ms >= END ? "all of it is final. it wrote six things it had to take back." : "the sentence is over, so it was read again. now it is final.", ms >= END ? "drag the needle, or pick a correction." : "");
      else if (fix >= 0) say(`at ${(steps[k - 1][0] / 1000).toFixed(2)} s it wrote "${FIX[fix][1]}". ${((steps[k][0] - steps[k - 1][0]) / 1000).toFixed(2)} s later it was "${FIX[fix][2]}".`);
      else if (!last || ms < 1500) say("grey is a first guess. it can still change.");
      slider.setAttribute("aria-valuenow", k); slider.setAttribute("aria-valuetext", `${(ms / 1000).toFixed(1)} seconds. final: ${final.slice(0, done).join(" ") || "nothing yet"}. guess: ${guess || "none"}`);
      button.textContent = playing ? "stop" : "play it again";
    };
    const go = (to) => { ms = clamp(to, 0, END + 700); write(); if (calm.matches) { drum = goal(); scr.redraw(); } };
    const stop = () => { playing = false; now.dataset.hot = "x"; write(); };
    const play = (from = 0, to = END + 700) => { if (calm.matches) { go(to > END ? END : to); return; } playing = true; until = to; ms = from; now.dataset.hot = "x"; me.onplay?.(); write(); };

    const scr = Ink.screen(canvas, { height: 262, smooth: true, draw(p, t, dt) {
      SKEW = p.w < 260 ? 15 : 22; R = p.w < 260 ? 10 : 14; const still = calm.matches; if (playing) { ms += dt; if (ms >= until) { ms = Math.min(until, END); stop(); } else write(); }
      const L = 8, W = p.w - L - SKEW - 16, front = p.h - 34, X = (v) => L + clamp(v / END) * W, n = Math.floor(W / PIN), to = goal(); clock = t;
      const far = to - drum; drum = still || Math.abs(far) < 20 ? to : drum + Math.sign(far) * Math.min(Math.abs(far), Math.max(dt * 5.5, Math.abs(far) * dt / 260));
      const Dx = X(drum), Nx = X(ms), depth = (j) => (j / DEEP) * SKEW;
      // the bed. what the drum has passed is paper, the rest is a plate full of holes
      p.shadow((p.w - SKEW) / 2, front + 9, W / 2 + 20, "w", 0.18);
      for (let j = DEEP; j >= -2; j--) for (let x = -5; x <= W + 5; x++) {
        const v = L + x, y = front - j, paper = v < Dx && j >= 0 && j <= DEEP - 1 && x >= 0;
        if (paper) { p.paper ? p.cut(v + depth(j), y) : p.dotAt(v + depth(j), y, 3); if (p.paper && (j === 0 || j >= DEEP - 1.5)) p.dotAt(v + depth(j), y, 3); }
        else { const hole = x >= 0 && x < W && x % PIN < 3 && (j % 2.3) < 1.2; p.lit(v + depth(j), y, hole ? 0.03 : 0.2 + (j < 0 ? 0.2 : 0)); }
      }
      for (let y = 1; y < 7; y++) for (let x = -5; x <= W + 5; x++) p.lit(L + x, front + 1 + y, y === 1 ? 0.95 : 0.5 - y * 0.04);
      for (let j = 0; j <= DEEP; j++) for (let y = 0; y < 7; y++) p.lit(L + W + 6 + depth(j), front + 1 - j + y, 0.14);
      // the finished words lie on the paper as exact marks, one row to a sentence, each as long as it lasted
      let s = 0; W0.forEach(([a, b, k]) => { if (b > drum + 40) return; const j0 = [33, 20, 7][k]; for (let j = j0; j < j0 + 6; j++) for (let x = Math.round(X(a)); x < Math.max(X(a) + 3, X(b) - 2); x++) { p.cut(x + depth(j), front - j); if (p.paper) p.dotAt(x + depth(j), front - j, 3); } });
      // from the back to the front: pins, and the slices of the drum between them
      const gate = (j, tall) => { for (let y = 0; y < tall; y++) { p.cut(Nx + depth(j) + 2, front - j - y); p.dotAt(Nx + depth(j), front - j - y, 3); p.dotAt(Nx + depth(j) + 1, front - j - y, 2); } };
      if (ms > 0 || !still) gate(DEEP, 64);
      const roll = Dx / R, slices = (a, b) => { if (drum <= 0) return; for (let j = b; j >= a; j--) { const cx = Dx + depth(j), cy = front - j - R; for (let y = -R; y <= R; y++) { const w = Math.sqrt(R * R - y * y); for (let x = -Math.round(w); x <= w; x++) { const q = Math.hypot(x, y) / R; if (q < 0.72 && j > a) continue; const ang = Math.atan2(y, x), seam = ((ang - roll) / (Math.PI / 4) % 1 + 1) % 1 < 0.13; const l = 0.2 + 0.8 * clamp((-x * 0.5 - y * 0.86) / R); p.cut(cx + x, cy + y); p.lit(cx + x, cy + y, seam ? 0.05 : l); } } } };
      for (let r = ROWS - 1; r >= 0; r--) {
        const j = Math.round((r + 0.4) * DEEP / ROWS), next = Math.round((r + 1.4) * DEEP / ROWS), dx = depth(j), y0 = front - j;
        slices(j, next);
        for (let c = Math.ceil((Dx + (drum > 0 ? R * 0.2 : 0) - L) / PIN); c < n; c++) {
          const when = (c + 0.5) / n * END, age = ms - when; if (when < drum || age < 0) continue;
          const a = Math.floor(when / SPEECH.hopMs), b = r * 2; let v = 0; for (let q = 0; q < 3; q++) v = Math.max(v, spec[a + q]?.[b] ?? 0, spec[a + q]?.[b + 1] ?? 0);
          const hum = playing && !still ? Math.sin(t / 60 + c * 1.7 + r) * 0.04 * v : 0, h = Math.round(((v + hum) ** 1.5) * 50 * clamp(age / 90 + 0.2)), x = Math.round(L + c * PIN + dx), hot = age < 190 && h > 5; if (h < 2) continue;
          const near = drum > 0 ? clamp((L + c * PIN - Dx - R * 0.4) / R) : 1, H = Math.max(1, Math.round(h * near));
          for (let y = 0; y <= H; y++) { const l = y > H - 2 ? 1 : 0.24 + 0.55 * (y / H) ** 1.4; for (let i = 0; i < 3; i++) p.lit(x + i, y0 - y, hot ? (y > H - 2 ? 1 : 0.75) : l * (i === 2 ? 0.55 : 1), hot ? "w" : "r"); p.cut(x + 3, y0 - y); }
        }
        if (r % 1 === 0) for (let i = 0; i < 3; i++) p.dotAt(Nx + depth(j) + i, y0 - 64, 3);
      }
      slices(0, Math.round(0.4 * DEEP / ROWS));
      if (drum > 0) { const cx = Dx, cy = front - R; for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const q = Math.hypot(x, y) / R; if (q > 1) continue; const ang = Math.atan2(y, x) - roll, spoke = q < 0.74 && q > 0.3 && Math.abs(((ang / (Math.PI / 2)) % 1 + 1) % 1 - 0.5) < 0.3; p.cut(cx + x, cy + y); p.lit(cx + x, cy + y, q < 0.14 ? 0.03 : spoke ? 0.08 : 0.72 - q * 0.12 - x / R * 0.12); } }
      for (let j = 0; j <= DEEP; j++) { p.dotAt(Nx + depth(j), front - j - 64, 3); p.dotAt(Nx + depth(j), front - j - 63, 2); } gate(0, 64);
      // the grip you take it by, and the light that says it is running
      for (let y = 0; y < 13; y++) for (let x = -10; x <= 11; x++) { p.cut(Nx + x, front + 6 + y); if (y > 11 && Math.abs(x) > 9) continue; p.lit(Nx + x, front + 6 + y, y < 1 ? 1 : (x + 30) % 5 === 0 && y > 3 && y < 10 ? 0.05 : x > 9 ? 0.3 : held ? 1 : 0.84); }
      if (playing) for (let y = 0; y < 5; y++) for (let x = -2; x < 4; x++) p.dotAt(Nx + x, front - 69 + y, y < 1 ? 3 : 2, "r");
    } });
    // your hand
    const W0 = SPEECH.words.map((w) => [w.startMs, w.endMs, w.startMs < 2600 ? 0 : w.startMs < 5600 ? 1 : 2]);
    const where = (e) => { const { x, y } = scr.at(e), p = scr.p, W = p.w - 8 - SKEW - 16, j = clamp(p.h - 34 - y, 0, DEEP); return clamp((x - 8 - j / DEEP * SKEW) / W) * END; };
    slider.addEventListener("pointerdown", (e) => { if (e.button) return; seen = true; if (playing) stop(); held = true; if (e.pointerType !== "touch" || Math.abs(where(e) - ms) / END * scr.p.w < 26) go(where(e)); try { slider.setPointerCapture(e.pointerId); } catch { /* fine without */ } });
    slider.addEventListener("pointermove", (e) => { if (held) go(where(e)); });
    const loose = () => { held = false; }; slider.addEventListener("pointerup", loose); slider.addEventListener("pointercancel", loose);
    slider.addEventListener("keydown", (e) => { const k = at(ms), to = { ArrowRight: k + 1, ArrowUp: k + 1, ArrowLeft: k - 1, ArrowDown: k - 1, Home: 0, End: steps.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); seen = true; if (playing) stop(); go(steps[clamp(to, 0, steps.length - 1)][0]); } else if ([" ", "Enter"].includes(e.key)) { e.preventDefault(); if (!e.repeat) button.click(); } else if (e.key === "Escape" && playing) stop(); });
    button.onclick = () => { seen = true; if (playing) stop(); else play(0); };
    chips.forEach((c, i) => { c.onclick = () => { seen = true; const k = steps.findIndex((s) => s[0] === FIX[i][0]); calm.matches ? go(FIX[i][0]) : play(steps[k - 1][0] - 260, FIX[i][0] + 500); }; });
    const me = { stop: () => playing && stop(), play, get state() { return { ms, drum, playing, step: at(ms), cost: scr.cost }; }, FIX };
    write(); if (calm.matches) say("one run of the engine, stopped at 8.64 s. grey is still a guess.", "move the needle, or pick a correction.");
    // it runs once by itself, when it is first seen
    new IntersectionObserver((e) => { const yes = e.at(-1).isIntersecting; if (yes && !seen && !calm.matches) { seen = true; play(0); } else if (!yes && playing) { ms = END; stop(); } }, { threshold: 0.6 }).observe(canvas);
    return me;
  };
})();
