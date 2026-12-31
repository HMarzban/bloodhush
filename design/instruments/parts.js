/* The parts: one working window, then every control, the type and the inks. */
(() => {
  const { clamp, calm } = Ink, S = SPEECH, $ = (id) => document.getElementById(id), root = document.documentElement;
  const all = (q, el = document) => [...el.querySelectorAll(q)];

  /* ---- controls that need a hand ---- */
  const segment = (name, items, on = 0) => `<div class="seg" role="radiogroup" aria-label="${name}">${items.map((t, i) => `<button type="button" role="radio" aria-checked="${i === on}" tabindex="${i === on ? 0 : -1}">${t}</button>`).join("")}</div>`;
  const toggle = (name, on, extra = "") => `<button type="button" class="switch" role="switch" aria-checked="${on}" aria-label="${name}" ${extra}></button>`;
  const range = (name, min, max, step, value, extra = "") => `<div class="level"><input class="range" type="range" aria-label="${name}" min="${min}" max="${max}" step="${step}" value="${value}" ${extra}><output></output></div>`;
  const pick = (name, items) => `<select class="pick" aria-label="${name}">${items.map((t) => `<option>${t}</option>`).join("")}</select>`;
  const fill = (r) => { r.style.setProperty("--at", ((r.value - (r.min || 0)) / ((r.max || 100) - (r.min || 0))) * 100 + "%"); if (r.nextElementSibling) r.nextElementSibling.textContent = r.dataset.zero && r.value === "0" ? r.dataset.zero : r.value; };
  document.addEventListener("input", (e) => { if (e.target.matches(".range")) fill(e.target); });
  document.addEventListener("click", (e) => {
    const sw = e.target.closest(".switch"), seg = e.target.closest(".seg button");
    if (sw && !sw.disabled) sw.setAttribute("aria-checked", sw.getAttribute("aria-checked") !== "true");
    if (seg) choose(seg);
  });
  const choose = (b) => { const was = [...b.parentElement.children].find((o) => o.getAttribute("aria-checked") === "true"); for (const o of b.parentElement.children) { const on = o === b; o.setAttribute("aria-checked", on); o.tabIndex = on ? 0 : -1; } if (was && was !== b) Ink.move.slide(was, b, "::before"); b.dispatchEvent(new CustomEvent("chosen", { bubbles: true })); };
  document.addEventListener("keydown", (e) => {
    const b = e.target.closest?.(".seg button"), d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!b || !d) return;
    e.preventDefault(); const o = [...b.parentElement.children], n = o[(o.indexOf(b) + d + o.length) % o.length]; n.focus(); choose(n);
  });
  const set = (title, hint, control, kind = "") => `<div class="set ${kind}"><div><b>${title}</b><span class="note">${hint}</span></div>${control}</div>`;

  /* ---- the window ---- */
  $("name").innerHTML = Word.small(17, "bloodhush");
  const PANES = {
    dictate: "the fast pass writes a pale tail, the second pass settles it in full ink.",
    history: "sample rows. the text comes first, the facts about it are quiet.",
    languages: "real pack sizes. what is still to come is dots, what has arrived is solid.",
    style: "the six huds of the app. one is chosen, so one is solid.",
    settings: "what a setting does stands beside it, never behind an icon.",
  };
  Ink.tabs($("nav"), Object.keys(PANES), (v) => { for (const p of all("[data-pane]")) p.hidden = p.dataset.pane !== v; $("say").textContent = v; $("means").textContent = PANES[v]; });
  $("nav").addEventListener("keydown", (e) => { const d = { ArrowDown: "ArrowRight", ArrowUp: "ArrowLeft" }[e.key]; if (d) { e.preventDefault(); e.target.dispatchEvent(new KeyboardEvent("keydown", { key: d, bubbles: true })); } });

  /* dictate: plays the clip, words arrive as a tail and settle */
  const LONG = S.env.length * S.hopMs, SETTLE = 1100;
  let on = false, at = 0, shown = "";
  const words = () => {
    let done = "", tail = "";
    for (const w of S.words) if (w.endMs <= at) { if (w.endMs + SETTLE <= at || at >= LONG) done += (done ? " " : "") + w.text; else tail += " " + w.text; }
    const key = done + "|" + tail;
    if (key === shown) return;
    shown = key;
    const u = document.createElement("u"); u.textContent = tail;
    $("said").replaceChildren(done, ...(tail ? [u] : []));
  };
  const level = Ink.screen($("level"), {
    height: 84,
    draw(p, t, dt) {
      if (on) { at = Math.min(LONG, at + dt); words(); $("clock").textContent = (at / 1000).toFixed(1) + " s"; if (at >= LONG) stop(); }
      const mid = p.h >> 1, now = Math.floor(at / S.hopMs), n = Math.floor(p.w / 3);
      for (let i = 0; i < n; i++) {
        const k = now - (n - 1 - i), v = k < 0 || (!on && !at) ? 0 : S.env[k] ?? 0, h = Math.round(v * (mid - 2)), live = on && i > n - 9;
        if (!h) { p.dotAt(i * 3, mid, 1); continue; }
        for (let y = -h; y <= h; y++) p.put(i * 3, mid + y, live ? 0.75 : 0.36 + v * 0.5, live ? "r" : "w"), p.put(i * 3 + 1, mid + y, live ? 0.75 : 0.3 + v * 0.4, live ? "r" : "w");
      }
    },
  });
  let still = 0;
  const stop = () => {
    on = false; clearInterval(still); words();
    $("rec").textContent = "start"; $("rec").className = "btn main"; $("status").textContent = "on this machine only";
    $("copy").disabled = !shown.replace("|", ""); $("clock").textContent = `${(at / 1000).toFixed(1)} s, ${S.words.filter((w) => w.endMs <= at).length} words`;
    if (at < LONG) { const text = S.words.filter((w) => w.endMs <= at).map((w) => w.text).join(" "); $("said").textContent = text || "no speech."; }
  };
  $("rec").onclick = () => {
    if (on) return stop();
    on = true; at = 0; shown = ""; $("said").replaceChildren(); $("said").classList.remove("idle"); $("copy").disabled = true; $("copy").textContent = "copy";
    $("rec").textContent = "stop"; $("rec").className = "btn live"; $("status").textContent = "listening";
    if (calm.matches) { clearInterval(still); still = setInterval(() => { at = Math.min(LONG, at + 250); words(); $("clock").textContent = (at / 1000).toFixed(1) + " s"; if (at >= LONG) stop(); level.redraw(); }, 250); }
  };
  $("copy").onclick = async () => { try { await navigator.clipboard.writeText($("said").textContent); $("copy").textContent = "copied"; } catch { $("copy").textContent = "select it and copy"; } };

  const ROWS = [["Speech is messy, the page should not be. Hold the key, say what you mean, and let go.", "notes, today 11:42, 9 s"], [Tongue.now.text, "messages, today 10:15, 4 s", 1], ["Rename the branch and push it before lunch.", "terminal, today 09:58, 3 s"], ["The second paragraph should come first, then the numbers.", "mail, yesterday 17:20, 5 s"], ["Remind me to check the pack sizes on the release page.", "notes, yesterday 14:03, 4 s"]];
  const list = (q = "") => {
    const hit = ROWS.filter((r) => (r[0] + r[1]).toLowerCase().includes(q.trim().toLowerCase()));
    $("hist").replaceChildren(...hit.map(([text, facts, own]) => {
      const li = document.createElement("li"), p = document.createElement("p"), n = document.createElement("span"), b = document.createElement("button");
      p.textContent = text; if (own) { p.lang = Tongue.now.id; if (Tongue.now.rtl) { p.className = "fa"; p.dir = "rtl"; } } n.className = "note"; n.textContent = facts;
      b.className = "btn bare"; b.type = "button"; b.textContent = "copy"; b.setAttribute("aria-label", "copy: " + text);
      b.onclick = async () => { try { await navigator.clipboard.writeText(text); b.textContent = "copied"; } catch { b.textContent = "not allowed"; } };
      li.append(p, b, n); return li;
    }));
    $("none").hidden = !!hit.length;
  };
  $("find").oninput = (e) => list(e.target.value); list();
  Tongue.on((t) => { ROWS[1][0] = t.text; list($("find").value); });

  /* packs: a pretend download, real sizes */
  const PACKS = [["english, russian, ukrainian", 31.85, 1], ["persian", 34.16, 0.46], ["arabic", 29.84, 0], ["french, german", 30.78, 0]];
  $("packs").innerHTML = PACKS.map(([n, mb], i) => `<div class="pack" data-i="${i}"><span>${n}</span><span class="note"></span><button type="button" class="btn"></button><div class="bar" role="progressbar" aria-label="${n}" aria-valuemin="0" aria-valuemax="100"></div></div>`).join("");
  const got = PACKS.map((p) => p[2]), busy = [false, true, false, false];
  const pack = (el, i) => {
    const [name, mb] = PACKS[i], b = el.querySelector("button"), bar = el.querySelector(".bar"), part = got[i] > 0 && got[i] < 1;
    el.querySelector(".note").textContent = part ? `${(mb * got[i]).toFixed(1)} of ${mb}` : `${mb} MiB`;
    b.textContent = got[i] >= 1 ? "remove" : busy[i] ? "cancel" : "download"; b.className = "btn" + (got[i] >= 1 ? " bare" : "");
    b.setAttribute("aria-label", `${b.textContent} ${name}`);
    bar.hidden = !part; bar.style.setProperty("--at", got[i] * 100 + "%"); bar.setAttribute("aria-valuenow", Math.round(got[i] * 100));
  };
  const packs = all(".pack"); packs.forEach(pack);
  packs.forEach((el, i) => { el.querySelector("button").onclick = () => { if (got[i] >= 1 || busy[i]) { got[i] = 0; busy[i] = false; } else { busy[i] = true; got[i] = 0.01; } pack(el, i); }; });
  setInterval(() => { if (packs[0].offsetParent) busy.forEach((b, i) => { if (b) { got[i] = Math.min(1, got[i] + 0.012); if (got[i] >= 1) busy[i] = false; pack(packs[i], i); } }); }, 120);

  $("style").innerHTML = set("hud", "where you see that it is listening", segment("hud", ["notch", "pill", "orb", "captions", "dock", "menu bar"]), "fold") + set("show live text in the hud", "the words appear while you talk", toggle("show live text in the hud", true)) + set("appearance", "", segment("appearance", ["black", "paper"], root.dataset.theme === "paper" ? 1 : 0), "fold") + set("sound effects", "play a sound on start and stop", toggle("sound effects", true));
  all("#style .seg")[1].addEventListener("chosen", (e) => { root.dataset.theme = e.target.textContent === "paper" ? "paper" : "dark"; });
  new MutationObserver(() => { const b = all("#style .seg")[1].children[root.dataset.theme === "paper" ? 1 : 0]; if (b.getAttribute("aria-checked") !== "true") choose(b); inks(); }).observe(root, { attributes: true, attributeFilter: ["data-theme"] });

  $("settings").innerHTML =
    set("shortcut", "works in every app. escape cancels", `<span class="keycap">right option</span>`) +
    set("how it is pressed", "hybrid: a tap stays on, a hold ends when you let go", segment("how it is pressed", ["hybrid", "hold", "toggle", "double tap"]), "fold") +
    set("auto-paste", "puts the text at your cursor. off, it is copied to the clipboard", toggle("auto-paste", true)) +
    set("beam width", "1 is fastest, 4 is most accurate", range("beam width", 1, 4, 1, 4), "wide") +
    set("cpu threads", "auto uses the performance cores", range("cpu threads", 0, 16, 1, 0, 'data-zero="auto"'), "wide") +
    set("remove fillers", "drops um, uh, like", toggle("remove fillers", true)) +
    set("low-cpu", "smaller chunks, for battery and long meetings", toggle("low-cpu", false)) +
    set("microphone", "", pick("microphone", ["system default", "built-in microphone"]), "fold");

  const sheet = () => { $("theme").textContent = root.dataset.theme === "paper" ? "on black" : "on paper"; };
  $("theme").onclick = () => { root.dataset.theme = root.dataset.theme === "paper" ? "dark" : "paper"; };
  new MutationObserver(sheet).observe(root, { attributes: true, attributeFilter: ["data-theme"] }); sheet();

  /* ---- every control in every state ---- */
  const B = (c, t = "download", x = "") => `<div><button type="button" class="btn ${c}" ${x}>${t}</button></div>`, no = "disabled";
  const line = (n, ...c) => `<div class="grid" style="margin-bottom:26px"><span>${n}</span>${c.map((x) => (x.startsWith("<div") ? x : `<div>${x}</div>`)).join("")}</div>`;
  $("matrix").innerHTML = `<div class="grid head"><span></span><span>rest</span><span>pointed at</span><span>pressed</span><span>focused</span><span>not available</span></div>` +
    line("main", B("main"), B("main hover"), B("main down"), B("main focus"), B("main", "download", no)) +
    line("second", B("", "cancel"), B("hover", "cancel"), B("down", "cancel"), B("focus", "cancel"), B("", "cancel", no)) +
    line("bare", B("bare", "remove"), B("bare hover", "remove"), B("bare down", "remove"), B("bare focus", "remove"), B("bare", "remove", no)) +
    line("live", B("live", "stop"), B("live hover", "stop"), B("live down", "stop"), B("live focus", "stop"), `<span class="note">never. you can always stop</span>`) +
    line("switch", `<span style="display:flex;gap:16px">${toggle("off example", false)}${toggle("on example", true)}</span>`, "", "", toggle("on example", true).replace("switch\"", "switch focus\""), toggle("unavailable example", false, no)) +
    line("range", `<input class="range" type="range" aria-label="example" value="40">`, "", "", `<input class="range focus" type="range" aria-label="example" value="55">`, "") +
    line("field", `<input class="field" aria-label="empty example" placeholder="search history">`, "", "", `<input class="field focus" aria-label="focused example" value="cursor">`, `<input class="field" aria-label="unavailable example" value="cursor" disabled>`) +
    line("when it fails", `<input class="field" aria-label="address, wrong" aria-invalid="true" value="localhost:99999">`).replace("</div></div>", `</div><div class="note oops" style="grid-column:span 4">port 99999 does not exist. use one up to 65535.</div></div>`);
  all(".range").forEach(fill);

  /* ---- machines ---- */
  {
    const say = () => { $("dials").textContent = `beam width ${beam.value}: ${["", "fastest", "faster", "more accurate", "most accurate"][beam.value]}. cpu threads ${cpu.value || "auto: the performance cores"}.`; };
    const beam = Gear.dial($("beam"), { label: "beam width", min: 1, max: 4, value: 3, input: () => say() }), cpu = Gear.dial($("cpu"), { label: "cpu threads", min: 0, max: 16, value: 0, show: (v) => (v ? String(v) : "auto"), input: () => say() }); say();
    const TELL = ["ready", "listening", "writing", "pasted"], flap = Gear.flap($("flap"), { cells: 9, text: TELL[0] }); let n = 0;
    $("turn").onclick = () => flap.set(TELL[n = (n + 1) % TELL.length]);
    for (const [mode, text] of [["shut", "shut"], ["open", "listening"], ["work", "working"], ["done", "done"], ["failed", "failed"]]) {
      const box = document.createElement("div"), c = document.createElement("canvas"), t = document.createElement("span"); box.className = "state"; c.className = "iris"; t.className = "note"; t.textContent = text; box.append(c, t); $("shutters").append(box);
      const i = Gear.iris(c, mode); if (mode === "open") { let k = 60; setInterval(() => { if (c.offsetParent) i.set("open", S.env[k = (k + 6) % S.env.length]); }, 120); }
    }
    const where = (ms) => { const w = S.words.find((x) => ms >= x.startMs && ms < x.endMs); $("where").textContent = `${(ms / 1000).toFixed(2)} s${w ? `, "${w.text}"` : ", nothing is said here"}. drag it, or use the arrow keys.`; };
    Gear.tape($("reel"), { env: S.env, marks: S.words, at: 3060, input: where }); where(3060);
    for (const [cls, text, from] of [["", "rest", 20], ["hover", "pointed at", 140], ["on", "chosen", 290], ["live", "looked at", 400]]) {
      const box = document.createElement("div"), a = document.createElement("div"), c = document.createElement("canvas"), t = document.createElement("span"); box.className = "state"; a.className = "aim " + cls; t.className = "note"; t.textContent = text; a.append(c); box.append(a, t); $("aims").append(box);
      Ink.screen(c, { height: 58, live: false, draw(p) { for (let x = 0; x < p.w; x++) for (let y = 0; y < p.h; y++) p.put(x, y, (parseInt(S.spec[from + x][Math.floor((1 - (y + 0.5) / p.h) * S.bands)], 36) / 35) ** 1.35); } });
    }
  }

  /* ---- motion: every small movement, with its real length read off the running animation ---- */
  {
    const flip = (el, a, b) => { el.textContent = el.textContent === a ? b : a; };
    const MOVES = [
      ["a press", "the button gives way under the finger", `<button class="btn" type="button">press</button>`, (m) => { const b = m.querySelector(".btn"); b.classList.add("down"); setTimeout(() => b.classList.remove("down"), slow ? 1000 : 260); }, "transform"],
      ["a fill", "ink runs in from the left when you point at it", `<button class="btn" type="button">point at me</button>`, (m) => { const b = m.querySelector(".btn"); b.classList.add("hover"); setTimeout(() => b.classList.remove("hover"), slow ? 1400 : 500); }, "background-size"],
      ["a choice", "the block travels, so you see what changed", segment("example of a choice", ["fast", "balanced", "exact"], 1), (m) => { const o = all(".seg button", m); choose(o[(o.findIndex((b) => b.getAttribute("aria-checked") === "true") + 1) % o.length]); }],
      ["a switch", "it fills while the knob crosses", toggle("example of a switch", true), (m) => m.querySelector(".switch").click(), "background-size"],
      ["a new word", "wiped in, not swapped behind your back", `<button class="act" type="button" style="justify-self:start">play</button>`, (m) => flip(m.querySelector(".act"), "play", "stop")],
      ["a stamp", "comes down torn and settles into its block", `<p data-land><span class="stamp">english</span></p>`, (m) => flip(m.querySelector(".stamp"), "english", "persian")],
      ["the focus", "closes in from outside, so the eye finds it", `<input class="field" aria-label="example of the focus" value="cursor">`, (m) => { m.querySelector(".field").blur(); m.querySelector(".field").focus({ preventScroll: true }); }],
    ];
    let slow = false; const host = $("moves");
    host.innerHTML = `<div class="slow">${toggle("five times slower", false, 'id="slow"')}<span>five times slower</span></div>` + MOVES.map(([name, what, demo], i) => `<div class="move" data-move="${i}"><div class="note"><b>${name}</b>${what}</div><div>${demo}</div><div><div class="rule" style="--ms:0;--n:1"></div><p class="note" style="margin-top:6px"></p></div><button class="act" type="button" data-again aria-label="show ${name} again">again</button></div>`).join("");
    const running = (m) => m.getAnimations({ subtree: true }).filter((a) => !a.effect?.target?.closest?.(".rule, [data-again]"));
    // the ruler is not a drawing of what should happen. it asks the animation that is running
    const read = (m) => {
      const want = MOVES[m.dataset.move][4], on = running(m).filter((a) => !want || a.transitionProperty === want || a.transitionProperty?.startsWith(want)), a = on.sort((x, y) => y.effect.getTiming().duration - x.effect.getTiming().duration)[0]; if (!a) return;
      const t = a.effect.getTiming(), key = a.effect.getKeyframes()[0]?.easing || "", easing = /steps/.test(t.easing) ? t.easing : key, n = +(/steps\((\d+)/.exec(easing)?.[1] || 1), rule = m.querySelector(".rule"), ms = Math.round(t.duration);
      rule.style.setProperty("--ms", ms); rule.style.setProperty("--n", n); rule.nextElementSibling.textContent = `${ms} ms${n > 1 ? `, ${n} steps` : ", eased out"}${slow ? ", shown at a fifth" : ""}`;
      const i = document.createElement("i"); rule.replaceChildren(i); i.animate([{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], { duration: ms, easing: n > 1 ? `steps(${n}, end)` : "linear" }).onfinish = () => setTimeout(() => i.remove(), 300);
    };
    const look = (m) => requestAnimationFrame(() => { read(m); drag(); });
    const drag = () => { if (slow) for (const a of host.getAnimations({ subtree: true })) if (a.playbackRate === 1) a.playbackRate = 0.2; };
    const again = (m) => { MOVES[m.dataset.move][3](m); look(m); };
    host.addEventListener("click", (e) => { const m = e.target.closest(".move"); if (e.target.closest("#slow")) { slow = e.target.closest("#slow").getAttribute("aria-checked") !== "true"; return; } if (e.target.closest("[data-again]")) again(m); else if (m) look(m); });
    host.addEventListener("transitionrun", (e) => { const m = e.target.closest(".move"); drag(); if (m && e.propertyName.startsWith("background-size") && e.target.matches(".btn")) look(m); });
    window.MOTION = { again: () => all(".move", host).forEach(again) };
  }

  /* ---- things ---- */
  { const all = []; for (const n of Things.names) { const b = document.createElement("button"), c = document.createElement("canvas"); b.type = "button"; b.append(c, n); $("things").append(b); const t = Things.mount(c, n, { size: 168 }); all.push(t); b.onclick = () => all.forEach((o) => o.live(o === t)); } all[0].live(true); }

  /* ---- type ---- */
  $("scale").innerHTML = [
    ["84", "figure, anton", `<span class="big">42.38</span>`], ["28", "heading, 400", `<span style="font-size:var(--t4);font-weight:400;color:var(--ink);line-height:1.3">every word keeps its sound</span>`],
    ["20", "lead, 330", `<span style="font-size:var(--t3);color:var(--ink);line-height:1.6">you talk, clean text lands at your cursor, and nothing leaves your machine.</span>`],
    ["15", "text, 330", `<span style="display:block;max-width:68ch">puts the text at your cursor. off, it is copied to the clipboard. a line is never longer than about eighty letters.</span>`],
    ["13", "note, 330", `<span class="note">notes, today 11:42, 9 s. nothing is set smaller than this in the app.</span>`],
    ["20", "your language", `<div class="own"><p id="own"></p><select class="pick" id="which" aria-label="language of the sample"></select></div>`],
  ].map(([n, k, h]) => `<div class="note"><b>${n}</b>${k}</div><div>${h}</div>`).join("");

  const own = () => { const t = Tongue.now, p = $("own"); p.textContent = t.text; p.lang = t.id; p.dir = t.rtl ? "rtl" : "ltr"; };
  Tongue.picker($("which")); Tongue.on(own); own();

  /* ---- ink ---- */
  Ink.screen($("ramps"), { live: false, height: 116, draw(p) { const h = Math.floor((p.h - 8) / 2); ["w", "r"].forEach((ink, j) => { for (let x = 0; x < p.w; x++) for (let y = 0; y < h; y++) p.put(x, y + j * (h + 8), (x / p.w) ** 1.1, ink); }); } });
  const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return v[0] * 0.2126 + v[1] * 0.7152 + v[2] * 0.0722; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  function inks() {
    const g = Ink.css("--ground"), use = [["--ground", "the sheet"], ["--panel", "a window on it"], ["--ink", "headings, what is chosen"], ["--body", "text"], ["--soft", "notes"], ["--faint", "the tail, not settled"], ["--red", "the live line. never text"], ["--hot", "red text and links"], ["--stamp", "the strip behind a word"]];
    $("swatches").innerHTML = use.map(([n, what]) => { const c = Ink.css(n), r = ratio(c, n === "--stamp" ? Ink.css("--on-stamp") : g); return `<div><i style="background:var(${n})"></i><p>${n.slice(2)} <span class="note">${c}</span></p><span class="note">${what}${n === "--ground" || n === "--panel" ? "" : `, ${(Math.floor(r * 10) / 10).toFixed(1)}:1${n === "--stamp" ? " with its word" : ""}`}</span></div>`; }).join("");
  }
  inks();
  $("space").innerHTML = [1, 2, 3, 4, 5, 6, 7].map((n) => `<div><i style="width:var(--s${n});height:var(--s${n})"></i><span>${Ink.css("--s" + n).replace("px", "")}</span></div>`).join("");

  const CAP = { window: ["the app in this language, with its real settings, drawn in html.", "press start, then walk through the sections."], controls: ["every control in every state it can have.", "try them, they work."], machines: ["the parts that move. each of them does one job in the app or in these pictures.", "turn, pull and press them."], things: ["small machines of the night, where another app would put an icon.", "point at one and it turns, and it starts to rain. press it to put the cursor there."], motion: ["every small movement in the kit, with its true length read off the animation as it runs.", "do it yourself, or press again. slow it down to see the steps."], type: ["one scale of five sizes, one face for text and one for figures.", "the app uses these and no others."], ink: ["two inks, three tones each, printed in dots. the ratios are measured on this sheet.", "switch the sheet and they change."] };
  Ink.tabs($("tabs"), Object.keys(CAP), (v) => { for (const s of all("[data-tab]")) s.hidden = s.dataset.tab !== v; $("grey").textContent = CAP[v][0]; $("white").textContent = CAP[v][1]; });
})();
