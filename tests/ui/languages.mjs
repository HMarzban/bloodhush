/* A dictation in several languages, as the display and the window show it, tried in a real browser against a stand-in for
   the app.  PLAYWRIGHT=<path to playwright-core> node tests/ui/languages.mjs */
import { browser, check, finish, serve, snapshot } from "./app.mjs";

const EN = "We moved the meeting to Thursday, because the big room was taken, and I told everyone in the morning.";
const ES = "Así que mañana no hay nada.";
const AR = "اتفقنا على الموعد الجديد";
const part = (lang, text, rtl = false) => ({ lang, rtl, text });
const old = { id: "old", createdAtMs: 1767200000000, durationMs: 3400, source: "mic", profileId: "code", lang: "en", rtl: false, wordCount: 2, rawText: "well hello", cleanedText: "Hello there.", segments: [], words: [] };
const mixed = { ...old, id: "mixed", createdAtMs: 1767200009000, rawText: `uh ${EN} ${AR}`, cleanedText: `${EN} ${AR}`, parts: [{ ...part("en", EN), raw: `uh ${EN}` }, part("ar", AR, true)] };
const files = await serve(null);

async function open(path, more = {}) {
  const page = await (await browser.newContext({ viewport: { width: 1000, height: 760 } })).newPage();
  const calls = [];
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check("no error in the page", false, e.message));
  const state = snapshot({ platform: "macos", history: [mixed, old], ui: { preset: "caption-bar", theme: "dark", uiDirection: "ltr", earconsEnabled: false, hudShowLivePreview: true, ...more.ui } });
  if (more.dictation) state.dictation = more.dictation;
  if (more.asr) state.asr = more.asr;
  if (more.models) state.models = { ...state.models, ...more.models };
  await page.exposeBinding("toApp", (_, json) => {
    const { id, method, params } = JSON.parse(json);
    calls.push({ method, params });
    page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", id, result: method === "state.getSnapshot" ? state : { ok: true } }).catch(() => {});
  });
  await page.addInitScript(() => { window.webkit = { messageHandlers: { bloodhush: { postMessage: (json) => window.toApp(json) } } }; });
  await page.goto(files.url + path);
  await page.waitForFunction(() => document.querySelector(".studio-shell, .hud-root"));
  let session = "s0";
  page.calls = calls;
  page.tell = (method, params = {}) => page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", method: `dictation.${method}`, params: { sessionId: session, ...params } });
  page.begin = (id) => { session = id; return page.tell("state", { phase: "listening_speech", elapsedMs: 0 }); };
  page.hear = (lang, more) => page.tell("language_detected", { lang, rtl: lang === "ar", ...more });
  page.see = (selector) => page.locator(selector).innerText();
  return page;
}
/** What is drawn where a text runs: its direction, its languages, its words. */
const lines = (page, where) => page.locator(`${where} .lang-line`).evaluateAll((all) => all.map((l) => [l.dir, [...l.children].map((r) => r.lang).join(), l.textContent]));

// The display
await Promise.all(["glass-pill", "notch-island", "kinetic-orb", "caption-bar", "studio-dock"].map(async (preset) => {
  const page = await open("/hud.html", { ui: { preset } });
  const chip = preset === "kinetic-orb" ? ".hud-orb-lang" : ".hud-chip-lang";
  const two = preset === "caption-bar" || preset === "studio-dock";
  const box = ".hud-preview-line, .hud-caption-body, .hud-dock-transcript";
  const seen = (words, start = false) => page.locator(box).evaluate((el, [w, start]) => {
    const walk = document.createTreeWalker(el, 4);
    let node; while ((node = walk.nextNode()) && !node.data.includes(w));
    if (!node) return false;
    const range = document.createRange(); range.selectNodeContents(node);
    const a = [...range.getClientRects()].at(start ? 0 : -1); const b = el.getBoundingClientRect();
    return a.bottom <= b.bottom + 1 && a.top >= b.top - 1 && a.right > b.left && a.left < b.right;
  }, [words, start]);
  const chosen = await open("/hud.html", { ui: { preset }, dictation: { activeLangSetting: "es" } });
  await chosen.begin("s1");
  check(`${preset}: a language that was chosen is named from the start`, await chosen.see(chip) === "ES", await chosen.see(chip));

  await page.begin("s1");
  check(`${preset}: no language is named before one is heard`, await page.see(chip) === "Auto", await page.see(chip));
  await page.hear("en");
  await page.tell("partial", { stableText: EN, openText: "", tailText: "a man yana" });
  const wide = await page.locator(".hud-preset-pill, .hud-orb-drawer, .hud-preset-notch, .hud-surface:not(.hud-preset-orb)").first().evaluate((el) => el.offsetWidth);
  check(`${preset}: one language`, await page.see(chip) === "EN" && !(await page.locator(".lang-line").count()), await page.see(chip));
  check(`${preset}: the newest words are in sight`, await seen("yana"));

  await page.hear("es", { turned: true, first: true });
  await page.tell("partial", { stableText: `${EN} Así que`, openText: "mañana", tailText: "no", parts: [part("en", EN), part("es", "Así que")] });
  const text = await page.locator(box).textContent();
  check(`${preset}: the text before stays as it was, and the new words are in the new language`, two ? text.includes(EN) && text.includes("Así que mañana no") : text === `${EN} Así que mañana no`, text);
  check(`${preset}: the chip names the new language`, await page.see(chip) === "ES");
  check(`${preset}: every part says its language`, (await page.locator("[lang='es']").textContent()).startsWith("Así que"));
  check(`${preset}: the first change is explained`, (await page.see("[data-language-news]")).includes("Heard Spanish. The last words are written again."));
  check(`${preset}: a screen reader hears it`, await page.locator(".sr-only[role=status]").last().textContent() === "Now Spanish");
  await page.tell("state", { phase: "listening_silence" });
  check(`${preset}: and not a second time`, await page.locator(".sr-only[role=status]").last().textContent() === "Now Spanish");
  await page.waitForFunction(() => !document.querySelector("[data-language-news]"), null, { timeout: 6000 });

  await page.hear("ar", { turned: true });
  await page.tell("partial", { stableText: `${EN} اتفقنا`, openText: "", tailText: "على", rtl: true, parts: [part("en", EN), part("ar", "اتفقنا", true)] });
  const dir = await page.locator(box).getAttribute("dir");
  const shown = await lines(page, "");
  check(`${preset}: the other direction begins on its own line`, two
    ? JSON.stringify(shown.map((l) => l.slice(0, 2))) === `[["ltr","en"],["rtl","ar"]]` && await seen("على")
    : dir === "rtl" && await page.locator(box).textContent() === "اتفقنا على", JSON.stringify([dir, shown]));
  const now = await page.locator(".hud-preset-pill, .hud-orb-drawer, .hud-preset-notch, .hud-surface:not(.hud-preset-orb)").first().evaluate((el) => el.offsetWidth);
  check(`${preset}: the display does not become narrower`, now >= wide, `${wide} ${now}`);

  await page.tell("final", { cleanedText: `${EN} ${AR} ${ES} Merci`, rawText: "x", lang: "en", rtl: false, durationMs: 12400, parts: [part("en", EN), part("ar", AR, true), part("es", ES), part("fr", "Merci")] });
  check(`${preset}: in the end all languages are named`, await page.see(chip) === "EN, AR +2", await page.see(chip));
  check(`${preset}: the title has the rest`, /English, .*, Spanish, French/.test(await page.locator(chip).getAttribute("title")), await page.locator(chip).getAttribute("title"));
  // The orb folds when a dictation ends
  if (preset !== "kinetic-orb") check(`${preset}: the finished text shows its beginning`, await seen(EN, true));

  await page.begin("s2");
  check(`${preset}: the next dictation begins with Auto again`, await page.see(chip) === "Auto");
  await page.hear("en");
  await page.tell("lid_suggestion", { lang: "fr", packId: "fr-de" });
  check(`${preset}: a language that is not here is named at once`, await page.see("[data-language-news]") === "Sounds like French, which is not installed.", await page.see("[data-language-news]"));
  check(`${preset}: without a button while someone speaks`, await page.locator("[data-language-news] button").count() === 0);
  await page.tell("final", { cleanedText: EN, rawText: EN, lang: "en", rtl: false });
  check(`${preset}: with one afterwards`, await page.locator("[data-language-news] button").count() === 1);
  await page.begin("s3");
  await page.hear("en");
  await page.hear("es", { unopened: true });
  check(`${preset}: a model that cannot be opened`, await page.see("[data-language-news]") === "Spanish could not be opened. The text goes on in English.");
  check(`${preset}: the chip stays with the language that is written`, await page.see(chip) === "EN");
}));

// The window
const page = await open("/index.html");
await page.begin("w1");
check("window: no language is named before one is heard", await page.see(".lid-pill") === "AUTO");
await page.hear("en");
await page.tell("partial", { stableText: EN, openText: "", tailText: "a man" });
await page.hear("ar", { turned: true });
await page.tell("partial", { stableText: `${EN} اتفقنا`, openText: "", tailText: "", rtl: true, parts: [part("en", EN), part("ar", "اتفقنا", true)] });
check("window: two lines, one on each side", JSON.stringify(await lines(page, "[data-live-transcript]")) === JSON.stringify([["ltr", "en", EN], ["rtl", "ar", "اتفقنا"]]));
await page.evaluate(() => { window.first = document.querySelector("[data-live-transcript] .lang-line"); window.changes = 0; new MutationObserver((m) => { window.changes += m.length; }).observe(window.first, { childList: true, subtree: true, characterData: true }); });
await page.tell("partial", { stableText: `${EN} ${AR}`, openText: "", tailText: "", rtl: true, parts: [part("en", EN), part("ar", AR, true)] });
check("window: what is finished is never touched again", await page.evaluate(() => window.changes === 0 && window.first === document.querySelector("[data-live-transcript] .lang-line")) && (await lines(page, "[data-live-transcript]"))[1][2] === AR);
await page.tell("lid_suggestion", { lang: "fr", packId: "fr-de" });
check("window: while speaking no button", (await page.see("[data-language-notice]")).trim() === "Sounds like French, which is not installed." && !(await page.locator("[data-language-notice] button").count()));
await page.tell("final", { cleanedText: `${EN} ${AR}`, rawText: "x", lang: "en", rtl: false, parts: [part("en", EN), part("ar", AR, true)] });
check("window: afterwards it offers the download", (await page.see("[data-language-notice]")).includes("Some words may be wrong."));
await page.locator('[data-action="dismiss-language-notice"]').click();
await page.begin("w2");
await page.hear("en");
await page.tell("lid_suggestion", { lang: "fr", packId: "fr-de" });
await page.tell("final", { cleanedText: EN, rawText: EN, lang: "en", rtl: false });
check("window: who closed it is not asked again", await page.locator("[data-language-notice]").count() === 0);
await page.begin("w3");
await page.tell("lid_suggestion", { lang: "el", packId: "el" });
await page.tell("final", { cleanedText: EN, rawText: EN, lang: "en", rtl: false });
await page.locator("[data-lang-install]").click();
check("window: exactly this language is downloaded", JSON.stringify(page.calls.filter((c) => c.method === "model.download").map((c) => c.params.packId)) === `["el"]`, JSON.stringify(page.calls.filter((c) => /model/.test(c.method))));

await page.locator('[data-nav="dictate"]').click();
await page.begin("w4");
await page.tell("lid_suggestion", { lang: "ru", packId: "en-ru-uk" });
check("window: a language that is only not chosen can wait", await page.locator("[data-language-notice]").count() === 0);
await page.tell("final", { cleanedText: EN, rawText: EN, lang: "en", rtl: false });
check("window: then it is offered", (await page.see("[data-language-notice]")).includes("Sounds like Russian, which is not in Languages to Detect."));
await page.locator("[data-lang-add]").click();
const detect = () => page.calls.findLast((c) => c.method === "asr.setConfig")?.params.lidCandidates.join();
check("window: and added, without the others of its model", detect() === "ru", detect());

await page.locator('[data-nav="history"]').click();
await page.locator('[data-history-id="mixed"]').click();
check("History: both languages", (await page.see('[data-history-id="mixed"]')).includes("EN, AR"));
check("History: the same lines as while speaking", JSON.stringify(await lines(page, ".history-detail")) === JSON.stringify([["ltr", "en", EN], ["rtl", "ar", AR]]));
await page.locator('.history-detail [data-value="raw"], .history-detail button:has-text("Raw")').first().click();
check("History: Raw too", (await lines(page, ".history-detail"))[0][2] === `uh ${EN}`);
await page.locator('.history-detail button:has-text("Cleaned")').first().click();
await page.locator('[data-history-id="old"]').click();
check("History: a text of before is what it was", (await page.see(".history-detail .transcript-surface")) === "Hello there.");

await page.locator('.nav-item[data-nav="languages"]').click();
const pills = page.locator("[data-lid-lang]");
const note = (p = page) => p.see("#lid-note");
check("Languages: every installed language can be chosen by itself", (await pills.allInnerTexts()).join() === "English,Persian,Russian,Ukrainian", (await pills.allInnerTexts()).join());
check("Languages: what was added is chosen", await page.locator('[data-lid-lang="ru"]').getAttribute("aria-pressed") === "true");
check("Languages: and the page says what that means", await note() === "Only the chosen languages are detected.", await note());
await page.locator('[data-lid-lang="en"]').click();
await page.locator('[data-lid-lang="ru"]').click();
check("Languages: English without Russian", detect() === "en", detect());
await page.locator("[data-lid-clear]").focus();
await page.keyboard.press("Enter");
check("Languages: with none chosen all count", detect() === "" && !(await page.locator('[data-lid-lang][aria-pressed="true"]').count()));
check("Languages: and the page says so, also to a screen reader", (await note()).startsWith("None chosen: all of them are detected.") && await page.locator(".languages-detect [role=group]").getAttribute("aria-describedby") === "lid-note", await note());
check("Languages: after Clear the keyboard goes on from the first language", await page.evaluate(() => document.activeElement.dataset.lidLang) === "en");
await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
check("Languages: following is on", await page.locator("#asr-follow").getAttribute("aria-checked") === "true");
await page.locator("#asr-follow").click();
check("Languages: and can be turned off", page.calls.findLast((c) => c.method === "asr.setConfig")?.params.followLanguage === false);
const at = () => page.locator("#asr-tinylid").evaluate((el) => el.getBoundingClientRect().top);
const before = await at();
await page.locator("#asr-tinylid").click();
check("Languages: nothing to follow without detection", await page.locator("#asr-follow").isDisabled());
check("Languages: and nothing to choose", await pills.count() === 4 && await pills.first().isDisabled() && /turned off/.test(await note()), await note());
check("Languages: the switch stays under the pointer", Math.abs(await at() - before) < 1, `${before} ${await at()}`);

const PACKS = await page.evaluate(async () => (await import("/js/store.js")).TINYASR_PACKS);
const only = (...ids) => ({ packs: PACKS.map((p) => ({ ...p, status: ids.includes(p.id) ? "installed" : "available" })) });
const languages = async (more) => {
  const p = await open("/index.html", more);
  await p.locator('.nav-item[data-nav="languages"]').click();
  return p;
};
const names = async (p) => (await p.locator("[data-lid-lang]").allInnerTexts()).join();
const many = await languages({ models: only("ar", "bg-sr-hr-bs-sl-mk", "ja", "ku", "zh") });
check("Languages: a button that stands for all variants has no variant in its name", await names(many) === "Arabic,Bosnian,Bulgarian,Chinese (Simplified),Chinese (Traditional),Croatian,Japanese,Kurdish (Kurmanji),Kurdish (Sorani),Macedonian,Serbian,Slovenian", await names(many));
const gone = await languages({ models: only("en-ru-uk"), asr: { lidCandidates: ["fa"] } });
check("Languages: a chosen language whose model was deleted does not count, and the page says so", (await note(gone)).startsWith("None chosen") && !(await gone.locator("[data-lid-clear]").count()), await note(gone));
const one = await languages({ models: only("fa"), asr: { lidCandidates: ["en"] } });
check("Languages: one language is left", await note(one) === "Only Persian is installed.", await note(one));
const fixed = await languages({ models: only("en-ru-uk"), dictation: { activeLangSetting: "ru" } });
check("Languages: with a fixed language nothing is detected, and the page says so", await fixed.locator('[data-lid-lang="en"]').isDisabled() && await note(fixed) === "Auto-Detect is off: Russian is written.", await note(fixed));
const bare = await languages({ models: { ...only("en-ru-uk"), core: { sileroVad: "installed", tinyLid: "available", tinyPar: "installed" } } });
check("Languages: nor without the model for it", await bare.locator('[data-lid-lang="en"]').isDisabled() && /not installed/.test(await note(bare)), await note(bare));
await bare.locator('[data-lang-toggle="models"]').click();
const [panel, view] = await bare.evaluate(() => [".lang-picker-panel", ".languages-detect"].map((q) => document.querySelector(q).getBoundingClientRect().toJSON()));
check("Languages: the list of Auto-Detect opens below its button, inside the page", panel.top > view.top && panel.top < view.top + 60 && panel.left >= view.left && panel.right <= view.right + 1, JSON.stringify([panel, view]));

await files.kill();
await finish();
