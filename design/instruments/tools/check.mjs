/* Tries what the pieces do, in a real browser.  PLAYWRIGHT=<path to playwright-core> node tools/check.mjs [fits tongue closer listener city machines motion landing alone own] */
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), ".."), browser = await chromium.launch();
let bad = 0, n = 0; const ok = (name, yes, saw) => { n++; if (!yes) { bad++; console.log("FAILED", name, saw === undefined ? "" : JSON.stringify(saw)); } };
const open = async (page, { width = 1280, height = 900, locale = "en-US", theme, reducedMotion } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, locale, reducedMotion, hasTouch: width < 700 }), tab = await ctx.newPage(); tab.setDefaultTimeout(8000);
  tab.on("pageerror", (e) => ok(`${page} ${width} ${locale}: no errors`, false, e.message));
  await tab.goto(page.startsWith("http") ? page : pathToFileURL(resolve(HERE, page + ".html")).href); await tab.evaluate(() => document.fonts.ready);
  if (theme) await tab.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
  await tab.waitForTimeout(250); tab.end = () => ctx.close(); return tab;
};
const PIECES = [...readFileSync(resolve(HERE, "index.html"), "utf8").matchAll(/^\s*\["(\w+)", "/gm)].map((m) => m[1]);

const fits = async () => { for (const page of [...PIECES, "landing"]) await Promise.all([[1280, "dark"], [390, "paper"], [360, "dark"]].map(async ([width, theme]) => {
  const t = await open(page, { width, theme }), over = await t.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(`${page} fits ${width}`, over <= 0, over); await t.end(); })); };

const tongue = async () => {
  for (const [locale, id, dir] of [["en-GB", "en", "ltr"], ["de-AT", "de", "ltr"], ["ar-EG", "ar", "rtl"], ["fa-IR", "fa", "rtl"], ["zh-TW", "zh-Hant", "ltr"], ["nb-NO", "no", "ltr"], ["is-IS", "en", "ltr"]]) {
    const t = await open("reading", { locale }), s = await t.evaluate(() => { const l = document.getElementById("ownline"); return [l.lang, l.dir, document.getElementById("which").value, document.getElementById("why").textContent]; });
    ok(`sample follows ${locale}`, s[0] === id && s[1] === dir && s[2] === id, s);
    if (locale === "is-IS") ok("says when a language has no sample", s[3].includes("icelandic"), s[3]);
    if (locale === "en-GB") ok("no persian for an english visitor", !(await t.evaluate(() => /[\u0600-\u06ff]/.test(document.getElementById("ownline").textContent))));
    await t.end();
  }
  const t = await open("reading"), at = () => t.evaluate(() => [...document.querySelectorAll("#ownline .w")].findIndex((w) => w.classList.contains("on")));
  await t.selectOption("#which", "he"); await t.focus("#ownline .on"); const a = await at(); await t.keyboard.press("ArrowRight"); ok("right arrow goes back in hebrew", (await at()) === a - 1);
  await t.selectOption("#which", "fr"); await t.focus("#ownline .on"); const b = await at(); await t.keyboard.press("ArrowLeft"); ok("left arrow goes back in french", (await at()) === b - 1);
  await t.reload(); ok("the choice is remembered", (await t.inputValue("#which")) === "fr"); await t.end();
  const p = await open("parts", { locale: "ko-KR" }); ok("parts follows too", /[가-힣]/.test(await p.textContent("#hist")) && /[가-힣]/.test(await p.textContent("#own"))); await p.end();
};

const closer = async () => {
  const t = await open("closer"), d = () => t.evaluate(() => CLOSER.depth); await t.click("#view", { position: { x: 300, y: 400 } }); await t.waitForTimeout(500); ok("a click goes closer", (await d()) === 2);
  await t.focus("#view"); for (let i = 0; i < 3; i++) { await t.keyboard.press("Enter"); await t.waitForTimeout(480); } ok("enter reaches the floor", (await d()) === 5);
  await t.keyboard.press("Enter"); ok("and refuses to go on", (await t.textContent("#line")).includes("made up"));
  ok("the number is the measured one", await t.evaluate(() => { const { t, b } = CLOSER.aim; return parseInt(SPEECH.spec[Math.floor(t)][Math.floor(b)], 36) === +document.getElementById("num").textContent; }));
  await t.keyboard.press("Escape"); await t.waitForTimeout(480); ok("escape goes back", (await d()) === 4); await t.click("#prints li:first-child button"); await t.waitForTimeout(480); ok("a print goes back to it", (await d()) === 0);
  await t.click("#all"); await t.waitForTimeout(4700); ok("all the way in", (await d()) === 5, await d()); await t.end();
  const c = await open("closer", { reducedMotion: "reduce" }); await c.click("#in"); ok("calm: closer at once", (await c.evaluate(() => CLOSER.depth)) === 2); await c.end();
};

const listener = async () => {
  const t = await open("listener"), s = () => t.evaluate(() => LISTENER.state); ok("78 fibres", (await t.evaluate(() => LANGS.heard.length)) === 78);
  await t.evaluate(() => LISTENER.seek(2500)); ok("quiet in the gap", (await s()).voice === "quiet"); await t.evaluate(() => LISTENER.seek(3100)); ok("speech in a word", (await s()).voice === "speech" && (await s()).lang === "english", await s());
  await t.focus("#eye"); await t.keyboard.press("ArrowRight"); ok("the first arrow starts at english", (await s()).picked === "en"); await t.keyboard.press("ArrowRight"); ok("arrows choose a fibre", (await s()).picked === "nl", await s());
  const box = await t.locator("#eye").boundingBox(); await t.mouse.move(box.x + box.width / 2 + 180, box.y + box.height / 2); await t.keyboard.press("Escape"); await t.mouse.move(box.x + box.width / 2 + 182, box.y + box.height / 2); ok("pointing names one", !!(await s()).picked, await s());
  await t.click("#play"); await t.waitForTimeout(900); const m = await s(); ok("it plays in real time", m.playing && m.ms > 600 && m.ms < 2200, m);
  const tape = await t.locator("#tape canvas").boundingBox(); await t.mouse.move(tape.x + 500, tape.y + 40); await t.mouse.down(); await t.mouse.move(tape.x + 400, tape.y + 40, { steps: 4 }); await t.mouse.up(); ok("pulling the tape stops it", !(await s()).playing && (await s()).ms > m.ms, await s()); await t.end();
  const c = await open("listener", { reducedMotion: "reduce" }); await c.click("#play"); await c.waitForTimeout(800); ok("calm: it still plays", (await c.evaluate(() => LISTENER.state.ms)) > 200); await c.end();
};

const city = async () => {
  for (const [locale, own] of [["en-US", "en-ru-uk"], ["ja-JP", "ja"], ["pt-BR", "en-es-it-pt"], ["is-IS", "nl-sv-no-da-is-af"], ["ca-ES", "en-ru-uk"]]) { const t = await open("city", { locale }); const o = await t.evaluate(() => [CITY.own, CITY.T.filter((k) => k.on).map((k) => k.id).join()]); ok(`${locale} lights its own tower`, o[0] === own && o[1] === own, o); await t.end(); }
  const t = await open("city"), sum = () => t.textContent("#sum"); ok("38 towers", (await t.evaluate(() => CITY.T.length)) === 38);
  const box = await t.locator("#city").boundingBox(), spot = await t.evaluate(() => { const k = CITY.T.find((k) => k.id === "fr-de"); return (k.x + 10 - CITY.pan) * 2; });
  await t.mouse.click(box.x + spot, box.y + 480); await t.waitForTimeout(1700); ok("a click adds it to the bill", (await sum()) === "62.63", await sum());
  const p0 = await t.evaluate(() => CITY.pan); await t.mouse.move(box.x + 800, box.y + 300); await t.mouse.down(); await t.mouse.move(box.x + 300, box.y + 300, { steps: 6 }); await t.mouse.up(); await t.waitForTimeout(200); ok("the street can be pulled", (await t.evaluate(() => CITY.pan)) > p0 + 200); ok("pulling switches nothing", (await sum()) === "62.63", await sum());
  await t.click("#clear"); ok("lights out", (await sum()) === "0.00"); await t.focus("#street"); await t.keyboard.press("Home"); await t.keyboard.press("ArrowRight"); await t.keyboard.press("Enter"); await t.waitForTimeout(1700); ok("keys do it too", (await sum()) === "30.71" && (await t.getAttribute("#t1", "aria-selected")) === "true", await sum());
  await t.selectOption("#find", "japanese"); await t.waitForTimeout(1500); ok("the list flies there", (await t.textContent("#who")).startsWith("japanese") && (await t.textContent("#tabs [aria-selected=true]")) === "east asia", await t.textContent("#tabs [aria-selected=true]"));
  for (let i = 0; i < 5; i++) { const b = t.locator("#tabs button").nth(i); await b.click(); await t.waitForTimeout(700); ok("district " + i, (await b.getAttribute("aria-selected")) === "true"); } await t.end();
};

const machines = async () => { const t = await open("parts"); await t.click("#tabs [data-v=machines]"); const k = t.locator("#beam canvas"); await k.focus(); await k.press("ArrowRight"); ok("dial turns", (await k.getAttribute("aria-valuenow")) === "4"); await k.press("ArrowRight"); ok("dial stops at its end", (await k.getAttribute("aria-valuenow")) === "4"); await t.click("#turn"); await t.waitForTimeout(700); ok("flaps turn", (await t.textContent("#flap .sr")) === "listening" && (await t.textContent("#flap span:last-child")).trim() === "listening"); ok("shutters are small", (await t.locator(".iris").first().boundingBox()).width === 72); await t.end(); };

const motion = async () => {
  const t = await open("parts"); await t.click("#tabs [data-v=motion]"); await t.evaluate(() => MOTION.again()); await t.waitForTimeout(500);
  const said = await t.locator("#moves .rule + .note").allTextContents(); ok("every ruler has read its animation", said.length === 7 && said.every((x) => /^(90|180|250) ms, \d steps$/.test(x)), said);
  await t.click("#slow"); await t.click("[data-move='5'] [data-again]"); await t.waitForTimeout(700); ok("slowed down it is still on its way", await t.evaluate(() => document.querySelector("[data-move='5']").getAnimations({ subtree: true }).some((a) => a.playbackRate === 0.2))); await t.end();
  const c = await open("parts", { reducedMotion: "reduce" }); await c.click("#tabs [data-v=motion]"); await c.evaluate(() => MOTION.again()); ok("calm: nothing moves", (await c.evaluate(() => document.querySelector("#moves").getAnimations({ subtree: true }).filter((a) => !a.effect.target.closest(".rule")).length)) === 0); await c.end();
};

const landing = async () => {
  const hold = async () => {
    const t = await open("landing"), s = () => t.evaluate(() => LANDING.state), all = (await s()).heard, k = await t.locator("#hold").boundingBox(), at = [k.x + 60, k.y + 40];
    ok("all of the headline is there first", (await t.locator("#say .out").count()) === 0 && (await t.getAttribute("#say", "aria-label")) === null && (await t.textContent("#say .sr")).startsWith("Speech is messy"));
    ok("the voice has room on the first screen", await t.evaluate(() => document.getElementById("top").getBoundingClientRect().bottom <= innerHeight + 34), await t.evaluate(() => document.getElementById("top").getBoundingClientRect().bottom));
    const tall = await t.evaluate(() => document.getElementById("top").offsetHeight);
    await t.mouse.move(...at); await t.mouse.down(); await t.waitForTimeout(3000); const m = await s(); ok("held, it hears word by word", m.live && m.heard > 2 && m.heard < all, m); ok("the rain hangs still", m.pace === 0, m.pace); ok("nothing jumps while it hears", (await t.evaluate(() => document.getElementById("top").offsetHeight)) === tall);
    ok("one word is live", (await t.locator("#say .on").count()) === 1); await t.mouse.up(); ok("let go, it stops", !(await s()).live && (await t.locator("#say .on").count()) === 0); await t.waitForTimeout(3200); ok("the rest comes back", (await s()).heard === all && (await s()).pace === 1, await s());
    await t.mouse.down(); await t.mouse.up(); await t.waitForTimeout(500); ok("a tap latches", (await s()).live && (await s()).latched, await s()); await t.mouse.down(); await t.mouse.up(); ok("a second tap stops", !(await s()).live);
    await t.focus("#hold"); await t.keyboard.down("Space"); await t.waitForTimeout(500); ok("space holds it", (await s()).live); await t.keyboard.up("Space"); ok("and lets go", !(await s()).live);
    await t.keyboard.down("AltRight"); await t.waitForTimeout(400); await t.evaluate(() => dispatchEvent(new KeyboardEvent("keydown", { code: "AltRight", key: "Alt", altKey: true, repeat: true }))); ok("right option holds it across key repeat", (await s()).live); await t.keyboard.up("AltRight"); ok("and lets go too", !(await s()).live);
    await t.end();
  };
  const block = async () => {
    const t = await open("landing"), s = () => t.evaluate(() => LANDING.state), r = await t.locator("#stage").boundingBox(); await t.waitForTimeout(3200); ok("it opens once and closes", (await s()).open < 0.05, (await s()).open); const head = await t.evaluate(() => { const h = LANDING.block.head(16, 16), c = document.getElementById("rain").getBoundingClientRect(); return { x: c.left + h.x * 2, y: c.top + h.y * 2 }; });
    ok("the block is on the first screen", r.y + r.height <= 900 + 34 && r.width > 400, r); ok("it is drawn in time", (await s()).cost < 11, (await s()).cost);
    const all = () => t.evaluate(() => Array.from({ length: 1024 }, (_, k) => LANDING.block.high(k >> 5, k & 31))), before = await all(); await t.mouse.move(head.x, head.y); await t.mouse.move(head.x + 2, head.y); await t.waitForTimeout(500); const rose = Math.max(...(await all()).map((v, k) => v - before[k])); ok("pins rise under the pointer", rose > 9, rose);
    const calmly = (await s()).energy; await t.mouse.down(); await t.mouse.up(); await t.waitForTimeout(160); ok("a click is a wave", (await s()).energy > calmly * 2, [calmly, (await s()).energy]);
    const yaw = (await s()).yaw; await t.mouse.down(); await t.mouse.move(head.x - 90, head.y, { steps: 6 }); await t.mouse.up(); ok("a drag turns it", (await s()).yaw - yaw > 0.5, [yaw, (await s()).yaw]);
    await t.waitForTimeout(1500); await t.focus("#stage"); const was = (await s()).yaw; await t.keyboard.press("ArrowRight"); await t.waitForTimeout(700); ok("arrows turn it too", (await s()).yaw < was - 0.12, [was, (await s()).yaw]); ok("and it says how far", /degrees/.test(await t.getAttribute("#stage", "aria-valuetext")));
    await t.click("#art"); await t.waitForTimeout(900); ok("no microphone, so the clip plays", (await s()).art === "clip" && (await t.textContent("#tell")).startsWith("no microphone") && (await s()).open > 0.8, await s()); await t.click("#art"); ok("and it stops", (await s()).art === "mark" && (await t.textContent("#art")) === "use my own voice"); await t.end();
    // a made-up microphone: the pins must follow it, and letting go must free it
    const m = await open("landing"); await m.evaluate(() => { const room = new AudioContext(), o = room.createOscillator(), out = room.createMediaStreamDestination(); o.frequency.value = 440; o.connect(out); o.start(); window.FAKE = out.stream; navigator.mediaDevices.getUserMedia = async () => FAKE; }); await m.click("#art"); await m.waitForTimeout(1200);
    const got = await m.evaluate(() => { const row = Array.from({ length: 32 }, (_, j) => LANDING.block.high(31, j)); return { art: LANDING.state.art, at: 31 - row.indexOf(Math.max(...row)), top: Math.max(...row) }; }); ok("your own voice moves the pins where its pitch is", got.art === "voice" && got.top > 20 && Math.abs(got.at - 11) <= 2, got);
    await m.focus("#hold"); await m.keyboard.down("Space"); await m.waitForTimeout(300); ok("the key takes over and frees the microphone", (await m.evaluate(() => LANDING.state.live && LANDING.state.art === "mark" && FAKE.getTracks()[0].readyState === "ended"))); await m.keyboard.up("Space"); await m.end();
    const f = await open("landing"); await f.evaluate(() => { const room = new AudioContext(), out = room.createMediaStreamDestination(); window.LEAK_CHECK = out.stream; navigator.mediaDevices.getUserMedia = async () => LEAK_CHECK; window.AudioContext = function () { throw new Error("boom"); }; }); await f.click("#art"); await f.waitForTimeout(250); ok("AudioContext failure still frees microphone", await f.evaluate(() => LANDING.state.art === "clip" && LEAK_CHECK.getTracks()[0].readyState === "ended")); await f.end();
    const c = await open("landing", { reducedMotion: "reduce", width: 390 }), y0 = await c.evaluate(() => LANDING.state.yaw); await c.waitForTimeout(500); ok("calm: the block stands still", (await c.evaluate(() => LANDING.state.yaw)) === y0); await c.focus("#stage"); await c.keyboard.press("ArrowLeft"); ok("calm: arrows still turn it", (await c.evaluate(() => LANDING.state.yaw)) !== y0); await c.end();
  };
  const facts = async () => {
    const t = await open("landing", { locale: "de-DE" }), WANT = { code: "Rename the branch to release, and push it before lunch", shell: "rename the branch to release, and push it before lunch", chat: "Rename the branch to release, and push it before lunch.", notes: "Rename the branch to main no wait rename the branch to release, and push it before lunch.", raw: "um rename the branch to main no wait rename the branch to release, uh and push it before lunch." };
    for (const [id, want] of Object.entries(WANT)) { await t.click(`#where [data-v=${id}]`); await t.waitForTimeout(700); const got = await t.evaluate(() => [...document.querySelectorAll("#typed .tok:not(.cut)")].map((n) => n.textContent).join("")); ok(`${id} is what the cleanup code writes`, got === want, got); }
    ok("the bill is for a german visitor", (await t.textContent("#bill")).includes("german"), await t.textContent("#bill")); await t.selectOption("#mine", "ja"); await t.waitForTimeout(700); ok("the bill follows the choice", (await t.textContent("#bill")).includes("japanese"));
    ok("the sum is right", await t.evaluate(() => Math.abs(LANDING.state.total - (2187130 + 1936861 + 3877996 + 714826 + LANGS.packs.find((k) => k[2].includes("ja"))[1]) / 2 ** 20) < 0.006));
    // the page may only say what docs/benchmarks/results.json says
    const B = JSON.parse(readFileSync(resolve(HERE, "../../docs/benchmarks/results.json"))), row = (id) => B.transcription_lede.find((x) => x.id === id), us = row("long_beam4_tinypar"), sec = (x) => (x.median_wall_ms / 1000).toFixed(2), wrong = (x) => x.wer.wer_pct.toFixed(2) + "%";
    const says = await t.textContent("#tinyasr"), last = await t.textContent("#ask"); for (const [what, want, where] of [["speed and memory", `it writes ${us.audio_duration_sec.toFixed(1)} s of speech in ${sec(us)} s, on the processor alone, with ${Math.round(us.peak_rss_mib_median)} MiB`, says], ["our weak side", `${wrong(row("context_tech_baseline"))} of the words wrong`, last], ["with a vocabulary", `in its vocabulary, ${wrong(row("context_tech_biased"))}`, last]]) ok("measured: " + what, where.includes(want), want);
    const all = (await t.evaluate(() => document.documentElement.innerHTML)).toLowerCase(); ok("nobody is a rival here", !/whisper|parakeet|faster than/.test(all)); const repo = await t.evaluate(() => LANDING.repo); if (!repo) for (const id of ["get", "top"]) ok("no promise in " + id, !/get bloodhush/.test(await t.textContent("#" + id)));
    ok("it says who did not make it", (await t.textContent("footer")).includes("not made or endorsed by telegram or by the blood team") && last.includes("telegram did not make it")); ok("both projects are one click away", (await t.locator('.what a[href="https://blood-lang.org/"], .what a[href="https://github.com/dkaraush/tinyasr"]').count()) === 2);
    // the packages, against their own source
    const packs = await t.evaluate(() => Holes.PACKS); let sum = 0; for (const k of packs) {
      const at = resolve(HERE, "../../packages", k.dir), lines = readdirSync(resolve(at, "src")).filter((f) => f.endsWith(".blood") && !f.includes("test")).reduce((n, f) => n + readFileSync(resolve(at, "src", f), "utf8").split("\n").length - 1, 0), caps = readFileSync(resolve(at, "package.blood"), "utf8").match(/^ {4}caps: \[(.*)\]/m); sum += lines;
      ok(`${k.id} has its true size`, lines === k.lines, lines); ok(`${k.id} touches what it declares`, (caps ? caps[1].toLowerCase().replaceAll(".fs", "files").replaceAll(".", "") : null) === (k.may ? k.may.join(", ") : null), caps?.[1]);
    } ok("the sum of the blood code", (await t.textContent("#blood")).includes(sum.toLocaleString("en") + " lines of blood"), sum);
    // the corrections, against the recording
    ok("every correction is in the recording", await t.evaluate(() => LANDING.hear.FIX.every(([when, was, is]) => { const k = TAKE.steps.findIndex((s) => s[0] === when), clean = (s) => ` ${s.toLowerCase().replace(/[.,]/g, "")} `; return k > 0 && clean(TAKE.steps[k - 1][2]).endsWith(` ${was} `) && !clean(TAKE.steps[k][2]).endsWith(` ${was} `) && clean(TAKE.steps[k][2]).includes(` ${is} `); }))); ok("and it ends as the clip ends", await t.evaluate(() => TAKE.final.join(" ") === SPEECH.text));
    ok("no request to anyone else", (await t.textContent("#count .sr")) === "0", await t.textContent("#count")); const leads = await t.locator("#take a").evaluateAll((l) => l.map((x) => x.href)); ok("no button leads nowhere", repo ? leads.length > 0 && leads.every((x) => x.startsWith(repo + "/releases/")) : !leads.length && (await t.locator("#take button[disabled]").count()) === 1, leads);
    await t.click("summary >> nth=2"); ok("questions open", await t.evaluate(() => document.querySelectorAll("details")[2].open)); await t.end();
  };
  const frames = async () => {
    const miss = [], srv = createServer((q, r) => { if (q.url === "/") { r.setHeader("content-type", "text/html"); r.end(readFileSync(resolve(HERE, "../../website/index.html"))); } else { if (q.url !== "/favicon.ico") miss.push(q.url); r.statusCode = 404; r.end(); } }).listen(0), t = await open("http://localhost:" + srv.address().port);
    for (const id of ["languages"]) { await t.evaluate((id) => document.getElementById(id).scrollIntoView({ behavior: "instant" }), id); await t.waitForTimeout(700); }
    const f = t.mainFrame().childFrames(); ok("the city came along", f.length === 1, f.length); ok("they have their height", await t.evaluate(() => [...document.querySelectorAll("iframe")].every((x) => x.dataset.met && x.offsetHeight > 400))); ok("without their side notes", await f[0].evaluate(() => getComputedStyle(document.getElementById("tabs")).display === "none"));
    await t.click("#sheet"); await t.waitForTimeout(400); ok("paper reaches them", (await Promise.all(f.map((x) => x.evaluate(() => document.documentElement.dataset.theme)))).every((x) => x === "paper")); await t.selectOption("#mine", "ko"); await t.waitForTimeout(500); ok("the city lights the chosen language", (await f[0].evaluate(() => CITY.own)) === "ko"); ok("it asks for nothing else", !miss.length, miss); await t.end(); srv.close();
  };
  const calm = async () => { const t = await open("landing", { reducedMotion: "reduce", width: 390 }); await t.focus("#hold"); await t.keyboard.down("Enter"); await t.waitForTimeout(1500); ok("calm: the key still dictates", (await t.evaluate(() => LANDING.state)).heard < 20); await t.keyboard.up("Enter"); ok("calm: it stops", !(await t.evaluate(() => LANDING.state)).live); await t.end(); };
  const wire = async () => {
    const see = (t, id) => t.evaluate((id) => document.getElementById(id).scrollIntoView({ block: "center", behavior: "instant" }), id), of = (t) => t.evaluate(() => { const s = LANDING.holes.state, r = document.getElementById("holes").getBoundingClientRect(), to = (q) => ({ x: r.left + q.x * 2, y: r.top + q.y * 2 }); return { ...s.plug, at: to({ x: s.plug.x + 5, y: s.plug.y }), face: to(s.face("models")), home: Math.abs(s.plug.x - s.home.x) + Math.abs(s.plug.y - s.home.y) < 3, chosen: s.chosen }; });
    const t = await open("landing"), said = () => t.textContent("#touch"); await see(t, "holes"); await t.waitForTimeout(500); ok("the plug lies on the ground", (await of(t)).home, await of(t));
    const a = await of(t); await t.mouse.move(a.at.x, a.at.y); await t.mouse.down(); await t.mouse.move(a.face.x, a.face.y, { steps: 8 }); ok("it can be taken by hand", (await of(t)).held); await t.mouse.up(); await t.waitForTimeout(1200); ok("it finds no hole", (await said()).includes("the plug finds no hole") && (await said()).startsWith("models"), await said()); await t.mouse.move(5, 5); await t.waitForTimeout(2600); ok("and drops back", (await of(t)).home, await of(t));
    await t.click('[data-id="store"]'); ok("a row picks its package", (await of(t)).chosen === "store" && (await said()).includes("it declares files"), await said()); await t.keyboard.press("ArrowDown"); await t.waitForTimeout(1300); ok("arrows go down the list", (await of(t)).chosen === "context" && (await said()).includes("it declares nothing"), await said()); await t.keyboard.press("End"); ok("the app states no limits", (await said()).includes("states no limits")); await t.keyboard.press("Escape"); ok("escape lets go", (await of(t)).chosen === null);
    await t.end(); const c = await open("landing", { reducedMotion: "reduce", width: 390 }); await see(c, "holes"); await c.click('[data-id="models"]'); ok("calm: the answer comes at once", (await c.textContent("#touch")).includes("finds no hole")); await c.end();
  };
  const hears = async () => {
    const t = await open("landing"), s = () => t.evaluate(() => LANDING.hear.state), text = () => t.evaluate(() => document.querySelector("#wrote .now").textContent.trim()); await t.evaluate(() => document.getElementById("bed").scrollIntoView({ block: "center", behavior: "instant" })); await t.waitForTimeout(1550); ok("it runs once by itself", (await s()).playing); ok("first it is wrong", (await text()) === "Speech is messy, the pain." || (await s()).ms > 1760, [await text(), (await s()).ms]);
    await t.focus("#bed"); await t.keyboard.press("Home"); ok("a key takes over", !(await s()).playing && (await text()) === ""); for (let i = 0; i < 4; i++) await t.keyboard.press("ArrowRight"); ok("arrows go guess by guess", (await text()) === "Speech is messy, the page should", await text()); await t.keyboard.press("End"); await t.waitForTimeout(900); const e = await s(); ok("at the end all of it is final", (await t.locator("#wrote i").count()) === 0 && e.drum > 9800, e);
    const h = await t.evaluate(() => document.getElementById("tinyasr").offsetHeight), b = await t.locator("#bed").boundingBox(); await t.mouse.move(b.x + b.width - 60, b.y + 200); await t.mouse.down(); await t.mouse.move(b.x + b.width * 0.658, b.y + 200, { steps: 5 }); ok("the needle can be dragged", Math.abs((await s()).ms - 6900) < 500 && (await text()).includes("where you're"), await s()); ok("nothing below moves", (await t.evaluate(() => document.getElementById("tinyasr").offsetHeight)) === h); await t.mouse.up();
    await t.click(".fix >> nth=3"); ok("a correction plays its moment", (await s()).playing); await t.waitForTimeout(1500); ok("and stops after it", !(await s()).playing && (await t.textContent("#heard")).includes('it was "your cursor"'), await t.textContent("#heard")); ok("drawn in time", (await s()).cost < 11, (await s()).cost);
    await t.click("#again"); await t.waitForTimeout(300); await t.evaluate(() => LANDING.press()); ok("the key silences it", !(await s()).playing); await t.end();
    const c = await open("landing", { reducedMotion: "reduce", width: 390 }); ok("calm: a still with both states", (await c.locator("#wrote i").count()) > 5 && !(await c.evaluate(() => LANDING.hear.state.playing))); await c.focus("#bed"); await c.keyboard.press("End"); ok("calm: keys still step", (await c.locator("#wrote i").count()) === 0); await c.end();
    const l = await open("landing"); await l.hover('[data-layer="tinyasr"]'); await l.waitForTimeout(300); ok("the name lifts its layer", (await l.evaluate(() => LANDING.state.layer)) === "tinyasr" && (await l.textContent("#tell")).startsWith("the pale plate")); await l.mouse.move(640, 5); ok("and lets it go", (await l.evaluate(() => LANDING.state.layer)) === null); await l.end();
  };
  const things = async () => {
    const red = (t, id) => t.evaluate((id) => { const c = document.querySelector(`#where [data-v=${id}] canvas`), d = c.getContext("2d").getImageData(0, 0, c.width, c.height * 0.85 | 0).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] && d[i] > d[i + 1] * 2) n++; return n; }, id);
    const t = await open("landing"); await t.evaluate(() => document.getElementById("where").scrollIntoView({ block: "center", behavior: "instant" })); await t.waitForTimeout(900); ok("the cursor stands on the code editor", (await red(t, "code")) > 15 && (await red(t, "raw")) === 0, [await red(t, "code"), await red(t, "raw")]);
    await t.click("#where [data-v=raw]"); await t.waitForTimeout(900); ok("and moves to the recorder", (await red(t, "raw")) > 15 && (await red(t, "code")) === 0, [await red(t, "raw"), await red(t, "code")]); await t.keyboard.press("ArrowLeft"); await t.waitForTimeout(900); ok("arrow keys move it", (await red(t, "notes")) > 8, await red(t, "notes")); await t.end();
    const p = await open("parts"); await p.click("#tabs [data-v=things]"); ok("every machine is in the parts", (await p.locator("#things canvas").count()) === 12); await p.end();
  };
  await Promise.all([hold(), block(), facts(), frames(), calm(), wire(), hears(), things()]);
};

/* the one file, served with nothing beside it */
const alone = async () => {
  const miss = [], srv = createServer((q, r) => { if (q.url === "/one") { r.setHeader("content-type", "text/html"); r.end(readFileSync(resolve(HERE, "bloodhush.html"))); } else if (q.url === "/box") { r.setHeader("content-type", "text/html"); r.end('<iframe sandbox="allow-scripts" src="/one" style="width:100%;height:9000px;border:0"></iframe>'); } else { if (q.url !== "/favicon.ico") miss.push(q.url); r.statusCode = 404; r.end(); } }).listen(0), root = "http://localhost:" + srv.address().port;
  for (const [path, width] of [["/one", 1280], ["/one", 460], ["/box", 1280]]) {
    const t = await open(root + path, { width, locale: "de-DE" }); await t.waitForTimeout(2500); const top = path === "/box" ? t.frames()[1] : t.mainFrame(), f = top.childFrames(); ok(`${path} ${width}: every piece is there`, f.length === PIECES.length, f.length);
    const h = await top.evaluate(() => [...document.querySelectorAll("iframe")].map((x) => x.offsetHeight)); ok(`${path} ${width}: pieces have their height`, h.every((x) => x !== 900 && x > 200), h);
    const of = (n) => f[PIECES.indexOf(n)]; ok(`${path} ${width}: sample in german`, (await of("reading").inputValue("#which")) === "de");
    await of("reading").selectOption("#which", "ko"); await t.waitForTimeout(500); ok(`${path} ${width}: the others follow a choice`, (await of("city").evaluate(() => CITY.own)) === "ko" && (await of("parts").evaluate(() => Tongue.now.id)) === "ko");
    await top.evaluate(() => document.getElementById("sheet").click()); await t.waitForTimeout(400); ok(`${path} ${width}: theme reaches every piece`, (await Promise.all(f.map((x) => x.evaluate(() => document.documentElement.dataset.theme)))).every((x) => x === "paper"));
    const brandLinks = await of("brand").evaluate(() => [...document.querySelectorAll("a[download]")].map((a) => a.getAttribute("href") || "")); ok(`${path} ${width}: brand downloads embedded`, brandLinks.length === 2 && brandLinks.every((h) => h.startsWith("data:")), brandLinks);
    await t.end();
  }
  ok("the one file asks for nothing else", !miss.length, miss); srv.close();
};
// a voice goes into Chromium's microphone, and the real engine writes it on the first screen. needs ear/fetch.sh done and the voice of macOS
const own = async () => {
  const SITE = resolve(HERE, "../../website"), TYPES = { ".html": "text/html", ".wasm": "application/wasm" }; if (!existsSync(resolve(SITE, "ear/en-ru-uk.tzf.gz")) || process.platform !== "darwin") return console.log("own: left out, there are no models here");
  const tmp = mkdtempSync(resolve(tmpdir(), "own-")), clip = resolve(tmp, "clip.wav"), SAID = "The harbour was quiet in the morning. We mended the nets and talked about the weather."; execFileSync("say", ["-v", "Samantha", "-o", resolve(tmp, "a.aiff"), SAID]); execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", resolve(tmp, "a.aiff"), clip]);
  let spoil = false; const srv = createServer((q, r) => { const path = q.url === "/" ? "/index.html" : q.url; try { const body = readFileSync(resolve(SITE, "." + path)); if (spoil && path.endsWith("onnx.gz")) throw 0; r.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" }); r.end(body); } catch { r.writeHead(404); r.end(); } }).listen(0, "127.0.0.1"); await new Promise((f) => srv.once("listening", f));
  const b = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${clip}%noloop`] }), at = `http://127.0.0.1:${srv.address().port}/`;
  try {
    const t = await (await b.newContext({ viewport: { width: 1280, height: 900 }, locale: "de-DE" })).newPage(), s = () => t.evaluate(() => LANDING.state), tell = () => t.textContent("#tell"); t.setDefaultTimeout(20000); t.on("pageerror", (e) => ok("own: no errors", false, e.message));
    await t.goto(at); await t.waitForTimeout(400); await t.evaluate(() => { window.MIC = []; const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = async (c) => { const m = await real(c); MIC.push(...m.getTracks()); return m; }; });
    ok("the price stands on the button", /^say it yourself, 3\d\.\d MiB$/.test(await t.textContent("#art")), await t.textContent("#art")); ok("nothing is fetched unasked", await t.evaluate(() => !performance.getEntriesByType("resource").some((r) => r.name.includes("/ear/"))));
    const tall = await t.evaluate(() => document.getElementById("top").offsetHeight); spoil = true; await t.click("#art"); await t.waitForFunction(() => LANDING.state.coming === null); ok("a failed load says so", (await tell()).startsWith("it did not arrive"), await tell()); spoil = false;
    await t.click("#art"); await t.waitForFunction(() => LANDING.state.own); ok("the engine is in the page", (await tell()).includes("hold the key and speak english"), await tell()); ok("no microphone before the key", (await t.evaluate(() => MIC.length)) === 0);
    const k = await t.locator("#hold").boundingBox(); await t.mouse.move(k.x + 60, k.y + 40); await t.mouse.down(); await t.waitForTimeout(3600); const m = await s(); ok("held, your words come", m.live && m.said > 3, m); ok("the pins hear you", (await t.evaluate(() => Math.max(...Array.from({ length: 32 }, (_, j) => LANDING.block.high(31, j))))) > 8); await t.waitForTimeout(3000);
    await t.mouse.up(); ok("the microphone is free at once", await t.evaluate(() => MIC.length === 1 && MIC[0].readyState === "ended")); await t.waitForFunction(() => /of work/.test(document.getElementById("tell").textContent)); const got = (await t.textContent("#you")).toLowerCase(); ok("the real engine wrote it", got.includes("quiet in the morning") && got.includes("talked about the weather"), got);
    ok("nothing jumped", (await t.evaluate(() => document.getElementById("top").offsetHeight)) === tall); ok("nothing went to anyone else", (await t.textContent("#count .sr")) === "0"); if (process.env.SHOT) await t.screenshot({ path: process.env.SHOT }); console.log("own:", await tell());
    await t.mouse.down(); await t.mouse.up(); await t.waitForTimeout(700); ok("a tap latches the real one too", (await s()).live && (await s()).latched, await s()); await t.keyboard.press("Escape"); await t.waitForTimeout(100); ok("escape lets go", !(await s()).live && (await t.evaluate(() => MIC.every((x) => x.readyState === "ended"))));
    await t.waitForTimeout(900); await t.click("#art"); ok("and the clip comes back", !(await s()).own && (await t.isHidden("#you")) && (await t.textContent("#art")).startsWith("say it yourself")); await t.mouse.move(k.x + 60, k.y + 40); await t.mouse.down(); await t.waitForTimeout(1500); ok("the key plays the clip again", (await s()).live && (await s()).heard > 0 && (await t.evaluate(() => MIC.length)) === 2); await t.mouse.up();
  } finally { await b.close(); srv.close(); rmSync(tmp, { recursive: true }); }
};
const only = process.argv.slice(2);
await Promise.all([fits, tongue, closer, listener, city, machines, motion, landing, alone, own].filter((f) => !only.length || only.includes(f.name)).map((f) => f().catch((e) => ok(f.name + " ran", false, e.message.slice(0, 500)))));
console.log(bad ? `${bad} of ${n} failed` : `all ${n} passed`); await browser.close(); process.exit(bad ? 1 : 0);
