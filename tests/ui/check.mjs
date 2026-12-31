/* What the page says when the app is gone, on Linux, or out of disk space, tried in a real browser against a stand-in for the app.
   PLAYWRIGHT=<path to playwright-core> node tests/ui/check.mjs */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const UI = fileURLToPath(new URL("../../ui/", import.meta.url));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

let failed = 0;
function check(what, ok, seen = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `  ${seen}`}`);
}

/** Serves ui/ like the app. `rpc(method, params)` answers; without it this is a plain file server. */
async function serve(rpc, port = 0) {
  const events = new Set();
  const calls = [];
  const refuse = { events: 0 };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    if (rpc && path === "/events") {
      if (refuse.events) { res.writeHead(refuse.events).end("{}"); return; }
      res.writeHead(200, { "Content-Type": "text/event-stream" }).write(": connected\n\n");
      events.add(res);
      req.on("close", () => events.delete(res));
      return;
    }
    if (rpc && path === "/rpc") {
      let body = "";
      for await (const part of req) body += part;
      const { id, method, params } = JSON.parse(body);
      calls.push(method);
      let answer;
      try { answer = { result: rpc(method, params) ?? { ok: true } }; } catch (e) { answer = { error: { code: -32603, message: e.message } }; }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
      return;
    }
    try {
      if (req.method !== "GET") throw new Error("no such thing");
      const file = join(UI, normalize(path === "/" ? "/index.html" : path));
      const body = await readFile(file);
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  return {
    calls,
    refuse,
    listeners: () => events.size,
    port: server.address().port,
    url: `http://127.0.0.1:${server.address().port}`,
    push: (method, params) => events.forEach((r) => r.write(`data: ${JSON.stringify({ jsonrpc: "2.0", method, params })}\n\n`)),
    kill: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
  };
}

const MADE_UP = /Two-pass beam|35 megabytes|lock-free SPSC|ready locally on this Mac/;
const browser = await chromium.launch({ channel: process.env.CHANNEL || "chrome", headless: true });
async function open(url) {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check("no error in the page", false, e.message));
  await page.goto(url);
  return page;
}
const text = (page) => page.locator("body").innerText();
const has = (page, words) => page.getByText(words).first().waitFor({ timeout: 6000 }).then(() => true, () => false);

const snapshot = (more = {}) => ({
  schemaVersion: "1.0.0", onboardingCompleted: true, history: [], dictionary: [], snippets: [],
  models: { core: { sileroVad: "installed", tinyLid: "installed", tinyPar: "installed" } }, ...more,
});

/* The app dies under an open page */
async function appGone(page, kill, restart) {
  await page.locator('.dictate-toolbar [data-action="quick-dictate"]').waitFor();
  await kill();
  check("the page notices by itself that the app is gone", await has(page, "Bloodhush does not answer"));
  await page.locator('.dictate-toolbar [data-action="quick-dictate"]').click();
  await page.waitForTimeout(4000);
  const seen = await text(page);
  check("Dictate writes nothing", (await page.locator(".transcript-body").count()) === 0 && !MADE_UP.test(seen), seen);
  await page.locator('[data-nav="history"]').click();
  check("History has nothing made up", !MADE_UP.test(await text(page)));
  await page.locator('[data-action="reconnect"]').click();
  check("Retry without the app still says so", await has(page, "Bloodhush does not answer"));
  if (!restart) return;
  await page.waitForTimeout(500); // the Retry above must have given up
  await restart();
  await page.locator('[data-action="reconnect"]').click();
  await page.waitForTimeout(500);
  check("Retry finds the app again", !/does not answer\. Open it again\. Until/.test(await text(page)));
}

{
  const answer = (method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos" }) : undefined);
  const app = await serve(answer);
  const page = await open(`${app.url}/index.html?sample`);
  check("?sample does nothing while the app answers", !/Sample\. The app/.test(await text(page)));
  let next;
  await appGone(page, app.kill, async () => { next = await serve(answer, app.port); });
  await next.kill();
}
{
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "linux_x11" }) : undefined));
  const page = await open(`${app.url}/index.html`);
  const final = (transcriptId, more) => app.push("dictation.final", { transcriptId, cleanedText: "my own words", lang: "en", injected: false, ...more });
  await page.locator('[data-action="quit-app"]').waitFor();
  while (!app.listeners()) await page.waitForTimeout(20);
  final("tr-1", { notice: "Could not copy. Use the Copy button, or install xclip." });
  check("a failed copy says so, and the text is there with its Copy button",
    (await has(page, "Could not copy")) && (await page.locator(".transcript-body").innerText()) === "my own words" && (await page.locator('[data-action="copy-scratchpad"]').isVisible()));
  final("tr-2");
  await page.waitForTimeout(200);
  check("without a notice nothing claims to be copied", !/copied/i.test(await text(page)), await text(page));
  final("", { injected: true, cleanedText: "words the disk had no room for", notice: "Not saved to History: the disk may be full." });
  check("a dictation that was not saved says so, also when it was pasted, and its text stays", (await has(page, "Not saved to History")) && (await has(page, "words the disk had no room for")), await text(page));
  await page.locator('[data-nav="history"]').click();
  await page.waitForTimeout(200);
  check("and History does not list it", !/no room for/.test(await text(page)) && /my own words/.test(await text(page)), await text(page));
  await page.locator('[data-nav="dictate"]').click();
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("refused")); });
  await page.locator('[data-action="copy-scratchpad"]').click();
  check("the Copy button does not say Copied when the browser refuses", await has(page, "Could not copy. Select the text"));
  await page.locator('[data-action="quit-app"]').click();
  check("Quit reaches the app, and the page says that it is gone", (await has(page, "Bloodhush does not answer")) && app.calls.includes("app.quit"));
  await app.kill();
}
/* Requests get lost while the app records: the page must be able to stop it */
{
  let recording = false;
  const app = await serve((method) => {
    if (method === "dictation.start") recording = true;
    if (method === "dictation.stop") recording = false;
    if (method !== "state.getSnapshot") return undefined;
    return snapshot({ platform: "linux_x11", dictation: recording ? { phase: "listening_speech", sessionId: "s1", openText: "hello from me", finalText: "" } : { phase: "committed", finalText: "hello from me and the end" } });
  });
  const page = await open(`${app.url}/index.html`);
  const button = page.locator('.dictate-toolbar [data-action="quick-dictate"]');
  await button.waitFor();
  while (!app.listeners()) await page.waitForTimeout(20);
  let lose = 0;
  await page.route("**/rpc", (route) => (lose-- > 0 ? route.abort() : route.continue()));
  const start = async () => {
    recording = true;
    app.push("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 0 });
    app.push("dictation.partial", { openText: "hello from me", tailText: "" });
    await button.getByText("Stop").waitFor();
  };
  await start();
  lose = 1;
  await button.click();
  await page.waitForTimeout(400);
  check("one lost Stop: the page still says Stop, and not that the app is gone", recording && /Stop/.test(await button.innerText()) && !/does not answer/.test(await text(page)), await text(page));
  await button.click();
  await page.waitForTimeout(300);
  check("the next Stop arrives", !recording);
  await start();
  lose = 3;
  await button.click();
  check("three lost requests: the page says that nobody answers", await has(page, "Bloodhush does not answer"));
  await page.locator('[data-action="reconnect"]').click();
  await page.waitForTimeout(400);
  check("Retry shows Stop while the app records, with its words", /Stop/.test(await button.innerText()) && (await has(page, "hello from me")), await text(page));
  lose = 3;
  await button.click();
  await has(page, "Bloodhush does not answer");
  recording = false;
  await page.locator('[data-action="reconnect"]').click();
  check("Retry shows the whole text when the dictation ended meanwhile", (await has(page, "hello from me and the end")) && /Dictate/.test(await button.innerText()), await text(page));
  await app.kill();
}
/* Opening the app again and again leaves old tabs behind; a browser allows six connections for all of them */
{
  let recording = true;
  const app = await serve((method) => {
    if (method === "dictation.stop") recording = false;
    return method === "state.getSnapshot" ? snapshot({ platform: "linux_x11", dictation: recording ? { phase: "listening_speech", sessionId: "s1", openText: "hello" } : { phase: "committed", finalText: "hello and goodbye" } }) : undefined;
  });
  const browserWindow = await browser.newContext();
  const tabs = [];
  for (let i = 1; i <= 8; i += 1) {
    const tab = await browserWindow.newPage();
    tabs.push(tab);
    const loaded = await tab.goto(app.url, { timeout: 4000 }).then(() => has(tab, "Stop"), () => false);
    if (!loaded || i === 8) check("the eighth tab loads", loaded, `stuck at tab ${i}`);
    if (!loaded) break;
  }
  await tabs[0].waitForTimeout(300);
  check("only the newest tab listens", app.listeners() === 1 && (await has(tabs[0], "open in another tab")) && !/another tab/.test(await text(tabs.at(-1))), `${app.listeners()} listen`);
  await tabs.at(-1).locator('.dictate-toolbar [data-action="quick-dictate"]').click({ timeout: 3000 }).catch(() => {});
  await tabs[0].waitForTimeout(300);
  check("Stop works in the newest tab", !recording);
  await tabs[0].evaluate(() => window.dispatchEvent(new Event("focus")));
  check("the first tab takes over when someone comes back to it, and shows the text it missed", await has(tabs[0], "hello and goodbye"), await text(tabs[0]));
  await tabs[0].waitForTimeout(300);
  check("then the newest tab lets go", app.listeners() === 1 && (await has(tabs.at(-1), "open in another tab")) && !/another tab/.test(await text(tabs[0])), `${app.listeners()} listen`);
  await browserWindow.close();
  await app.kill();
}
/* Two windows side by side: the click that brings one to the front counts, however long the button is held */
{
  let dictation = { phase: "listening_speech", sessionId: "s1", openText: "hello" };
  let history = [];
  const app = await serve((method) => {
    if (method === "dictation.stop") dictation = { phase: "committed", finalText: "hello and goodbye" };
    return method === "state.getSnapshot" ? snapshot({ platform: "linux_x11", dictation, history }) : undefined;
  });
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const [left, right] = [await context.newPage(), await context.newPage()];
  await left.goto(app.url);
  await has(left, "Stop");
  await right.goto(app.url);
  await has(left, "open in another tab");
  const at = await left.locator('.dictate-toolbar [data-action="quick-dictate"]').boundingBox();
  await left.mouse.move(at.x + 12, at.y + 10);
  await left.evaluate(() => window.dispatchEvent(new Event("focus")));
  await left.mouse.down();
  await left.waitForTimeout(700);
  await left.mouse.up();
  await has(left, "hello and goodbye");
  check("the first click on Stop in the window behind reaches the app", app.calls.includes("dictation.stop"));
  check("and that window goes on with the text", (await has(left, "hello and goodbye")) && !/another tab/.test(await text(left)), await text(left));

  // A whole dictation made elsewhere meanwhile
  await has(right, "open in another tab");
  history = [{ id: "tr-9", createdAtMs: 1, durationMs: 900, source: "mic", profileId: "code", lang: "en", rtl: false, wordCount: 2, starred: false, rawText: "made elsewhere", cleanedText: "made elsewhere", segments: [], words: [] }];
  await right.getByText("open in another tab").click();
  await right.waitForTimeout(400);
  check("a click on the notice goes on in this window, also when it has the focus already", !/another tab/.test(await text(right)), await text(right));
  await right.locator('[data-nav="history"]').click();
  check("a dictation made elsewhere meanwhile is in History", await has(right, "made elsewhere"), await text(right));
  await context.close();
  await app.kill();
}
/* A browser never asks again for an event stream that was refused */
await Promise.all([503, 403].map(async (code) => {
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "linux_x11" }) : undefined));
  app.refuse.events = code;
  const page = await open(app.url);
  await page.locator('[data-action="quit-app"]').waitFor();
  await page.waitForTimeout(300);
  app.refuse.events = 0;
  await page.waitForTimeout(3500);
  app.push("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 0 });
  check(`the page gets events again after one ${code}`, app.listeners() === 1 && (await has(page, "Stop")), `${app.listeners()} listen`);
  await app.kill();
}));
/* Quit ends a running dictation first, or refuses when it cannot be saved */
{
  let saves = false;
  const refusal = "the last dictation is not saved. Copy its text, then quit again.";
  const app = await serve((method) => {
    if (method === "app.quit" && !saves) throw new Error(refusal);
    if (method === "app.quit") setTimeout(() => app.push("dictation.final", { transcriptId: "tr-1", cleanedText: "my last words", lang: "en", injected: false, notice: "Saved to History before quitting" }), 100);
    return method === "state.getSnapshot" ? snapshot({ platform: "linux_x11", dictation: { phase: "listening_speech", sessionId: "s1", openText: "my last" } }) : undefined;
  });
  const page = await open(`${app.url}/index.html`);
  await has(page, "Stop");
  while (!app.listeners()) await page.waitForTimeout(20);
  await page.locator('[data-action="quit-app"]').click();
  check("a refused Quit says why, and the page stays with the app", (await has(page, refusal)) && !/does not answer/.test(await text(page)), await text(page));
  saves = true;
  await page.locator('[data-action="quit-app"]').click();
  check("Quit shows the whole text of the dictation it ended", (await has(page, "Bloodhush does not answer")) && (await has(page, "my last words")) && (await has(page, "Saved to History")), await text(page));
  await app.kill();
}
/* First start on Linux: nothing about the Mac, no key, no floating displays */
for (const platform of ["linux_x11", "linux_wayland"]) {
  const none = { microphone: "not_required", accessibility: "not_required", inputMonitoring: "not_required" };
  const linux = snapshot({ platform, globalShortcuts: false, onboardingCompleted: false, permissions: none });
  const app = await serve((method) => (method === "state.getSnapshot" ? linux : undefined));
  const page = await open(`${app.url}/index.html`);
  const wrong = /Privacy & Security|Grant|Right Alt|Input Monitoring|System Settings|portal/i;
  check(`${platform}: the guide starts with the language, step 1 of 2`, (await has(page, "Step 1 of 2")) && !wrong.test(await text(page)), await text(page));
  await page.locator("[data-onboard-next]").click();
  check(`${platform}: then says how to start`, (await has(page, "Press Dictate and speak")) && (await page.locator(".onboard-presets").count()) === 0 && !wrong.test(await text(page)));
  await page.locator("[data-onboard-finish]").click();
  await page.locator("#onboarding-root").waitFor({ state: "detached" });
  check(`${platform}: Dictate shows no key`, (await page.locator(".kbd").count()) === 0 && (await page.locator('[data-action="topbar-toggle-hud"]').count()) === 0);
  await page.locator('[data-nav="settings"]').click();
  check(`${platform}: Settings asks for no permission`, !wrong.test(await text(page)), await text(page));
  await page.locator('[data-settings-tab="shortcuts"]').click();
  check(`${platform}: Settings says that keys do not work`, (await has(page, "has no keyboard shortcuts on Linux")) && (await page.locator(".kbd").count()) === 0);
  await app.kill();
}
{
  const mac = snapshot({ platform: "macos", globalShortcuts: true, onboardingCompleted: false, permissions: { microphone: "denied" } });
  const app = await serve((method) => (method === "state.getSnapshot" ? mac : undefined));
  const page = await open(`${app.url}/index.html`);
  check("the Mac keeps its three steps and its permissions", (await has(page, "Step 1 of 3")) && (await has(page, "Global Hotkeys")));
  await page.locator("[data-onboard-close]").click();
  check("the Mac keeps its key", (await page.locator(".transcript-surface .kbd").count()) > 0);
  await app.kill();
}

/* The disk is full: the download must not stay at "Verifying..." */
{
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos" }) : undefined));
  const page = await open(`${app.url}/index.html`);
  await page.locator('[data-nav="languages"]').click();
  while (!app.listeners()) await page.waitForTimeout(20);
  const progress = (status, more) => app.push("model.download_progress", { packId: "ar", status, downloadedBytes: 9, totalBytes: 9, speedBps: 0, ...more });
  progress("verifying");
  check("a download is checked", await has(page, "Verifying…"));
  progress("error", { error: "The disk is full. Free some space and try again." });
  check("a full disk is named", (await has(page, "The disk is full")) && !/Verifying/.test(await text(page)));
  const row = page.locator(".pack-row", { hasText: "The disk is full" });
  await row.getByText("Retry").click();
  await page.waitForTimeout(200);
  check("Retry starts the download again", app.calls.includes("model.download"));
  await app.kill();
}
/* The text of a recording is in History at once */
{
  let history = [];
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos", history }) : undefined));
  const page = await open(`${app.url}/index.html`);
  while (!app.listeners()) await page.waitForTimeout(20);
  history = [{ id: "t-9", timestampMs: Date.now(), rawText: "words of the recording", cleanedText: "words of the recording", lang: "en", rtl: false, wordCount: 4, durationMs: 4000, profileId: "default", source: "file" }];
  app.push("file.job_progress", { jobId: "job-9", filename: "talk.wav", status: "done", progress: 1, transcriptId: "t-9" });
  await page.waitForTimeout(200);
  await page.locator('[data-nav="history"]').first().click();
  check("the text of a finished recording is in History at once", await has(page, "words of the recording"), await text(page));
  await app.kill();
}
/* A recording that was transcribed but could not be saved, and a Quit from the menu bar that was refused */
{
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos" }) : undefined));
  const page = await open(`${app.url}/index.html`);
  while (!app.listeners()) await page.waitForTimeout(20);
  await page.locator('[data-capture-tab="files"]').click();
  app.push("file.job_progress", { jobId: "job-1", filename: "talk.wav", status: "error", progress: 1, error: "Not saved to History: the disk may be full." });
  check("a recording that could not be saved says why in its row", (await has(page, "Failed")) && (await has(page, "Not saved to History: the disk may be full.")), await text(page));
  app.push("app.quit_refused", { message: "a recording is still being transcribed. Quit again to stop it." });
  check("a refused Quit from the menu bar says why", await has(page, "Quit failed: a recording is still being transcribed"), await text(page));
  await app.kill();
}
/* Not saved: no display may call that done, and the main window says it until it is closed or the text is copied */
await Promise.all([["Dynamic Notch", "notch-island"], ["Floating Pill", "glass-pill"], ["Kinetic Orb", "kinetic-orb"], ["Caption Bar", "caption-bar"],
  ["Mini-Studio Dock", "studio-dock"], ["Menu Bar", "stealth"], ["custom display", "custom"]].map(async ([name, preset], i) => {
  const customHud = { enabled: true, config: { base: "notch", accentHue: "ruby", radius: 20, opacity: 0.9, blur: 12, border: "none", waveform: "bars", modules: { preview: true, eou: false, profile: true, lang: true, timer: true, actions: true } } };
  const app = await serve((method) => (method === "state.getSnapshot"
    ? snapshot({ platform: "macos", hudVisible: true, ui: { preset: preset === "custom" ? "glass-pill" : preset, hudShowLivePreview: true }, ...(preset === "custom" ? { customHud } : {}) }) : undefined));
  const main = await open(`${app.url}/index.html`);
  await main.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.copied = t; }; });
  const hud = await main.context().newPage();
  await hud.clock.install();
  await hud.goto(`${app.url}/hud.html`);
  while (app.listeners() < 2) await main.waitForTimeout(20);
  const say = async (sessionId) => {
    app.push("dictation.state", { phase: "listening_speech", sessionId, elapsedMs: 0 });
    app.push("dictation.final", { sessionId, transcriptId: "", cleanedText: `words of ${sessionId}`, lang: "en", injected: true, notice: "Not saved to History: the disk may be full." });
    await has(main, `words of ${sessionId}`);
    await hud.locator('.hud-root[data-phase="committed"]').waitFor({ state: "attached" });
  };
  const warned = async () => /Not saved to History/.test(await text(main));
  await say("s1");
  const said = async () => (await hud.locator(".hud-root").textContent()).replace(/\s+/g, " ");
  const seen = await said();
  const checkMark = await hud.evaluate(async () => {
    const { icon } = await import("./js/icons.js");
    const path = (size) => { const d = document.createElement("div"); d.innerHTML = icon("check", { size }); return d.firstElementChild.innerHTML; };
    return [...document.querySelectorAll(".hud-root svg")].some((el) => el.innerHTML === path(16));
  });
  check(`${name}: says "Not saved", and neither "In History" nor "Done" nor a check mark`, /Not saved to History/.test(seen) && !/In History|Done|Pasted|Copied|committed/.test(seen) && !checkMark, seen);
  await hud.clock.runFor(20000);
  check(`${name}: 20 seconds later both windows still say so`, (await warned()) && /Not saved to History/.test(await said()));
  if (await hud.locator('[data-hud-action="dismiss-notice"]').isVisible()) await hud.locator('[data-hud-action="dismiss-notice"]').click();
  else await hud.keyboard.press("Escape");
  await main.waitForTimeout(150);
  const closed = await said();
  check(`${name}: closed there, the main window keeps the warning`, (await warned()) && !/In History|Done/.test(closed), closed);
  if (i % 2) await main.locator('[data-action="copy-scratchpad"]').click();
  else await main.locator('[data-action="dismiss-clipboard-notice"]').click();
  await main.waitForTimeout(150);
  check(`${name}: ${i % 2 ? "copying the text" : "closing it"} ends the warning`, !(await warned()) && (!(i % 2) || (await main.evaluate(() => window.copied)) === "words of s1"));
  await app.kill();
}));
/* The notch stays on the screen, the text in it must not */
{
  const sizes = [];
  const app = await serve((method, params) => {
    if (method === "ui.setHudGeometry") sizes.push(`${params.width}x${params.height}`);
    return method === "state.getSnapshot" ? snapshot({ platform: "macos", hudVisible: true, ui: { preset: "notch-island", hudShowLivePreview: true } }) : undefined;
  });
  const hud = await open("about:blank");
  await hud.clock.install();
  await hud.goto(`${app.url}/hud.html`);
  while (!app.listeners()) await hud.waitForTimeout(20);
  const say = async (sessionId, notice) => {
    app.push("dictation.state", { phase: "listening_speech", sessionId, elapsedMs: 0 });
    app.push("dictation.final", { sessionId, transcriptId: sessionId, cleanedText: `words of ${sessionId}`, lang: "en", injected: !notice, notice });
    await has(hud, `words of ${sessionId}`);
  };
  const shown = () => hud.evaluate(() => `${document.querySelector(".hud-preset-notch").dataset.notchState} ${document.querySelector(".hud-root").innerText}`);
  for (const [id, notice, stays, goes] of [["n1", null, 900, 500], ["n2", "Copied to clipboard", 5500, 700], ["n3", null, 900, 500]]) {
    await say(id, notice);
    await hud.clock.runFor(stays);
    const before = await shown();
    await hud.clock.runFor(goes);
    const after = await shown();
    check(`notch: ${notice ? "a copied" : "a pasted"} text (${id}) can be read, then folds away`, before.includes(`words of ${id}`) && after.startsWith("dormant") && !/words of|Copied|Pasted/.test(after), `${before} / ${after}`);
  }
  // Its window takes every click in its frame: at rest it must be no larger than the shape
  const size = async (ms) => { await hud.waitForTimeout(100); await hud.evaluate(() => { for (const a of document.getAnimations()) try { a.finish(); } catch { /* it never ends */ } }); await hud.clock.runFor(ms); // the false clock does not move the styles
    await hud.waitForTimeout(100); return sizes.at(-1); };
  const small = await size(900), [w, h] = small.split("x").map(Number);
  check("notch: at rest its window is as small as the shape", w >= 204 && w < 250 && h >= 34 && h < 44, small);
  await hud.locator(".hud-preset-notch").hover();
  check("notch: under the pointer it gets its room", (await size(100)) === "560x180", sizes.join(" "));
  await hud.mouse.move(5, 170);
  check("notch: and gives it back", (await size(900)) === small, sizes.join(" "));
  await hud.evaluate(() => window.__HUD_POINTER__(innerWidth / 2, 10));
  const opened = await size(100), reveal = await hud.locator(".hud-notch-quick-pill").evaluate((el) => el.getBoundingClientRect().bottom <= document.querySelector(".hud-preset-notch").getBoundingClientRect().bottom && el.getBoundingClientRect().height > 20);
  check("notch: the pointer the app tells of opens it", opened === "560x180" && reveal, sizes.join(" "));
  await hud.locator(".hud-notch-quick-pill").click({ timeout: 3000 });
  await hud.evaluate(() => window.__HUD_POINTER__(-1, -1));
  const left = await size(900);
  check("notch: after a click it closes when the pointer has left", left === small && (await hud.locator(".hud-preset-notch").evaluate((el) => el.offsetHeight)) < 40, sizes.join(" "));
  await hud.evaluate(() => window.__HUD_SIZED__(560, 180));
  check("notch: made large by the app, it asks for its size again", (await size(400)) === small && sizes.length > 6, sizes.join(" "));
  await say("n4", null);
  check("notch: a dictation gets the whole room", (await size(100)) === "560x180", sizes.join(" "));
  await hud.evaluate(() => { const b = document.querySelector(".hud-notch-assembly").getBoundingClientRect(); window.__HUD_POINTER__(b.right - 20, 15); });
  const folded = [await size(1300), await size(400), await size(700)];
  check("notch: it folds and stays closed while the pointer rests beside the small shape", folded[2] === small && !(await hud.evaluate(() => document.documentElement.hasAttribute("data-notch-hover"))), sizes.join(" "));
  await app.kill();
}
/* Menu Bar style: the "!" up there says to open the window, so the window must still say what is wrong */
{
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos", ui: { preset: "stealth" } }) : undefined));
  const main = await open(`${app.url}/index.html`), hud = await main.context().newPage();
  await hud.clock.install();
  await hud.goto(`${app.url}/hud.html`);
  while (app.listeners() < 2) await main.waitForTimeout(20);
  app.push("dictation.final", { sessionId: "m1", transcriptId: "m1", cleanedText: "words of m1", lang: "en", injected: false, notice: "Copied, press ⌘V." });
  await has(main, "words of m1");
  await hud.waitForTimeout(150);
  await hud.clock.runFor(60000);
  await main.waitForTimeout(150);
  check("Menu Bar style: a minute later the window still says that the text was only copied", await has(main, "Copied, press"), await text(main));
  await app.kill();
}
/* macOS permissions: what the page says must be true, and lead to the fix */
{
  let permissions = { microphone: "granted", accessibility: "denied", inputMonitoring: "denied" };
  let more = { hasPasted: true };
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos", globalShortcuts: true, permissions, ...more })
    : method === "permissions.refresh" ? permissions : undefined));
  const page = await open(`${app.url}/index.html`);
  const notice = page.locator("[data-permission-notice]");
  await notice.waitFor();
  while (!app.listeners()) await page.waitForTimeout(20);
  check("after an update the Dictate page says what does not work", (await notice.innerText()).includes("The key and pasting do not work: macOS needs your permission again."), await notice.innerText());
  check("and does not tell people to press a key that is dead", !/Right ⌥|hold/i.test(await page.locator(".quiet-empty").innerText()), await page.locator(".quiet-empty").innerText());
  await notice.locator("button").click();
  const rows = page.locator("[data-perm-row]");
  await rows.first().waitFor();
  const steps = await text(page);
  check("its button opens the steps for both", (await page.locator(".perm-helper").count()) === 2 && /press −, then press \+ and choose it in Applications/.test(steps) && !/rebuild/i.test(steps), steps);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/steps.png` });

  permissions = { microphone: "granted", accessibility: "chosen_apps", inputMonitoring: "granted" };
  app.push("permissions.changed", permissions);
  await page.locator(".perm-helper").first().waitFor({ state: "detached" });
  const paste = page.locator('[data-perm-row="accessibility"]');
  check('"Choose Apps" is not called granted', /Chosen Apps/.test(await paste.innerText()) && !/Granted/.test(await paste.innerText()), await paste.innerText());
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/chosen.png` });
  await page.locator('[data-nav="dictate"]').click();
  await page.locator(".quiet-empty").waitFor();
  check("with the permissions the line is gone", (await notice.count()) === 0);

  app.push("dictation.final", { transcriptId: "tr-9", cleanedText: "seven seconds", durationMs: 7300, lang: "en", injected: true });
  await has(page, "seven seconds");
  await page.locator('[data-nav="history"]').click();
  check("History has the length that the app measured", await has(page, /7.3s/), await text(page));

  // A first start: declined Input Monitoring is no "ready", and pasting that never worked is no fault
  permissions = { microphone: "granted", accessibility: "denied", inputMonitoring: "denied" };
  more = { hasPasted: false, onboardingCompleted: false };
  const first = await open(`${app.url}/index.html`);
  await first.locator("[data-onboard-next]").click();
  await first.locator("[data-onboard-next]").click();
  const guide = await first.locator("#onboarding-root").innerText();
  check("the guide does not say ready when the key is dead", /Almost Ready/.test(guide) && /Input Monitoring/.test(guide) && !/Right ⌥/.test(guide), guide);
  if (process.env.SHOTS) await first.screenshot({ path: `${process.env.SHOTS}/guide.png` });
  await first.locator("[data-onboard-finish]").click();
  await first.waitForTimeout(300);
  check("and neither does its end", !/is ready/.test(await text(first)));
  check("only the key is missed", /The key does not work: macOS needs your permission\./.test(await text(first)), await text(first));
  const again = await open(`${app.url}/index.html`);
  const before = app.calls.filter((m) => m === "onboarding.complete").length;
  await again.locator("[data-onboard-close]").click();
  await again.waitForTimeout(300);
  check("closing the guide is remembered", app.calls.filter((m) => m === "onboarding.complete").length === before + 1);
  await app.kill();
}
/* A request without an answer */
{
  const app = await serve((method) => (method === "state.getSnapshot" ? snapshot({ platform: "macos" }) : undefined));
  const page = await open(`${app.url}/index.html`);
  await page.locator('.dictate-toolbar [data-action="quick-dictate"]').waitFor();
  await page.clock.install();
  await page.route("**/rpc", (route) => route.fulfill({ status: 202, body: "" }));
  const said = page.evaluate(() => import("./js/ipc.js").then((m) => m.rpc("history.delete", { id: "x" })).then(() => "", (e) => e.message));
  await page.waitForTimeout(200);
  await page.clock.runFor(16000);
  check("a request without an answer is said in plain words", (await said) === "Bloodhush did not answer in time. Try again.", await said);
  await app.kill();
}
/* macOS 15: its WebKit does not stretch what is inside a button, and a mouse makes scroll bars take room */
{
  const history = Array.from({ length: 30 }, (_, i) => ({ id: `tr-${i}`, createdAt: 1767200000000 + i, cleanedText: "The harbor was quiet in the morning, and nobody was in a hurry", rawText: "", durationMs: 3400, lang: "en" }));
  const refusal = "Not deleted. The disk is full or History cannot be written. Free some space and try again.";
  const app = await serve((method) => {
    if (method === "history.delete") throw new Error(refusal);
    return method === "state.getSnapshot" ? snapshot({ platform: "macos", history }) : undefined;
  });
  const page = await open(`${app.url}/index.html`);
  await page.locator('[data-nav="style"]').click();
  await page.locator(".preset-thumb").first().waitFor();
  await page.addStyleTag({ content: ".preset-tile { align-items: flex-start !important; }" });
  const gaps = await page.locator(".preset-tile").evaluateAll((all) => all.map((t) => t.clientWidth - 16 - t.querySelector(".preset-thumb").offsetWidth));
  check("the six previews are as wide as their cards", gaps.length === 6 && gaps.every((g) => Math.abs(g) <= 1), String(gaps));
  await page.locator('[data-nav="history"]').click();
  await page.locator(".history-row").first().waitFor();
  await page.addStyleTag({ content: ".history-row { align-items: flex-start !important; }" });
  check("a long line in History ends in dots, not outside", await page.locator(".history-row .truncate").first().evaluate((s) => s.scrollWidth > s.clientWidth && s.offsetWidth < s.parentElement.clientWidth));
  check("the list in History scrolls down only", (await page.locator(".history-list").evaluate((l) => getComputedStyle(l).overflowX)) === "hidden");
  await page.locator("[data-delete-history]").first().click();
  check("a refused deletion says why in one sentence, and the text is back", (await has(page, refusal)) && !/history.delete/.test(await text(page)) && (await page.locator(".history-row").count()) === history.length, await text(page));
  await app.kill();
}
{
  const files = await serve(null);
  const page = await open(`${files.url}/index.html`);
  check("a page that never reached the app says so", await has(page, "Bloodhush does not answer"));
  check("and shows nothing made up", !MADE_UP.test(await text(page)));
  const sample = await open(`${files.url}/index.html?sample`);
  check("sample mode says that it is one", await has(sample, "every text here is made up"));
  await files.kill();
}

await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
