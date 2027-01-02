/* The receipt of a text and of the whole app, tried in a real browser against a stand-in for the app.
   PLAYWRIGHT=<path to playwright-core> node tests/ui/receipt.mjs        SHOTS=<folder> keeps pictures. */
import { readFile, readdir } from "node:fs/promises";
import { browser, check, finish, serve, snapshot } from "./app.mjs";

const files = await serve(null);
const MIB = 1024 * 1024;
const DAY = Date.UTC(2027, 0, 2, 12);
const SECRET = "zebra";
const MEASURED = { version: "1.2.0", processor: "Apple M5 Max", memoryBytes: 118.2 * MIB, processorMs: 1900, models: ["en-ru-uk", "en-es-it-pt"] };
const entry = (id, more = {}) => ({
  id, createdAtMs: DAY, durationMs: 12400, source: "mic", profileId: "raw", lang: "en", rtl: false, wordCount: 38,
  rawText: `${SECRET} ${id}`, cleanedText: `${SECRET} ${id}`, segments: [], words: [], parts: [], ...more,
});
const TWO = [{ lang: "en", rtl: false, text: `${SECRET} one` }, { lang: "es", rtl: false, text: "dos" }];
const HISTORY = [
  entry("talk", { parts: TWO, receipt: { ...MEASURED, waitMs: 310, put: "pasted" } }),
  entry("film", { source: "file", sourceFile: `${SECRET}.wav`, durationMs: 1324000, wordCount: 3412, receipt: { ...MEASURED, writtenMs: 5296, pausedMs: 130000 } }),
  entry("gap", { source: "file", sourceFile: `${SECRET}.wav`, durationMs: 1324000, receipt: { version: "1.2.0", writtenMs: 5296, lostMs: 25000 } }),
  entry("old"),
  entry("cut", { unfinishedFile: `${SECRET}.wav`, durationMs: 760000 }),
  entry("given", { receipt: { version: "1.2.0", waitMs: 40, put: "copied", givenTo: "127.0.0.1:11434" } }),
  entry("zh", { lang: "zh-Hans", receipt: { version: "1.2.0", waitMs: 310, put: "text" } }),
  entry("alone", { source: "meeting", receipt: { version: "1.2.0" } }),
];
const APP = {
  version: "1.2.0", processor: "Apple M5 Max", measuredAtMs: DAY, memoryBytes: 96.4 * MIB, languagesBytes: 148 * MIB, historyBytes: 212 * 1024, appBytes: 4.6 * MIB,
  olderDownloads: true,
  downloads: [
    { atMs: DAY, packId: "fr-de", end: "done", bytes: 30.8 * MIB, servers: ["huggingface.co", "cdn.example.org"] },
    { atMs: DAY, packId: "silero_vad", end: "done", bytes: 1.8 * MIB, servers: ["huggingface.co"] },
    { atMs: DAY, packId: "fr-de", end: "failed", bytes: 0, servers: ["huggingface.co"] },
  ],
};

async function open({ width = 1000, theme = "dark", dir = "ltr", app = APP, ...more } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce", locale: "en-GB", timezoneId: "UTC", permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check("no error in the page", false, e.message));
  const state = snapshot({ platform: "macos", history: HISTORY, dictionary: [{ id: "d1", term: SECRET }], ui: { preset: "glass-pill", theme, uiDirection: dir, earconsEnabled: false }, ...more });
  page.app = app;
  page.reads = 0;
  await page.exposeBinding("toApp", (_, json) => {
    const { id, method } = JSON.parse(json);
    if (method === "receipt.read") page.reads += 1;
    const result = { "state.getSnapshot": state, "receipt.read": page.app, "history.query": { items: state.history, totalMatched: state.history.length } }[method];
    const answer = result === null ? { error: { code: -32603, message: "no" } } : { result: result ?? { ok: true } };
    page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", id, ...answer }).catch(() => {});
  });
  await page.addInitScript(() => { window.webkit = { messageHandlers: { bloodhush: { postMessage: (json) => window.toApp(json) } } }; });
  await page.goto(`${files.url}/index.html`);
  await page.waitForSelector(".studio-shell");
  page.go = (route) => page.evaluate(async (to) => { const { store } = await import("./js/store.js"); store.update((s) => { s.showOnboarding = false; s.toasts = []; s.activeRoute = to; }); }, route);
  page.tell = (method, params) => page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", method, params });
  page.entry = async (id) => { await page.locator(`[data-history-id="${id}"]`).click(); await page.waitForTimeout(20); };
  page.facts = (where) => page.locator(where).evaluate((el) => Object.fromEntries([...el.querySelectorAll("dl > div")].map((d) => [d.querySelector("dt").firstChild.data, d.querySelector("dd").textContent.trim()])));
  page.line = () => page.locator("#history-receipt-line").innerText().then((t) => t.replace(/\s+/g, " ").trim());
  page.copied = async (button) => { await button.click(); await page.waitForTimeout(50); return page.evaluate(() => navigator.clipboard.readText()); };
  page.shot = (name, full) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/receipt-${name}.png`, fullPage: Boolean(full) });
  return page;
}
const same = (what, seen, wanted) => check(what, JSON.stringify(seen) === JSON.stringify(wanted), JSON.stringify(seen));

/* One text */
async function ofAText() {
  const page = await open();
  await page.go("history");
  await page.entry("talk");
  check("closed, it says how long the person waited", await page.line() === "Receipt 0.31 s", await page.line());
  await page.locator("#history-receipt-line").click();
  same("a dictation: what was measured, in this order, and no playback speed", await page.facts("#history-receipt"), {
    "From stop to paste": "0.31 s", Length: "12.4 s", Words: "38", Languages: "English, Spanish", "Sent to other computers": "Nothing",
    "Processor time": "1.90 s", "Highest memory reading": "118.2 MiB", Models: "en-ru-uk, en-es-it-pt", "Measured on": "Apple M5 Max", Bloodhush: "1.2.0",
  });
  const copy = page.getByRole("button", { name: "Copy Receipt" });
  same("its copy", (await page.copied(copy)).split("\n"), [
    "Bloodhush receipt", "Dictation of 12.4 s, 38 words", "From stop to paste: 0.31 s", "Languages: English, Spanish", "Sent to other computers by Bloodhush: nothing",
    "Processor time: 1.90 s", "Highest memory reading: 118.2 MiB", "Measured by Bloodhush 1.2.0 on Apple M5 Max, 2 January 2027",
  ]);
  check("and what the person reads then", await page.getByText("Copied. None of your words are in it.").count() === 1);
  await page.shot("talk");

  await page.entry("film");
  check("it stays open at the next text, and a recording says its speed", await page.line() === "Receipt 250×" && await page.locator("#history-receipt").getAttribute("open") !== null, await page.line());
  await page.locator("#history-receipt-more-line").click();
  await page.shot("film");
  const film = await page.facts("#history-receipt");
  same("a recording", Object.entries(film).slice(0, 6), [["Written in", "5.3 s"], ["Speed", "250× playback speed"], ["Length", "22 min 4 s"], ["Words", "3,412"], ["Languages", "English"], ["Sent to other computers", "Nothing"]]);
  check("the pause for a dictation is said", film["Paused for dictation"] === "2 min 10 s");
  const filmCopy = await page.copied(copy);
  check("the copy of a recording", filmCopy.includes("\nRecording of 22 min 4 s, 3,412 words\nWritten in 5.3 s, 250× playback speed\nPaused for dictation: 2 min 10 s\n"), filmCopy);

  await page.entry("gap");
  const gap = await page.facts("#history-receipt");
  check("with a missing part there is no speed, and no row for what was not measured", gap.Missing === "25 s" && !("Speed" in gap) && !("Highest memory reading" in gap) && !("Processor time" in gap) && await page.line() === "Receipt", JSON.stringify(gap));
  check("the copy says it too", (await page.copied(copy)).includes("\nWritten in 5.3 s\nMissing: 25 s\n"));

  await page.entry("old");
  const old = await page.locator("#history-receipt").innerText();
  same("a text from before 1.2 has no times", await page.facts("#history-receipt"), { Length: "12.4 s", Languages: "English", Words: "38" });
  check("and says so, with nothing to copy", await page.line() === "Receipt" && old.includes("Written before version 1.2. The times were not measured.") && !(await copy.count()), old);
  await page.entry("cut");
  const cut = await page.locator("#history-receipt").innerText();
  check("a text that is not finished says where it ends, and nothing of an older version", cut.includes("Text up to 12:40") && !cut.includes("1.2") && !(await copy.count()), cut);

  await page.entry("given");
  const given = await page.facts("#history-receipt");
  check("the program that got the text is named, and a short wait is not rounded to nothing", given["Given to a program on this computer"] === "127.0.0.1:11434" && given["From stop to clipboard"] === "40 ms", JSON.stringify(given));
  const givenCopy = await page.copied(copy);
  check("the copy says that, without the address", givenCopy.includes("Given to another program on the same computer: yes (Local Rewrite)") && !givenCopy.includes("127.0.0.1"), givenCopy);
  await page.entry("zh");
  const zh = await page.facts("#history-receipt");
  check("no count of words where there are no spaces", !("Words" in zh) && zh["From stop to text"] === "0.31 s" && !(await page.copied(copy)).includes("word"), JSON.stringify(zh));
  await page.entry("alone");
  check("what ended by itself has no wait", await page.line() === "Receipt" && (await page.copied(copy)).includes("Meeting of 12.4 s"));

  let leaks = "";
  for (const id of ["talk", "film", "gap", "given", "zh"]) { await page.entry(id); const t = await page.copied(copy); if (t.includes(SECRET)) leaks += t; }
  check("no word, no file name and no vocabulary in any copy", !leaks, leaks);
  await page.context().close();
}

/* From Dictate and Files */
async function theWayToIt() {
  const history = HISTORY.slice(1);
  const page = await open({ history });
  await page.go("history");
  await page.waitForTimeout(100); // the app has answered with a list that does not have the next text yet
  await page.go("dictate");
  history.unshift(entry("new", { receipt: { ...MEASURED, waitMs: 310, put: "pasted" } }));
  await page.tell("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 0 });
  await page.tell("dictation.final", { sessionId: "s1", transcriptId: "new", rawText: "hello", cleanedText: "hello", lang: "en", rtl: false, wordCount: 1, injected: true, durationMs: 900, words: [], receipt: { ...MEASURED, waitMs: 310, put: "pasted" } });
  await page.tell("dictation.state", { phase: "idle", sessionId: null, elapsedMs: 0 });
  await page.getByRole("button", { name: "Receipt", exact: true }).click();
  const at = () => page.evaluate(() => [document.querySelector('[data-history-id][aria-selected="true"]')?.dataset.historyId, document.querySelector("#history-receipt")?.open, document.activeElement.id].join());
  check("from Dictate: the right text, its receipt open, and the keyboard at its line", await at() === "new,true,history-receipt-line", await at());
  await page.waitForTimeout(200);
  check("also after the app has answered with its list", (await at()).endsWith("true,history-receipt-line"), await at());

  await page.tell("file.job_progress", { jobId: "j1", filename: "a.wav", status: "done", progress: 1, minutesLeft: 0, transcriptId: "film", lengthMs: 1324000, workedMs: 5296 });
  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.update((s) => { s.activeRoute = "dictate"; s.captureTab = "files"; }); });
  await page.getByRole("button", { name: "Receipt, a.wav" }).click();
  check("from Files too", await at() === "film,true,history-receipt-line", await at());

  await page.go("dictate");
  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.update((s) => { s.captureTab = "scratchpad"; }); });
  await page.tell("dictation.state", { phase: "listening_speech", sessionId: "s2", elapsedMs: 0 });
  check("a new dictation has none yet", !(await page.getByRole("button", { name: "Receipt", exact: true }).count()));
  await page.context().close();
}

/* The whole app */
async function ofTheApp() {
  const page = await open();
  await page.go("settings");
  await page.waitForTimeout(50);
  check("nothing is read while the tab is closed", page.reads === 0);
  await page.getByRole("tab", { name: "Receipt" }).click();
  await page.getByText("Measured at 12:00:00").waitFor();
  const facts = await page.facts(".receipt-app");
  same("what the app uses", facts, {
    "Speech and text sent to other computers": "Nothing", "Sound of your dictations": "Not kept", "Local Rewrite": "Off, except with its shortcut",
    Downloads: "2 done, 1 failed", From: "huggingface.co, cdn.example.org", "Memory now": "96.4 MiB", "Languages on disk": "148.0 MiB", "History on disk": "212 KiB", "App on disk": "4.6 MiB",
  });
  check("older languages are not counted, and it says so", await page.getByText("Counted since version 1.2.").count() === 1);
  await page.getByText("All Downloads").click();
  const list = await page.locator(".download-list").innerText();
  check("every download with every server, also one that failed", list.includes("French, German") && list.includes("from huggingface.co, cdn.example.org") && /Failed · 0 B · 2 Jan 2027/.test(list), list);
  await page.getByText("How It Is Built").click();
  await page.shot("app", true);
  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.pushToast("Something"); });
  await page.waitForTimeout(3500);
  check("open for a while: one reading", page.reads === 1, `${page.reads}`);

  page.app = { ...APP, measuredAtMs: DAY + 60000, memoryBytes: 100 * MIB };
  const again = page.getByRole("button", { name: "Measure Again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await page.getByText("Measured at 12:01:00").first().waitFor();
  await page.waitForTimeout(100);
  check("measured again: the new number, heard, and the keyboard where it was", (await page.facts(".receipt-app"))["Memory now"] === "100.0 MiB" && await page.locator("#app-news").textContent() === "Measured at 12:01:00" && await again.evaluate((el) => el === document.activeElement) && page.reads === 2);
  const copy = await page.copied(page.getByRole("button", { name: "Copy Receipt" }));
  same("its copy has the numbers of the page", copy.split("\n"), [
    "Bloodhush receipt", "Speech and text sent to other computers by Bloodhush: nothing", "Downloads since version 1.2: 2 done, 1 failed, from huggingface.co, cdn.example.org",
    "Memory: 100.0 MiB, without the window", "On disk: languages 148.0 MiB, history 212 KiB, app 4.6 MiB", "Measured by Bloodhush 1.2.0 on Apple M5 Max, 2 January 2027",
  ]);

  await page.getByRole("tab", { name: "General" }).click();
  page.app = { version: "1.2.0", measuredAtMs: DAY, languagesBytes: 0, downloads: [], olderDownloads: false };
  await page.getByRole("tab", { name: "Receipt" }).click();
  await page.getByText("Measured at 12:00:00").first().waitFor();
  const few = await page.facts(".receipt-app");
  check("what cannot be read has no row, and nothing is None", !("Memory now" in few) && !("App on disk" in few) && !("From" in few) && few.Downloads === "None" && few["Languages on disk"] === "None", JSON.stringify(few));
  await page.getByRole("tab", { name: "General" }).click();
  page.app = null;
  await page.getByRole("tab", { name: "Receipt" }).click();
  await page.getByText("The numbers could not be read.").first().waitFor();
  check("when nothing can be read there is nothing to copy", await page.getByRole("button", { name: "Copy Receipt" }).isDisabled() && await page.getByRole("button", { name: "Measure Again" }).isEnabled());
  await page.context().close();
}

/* What the page says about how the app is built is true */
async function built() {
  const root = new URL("../../packages/", import.meta.url);
  const names = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  const own = await Promise.all(names.map(async (n) => /^ {4}caps: \[(.*)\]/m.exec(await readFile(new URL(`${n}/package.blood`, root), "utf8"))?.[1]));
  check("eight parts, four that may touch nothing, none with the network", own.length === 8 && own.filter((c) => c === "").length === 4 && own.every((c) => c !== undefined && !/Net|Http|Socket/i.test(c)), JSON.stringify([names, own]));
  const free = names.filter((_, i) => own[i] === "").sort().join();
  check("the four are those that the page names", free === "core_context,core_models,core_protocol,core_shortcuts", free);
  const sources = (await Promise.all(names.map(async (n) => (await readdir(new URL(`${n}/src/`, root), { recursive: true })).filter((f) => f.endsWith(".blood")).map((f) => readFile(new URL(`${n}/src/${f}`, root), "utf8"))))).flat();
  const unsafe = (await Promise.all(sources)).filter((t) => /^(?!\s*\/\/).*(needs|provide|caps)[^/\n]*Unsafe/m.test(t));
  check("no part switches off the checks that guard the memory", !unsafe.length, `${unsafe.length}`);
}

/* Every width, both directions, every theme: nothing runs out of the window */
async function fits(width, dir, theme) {
  const page = await open({ width, dir, theme });
  const runsOut = (where) => page.evaluate((sel) => [...document.querySelectorAll(`${sel} *`)].filter((el) => {
    const [a, b] = [el.getBoundingClientRect(), document.querySelector(sel).getBoundingClientRect()];
    return a.width > 1 && (a.left < b.left - 1 || a.right > b.right + 1);
  }).map((el) => el.className || el.tagName).join(), where);
  await page.go("history");
  await page.entry("given");
  await page.locator("#history-receipt-line").click();
  await page.entry("film");
  await page.locator("#history-receipt-more-line").click();
  const one = await runsOut("#history-receipt");
  await page.locator("#history-receipt").scrollIntoViewIfNeeded();
  await page.shot(`film-${width}-${dir}-${theme}`, true);
  await page.go("receipt");
  await page.getByText("Measured at 12:00:00").waitFor();
  await page.getByText("All Downloads").click();
  const all = await runsOut(".receipt-app");
  check(`${width} ${dir} ${theme}: both receipts fit`, !one && !all && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${one} | ${all}`);
  await page.shot(`app-${width}-${dir}-${theme}`, true);
  await page.context().close();
}

await Promise.all([ofAText(), theWayToIt(), ofTheApp(), built(), fits(390, "ltr", "dark"), fits(390, "rtl", "light"), fits(1100, "rtl", "dark"), fits(1100, "ltr", "light"), fits(700, "ltr", "blood")]);
await files.kill();
await finish();
