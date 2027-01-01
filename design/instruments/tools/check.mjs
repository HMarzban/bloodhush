/* Tries what the pieces do, in a real browser.  PLAYWRIGHT=<path to playwright-core> node tools/check.mjs [fits tongue closer listener city machines motion landing alone own] */
import { createRequire } from "node:module";
import website from "./landing.mjs";
import { words as still } from "./still/words.mjs";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const HERE = resolve(dirname(fileURLToPath(import.meta.url)), ".."), browser = await chromium.launch();
let bad = 0, n = 0; const ok = (name, yes, saw) => { n++; if (!yes) { bad++; console.log("FAILED", name, saw === undefined ? "" : JSON.stringify(saw)); } };
const open = async (page, { width = 1280, height = 900, locale = "en-US", theme, reducedMotion, userAgent } = {}) => {
  const ctx = await browser.newContext({ viewport: { width, height }, locale, reducedMotion, hasTouch: width < 700, ...(userAgent && { userAgent }) }), tab = await ctx.newPage(); tab.setDefaultTimeout(8000);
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

// the website has a file of its own
const { landing, own, ...parts } = website({ open, ok, HERE, chromium });
const words = () => still({ ok, browser, open, HERE });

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
const only = process.argv.slice(2);
for (const k in parts) Object.defineProperty(parts[k], "name", { value: "landing-" + k });
const all = [fits, tongue, closer, listener, city, machines, motion, landing, words, alone, own]; await Promise.all((only.length ? [...all, ...Object.values(parts)].filter((f) => only.includes(f.name)) : all).map((f) => f().catch((e) => ok(f.name + " ran", false, e.message.slice(0, 500)))));
console.log(bad ? `${bad} of ${n} failed` : `all ${n} passed`); await browser.close(); process.exit(bad ? 1 : 0);
