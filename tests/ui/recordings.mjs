/* Recordings from waiting to done, as Dictate > Files shows them, tried in a real browser against a stand-in for the app.
   PLAYWRIGHT=<path to playwright-core> node tests/ui/recordings.mjs        SHOTS=<folder> keeps pictures. */
import { browser, check, finish, serve, snapshot } from "./app.mjs";

const files = await serve(null);
const SAID = "Thank you for having me. We started with one boat and a borrowed net.";
const entry = (id, text) => ({ id, createdAtMs: 1767200000000, durationMs: 1324000, source: "file", sourceFile: "interview.wav", profileId: "raw", lang: "en", rtl: false, wordCount: 14, rawText: text, cleanedText: text, segments: [], words: [], parts: [] });

async function open({ width = 1000, theme = "dark", dir = "ltr", ...more } = {}) {
  const page = await (await browser.newContext({ viewport: { width, height: 760 }, reducedMotion: "reduce" })).newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check("no error in the page", false, e.message));
  const state = snapshot({ platform: "macos", history: [], ui: { preset: "glass-pill", theme, uiDirection: dir, earconsEnabled: false }, ...more });
  page.state = state;
  page.calls = [];
  await page.exposeBinding("toApp", (_, json) => {
    const { id, method, params } = JSON.parse(json);
    page.calls.push({ method, params });
    const result = method === "state.getSnapshot" ? state : method === "file.again" ? { jobId: "j9" } : method === "history.undoDelete" ? page.deleted : { ok: true };
    if (method === "history.delete") { page.deleted = state.history.find((h) => h.id === params.id); state.history = state.history.filter((h) => h.id !== params.id); }
    page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", id, result }).catch(() => {});
  });
  await page.addInitScript(() => { window.webkit = { messageHandlers: { bloodhush: { postMessage: (json) => window.toApp(json) } } }; });
  await page.goto(`${files.url}/index.html`);
  await page.waitForSelector(".studio-shell");
  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.update((s) => { s.showOnboarding = false; s.activeRoute = "dictate"; s.captureTab = "files"; }); });
  page.job = (jobId, status, more = {}) => page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), {
    jsonrpc: "2.0", method: "file.job_progress", params: { jobId, filename: `${{ j1: "interview", j2: "board meeting", j3: "a name that is far too long for a narrow window, take", j9: "interview" }[jobId]}.wav`, status, progress: 0, minutesLeft: 0, ...more },
  });
  page.packIs = (status) => page.evaluate(async (now) => { const { store } = await import("./js/store.js"); store.update((s) => { s.models.packs.find((p) => p.id === "fr-de").status = now; }); }, status);
  page.focused = () => page.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.tagName);
  page.heard = () => page.waitForTimeout(100).then(() => page.locator("#app-news > *").allTextContents());
  page.row = (id) => page.locator(`[data-job="${id}"]`);
  page.says = (id) => page.row(id).innerText().then((t) => t.replace(/\s+/g, " ").trim());
  page.order = () => page.locator("[data-job]").evaluateAll((all) => all.map((el) => el.dataset.job).join(" "));
  page.shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/recordings-${name}.png` });
  return page;
}

/* From waiting to done */
async function wayOfOne() {
  const page = await open();
  await page.job("j1", "queued"); await page.job("j2", "queued"); await page.job("j3", "queued");
  check("those that wait stand in their order, without a bar", await page.order() === "j1 j2 j3" && /Waiting/.test(await page.says("j1")) && !(await page.locator("[role=progressbar]").count()), await page.order());
  await page.job("j1", "running");
  check("before anything is known it says that it starts", /Starting…/.test(await page.says("j1")), await page.says("j1"));
  const tall = (await page.row("j1").boundingBox()).height;
  await page.evaluate(() => { window.kept = document.querySelector('[data-job="j1"]'); window.bar = window.kept.querySelector("[role=progressbar]"); });
  await page.job("j1", "running", { progress: 0.417, text: SAID, langs: ["en"] });
  check("the part that is done, and the beginning of the text", /EN.*41% /.test(await page.says("j1")) && (await page.says("j1")).includes(SAID), await page.says("j1"));
  const bar = page.getByRole("progressbar", { name: "interview.wav" });
  check("the bar says its name and its value", await bar.getAttribute("aria-valuenow") === "41");
  check("the row keeps its height when the text comes", Math.abs((await page.row("j1").boundingBox()).height - tall) < 1, `${tall}`);

  await page.evaluate(() => {
    const text = document.querySelector('[data-job="j1"] .file-job-text').firstChild;
    getSelection().setBaseAndExtent(text, 0, text, 9);
  });
  await page.getByRole("button", { name: "Cancel interview.wav" }).focus();
  await page.job("j1", "running", { progress: 0.55, langs: ["en", "es"], minutesLeft: 2 });
  const same = await page.evaluate(() => ({ row: window.kept.isConnected, bar: window.bar.isConnected, selected: String(getSelection()), focus: document.activeElement.getAttribute("aria-label") }));
  check("a step changes neither the row, nor the selection, nor the focus", same.row && same.bar && same.selected === "Thank you" && same.focus === "Cancel interview.wav", JSON.stringify(same));
  check("time left stands after the percentage", /EN, ES .*55% · About 2 min left/.test(await page.says("j1")), await page.says("j1"));
  await page.shot("running");
  await page.job("j1", "running", { progress: 0.999 });
  check("100 % is never said before the end", /99%/.test(await page.says("j1")), await page.says("j1"));
  await page.job("j1", "paused", { progress: 0.999 });
  check("a dictation holds it, and the row says so", /Paused while you dictate/.test(await page.says("j1")) && !/min left/.test(await page.says("j1")), await page.says("j1"));
  await page.shot("paused");

  page.state.history = [entry("tr-1", SAID)];
  await page.job("j1", "done", { progress: 1, transcriptId: "tr-1", langs: ["en", "es"], lengthMs: 1324000, workedMs: 5210, wasPaused: true });
  await page.job("j2", "running", { progress: 0.2 });
  await page.waitForSelector("[data-job-copy]");
  check("done: how long it is and how long it took", (await page.says("j1")).includes("22 min 4 s recording, written in 5.2 s, paused for dictation"), await page.says("j1"));
  check("the work stands above what is done", await page.order() === "j2 j3 j1", await page.order());
  const heard = (await page.heard()).join("|");
  check("a screen reader hears the end once, and no percentage", heard === "interview.wav is done", heard);
  await page.shot("done");
  await page.getByRole("button", { name: "Open in History, interview.wav" }).click();
  check("its text opens in History", (await page.locator(".history-detail").innerText()).includes(SAID));
  await page.context().close();
}

/* Cancel, again, and what can go wrong */
async function ways() {
  const page = await open();
  await page.job("j1", "running", { progress: 0.5, text: SAID });
  await page.job("j2", "queued");
  await page.getByRole("button", { name: "Cancel interview.wav" }).focus();
  await page.keyboard.press("Enter");
  check("cancel goes to the app and shows at once", page.calls.some((c) => c.method === "file.cancel" && c.params.jobId === "j1") && /Cancelled/.test(await page.says("j1")), await page.says("j1"));
  check("after Cancel the keyboard is at the row, not at a button of another one", await page.focused() === "interview.wav, Cancelled", await page.focused());
  check("without an entry in History no beginning of a text stays", !(await page.says("j1")).includes(SAID), await page.says("j1"));
  await page.job("j1", "running", { progress: 0.52 });
  check("a last word about the work does not bring it back", /Cancelled/.test(await page.says("j1")));
  await page.job("j1", "cancelled");
  await page.getByRole("button", { name: "Transcribe Again, interview.wav" }).click();
  await page.waitForSelector('[data-job="j9"]');
  check("again is new work at the end, in place of the old row", await page.order() === "j2 j9", await page.order());
  check("and the keyboard is at the new row", await page.focused() === "interview.wav, Waiting", await page.focused());

  await page.job("j3", "error", { error: "French is not installed.", missing: { lang: "fr", name: "French", fromMs: 0, toMs: 0 } });
  await page.shot("missing");
  await page.row("j3").getByRole("button", { name: "Install French, for a name" }).click();
  check("a language that is not here can be installed from the row", page.calls.some((c) => c.method === "model.download" && c.params.packId === "fr-de"), JSON.stringify(page.calls.at(-1)));
  await page.waitForTimeout(50);
  check("and the row says that it comes", /Installing French/.test(await page.says("j3")), await page.says("j3"));

  check("the keyboard stays in the row", (await page.focused()).endsWith("take.wav, Failed"), await page.focused());

  const buttons = (id) => page.row(id).getByRole("button").evaluateAll((all) => all.map((el) => el.innerText.trim() || el.title).join("|"));
  check("without it, again makes no sense yet", await buttons("j3") === "Remove from this list", await buttons("j3"));
  await page.packIs("installed");
  check("once it is here, the recording can be written", await buttons("j3") === "Remove from this list|Transcribe Again" && (await page.says("j3")).includes("Failed French is installed now. Transcribe this recording again."), await page.says("j3"));
  await page.packIs("available");

  page.state.history = [entry("tr-2", SAID)];
  await page.job("j2", "done", { transcriptId: "tr-2", text: SAID, lengthMs: 1324000, workedMs: 72000, readToMs: 860000, missing: { lang: "fr", name: "French", fromMs: 760000, toMs: 785000 } });
  const said = await page.says("j2");
  check("an end that is missing, and words that may be wrong", said.includes("Done, end missing") && said.includes("could be read up to 14:20.") && said.includes("between 12:40 and 13:05 sounds like French"), said);
  check("a minute and more is said in minutes", said.includes("written in 1 min 12 s"), said);
  await page.shot("trouble");
  await page.job("j9", "done", { lengthMs: 600000, workedMs: 900 });
  check("silence has no speed", /Done No words were heard$/.test(await page.says("j9")), await page.says("j9"));
  const heard = (await page.heard()).join("|");
  check("what is wrong with a text is heard too, and nothing is lost when two end together", heard.endsWith("board meeting.wav is done, end missing. Some words may be wrong|interview.wav is done. No words were heard") && heard.includes("take.wav failed. French is not installed."), heard);
  await page.packIs("installed");
  check("a text with words that may be wrong can be written again once the language is here", (await page.says("j2")).includes("which was not installed. Transcribe again to correct it.") && (await buttons("j2")).endsWith("Transcribe Again"), await page.says("j2"));
  await page.context().close();
}

/* A part that is missing, a text that broke off, and a row that is not wanted any more */
async function gaps() {
  const page = await open();
  const beginning = [{ lang: "en", rtl: false, text: "We start in English." }, { lang: "ar", rtl: true, text: "ثم نكمل بالعربية." }];
  await page.job("j1", "running", { progress: 0.3, text: "We start in English. ثم نكمل بالعربية.", parts: beginning, langs: ["en", "ar", "es"] });
  check("each language has its own direction, as in History", await page.row("j1").locator(".lang-line").evaluateAll((all) => all.map((el) => el.dir).join()) === "ltr,rtl");
  check("more than two languages are counted, and named in the title", /EN, AR \+1.*30%/.test(await page.says("j1")) && await page.row("j1").getByTitle(/^English, Arabic.*, Spanish/).count() === 1, await page.row("j1").innerHTML());
  await page.evaluate(() => { window.kept = document.querySelector('[data-job="j1"]'); });
  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.pushToast("Something else"); });
  check("a new drawing of the page keeps the rows", await page.evaluate(() => window.kept.isConnected));

  page.state.history = [entry("tr-1", SAID), { ...entry("tr-2", "Only the beginning."), sourceFile: undefined, unfinishedFile: "board meeting.wav", durationMs: 4360000 }];
  await page.job("j1", "done", { transcriptId: "tr-1", text: SAID, lengthMs: 1324000, workedMs: 5210, lost: { ms: 25000, fromMs: 760000, toMs: 785000 } });
  await page.waitForSelector('[data-job="j1"] [data-job-copy]');
  check("a part that is missing is named, and the recording can be written again", /Done, 25 s missing/.test(await page.says("j1")) && (await page.says("j1")).includes("The part between 12:40 and 13:05 could not be transcribed.") && await page.row("j1").locator("[data-job-again]").count() === 1, await page.says("j1"));
  await page.job("j2", "error", { error: "Spanish could not be opened.", transcriptId: "tr-2", keptToMs: 4360000 });
  await page.waitForSelector('[data-job="j2"] [data-job-copy]');
  check("what was written before it failed can be opened", (await page.says("j2")).includes("Spanish could not be opened. The text up to 1:12:40 is in History. Only the beginning."), await page.says("j2"));
  await page.shot("gaps");

  await page.getByRole("button", { name: "Open in History, board meeting.wav" }).click();
  check("History says where the text ends", (await page.locator(".history-detail").innerText()).includes("Not finished: board meeting.wav. The text ends at 1:12:40. Add the recording again to get all of it."), await page.locator(".history-detail").innerText());
  await page.locator("[data-delete-history]").click();
  await page.getByRole("button", { name: "Undo" }).waitFor();
  const rows = () => page.evaluate(async () => { const { store } = await import("./js/store.js"); return store.getState().fileJobs.map((j) => j.id).sort().join(); });
  check("a text that is deleted takes its row with it", await rows() === "j1", await rows());
  await page.getByRole("button", { name: "Undo" }).click();
  await page.waitForTimeout(50);
  check("and Undo brings both back", await rows() === "j1,j2" && await page.evaluate(async () => { const { store } = await import("./js/store.js"); return store.getState().history.some((h) => h.id === "tr-2"); }), await rows());

  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.update((s) => { s.activeRoute = "capture"; }); });
  await page.getByRole("button", { name: "Remove board meeting.wav" }).focus();
  await page.keyboard.press("Enter");
  check("a row can be removed, and the keyboard goes to the next one", await page.order() === "j1" && await page.focused() === "interview.wav, Done, 25 s missing", await page.focused());
  await page.keyboard.press("Tab");
  check("from there Tab goes on into the row", await page.focused() === "Remove interview.wav", await page.focused());
  await page.keyboard.press("Enter");
  check("without a row the keyboard is at the button for new files", !(await page.locator("[data-job]").count()) && await page.evaluate(() => document.activeElement.dataset.action) === "browse-audio-files", await page.focused());
  await page.context().close();
}

/* Every width, both directions, every theme: nothing runs out of the window */
async function fits(width, dir, theme) {
  const page = await open({ width, dir, theme });
  await page.job("j3", "running", { progress: 0.41, minutesLeft: 12, langs: ["en", "es"], text: SAID });
  await page.job("j2", "queued");
  await page.job("j1", "error", { error: "The recording is no longer there. Choose it again." });
  const out = await page.evaluate(() => [...document.querySelectorAll("[data-recordings] *")].filter((el) => {
    const [a, b] = [el.getBoundingClientRect(), el.closest("[data-job]").getBoundingClientRect()];
    return a.width && !el.closest(".file-job-name, .progress-track") && (a.left < b.left - 1 || a.right > b.right + 1);
  }).map((el) => el.className || el.tagName));
  check(`${width} ${dir} ${theme}: all of a row is in it`, !out.length && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), out.join());
  const tail = await page.row("j3").locator(".file-job-name > span > :last-child").boundingBox();
  check(`${width} ${dir} ${theme}: the ending of a long name stays`, tail.width > 20 && tail.x >= 0 && tail.x + tail.width <= width);
  await page.shot(`${width}-${dir}-${theme}`);
  await page.context().close();
}

await Promise.all([wayOfOne(), ways(), gaps(), fits(390, "ltr", "dark"), fits(390, "rtl", "light"), fits(1100, "rtl", "dark"), fits(1100, "ltr", "light"), fits(700, "ltr", "blood")]);
await files.kill();
await finish();
