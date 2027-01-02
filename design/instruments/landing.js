/* The landing page: the first screen, the install box, the figures and the plain parts. The two big pictures live in kit/voice.js and kit/cords.js. */
(() => {
  // What the download box offers. A size that is empty is not shown: fill it in from the files of the release.
  const SITE = {
    repo: "https://github.com/HMarzban/bloodhush",
    mac: { name: "Mac", size: "2.3 MB", needs: "Apple silicon, macOS 15 or later", file: "Bloodhush-macos-arm64.dmg" },
    linux: { name: "Linux", size: "2.4 MB", needs: "x86_64, Ubuntu 22.04, Debian 12 or newer", file: "bloodhush-linux-x86_64.deb", second: "bloodhush-linux-x86_64.tar.gz" },
    windows: { name: "Windows", size: "4.7 MB", needs: "x86_64, Windows 11", file: "bloodhush-windows-x86_64-setup.exe", second: "bloodhush-windows-x86_64.zip" },
  };
  const $ = (id) => document.getElementById(id), { clamp, lerp, hash, ease, calm } = Ink, MIB = 2 ** 20;
  for (const n of document.querySelectorAll("[data-still]")) n.remove(); // the words for readers without scripts. the live pieces say the same
  try { if (localStorage.getItem("sheet") === "paper") Frames.turn("paper"); } catch { /* starts on black */ }
  Frames.on((to) => { document.querySelector("meta[name=theme-color]").content = to === "paper" ? "#f4f2ec" : "#0a0a0a"; }); // the browser's own bar turns too
  Frames.sheet($("sheet"));
  $("still").onclick = (e) => { const on = !calm.matches; calm.hold(on); e.target.textContent = on ? "let it move" : "hold still"; e.target.setAttribute("aria-pressed", on); }; if (calm.matches) $("still").hidden = true;

  /* ================= the first screen: the block. over it pins rise, a click is a wave, a drag turns it ================= */
  const NP = Block.N, stage = $("stage"), block = Block(), logo = Word($("name"));
  let touch = null, drag = null, spin = 0, born = null, arrived = 0, spot = { size: 5, cx: 0, cy: 0, floor: 0 };
  const LINES = (() => { const all = [[]], per = 38; let at = 0; SPEECH.words.forEach((w, i) => { const wide = w.text.length / per; if (at + wide > 1) { all.push([]); at = 0; } all.at(-1).push({ i, at, wide }); at += wide + 1 / per; }); return all; })();
  const pic = Ink.screen($("block"), {
    height: () => stage.offsetHeight, smooth: true, dot: 1,
    draw(p, t, dt) {
      born ??= t; const still = calm.matches, s = still ? 0 : dt / 1000, size = Math.min(p.w / 51, p.h / 47, 14.8), floor = p.h - size * 4;
      spot = { size, floor, cx: p.w * 0.545, cy: Math.max(size * 19, floor - size * 29) };
      if (!drag) { block.yaw += spin * s; spin *= Math.exp(-s * 2.4); block.yaw += still ? 0 : Math.cos(t / 2600) * 0.07 * s; }
      arrived = still ? 1 : Math.min(1, arrived + s / 0.9);
      block.step(t, dt, { row: null, touch, still, mark: ease(arrived), open: still ? 0.5 : t - born < 2100 ? ease((t - born - 500) / 500) : drag ? 0.6 : 0, sheet: 1 });
      block.draw(p, { ...spot, t, still, loud: 0, lines: LINES });
    },
  });
  const under = (e) => { const { x, y } = pic.at(e); return block.pick(x, y); }, layerAt = (e) => { const q = pic.at(e); return block.under(q.x, q.y); };
  const show = (id) => { if (block.layer !== id) { block.layer = id; if (calm.matches) pic.redraw(); } };
  const spinTo = () => { const deg = Math.round(((block.yaw * 180 / Math.PI) % 360 + 360) % 360); stage.setAttribute("aria-valuenow", deg); stage.setAttribute("aria-valuetext", deg + " degrees"); if (calm.matches) pic.redraw(); };
  const wave = (i = NP / 2, j = NP / 2) => block.push(i, j, 760, 2.4);
  document.querySelectorAll("[data-layer]").forEach((a) => { for (const [on, off] of [["pointerenter", "pointerleave"], ["focus", "blur"]]) { a.addEventListener(on, (e) => e.pointerType !== "touch" && show(a.dataset.layer)); a.addEventListener(off, () => show(null)); } });
  stage.addEventListener("pointermove", (e) => {
    if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y, dt = Math.max(8, e.timeStamp - drag.t); drag.far += Math.abs(dx) + Math.abs(dy); Object.assign(drag, { x: e.clientX, y: e.clientY, t: e.timeStamp }); if (drag.far > 5) { touch = null; stage.classList.add("held"); block.yaw -= dx * 0.0085; if (e.pointerType === "mouse") block.tilt = clamp(block.tilt + dy * 0.002, 0.42, 0.8); spin = lerp(spin, -dx * 0.0085 / dt * 1000, 0.5); spinTo(); } return; }
    const at = under(e); touch = at?.on ? at : null; if (e.pointerType !== "touch") show(touch ? null : layerAt(e)); if (touch && !calm.matches) block.push(touch.i, touch.j, 12, 2);
  });
  stage.addEventListener("pointerdown", (e) => { if (e.button) return; drag = { x: e.clientX, y: e.clientY, t: e.timeStamp, far: 0 }; spin = 0; try { stage.setPointerCapture(e.pointerId); } catch { /* fine without */ } });
  const loose = (e) => { if (!drag) return; if (drag.far <= 5 && e.type === "pointerup") { const at = under(e); if (at?.on) wave(at.i, at.j); else show(layerAt(e)); spin = 0; } else if (e.timeStamp - drag.t > 80) spin = 0; drag = null; stage.classList.remove("held"); if (e.pointerType !== "mouse") touch = null; };
  stage.addEventListener("pointerup", loose); stage.addEventListener("pointercancel", loose); stage.addEventListener("pointerleave", (e) => { touch = null; if (e.pointerType !== "touch") show(null); });
  stage.addEventListener("keydown", (e) => { const d = { ArrowLeft: 1, ArrowRight: -1 }[e.key]; if (d) { e.preventDefault(); if (calm.matches) block.yaw += d * 0.2; else spin = clamp(spin + d * 0.9, -5, 5); spinTo(); } else if (["ArrowUp", "ArrowDown"].includes(e.key)) { e.preventDefault(); block.tilt = clamp(block.tilt + (e.key === "ArrowUp" ? 0.05 : -0.05), 0.42, 0.8); spinTo(); } else if (["Enter", " "].includes(e.key)) { e.preventDefault(); if (!e.repeat) wave(); } });

  /* ================= the install box. it stands twice, at the top and at the end ================= */
  const file = (name) => `${SITE.repo}/releases/latest/download/${name}`, link = (name, text) => `<a href="${file(name)}">${text}</a>`;
  // on a phone the file is of no use. what helps is the page, on the computer
  const PHONE = matchMedia("(pointer:coarse) and (hover:none)").matches && navigator.maxTouchPoints > 0, HOME = document.querySelector("link[rel=canonical]").href;
  // the visitor's own system stands first. a phone does not tell which computer waits at home
  const AGENT = navigator.userAgent, OWN = /android|iphone|ipad|cros/i.test(AGENT) ? "mac" : /windows/i.test(AGENT) ? "windows" : /linux|x11/i.test(AGENT) ? "linux" : "mac";
  const note = (html) => html && `<p class="offer-note">${html}</p>`;
  const offer = (k, line) => { const { name, size, needs, file: f } = SITE[k], says = size ? `${size}<span>${needs}</span>` : needs;
    return `<div class="slab"><span>${says}</span>${PHONE ? `<button class="stamp" type="button" data-share>send to your ${k === "mac" ? "Mac" : "PC"}<i></i></button>` : `<a class="stamp" href="${file(f)}" aria-label="download Bloodhush for ${name}">download<i></i></a>`}</div>` + (PHONE ? note(`you are on a phone. ${link(f, "the file itself")}`) : "") + note(line); };
  const copy = (html) => `<div class="slab"><code>${html}</code><button class="act" type="button" data-copy>copy</button></div>`;
  const WAYS = {
    mac: (top) => offer("mac", top ? `macOS blocks it. <a href="#steps">how to open it</a>. a language adds 30 to 40 MB.` : ""),
    linux: (top) => offer("linux", top ? `tried in virtual machines only. <a href="#steps">how to start</a>.` : `another system: ${link(SITE.linux.second, "the archive")}, with glibc 2.35 or newer. tried in virtual machines only, never on a real computer.`),
    windows: (top) => offer("windows", top ? `not signed. tried in virtual machines only. <a href="#steps">how to start</a>.` : `without an installer: ${link(SITE.windows.second, "the zip")}. tried in virtual machines only, never on a real computer.`),
    source: () => copy(`git clone <em>${SITE.repo}</em>`) + note("needs Blood 0.0.28 and Rust 1.88 or later."),
  };
  const ORDER = [...new Set([OWN, ...Object.keys(WAYS)])], below = []; // what is chosen at the top is also chosen at the end, where its steps are
  document.querySelectorAll("[data-install]").forEach((box) => {
    const row = document.createElement("div"), body = document.createElement("div"); row.className = "tabs"; row.setAttribute("aria-label", "ways to get it"); box.append(row, body); const top = box.closest("#top");
    const choose = Ink.tabs(row, ORDER, (k, i, user) => { body.innerHTML = WAYS[k](top); if (top) { if (user) below.forEach((f) => f(i)); } else for (const n of $("steps").children) n.hidden = n.dataset.for !== k; });
    if (!top) below.push(choose);
    body.addEventListener("click", async (e) => { const s = e.target.closest("[data-share]"); if (s) { const was = s.firstChild.textContent, say = (w) => { s.firstChild.textContent = w; setTimeout(() => { s.firstChild.textContent = was; }, 2200); }; try { if (navigator.share) await navigator.share({ title: "Bloodhush", text: "a free dictation app for Mac, Linux and Windows", url: HOME }); else { await navigator.clipboard.writeText(HOME); say("address copied"); } } catch (x) { if (x.name !== "AbortError") say("copy the address"); } return; } const b = e.target.closest("[data-copy]"); if (!b) return; try { await navigator.clipboard.writeText(b.previousElementSibling.textContent); b.textContent = "copied"; } catch { b.textContent = "select it"; getSelection().selectAllChildren(b.previousElementSibling); } setTimeout(() => { b.textContent = "copy"; }, 1600); });
  });

  /* ================= figures. every number is in docs/benchmarks/results.json, tools/check.mjs compares them ================= */
  const MB = (n) => (n / 1e6).toFixed(2) + " MB", APP = 2273800, VAD = 1936861, MORE = 3877996 + 714826;
  const mine = () => { const k = Tongue.pack(Tongue.byHand ? Tongue.now.id : Tongue.wants.find((w) => Tongue.pack(w)) || "en") || Tongue.pack("en"), names = [...new Set(k[2].map((l) => LANGS.names[l][0].replace(/ \(.*/, "")))]; return { bytes: k[1], said: names.length > 3 ? names.slice(0, 2).join(", ") + " +" + (names.length - 2) : names.join(", ") }; };
  const FIG = {
    speed: () => ({ axis: ["speech", "hatched is speech, red is writing", ""], rows: [["59.5 seconds", 0.8196 / 59.53, "0.82 s"], ["28.2 seconds", 0.403 / 28.24, "0.40 s", 28.24 / 59.53], ["5.4 seconds", 0.159 / 5.38, "0.16 s", 5.38 / 59.53]] }),
    mistakes: () => ({ axis: ["text", "red is the words it got wrong", ""], rows: [["149 plain words", 1 / 149, "1"], ["72 plain words", 2 / 72, "2"], ["17 words, technical names", 7 / 17, "7"], ["the same, names listed first", 1 / 17, "1"]] }),
    size: () => { const m = mine(), all = APP + VAD + MORE + m.bytes, r = (n, v) => [n, v / all, MB(v)]; return { axis: ["part", "red is the share of the download", ""], rows: [[...r("the app", APP).slice(0, 2), "2.3 MB"], r("voice detector", VAD), r("two extras, optional", MORE), r(m.said, m.bytes)] }; },
  };
  const NOTE = {
    speed: "loading the model counts too. no graphics card, 132 MB of memory.",
    mistakes: `a computer voice is easy. with people, the makers of TinyASR count 8 wrong words in 100 when somebody reads aloud, 28 in meetings. <a class="out" href="https://dkaraush.github.io/tinyasr/benchmark.html">their numbers</a>`,
    size: "the app needs the voice detector and one language. the extras tell languages apart and split paragraphs.",
  };
  let fig = "speed"; const figures = () => { $("fignote").innerHTML = NOTE[fig]; const { axis, rows } = FIG[fig](), li = (r, tag) => r.map((c, i) => `<${tag}>${c}</${tag}>`).join("");
    $("figures").innerHTML = `<div class="axis">${li(axis, "span")}</div>` + rows.map(([n, v, a, long = 1]) => `<div><b>${n}</b><span class="meter" style="width:${(long * 100).toFixed(2)}%"><i style="--at:${(v * 100).toFixed(2)}%"></i></span><b>${a}</b></div>`).join(""); };
  // the band keeps the height of its tallest tab, so that nothing below it moves
  const hold = () => { const box = $("figures").parentElement, was = fig; box.style.minHeight = ""; if (innerWidth < 641) return; const tall = Math.max(...Object.keys(FIG).map((k) => { fig = k; figures(); return box.offsetHeight; })); fig = was; figures(); box.style.minHeight = tall + "px"; };
  Ink.tabs($("which"), Object.keys(FIG), (k) => { fig = k; figures(); }); hold(); document.fonts.ready.then(hold); { let w = innerWidth; addEventListener("resize", () => { if (innerWidth !== w) { w = innerWidth; hold(); } }); }

  /* ================= one breath, five places. made by post_process in packages/core_context, run on this sentence with each profile ================= */
  const TOKENS = "um |rename |the |branch |to |main |no |wait |rename |the |branch |to |release, |uh |and |push |it |before |lunch|.".split("|"), FILL = [0, 13], TWICE = [1, 2, 3, 4, 5, 6, 7], STOP = TOKENS.length - 1;
  const PLACES = {
    code: ["code editor", { cut: [...FILL, ...TWICE, STOP], cap: 1 }, "only the correction is left, without a full stop."],
    shell: ["terminal", { cut: [...FILL, ...TWICE, STOP], cap: 0 }, "the same, without the capital."],
    chat: ["chat, mail", { cut: [...FILL, ...TWICE], cap: 1 }, "a whole sentence."],
    notes: ["meeting", { cut: FILL, cap: 1 }, "the change of mind stays. it types nothing, the text goes to your history."],
    raw: ["word for word", { cut: [], cap: 0 }, "um and all. you choose this one."],
  };
  $("spoken").textContent = TOKENS.join(""); $("typed").innerHTML = TOKENS.map((t, i) => `${i === STOP - 1 ? '<span style="white-space:nowrap">' : ""}<span class="tok" data-i="${i}">${t}</span>`).join("") + "</span>" + '<i id="caret2" aria-hidden="true"></i>';
  const toks = [...$("typed").querySelectorAll(".tok")], measure = () => toks.forEach((n) => { n.style.maxWidth = "none"; const cut = n.classList.contains("cut"); n.classList.remove("cut"); n.style.setProperty("--w", Math.ceil(n.scrollWidth + 1) + "px"); n.classList.toggle("cut", cut); n.style.maxWidth = ""; });
  let later = 0, first = true; const place = Place($("place"));
  const go = (id, quick) => {
    const [, { cut, cap }, rule] = PLACES[id], head = TOKENS.findIndex((_, i) => !cut.includes(i)); clearTimeout(later); $("rule").textContent = rule;
    $("heard").textContent = TOKENS.map((t, i) => cut.includes(i) ? "" : cap && i === head ? t[0].toUpperCase() + t.slice(1) : t).join("").trim(); // for a screen reader, in one piece
    place.show(id);
    const settle = () => toks.forEach((n, i) => { n.classList.remove("gone"); n.classList.toggle("cut", cut.includes(i)); n.setAttribute("aria-hidden", cut.includes(i)); n.textContent = cap && i === head ? TOKENS[i][0].toUpperCase() + TOKENS[i].slice(1) : TOKENS[i]; });
    // first you see what goes, struck out. then it goes
    if (quick || calm.matches) return settle(); toks.forEach((n, i) => { if (!cut.includes(i)) n.classList.remove("cut"); n.classList.toggle("gone", cut.includes(i) && !n.classList.contains("cut")); }); later = setTimeout(settle, 420);
  };
  document.fonts.ready.then(measure); Ink.tabs($("where"), Object.entries(PLACES).map(([k, v]) => [k, v[0]]), (v) => { go(v, first); first = false; });
  new ResizeObserver(measure).observe($("typed").parentElement);

  /* ================= the pictures with a file of their own ================= */
  const film = window.Film?.($("film")), voice = window.Voice?.($("hearing")), skyline = window.Skyline?.($("skyline")), cords = window.Cords?.($("cords")), proof = window.Proof?.($("checks")), beside = window.Beside?.($("peers")); if (window.SIGN) $("sign").innerHTML = SIGN;

  // every row of tabs says what it changes
  document.querySelectorAll("main [role=tablist]").forEach((row, n) => { let at = row.closest(".bar-top") || row; const all = []; while ((at = at.nextElementSibling)) all.push(at); all.forEach((x, i) => { x.id ||= `part-${n}-${i}`; }); const main = all.find((x) => !x.matches(".cap")); if (!main) return; main.setAttribute("role", "tabpanel"); main.setAttribute("aria-label", row.getAttribute("aria-label")); row.querySelectorAll("[role=tab]").forEach((b) => b.setAttribute("aria-controls", all.map((x) => x.id).join(" "))); });

  $("try").onclick = () => { $("tinyasr").scrollIntoView({ behavior: calm.matches ? "instant" : "smooth" }); voice?.choose("voice"); };

  Tongue.on((t) => { figures(); Frames.speak(t.id); });
  // opened at a #section: the bands above it grow while the page is built, and Safari 18 then paints the wrong place or nothing.
  // so it goes there again at once, by way of the top, unless somebody has moved the page already
  if (location.hash) {
    let moved = false; for (const e of ["wheel", "touchstart", "pointerdown", "keydown"]) addEventListener(e, () => { moved = true; }, { once: true, passive: true });
    const go = () => { const at = !moved && document.getElementById(location.hash.slice(1)); if (at) { scrollTo({ top: 0, behavior: "instant" }); at.scrollIntoView({ behavior: "instant" }); } };
    addEventListener("load", () => { setTimeout(go, 120); setTimeout(go, 600); });
  }
  window.LANDING = { repo: SITE.repo, get state() { return { layer: block.layer, yaw: block.yaw, tilt: block.tilt, energy: block.energy, open: block.open, cost: pic.cost, spot }; }, block, film, voice, skyline, cords, proof, beside, place };
})();
