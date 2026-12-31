/* Film: the app at work, filmed once, with a ruler under it. The ruler says when the key is held and when the text is there, and
   it can be walked through. Two takes, one for each theme. Needs ink.js. Exposes window.Film(host).
   The files are website/film/<take>.mp4 and .jpg, made by tools/film.sh. Seconds: down and up of the key, text = the words are at the cursor. */
window.Film = (host) => {
  const { calm, clamp } = Ink, AT = host.dataset.film, SAID = "The harbor was quiet in the morning, we mended the nets and talked about the weather, and nobody was in a hurry.";
  const TAKES = {
    /* takes */
    dark: { down: 1.249, up: 8.028, text: 8.15, end: 10.9 },
    paper: { down: 1.265, up: 8.039, text: 8.161, end: 10.9 },
    /* end of takes */
  };
  if (!document.getElementById("fi-style")) { const s = document.createElement("style"); s.id = "fi-style"; s.textContent = `
#film .cap{min-width:0}#film .act{flex:none;white-space:nowrap}.fi-pic{position:relative;aspect-ratio:16/9;background:var(--panel);overflow:hidden}.fi-pic video{display:block;width:100%;height:100%;object-fit:cover;cursor:pointer}
.fi-rule{position:relative;height:58px;margin-top:18px;cursor:ew-resize;touch-action:pan-y;outline-offset:6px}
.fi-rule::before{content:"";position:absolute;inset:0 0 auto;height:9px;background:repeating-linear-gradient(90deg,var(--line) 0 1px,#0000 1px var(--sec)) 0 0/100% 9px no-repeat}
.fi-key{position:absolute;top:0;height:9px;background:repeating-linear-gradient(135deg,rgba(10,10,10,.24) 0 1.414px,#0000 1.414px 4.243px),var(--red)}
.fi-text{position:absolute;top:0;width:9px;height:9px;border-radius:50%;background:var(--white)}
.fi-now{position:absolute;top:-6px;width:2px;height:21px;margin-left:-1px;background:var(--white)}
.fi-rule span{position:absolute;top:18px;white-space:nowrap;transition:color var(--answer)}.fi-rule span.on{color:var(--white)}.fi-rule span.end{text-align:end}
.fi-rule span b{color:inherit}.fi-rule span:not(.end){left:var(--x)}@media(max-width:640px){.fi-rule span:not(.end){left:0}}`; document.head.append(s); }
  host.innerHTML = `<div class="bar-top"><p class="cap" style="margin:0"></p><button class="act" type="button">play</button></div>
<div class="fi-pic"><video muted playsinline preload="none" width="1280" height="720"></video></div>
<div class="fi-rule tiny" role="slider" tabindex="0" aria-label="the film, second by second" aria-valuemin="0"><i class="fi-key"></i><i class="fi-text"></i><i class="fi-now"></i><span></span><span class="end"></span></div>`;
  const q = (s) => host.querySelector(s), video = q("video"), act = q(".act"), rule = q(".fi-rule"), now = q(".fi-now"), [held, there] = rule.querySelectorAll("span"), pct = (s) => (s / take.end * 100).toFixed(3) + "%";
  q(".cap").textContent = "one take, real speed. a computer voice speaks. there is no sound.";
  let take, name = "", raf = 0, ran = false, want = null;
  const say = (t) => t < take.down ? "the cursor waits in a letter" : t < take.up ? "the key is held, the voice speaks" : t < take.text ? "the key is up" : "the text is at the cursor: " + SAID;
  const show = (t = want ?? video.currentTime) => {
    now.style.left = `min(${pct(clamp(t, 0, take.end))}, 100% - 1px)`; held.classList.toggle("on", t >= take.down && t < take.up); there.classList.toggle("on", t >= take.text);
    rule.setAttribute("aria-valuenow", t.toFixed(1)); rule.setAttribute("aria-valuetext", `${t.toFixed(1)} seconds. ${say(t)}`);
  };
  const loop = () => { cancelAnimationFrame(raf); show(); if (!video.paused) raf = requestAnimationFrame(loop); };
  const label = () => { act.textContent = !video.paused ? "stop" : video.currentTime > 0 && !video.ended ? "go on" : ran ? "replay" : "play"; };
  const load = () => {
    const next = document.documentElement.dataset.theme === "paper" ? "paper" : "dark"; if (next === name) return; name = next; take = TAKES[next]; want = null; ran = false; video.pause();
    video.poster = `${AT}${next}.jpg`; video.src = `${AT}${next}.mp4`; video.setAttribute("aria-label", "a film: a line of text is spoken and appears in a letter. " + SAID);
    rule.setAttribute("aria-valuemax", take.end.toFixed(1)); rule.style.setProperty("--sec", 100 / take.end + "%");
    const key = q(".fi-key"); key.style.left = pct(take.down); key.style.width = pct(take.up - take.down); q(".fi-text").style.left = `calc(${pct(take.text)} - 4px)`;
    held.style.setProperty("--x", pct(take.down)); there.style.right = "0"; held.innerHTML = `<b>key held</b> ${(take.up - take.down).toFixed(1)} s`; there.innerHTML = `<b>text there</b> ${Math.round((take.text - take.up) * 1000)} ms later`;
    show(take.end); label(); // the poster is the last picture, so the ruler stands at the end
  };
  const play = () => { ran = true; if (want !== null) { video.currentTime = want; want = null; } video.play().catch(() => {}); };
  act.onclick = () => video.paused ? play() : video.pause(); video.onclick = act.onclick;
  for (const e of ["play", "pause", "ended"]) video.addEventListener(e, () => { loop(); label(); }); video.addEventListener("seeked", () => { if (video.paused) show(); });
  const go = (t) => { t = clamp(t, 0, take.end - 0.04); video.pause(); if (video.readyState) { want = null; video.currentTime = t; } else { want = t; video.preload = "auto"; video.load(); video.addEventListener("loadeddata", () => { if (want !== null && video.paused) video.currentTime = want; want = null; }, { once: true }); } ran = true; show(t); label(); };
  const from = (e) => { const r = rule.getBoundingClientRect(); go((e.clientX - r.left) / r.width * take.end); };
  rule.addEventListener("pointerdown", (e) => { rule.setPointerCapture(e.pointerId); from(e); }); rule.addEventListener("pointermove", (e) => { if (rule.hasPointerCapture(e.pointerId)) from(e); });
  rule.addEventListener("keydown", (e) => { const t = want ?? video.currentTime, to = { ArrowRight: t + 0.5, ArrowLeft: t - 0.5, ArrowUp: t + 0.5, ArrowDown: t - 0.5, Home: 0, End: take.end }[e.key]; if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act.click(); } else if (to !== undefined) { e.preventDefault(); go(to); } });
  // it runs once by itself when most of it is on screen, and never when the page is told to hold still
  new IntersectionObserver((e) => { const yes = e.at(-1).isIntersecting; if (yes && !ran && !calm.matches) play(); else if (!yes) video.pause(); }, { threshold: 0.6 }).observe(q(".fi-pic"));
  calm.addEventListener("change", () => { if (calm.matches) video.pause(); });
  new MutationObserver(load).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] }); load();
  return { go, play, get state() { return { take: name, t: want ?? video.currentTime, playing: !video.paused, ...take }; } };
};
