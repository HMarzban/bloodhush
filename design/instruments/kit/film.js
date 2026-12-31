/* Film: the app at work. One take that was filmed on 2026-12-31, drawn as a press (press.js), with a ruler under it that can be walked through.
   The key is a real one: hold it and the take runs, let go and what was heard until then is printed. A short press holds it down by
   itself. Needs ink.js and press.js. Exposes window.Film(host).
   Seconds: down and up of the key, text = the words are at the cursor. */
window.Film = (host) => {
  const { calm, clamp } = Ink, TAKE = { down: 1.249, up: 8.028, text: 8.15, end: 10.9 }, LAG = TAKE.text - TAKE.up, TAP = 0.3, LONGEST = 10;
  if (!document.getElementById("fi-style")) { const s = document.createElement("style"); s.id = "fi-style"; s.textContent = `
#film .cap{margin:0;min-width:0}#film .act{flex:none;white-space:nowrap}.fi-pic{position:relative}
.fi-hold{position:absolute;touch-action:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:#0000;user-select:none;-webkit-user-select:none;outline-offset:6px}
.fi-rule{position:relative;height:58px;margin-top:24px;cursor:ew-resize;touch-action:pan-y;outline-offset:6px}
.fi-rule::before{content:"";position:absolute;inset:0 0 auto;height:9px;background:repeating-linear-gradient(90deg,var(--line) 0 1px,#0000 1px var(--sec)) 0 0/100% 9px no-repeat}
.fi-key{position:absolute;top:0;height:9px;background:repeating-linear-gradient(135deg,rgba(10,10,10,.24) 0 1.414px,#0000 1.414px 4.243px),var(--red)}
.fi-text{position:absolute;top:0;width:9px;height:9px;border-radius:50%;background:var(--white)}
.fi-now{position:absolute;top:-6px;width:2px;height:21px;margin-left:-1px;background:var(--white)}
.fi-rule span{position:absolute;top:18px;white-space:nowrap;transition:color var(--answer)}.fi-rule span.on{color:var(--white)}.fi-rule span.end{text-align:end}
.fi-rule span b{color:inherit}.fi-rule span:not(.end){left:var(--x)}@media(max-width:640px){.fi-rule span:not(.end){left:0}}@media(max-width:350px){.fi-rule span.end{top:38px}}`; document.head.append(s); }
  host.innerHTML = `<div class="bar-top"><p class="cap">a real take, drawn at its real speed. <b>hold the key.</b></p><button class="act" type="button">play</button></div>
<div class="fi-pic"><div class="fi-draw"></div><button class="fi-hold" type="button" aria-label="the key. hold it, or press it once"></button></div>
<div class="fi-rule tiny" role="slider" tabindex="0" aria-label="the take, second by second" aria-valuemin="0"><i class="fi-key"></i><i class="fi-text"></i><i class="fi-now"></i><span></span><span class="end"></span></div><p class="sr" role="status"></p>`;
  const q = (s) => host.querySelector(s), act = q(".act"), rule = q(".fi-rule"), key = q(".fi-hold"), bar = q(".fi-key"), dot = q(".fi-text"), now = q(".fi-now"), said = q("[role=status]"), [held, there] = rule.querySelectorAll("span");
  const place = ({ x, y, w, h }) => { key.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`; }, press = Press(q(".fi-draw"), TAKE, null, place);
  // run: what happens this time. the take as it was, or one with a key of your own
  const WHOLE = { ...TAKE, said: press.said, own: false };
  let run = WHOLE, t = TAKE.end, from = 0, playing = false, raf = 0, ran = false, mine = false; // mine: a hand is on the key

  const show = () => {
    press.show(t, run); const open = run.up === Infinity, end = Math.max(TAKE.end, open ? t + 0.6 : run.up + 2), pct = (s) => (s / end * 100).toFixed(3) + "%", upto = open ? t : run.up;
    rule.style.setProperty("--sec", 100 / end + "%"); bar.style.left = pct(TAKE.down); bar.style.width = pct(Math.max(0, upto - TAKE.down)); dot.style.left = `calc(${pct(run.text)} - 4px)`; dot.hidden = open || !run.said; now.style.left = `min(${pct(t)}, 100% - 1px)`;
    held.style.setProperty("--x", pct(TAKE.down)); held.innerHTML = `<b>key held</b> ${(upto - TAKE.down).toFixed(1)} s`; there.style.right = "0"; there.hidden = open; there.innerHTML = run.said ? `<b>text there</b> ${Math.round(LAG * 1000)} ms later` : "no words were heard";
    held.classList.toggle("on", t >= TAKE.down && t < run.up); there.classList.toggle("on", t >= run.text);
    rule.setAttribute("aria-valuemax", end.toFixed(1)); rule.setAttribute("aria-valuenow", t.toFixed(1)); rule.setAttribute("aria-valuetext", `${t.toFixed(1)} seconds. ${t < TAKE.down ? "the cursor waits on the paper" : t < run.up ? "the key is held, the voice speaks" : t < run.text ? "the key is up" : run.said ? "the text is at the cursor: " + run.said : "no words were heard"}`);
    act.textContent = playing ? "stop" : t > 0 && t < run.end ? "go on" : ran ? "replay" : "play";
  };
  const stop = () => { playing = false; cancelAnimationFrame(raf); show(); };
  const loop = () => { if (!playing) return; t = (performance.now() - from) / 1000; if (run.up === Infinity && t >= LONGEST) up(); if (t >= run.end) { t = run.end; return stop(); } show(); raf = requestAnimationFrame(loop); };
  const start = (at) => { cancelAnimationFrame(raf); ran = true; playing = true; t = at; from = performance.now() - at * 1000; loop(); };
  const play = () => { if (t >= run.end) { run = WHOLE; start(0); } else start(t); };
  const go = (to) => { run = WHOLE; t = clamp(to, 0, TAKE.end - 0.04); ran = true; stop(); };

  /* ---- the key ---- */
  const down = () => {
    if (playing && !mine && t >= TAKE.down && t < run.up) { up(); return; } // it holds itself down: a second press lets go
    mine = true; run = { down: TAKE.down, up: Infinity, text: Infinity, end: Infinity, said: "", own: true }; navigator.vibrate?.(8); start(TAKE.down);
  };
  const up = () => { mine = false; t = (performance.now() - from) / 1000; const text = press.heard(t); run = { down: TAKE.down, up: t, text: text ? t + LAG : t + LAG, end: t + 2.2, said: text, own: true }; said.textContent = text || "no words were heard"; navigator.vibrate?.(5); };
  const free = () => { if (!mine) return; if (t - TAKE.down < TAP) { mine = false; run = WHOLE; } else up(); }; // a short press: it stays down, and the take goes its own way
  key.addEventListener("pointerdown", (e) => { if (e.button) return; key.setPointerCapture(e.pointerId); down(); }); key.addEventListener("pointerup", free); key.addEventListener("pointercancel", free); key.addEventListener("lostpointercapture", free); key.addEventListener("contextmenu", (e) => e.preventDefault());
  key.addEventListener("keydown", (e) => { if (e.key !== " " && e.key !== "Enter") return; e.preventDefault(); if (!e.repeat) down(); }); key.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); free(); } }); key.addEventListener("blur", free);
  key.addEventListener("click", (e) => { if (!e.detail && !playing) { down(); free(); } }); // a screen reader only clicks
  const near = (yes) => { press.near(yes); if (!playing) show(); }; key.addEventListener("pointerenter", (e) => near(e.pointerType === "mouse")); key.addEventListener("pointerleave", () => near(false));

  /* ---- the ruler ---- */
  act.onclick = () => playing ? stop() : play();
  const at = (e) => { const r = rule.getBoundingClientRect(); go((e.clientX - r.left) / r.width * TAKE.end); };
  rule.addEventListener("pointerdown", (e) => { rule.setPointerCapture(e.pointerId); at(e); }); rule.addEventListener("pointermove", (e) => { if (rule.hasPointerCapture(e.pointerId)) at(e); });
  rule.addEventListener("keydown", (e) => { const to = { ArrowRight: t + 0.5, ArrowLeft: t - 0.5, ArrowUp: t + 0.5, ArrowDown: t - 0.5, Home: 0, End: TAKE.end }[e.key]; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act.click(); } else if (to !== undefined) { e.preventDefault(); go(to); } });
  // it runs once by itself when most of it is on screen, and never when the page is told to hold still
  new IntersectionObserver((e) => { const yes = e.at(-1).isIntersecting; if (yes && !ran && !calm.matches) start(0); else if (!yes && playing) { mine = false; run = WHOLE; stop(); } }, { threshold: 0.6 }).observe(q(".fi-pic"));
  calm.addEventListener("change", () => { if (calm.matches && playing) stop(); });
  show(); return { go, play, press, get state() { return { ...run, t, playing, held: mine }; } };
};
