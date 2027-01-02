/* The window of the app on Linux and Windows: its words, its keys, its layout, and a click on every control, tried in a real
   browser against a stand-in for the app.  PLAYWRIGHT=<path to playwright-core> node tests/ui/native.mjs
   SHOTS=<folder> keeps a picture of every page. */
import { browser, check, finish, has, serve, snapshot, text } from "./app.mjs";

const NOT_HERE = /⌘|⌥|⌃|⇧|macOS|\bMac\b|Menu Bar|Right Alt|System Settings|Input Monitoring|another tab|browser|portal|undefined|\[object/i;
const THEMES = ["light", "dark", "oled", "blood", "cyberpunk"];
const WIDTHS = [390, 700, 860, 1100, 1440];
const SECTIONS = ["dictate", "files", "history", "languages", "style", "settings", "settings/shortcuts", "settings/profiles", "settings/vocabulary", "guide"];
const none = { microphone: "not_required", accessibility: "not_required", inputMonitoring: "not_required", systemAudio: "unsupported" };

const keys = (win) => {
  const [mod, name] = win ? ["AltLeft", "Alt"] : ["MetaLeft", "Super"];
  const key = (actionId, mode, codes, displayLabel) => ({ actionId, mode, keys: codes, displayLabel, holdThresholdMs: 220, doubleTapWindowMs: 320, enabled: true });
  return [
    key("dictate.primary", "hybrid", ["ControlRight"], "Right Ctrl"),
    key("dictate.toggle", "toggle", [mod, "ShiftLeft", "KeyD"], `${name} + Shift + D`),
    key("dictate.send", "chord", ["Enter"], "Enter"),
    key("dictate.cancel", "chord", ["Escape"], "Esc"),
    key("ui.cycle_preset", "chord", [mod, "ShiftLeft", "KeyU"], `${name} + Shift + U`),
  ];
};
const spoken = { id: "tr-1", createdAtMs: 1767200000000, durationMs: 3400, source: "mic", profileId: "code", lang: "en", rtl: false, wordCount: 12, starred: false, rawText: "the harbor was quiet in the morning and nobody was in a hurry", cleanedText: "The harbor was quiet in the morning, and nobody was in a hurry.", segments: [], words: [] };

/** The app as the window sees it: a bridge of the web view instead of HTTP. */
async function app(name, os, more) {
  const files = await serve(null);
  const calls = [];
  const problems = [];
  const state = snapshot({
    nativeEarcons: os !== "windows", permissions: none, shortcuts: keys(os === "windows"), keyLabel: "", history: [spoken], supportedMediaExtensions: ["wav"],
    ui: { preset: "glass-pill", theme: "dark", uiDirection: "ltr", earconsEnabled: true, hudShowLivePreview: true }, ...more,
  });
  let gone = null;
  const held = []; // answers to methods named in `more.hold` wait until the test lets them go
  const answer = (method, params) => {
    calls.push({ method, params });
    if (method === "state.getSnapshot") return state;
    if (method === "ui.setPreferences") Object.assign(state.ui, params);
    if (method === "onboarding.complete") state.onboardingCompleted = true;
    if (method === "permissions.refresh") return state.permissions;
    if (method === "permissions.request") return { status: state.permissions[params.kind] };
    if (method === "file.pickAndEnqueue" || method === "history.export") return { cancelled: true };
    if (method === "rewrite.test") return { ok: false, error: state.rewriteAnswer };
    if (method === "dictation.start") return { sessionId: "s1" };
    if (method === "data.noticeRead") state.dataNotice = "";
    if (method === "shortcut.newsRead") state.keyNews = false;
    if (method === "shortcut.save") Object.assign(state.shortcuts.find((k) => k.actionId === params.actionId), params);
    if (method === "history.delete" && more.all) { gone = more.all.findIndex((r) => r.id === params.id); gone = [gone, more.all.splice(gone, 1)[0]]; state.history = more.all.slice(0, 50); return { deleted: true }; }
    if (method === "history.undoDelete" && gone) { more.all.splice(gone[0], 0, gone[1]); state.history = more.all.slice(0, 50); return gone[1]; }
    if (method === "history.query") {
      const hits = (more.all || state.history).filter((r) => (!params.source || r.source === params.source) && r.cleanedText.toLowerCase().includes((params.q || "").toLowerCase()));
      return { items: hits.slice(0, params.limit), totalMatched: hits.length };
    }
    return { ok: true };
  };
  const open = async (path = "/index.html", size = { width: 1100, height: 760 }, lastTheme = "") => {
    const page = await (await browser.newContext({ viewport: size })).newPage();
    page.setDefaultTimeout(8000);
    page.on("pageerror", (e) => problems.push(e.message));
    page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
    page.on("filechooser", () => problems.push("the page opened a file dialog of its own"));
    await page.exposeBinding("toApp", (_, json) => {
      const { id, method, params } = JSON.parse(json);
      const refused = state.refuseSave && method === "shortcut.save";
      const result = refused ? undefined : answer(method, params || {});
      const send = () => page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", id, ...(refused ? { error: { code: -32602, message: "no" } } : { result }) }).catch(() => {});
      if (more.hold?.includes(method)) held.push(send);
      else send();
    });
    if (lastTheme) await page.addInitScript((theme) => {
      // As the Linux window does it; from then on every theme the page takes is written down
      const begin = () => {
        document.documentElement.dataset.theme = theme;
        window.themes = [theme];
        new MutationObserver(() => window.themes.push(document.documentElement.dataset.theme)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      };
      if (document.documentElement) begin();
      else new MutationObserver((_, seen) => { if (document.documentElement) { seen.disconnect(); begin(); } }).observe(document, { childList: true });
    }, lastTheme);
    await page.addInitScript((platform) => {
      const mark = () => { document.documentElement.dataset.nativePlatform = platform; };
      if (document.documentElement) mark(); else document.addEventListener("DOMContentLoaded", mark, { once: true });
      window.webkit = { messageHandlers: { bloodhush: { postMessage: (json) => window.toApp(json) } } };
      window.sounds = [];
      const Real = window.AudioContext;
      window.AudioContext = class extends Real { constructor(...a) { super(...a); window.sounds.push(this); } };
    }, os);
    await page.goto(`${files.url}${path}`);
    await page.waitForFunction(() => document.querySelector(".studio-shell, .hud-root"));
    page.tell = (method, params) => page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", method, params });
    return page;
  };
  return { name, os, state, calls, problems, open, release: () => Promise.all(held.splice(0).map((send) => send())), kill: files.kill, called: (m) => calls.filter((c) => c.method === m) };
}

async function go(page, section) {
  await page.evaluate(async (where) => {
    const { store } = await import("./js/store.js");
    store.update((s) => { s.showOnboarding = false; s.toasts = []; s.activeRoute = where === "guide" || where === "files" ? "dictate" : where.split("/")[0]; s.captureTab = where === "files" ? "files" : "scratchpad"; });
  }, section);
  const [, tab] = section.split("/");
  if (section.startsWith("settings") || section === "guide") {
    if (section === "guide") await page.locator('[data-nav="settings"]').click();
    await page.locator(`[data-settings-tab="${tab || "general"}"]`).click();
  }
  if (section === "guide") {
    await page.locator('[data-action="open-onboarding"]').click();
    while (await page.locator("[data-onboard-next]").count()) await page.locator("[data-onboard-next]").click();
  }
}

const WHO = [
  ["windows", "windows", { platform: "windows", keyMode: "raw" }, { start: "Right Ctrl" }],
  ["linux x11", "linux", { platform: "linux_x11", keyMode: "raw" }, { start: "Right Ctrl" }],
  ["linux hold", "linux", { platform: "linux_wayland", keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space" }, { start: "Hold and speak", desktop: "Hold it while you speak" }],
  ["linux toggle", "linux", { platform: "linux_wayland", keyMode: "desktop_toggle", keyLabel: "Super+Alt+D" }, { start: "Press, speak, press again", desktop: "Holding works only while Repeat Keys is on" }],
  ["linux setup", "linux", { platform: "linux_wayland", keyMode: "desktop_setup" }, { start: "Press Dictate and speak", button: true }],
  ["linux none", "linux", { platform: "linux_wayland", keyMode: "none" }, { start: "Press Dictate and speak", desktop: "bloodhush --toggle" }],
  ["windows none", "windows", { platform: "windows", keyMode: "none" }, { start: "Press Dictate and speak", desktop: "The key does not work here" }],
];

/** First start, and what each place says about the key. */
async function words([name, os, more, expected]) {
  const a = await app(name, os, { ...more, onboardingCompleted: false, history: [] });
  const page = await a.open();
  check(`${name}: the guide starts with the language, step 1 of 2`, (await has(page, "Step 1 of 2")) && !NOT_HERE.test(await text(page)), await text(page));
  const first = await page.evaluate(() => ({ dialog: document.activeElement.matches(".modal-dialog"), ring: getComputedStyle(document.activeElement).outlineStyle }));
  check(`${name}: the guide has the focus, and none of its buttons does`, first.dialog && first.ring === "none", JSON.stringify(first));
  await page.keyboard.press("Tab");
  check(`${name}: Tab goes to its first control`, await page.evaluate(() => !!document.activeElement.closest(".modal-dialog") && !document.activeElement.matches(".modal-dialog")));
  await page.locator("[data-onboard-next]").click();
  check(`${name}: then says how to start, and offers the displays`, (await has(page, expected.start)) && (await page.locator(".onboard-presets button").count()) === 6 && !NOT_HERE.test(await text(page)), await text(page));
  check(`${name}: a question of the desktop is no promise, since not every desktop has one`, !/asks you once/.test(await text(page)));
  const focused = () => page.evaluate(() => { const a = document.activeElement; return a.matches(".modal-dialog") ? "dialog" : a.closest(".modal-dialog") ? a.ariaLabel || a.textContent.trim() : a.tagName; });
  await page.locator("[data-onboard-prev]").focus();
  await page.tell("shortcut.key_mode_changed", { keyMode: a.state.keyMode, keyLabel: a.state.keyLabel || "", globalShortcuts: false });
  check(`${name}: a control of the guide keeps the focus`, (await focused()) === "Back", await focused());
  const guideButton = page.locator('#onboarding-root [data-action="setup-key"]');
  check(`${name}: the guide ${expected.button ? "has" : "needs no"} button for the key`, (await guideButton.count()) === (expected.button ? 1 : 0));
  check(`${name}: "Ready" is only said when it is true`, (await page.locator("#onboarding-root .view-title").innerText()) === (expected.button ? "Almost Ready" : "Ready"));
  if (expected.button) {
    await guideButton.click();
    await page.waitForTimeout(50);
    check(`${name}: the button asks the desktop`, a.called("shortcut.setupKey").length === 1);
    await page.tell("shortcut.key_mode_changed", { keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space", globalShortcuts: true });
    check(`${name}: when the person agreed, the guide shows the key at once`, (await has(page, "Hold and speak")) && (await guideButton.count()) === 0);
    await page.tell("shortcut.key_mode_changed", { keyMode: "desktop_setup", keyLabel: "", globalShortcuts: false });
  }
  await page.locator("[data-onboard-finish]").click();
  await page.locator("#onboarding-root").waitFor({ state: "detached" });
  check(`${name}: Dictate says the same`, (await has(page, expected.start)) && !NOT_HERE.test(await text(page)), await text(page));
  const caps = (await page.locator(".transcript-surface .kbd").allInnerTexts()).join("+");
  check(`${name}: the key caps are those of the key`, caps === (more.keyMode === "raw" ? "Right Ctrl" : more.keyLabel || ""), caps);

  const chrome = await page.evaluate(() => ({ bay: document.querySelector(".sidebar-traffic-bay").offsetHeight, controls: document.querySelectorAll(".window-controls, [data-window-action]").length }));
  check(`${name}: no window buttons and no room for them`, chrome.bay === 0 && chrome.controls === 0, JSON.stringify(chrome));
  await page.locator(".studio-topbar").dblclick({ position: { x: 300, y: 5 } });
  check(`${name}: the title bar of the system moves the window, not the page`, a.called("window.action").length === 0);

  await go(page, "settings/shortcuts");
  const seen = await text(page);
  if (more.keyMode === "raw") {
    check(`${name}: every shortcut is listed, and can be changed`, (await page.locator(".shortcut-row").count()) === a.state.shortcuts.length && (await page.locator('[data-role="capture-btn"]').isVisible()) && !NOT_HERE.test(seen), seen);
  } else {
    check(`${name}: Settings says what works`, (!expected.desktop || seen.includes(expected.desktop)) && (await page.locator(".shortcut-row, [data-role]").count()) === 0 && !NOT_HERE.test(seen), seen);
    const buttons = await page.locator('#studio-view-host [data-action="setup-key"]').count();
    check(`${name}: and ${more.keyMode === "none" ? "offers nothing that cannot work" : "has one button"}`, buttons === (more.keyMode === "none" ? 0 : 1));
  }
  await go(page, "settings");
  check(`${name}: no permission that this system does not have`, (await page.locator("[data-perm-row]").count()) === 0);
  check(`${name}: the settings of an app of its own`, (await has(page, "Launch at Login")) && (await has(page, "Keep on clipboard")) && !NOT_HERE.test(await text(page)), await text(page));
  await go(page, "files");
  await page.locator('[data-action="browse-audio-files"]').click();
  await page.waitForTimeout(50);
  check(`${name}: Choose Files opens the dialog of the system`, a.called("file.pickAndEnqueue").length === 1 && (await page.locator('input[type="file"]').count()) === 0);
  check(`${name}: no error in the page`, a.problems.length === 0, a.problems.join(" | "));
  await a.kill();
}

/** Every page, theme, direction and width: nothing wider than the window, nothing cut off or on top of something else. */
async function layout([name, os, more], themes) {
  const a = await app(name, os, more);
  const page = await a.open();
  const bad = [];
  for (const theme of themes) {
    for (const dir of ["ltr", "rtl"]) {
      await page.evaluate(async (ui) => { const { store } = await import("./js/store.js"); store.mergeUiPrefsFromServer(ui); }, { theme, uiDirection: dir });
      for (const section of SECTIONS) {
        await page.setViewportSize({ width: 1100, height: 760 });
        await go(page, section);
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 760 });
          const found = await page.evaluate(() => {
            const out = [];
            const W = document.documentElement.clientWidth;
            if (document.documentElement.scrollWidth > W) out.push(`page ${document.documentElement.scrollWidth} > ${W}`);
            const main = document.querySelector(".modal-dialog") || document.querySelector(".studio-main");
            if (main.scrollWidth > main.clientWidth + 1) out.push(`${main.className} scrolls sideways by ${main.scrollWidth - main.clientWidth}`);
            const scope = document.querySelector("#onboarding-root") || document;
            for (const el of scope.querySelectorAll("button, select, input, .kbd, .badge, .notice-bar, .ui-prose, h1, h2, h3")) {
              const r = el.getBoundingClientRect();
              if (!r.width || el.closest(".sr-only, .hud-stage, .region-pills, [hidden]") || getComputedStyle(el).position === "absolute") continue;
              if (r.left < -1 || r.right > W + 1) out.push(`${el.tagName}.${el.className} "${el.innerText?.slice(0, 20)}" outside: ${Math.round(r.left)}..${Math.round(r.right)} of ${W}`);
            }
            for (const row of scope.querySelectorAll(".inset-row, .notice-bar, .topbar-actions, .perm-row .row-between")) {
              const kids = [...row.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width);
              kids.forEach((r, i) => kids.slice(i + 1).forEach((q) => { if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 1 && q.top < r.bottom - 1) out.push(`overlap in ${row.className}: ${row.innerText.slice(0, 40)}`); }));
            }
            return out;
          });
          found.forEach((f) => bad.push(`${theme} ${dir} ${width} ${section}: ${f}`));
          if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${theme}-${dir}-${width}-${section}.png`.replace(/ |\/(?=shortcuts|profiles|vocabulary)/g, "_") });
        }
      }
    }
  }
  check(`${name}: ${themes.join(", ")}: every page fits from ${WIDTHS[0]} to ${WIDTHS.at(-1)} px, both directions`, bad.length === 0, `${bad.length}: ${bad.slice(0, 6).join("\n       ")}`);
  check(`${name}: ${themes.join(", ")}: no error in the page`, a.problems.length === 0, a.problems.slice(0, 3).join(" | "));
  await a.kill();
}

/** A real click on every control of a page. The page is put back before each one. */
async function clicks([name, os, more], sections) {
  const a = await app(name, os, more);
  const page = await a.open();
  const missed = [];
  let count = 0;
  for (const section of sections) {
    const scope = section === "guide" ? "#onboarding-root " : "";
    const controls = `:is(${scope}button, ${scope}select, ${scope}summary, ${scope}input:not([type=range]), ${scope}textarea):visible:enabled`;
    for (let i = 0; ; i += 1) {
      await go(page, section);
      const all = page.locator(controls);
      if (i >= (await all.count())) break;
      const el = all.nth(i);
      const label = await el.evaluate((e) => `${e.tagName} ${Object.entries(e.dataset).join(" ")} ${e.innerText?.slice(0, 20) || ""}`);
      if (/quit-app/.test(label)) continue;
      count += 1;
      await el.click({ timeout: 1500 }).catch((e) => missed.push(`${section}: ${label}: ${e.message.split("\n")[0]}`));
      await page.keyboard.press("Escape");
    }
  }
  const failures = (await text(page)).match(/.*failed.*/gi) || [];
  check(`${name}: ${sections.join(", ")}: a click on each of the ${count} controls`, count > 5 && !missed.length && !failures.length, missed.concat(failures).slice(0, 5).join("\n       "));
  check(`${name}: ${sections.join(", ")}: no error after all clicks`, a.problems.length === 0, a.problems.slice(0, 3).join(" | "));
  await a.kill();
}

async function person() {
  /* An open dialog waits for a person, and nothing else is answered meanwhile. Later the clock counts again */
  {
    const d = await app("dialog", "linux", { platform: "linux_x11", keyMode: "raw", hold: ["file.pickAndEnqueue", "history.export", "permissions.refresh"] });
    const page = await d.open();
    await page.clock.install();
    const toast = (words) => page.getByText(words).first().isVisible();
    const ask = (method, params = {}) => page.evaluate(([m, p]) => {
      window.ended = undefined;
      window.__LEDE_IPC__.rpc(m, p).then(() => { window.ended = "answered"; }, (e) => { window.ended = e.message; });
    }, [method, params]);
    await go(page, "dictate");
    await page.locator('[data-capture-tab="files"]').click();
    await page.locator('[data-action="browse-audio-files"]').click();
    await ask("permissions.refresh");
    await page.clock.runFor(18_000); // an error would be on the screen from 15 s to 23 s
    check("an open dialog has no time limit", d.called("file.pickAndEnqueue").length === 1 && !(await toast("File picker failed")));
    await page.clock.runFor(100_000);
    check("nor what was asked while it is open", (await page.evaluate(() => window.ended)) === undefined, await page.evaluate(() => window.ended));
    await d.release();
    check("and is answered after it", (await page.evaluate(() => window.ended)) === "answered");
    await ask("history.export", { id: "tr-1", format: "txt", saveDialog: true });
    await page.clock.runFor(120_000);
    check("nor has the dialog for saving", (await page.evaluate(() => window.ended)) === undefined, await page.evaluate(() => window.ended));
    await d.release();
    await ask("history.export", { id: "tr-1", format: "txt" });
    await page.clock.runFor(16_000);
    check("without a dialog the app must answer in time", /did not answer in time/.test(await page.evaluate(() => window.ended)), await page.evaluate(() => window.ended));
    await d.kill();
  }

  /* The floating display is a page of its own: the app tells it of the dialog */
  {
    const d = await app("dialog", "windows", { platform: "windows", keyMode: "raw", hudVisible: true, hold: ["dictation.stop"] });
    const page = await d.open("/hud.html", { width: 560, height: 180 });
    await page.clock.install();
    const ask = () => page.evaluate(() => {
      window.ended = undefined;
      window.__LEDE_IPC__.rpc("dictation.stop", { commit: true }).then(() => { window.ended = "answered"; }, (e) => { window.ended = e.message; });
    });
    await page.tell("app.file_dialog", { open: true });
    await ask();
    await page.clock.runFor(120_000);
    check("a click in the display waits while a file dialog is open", (await page.evaluate(() => window.ended)) === undefined, await page.evaluate(() => window.ended));
    await page.tell("app.file_dialog", { open: false });
    await d.release();
    check("and counts afterwards", (await page.evaluate(() => window.ended)) === "answered");
    await ask();
    await page.clock.runFor(16_000);
    check("then the app must answer in time again", /did not answer in time/.test(await page.evaluate(() => window.ended)), await page.evaluate(() => window.ended));
    await d.kill();
  }

  /* The window gives its page the theme it had last. The page must not paint another one until it knows its settings */
  for (const [theme, last] of [["light", "light"], ["system", "light"], ["oled", "oled"]]) for (const path of ["/index.html", "/hud.html"]) {
    const t = await app("theme", "linux", { platform: "linux_x11", keyMode: "raw", ui: { preset: "notch-island", theme, hudShowLivePreview: true }, hold: ["state.getSnapshot"] });
    const page = await t.open(path, { width: 560, height: 400 }, last);
    await page.waitForTimeout(150);
    await t.release();
    await page.waitForTimeout(150);
    const seen = await page.evaluate(() => window.themes);
    check(`${path} ${theme}: starts in its last theme and stays in it`, seen.length > 0 && seen.every((x) => x === last), seen.join());
    await t.kill();
  }

  /* A page that crashed is loaded again. What ended before that is over, and its notice is still true */
  for (const [notice, label] of [["Copied, press Ctrl+V where you want the text", ""], ["", ""], ["Not saved to History: the disk may be full. Copy the text now.", "Not saved"]]) {
    const c = await app("crash", "linux", { platform: "linux_x11", keyMode: "raw", hudVisible: true, ui: { preset: "notch-island", theme: "dark", hudShowLivePreview: true }, dictation: { phase: "committed", finalText: "hello and goodbye", ...(notice && { clipboardOnlyNotice: notice }) } });
    const hud = await c.open("/hud.html", { width: 560, height: 180 });
    await hud.waitForTimeout(400);
    const badge = (await hud.locator(".hud-notch-pasted-badge").allInnerTexts()).join().trim();
    const notch = await hud.locator(".hud-preset-notch").getAttribute("data-notch-state");
    check(`a display loaded again ${label ? `still says "${label}"` : "does not show the last text again"}`, badge === label && (notch === "dormant") === !label, `${notch} ${badge}`);
    await hud.evaluate(() => {
      const tell = (method, params) => window.__LEDE_ON_MESSAGE__({ jsonrpc: "2.0", method, params });
      tell("dictation.state", { phase: "listening_speech", sessionId: "s2", elapsedMs: 10 });
      tell("dictation.final", { sessionId: "s2", transcriptId: "tr-2", cleanedText: "the next one", rawText: "the next one", lang: "en", injected: true, words: [] });
    });
    await hud.waitForTimeout(200);
    check("and shows the next one", (await hud.locator(".hud-notch-pasted-badge").innerText()).trim() === "Pasted");
    await c.kill();
  }
  {
    const c = await app("crash", "linux", { platform: "linux_x11", keyMode: "raw", dictation: { phase: "committed", finalText: "hello and goodbye", clipboardOnlyNotice: "Copied, press Ctrl+V where you want the text" } });
    const page = await c.open();
    check("the Studio loaded again shows the text and where it is", (await has(page, "hello and goodbye")) && (await has(page, "Copied, press Ctrl+V")));
    await c.kill();
  }

  /* The language under the orb */
  for (const uiDirection of ["ltr", "rtl"]) {
    const o = await app("orb", "linux", { platform: "linux_x11", keyMode: "raw", hudVisible: true, ui: { preset: "kinetic-orb", theme: "dark", uiDirection, hudShowLivePreview: true } });
    const hud = await o.open("/hud.html", { width: 560, height: 180 });
    await hud.locator(".hud-orb-lang").waitFor();
    const off = await hud.evaluate(() => {
      const mid = (el) => { const r = el.getBoundingClientRect(); return (r.left + r.right) / 2; };
      const label = document.querySelector(".hud-orb-lang");
      return mid(label) - mid(label.offsetParent);
    });
    check(`${uiDirection}: the language sits in the middle under the orb`, Math.abs(off) < 1, `${off} px beside it`);
    await o.kill();
  }

  /* A click counts, whatever changes between press and release */
  {
    const k = await app("press", "macos", { platform: "macos", keyMode: "raw", hudVisible: true, permissions: { ...none, accessibility: "denied" }, dictation: { phase: "listening_speech", sessionId: "s1", openText: "hello" }, ui: { preset: "glass-pill", theme: "dark", hudShowLivePreview: true } });
    for (const [path, button, method, params] of [
      ["/index.html", '.dictate-toolbar [data-action="quick-dictate"]', "permissions.changed", { ...none, accessibility: "granted" }],
      ["/hud.html", '[data-hud-action="commit"]', "dictation.state", { phase: "listening_silence", sessionId: "s1", elapsedMs: 900 }],
    ]) {
      const page = await k.open(path);
      const before = k.called("dictation.stop").length;
      const at = await page.locator(button).first().boundingBox();
      await page.waitForTimeout(400);
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.down();
      await page.tell(method, params);
      await page.waitForTimeout(80);
      await page.mouse.up();
      await page.waitForTimeout(100);
      check(`${path}: a click counts although the page changed during the press`, k.called("dictation.stop").length === before + 1);
      const shown = path === "/hud.html" ? await page.locator('.hud-root[data-phase="listening_silence"]').count() : 1;
      check(`${path}: and the change is shown after it`, shown === 1);
    }
    await k.kill();
  }
}

async function rest() {
  /* The first download: one language, and a helper that comes along with it */
  const d = await app("first download", "linux", {
    platform: "linux_x11", keyMode: "raw", onboardingCompleted: false, history: [],
    models: { core: { sileroVad: "not_downloaded", tinyLid: "installed", tinyPar: "installed" }, packs: [{ id: "en", nameEn: "English", nameNative: "English", status: "downloading", sizeBytes: 50e6 }] },
  });
  const guide = await d.open();
  const progress = (packId, status) => guide.tell("model.download_progress", { packId, status, downloadedBytes: 1, totalBytes: 2 });
  await progress("silero_vad", "downloading");
  await progress("silero_vad", "installed");
  await guide.waitForTimeout(100);
  check("the helper of the first language is no news", !/Silero|is ready/.test(await text(guide)), await text(guide));
  await progress("en", "installed");
  await guide.waitForFunction(() => /English is ready/.test(document.querySelector("#app-news")?.textContent || ""));
  check("the language is, told to a screen reader, with no message over the buttons of the guide", await guide.locator(".toast").count() === 0, await text(guide));
  await d.kill();

  /* A recording that a log-out cut off, with and without text */
  const u = await app("cut off", "linux", { platform: "linux_x11", keyMode: "raw", history: [
    { ...spoken, id: "tr-9", source: "file", cleanedText: "", rawText: "", unfinishedFile: "not begun <b>.wav" }, { ...spoken, id: "tr-8", source: "file", cleanedText: "the first half", unfinishedFile: "a talk.wav" }, spoken,
  ] });
  const cut = await u.open();
  await go(cut, "history");
  const rows = await cut.locator(".history-row").allInnerTexts();
  check("History marks a recording that was cut off", /not begun <b>.wav/.test(rows[0]) && /Not finished/.test(rows[0]) && /the first half/.test(rows[1]) && /Not finished/.test(rows[1]) && !/Not finished/.test(rows[2]), rows.join(" | "));
  check("and says what to do", await has(cut, "Nothing was written yet. Add the recording again."));
  await cut.locator('[data-history-id="tr-8"]').click();
  check("also when a part of it was written", await has(cut, "Add the recording again to get all of it."));
  check("no error there", u.problems.length === 0, u.problems.join(" | "));
  await u.kill();

  /* No microphone, and then one */
  const m = await app("no microphone", "windows", { platform: "windows", keyMode: "raw", onboardingCompleted: false, permissions: { ...none, microphone: "granted" }, audio: { selectedMicId: "default", effectiveMicId: "default", micDevices: [], noMicrophone: true } });
  const silent = await m.open();
  check("the guide says that there is no microphone", (await has(silent, "No microphone found. Connect one.")) && !/Granted/.test(await text(silent)), await text(silent));
  await silent.locator('#onboarding-root [data-action="refresh-mics"]').click();
  await silent.evaluate(() => window.dispatchEvent(new Event("focus")));
  await silent.waitForTimeout(50);
  check("and looks again when asked, and when the person comes back", m.called("audio.refreshMics").length === 2, String(m.called("audio.refreshMics").length));
  await silent.tell("audio.devices_changed", { micDevices: [{ id: "usb", name: "USB Microphone", isDefault: true }], noMicrophone: false });
  check("one that is connected is enough", (await has(silent, "Granted")) && !/No microphone found/.test(await text(silent)));
  await m.kill();

  /* A dictation that starts before the page knows who plays the sounds. On Linux one from the page can stop every page of the app */
  const early = await app("early sound", "linux", { platform: "linux_x11", keyMode: "raw", hold: ["state.getSnapshot"] });
  const first = await early.open();
  await first.tell("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 0 });
  await first.waitForTimeout(200);
  check("a page that does not know yet who plays the sounds plays none", (await first.evaluate(() => window.sounds.length)) === 0);
  await early.release();
  await early.kill();

  /* What the host can change while the window is open, and the sounds */
  const a = await app("sounds", "windows", { platform: "windows", keyMode: "raw" });
  const page = await a.open();
  await page.locator('.dictate-toolbar [data-action="quick-dictate"]').click();
  await page.tell("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 0 });
  await page.waitForTimeout(200);
  const states = () => page.evaluate(() => window.sounds.map((c) => c.state).join());
  check("a sound plays at the start of a dictation", (await states()) === "running", await states());
  await page.waitForTimeout(1300);
  check("afterwards the audio device is let go", (await states()) === "suspended", await states());
  await page.tell("dictation.final", { transcriptId: "tr-2", cleanedText: "one two", lang: "en", injected: false, notice: "Copied, press Ctrl+V where you want the text" });
  await page.waitForTimeout(200);
  check("and it sounds again at the end", (await states()) === "running", await states());
  await go(page, "settings");
  check("Settings asks for the microphones of now", a.called("audio.refreshMics").length === 1);
  await page.tell("audio.devices_changed", { micDevices: [{ id: "default", name: "Built-in", isDefault: true }, { id: "usb", name: "New USB Microphone" }] });
  check("and lists one that was plugged in", /New USB Microphone/.test(await page.locator("#mic-device-select").innerText()));
  await page.locator("#mic-device-select").selectOption("usb");
  check("choosing one is no reason to say that another is used", !/instead of/.test(await text(page)), await text(page));
  await page.locator('[data-action="quit-app"]').click();
  await page.waitForTimeout(50);
  check("Quit in Settings reaches the app", a.called("app.quit").length === 1);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("bloodhush-native-file-drop", { detail: { paths: ["/home/me/a talk.wav"] } })));
  await page.waitForTimeout(50);
  check("dropped files reach the app with their path", a.called("file.enqueue")[0]?.params.paths[0] === "/home/me/a talk.wav");
  for (const [uri, path] of [["file:///home/me/a%20talk.wav", "/home/me/a talk.wav"], ["file:///C:/Users/me/talk.wav", "C:/Users/me/talk.wav"]]) {
    await page.evaluate((list) => {
      const data = new DataTransfer();
      data.setData("text/uri-list", list);
      document.querySelector("#file-dropzone").dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    }, uri);
    await page.waitForTimeout(50);
    check(`and ${uri} is ${path}`, a.called("file.enqueue").at(-1)?.params.paths[0] === path, JSON.stringify(a.called("file.enqueue").at(-1)));
  }
  /* What cannot be read is told, and what can goes on */
  const drop = async (...paths) => {
    const before = a.called("file.enqueue").length;
    await page.evaluate((list) => window.dispatchEvent(new CustomEvent("bloodhush-native-file-drop", { detail: { paths: list } })), paths);
    await page.waitForTimeout(60);
    return a.called("file.enqueue").slice(before).flatMap((c) => c.params.paths);
  };
  check("the box says what it reads", await has(page, "Reads WAV files"));
  for (const [path, name] of [["/home/me/song.flac", "song.flac"], ["/home/me/notes.txt", "notes.txt"], ["/home/me/A folder", "A folder"]]) {
    check(`${name} is refused in words`, (await drop(path)).length === 0 && (await has(page, `cannot read ${name}. It reads WAV files.`)), await text(page));
  }
  check("of several files the recordings are taken", (await drop("/a/one.WAV", "/a/two.mp3", "/a/three.wav")).join() === "/a/one.WAV,/a/three.wav" && (await has(page, "cannot read two.mp3")));
  check("and many others are counted", (await drop("/a/1", "/a/2", "/a/3")).length === 0 && (await has(page, "cannot read 3 of these files")));
  await a.kill();
  const onMac = await app("mac files", "macos", { platform: "macos", keyMode: "raw", supportedMediaExtensions: ["wav", "mp3", "mov"], captureTab: "files" });
  const macFiles = await onMac.open();
  await go(macFiles, "files");
  check("on the Mac it is the longer list", await has(macFiles, "Reads WAV, MP3 and MOV files"), await text(macFiles));
  await onMac.kill();

  /* A question that the desktop or Windows really has */
  const p = await app("permission", "linux", { platform: "linux_wayland", keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space", permissions: { ...none, accessibility: "not_determined" } });
  const asks = await p.open();
  await go(asks, "settings");
  check("Linux: pasting has its row, without a settings page that does not exist", (await asks.locator("[data-perm-row]").count()) === 1 && (await has(asks, "Auto-Paste")) && (await asks.locator("[data-open-perm-settings]").count()) === 0);
  check("Linux: says before the question what to press in it", await has(asks, "To put the text at the cursor: your desktop asks once. If you see “Allow Remote Interaction”"));
  await asks.locator("[data-req-perm]").click();
  check("Linux: and while the desktop asks", (await has(asks, "Waiting…")) && (await has(asks, "Your desktop asks once")) && !NOT_HERE.test(await text(asks)), await text(asks));
  p.state.permissions = { ...none, accessibility: "denied" };
  await asks.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", method: "permissions.changed", params: p.state.permissions });
  await asks.locator("[data-perm-row] [data-req-perm]").waitFor();
  check("Linux: after a no it says how the text comes now, and asks again when wanted", (await has(asks, "Text is copied, and you press Ctrl+V. To paste by itself, allow it here.")) && !(await has(asks, "Waiting…")));
  const before = p.called("permissions.request").length;
  await asks.locator("[data-req-perm]").click();
  await asks.waitForTimeout(50);
  check("Linux: the button asks the desktop again", p.called("permissions.request").length === before + 1);
  await p.kill();
  const w = await app("permission", "windows", { platform: "windows", keyMode: "raw", permissions: { ...none, microphone: "denied" } });
  const mic = await w.open();
  await go(mic, "settings");
  await mic.locator("[data-open-perm-settings]").click();
  check("Windows: the microphone has its row, and says where its switch is", (await has(mic, "Let desktop apps access your microphone")) && w.called("permissions.openSettings").length === 1 && !NOT_HERE.test(await text(mic)), await text(mic));
  await w.kill();

  /* The floating display */
  for (const [os, more, label] of [["windows", { platform: "windows", keyMode: "raw" }, "Right Ctrl"], ["linux", { platform: "linux_wayland", keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space" }, "Ctrl+Alt+Space"]]) {
    const h = await app("hud", os, { ...more, hudVisible: true, ui: { preset: "notch-island", theme: "dark", hudShowLivePreview: true } });
    const hud = await h.open("/hud.html", { width: 560, height: 180 });
    await hud.locator('[data-hud-action="commit"]').first().waitFor({ state: "attached" });
    const html = await hud.content();
    check(`${os}: the notch names the key`, html.includes(`Dictate · ${label}`) && !/Right ⌥/.test(html));
    check(`${os}: the notch hangs at the top centre`, await hud.evaluate(() => { const r = document.querySelector(".hud-notch-assembly").getBoundingClientRect(); return r.top <= 1 && Math.abs(r.left + r.right - innerWidth) < 3; }));
    check(`${os}: no error in the display`, h.problems.length === 0, h.problems.join(" | "));
    await h.kill();
  }

  /* Nothing moves while nothing happens: an animation that runs all day keeps the processor awake */
  for (const os of ["linux", "windows"]) {
    const r = await app("rest", os, { platform: os === "linux" ? "linux_x11" : "windows", keyMode: "raw", hudVisible: true, ui: { preset: "notch-island", theme: "dark", hudShowLivePreview: true } });
    const moving = [];
    const look = async (page, name) => {
      await page.waitForTimeout(700);
      moving.push(...(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName || a.transitionProperty))).map((n) => `${name}: ${n}`));
    };
    const studio = await r.open();
    for (const name of ["dictate", "history", "languages", "profiles", "settings"]) { await go(studio, name); await look(studio, name); }
    const hud = await r.open("/hud.html", { width: 560, height: 180 });
    await hud.locator(".hud-notch-heartbeat").waitFor({ state: "attached" });
    await look(hud, "notch");
    check(`${os}: nothing moves while the app rests`, moving.length === 0, moving.join());
    await r.kill();
  }

  /* One line for a long sentence: what was just said is what is read */
  for (const preset of ["notch-island", "glass-pill"]) for (const [dir, lang, word, last] of [["ltr", "en", "checklist ", "shipping"], ["rtl", "fa", "\u0641\u0647\u0631\u0633\u062a ", "\u067e\u0627\u06cc\u0627\u0646"]]) {
    const l = await app("line", "linux", { platform: "linux_x11", keyMode: "raw", hudVisible: true, ui: { preset, theme: "dark", hudShowLivePreview: true } });
    const hud = await l.open("/hud.html", { width: 560, height: 180 });
    await hud.locator('[data-hud-action="commit"]').first().waitFor({ state: "attached" });
    const tell = (method, params) => hud.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", method, params });
    await tell("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 10 });
    const seen = async () => hud.evaluate(() => {
      const line = document.querySelector(".hud-preview-line");
      const range = document.createRange();
      range.selectNodeContents(line);
      const box = line.getBoundingClientRect();
      const all = range.getBoundingClientRect();
      return { start: all.left >= box.left - 1, end: all.right <= box.right + 1, cut: line.hasAttribute("data-cut") };
    });
    await tell("dictation.partial", { sessionId: "s1", openText: word.trim(), tailText: last, interimText: "", stableText: "", words: [], rtl: dir === "rtl", lang });
    await hud.waitForTimeout(600);
    const short = await seen();
    await tell("dictation.partial", { sessionId: "s1", openText: word.repeat(30).trim(), tailText: last, interimText: "", stableText: "", words: [], rtl: dir === "rtl", lang });
    await hud.waitForTimeout(100);
    const long = await seen();
    const newest = dir === "rtl" ? long.start && !long.end : long.end && !long.start;
    check(`${preset} ${dir}: a short line is whole, a long one shows its newest words`, short.start && short.end && !short.cut && newest && long.cut, JSON.stringify({ short, long }));
    await l.kill();
  }

  /* A font family that is not installed costs the Linux web view a walk through all fonts, before the first picture */
  for (const [os, more] of [["linux", { platform: "linux_x11", keyMode: "raw" }], ["windows", { platform: "windows", keyMode: "raw" }]]) {
    const f = await app("fonts", os, more);
    for (const path of ["/index.html", "/hud.html"]) {
      const page = await f.open(path);
      const named = await page.evaluate((themes) => themes.map((theme) => {
        document.documentElement.dataset.theme = theme;
        const all = [...document.querySelectorAll("body, body *")].flatMap((el) => getComputedStyle(el).fontFamily.split(",").map((n) => n.trim()));
        return [...new Set(all)].filter((n) => !["system-ui", "sans-serif", "monospace"].includes(n)).length;
      }), THEMES);
      check(`${os}${path}: ${os === "linux" ? "names no font that may be missing, in any theme" : "keeps its own fonts"}`, named.every((n) => (os === "linux" ? n === 0 : n > 0)), named.join());
    }
    await f.kill();
  }

  /* The page and the core warn about the same keys: the lists of packages/core_shortcuts */
  const c = await app("conflicts", "linux", { platform: "linux_x11", keyMode: "raw" });
  const conflicts = await c.open();
  const verdicts = await conflicts.evaluate(async () => {
    const { checkShortcutConflict } = await import("./js/shortcuts.js");
    const say = (platform, list) => list.split(" ").map((k) => checkShortcutConflict(k.split("+"), "chord", platform).severity);
    const taken = "MetaLeft+KeyL AltLeft+F4 AltLeft+Tab ControlLeft+AltLeft+Delete";
    const shared = "MetaLeft MetaLeft+Space ControlLeft+Space AltLeft+Space ControlLeft+KeyC AltRight MetaLeft+ShiftLeft+KeyS";
    return {
      blocked: [...say("windows", `${taken} ControlLeft+ShiftLeft+Escape`), ...say("linux_x11", taken)],
      warning: [...say("windows", `${shared} MetaLeft+KeyH`), ...say("linux_wayland", `${shared} AltLeft+F2 ControlLeft+AltLeft+KeyT MetaLeft+ShiftLeft+Space`)],
      clean: [...say("windows", "ControlRight AltLeft+ShiftLeft+KeyE"), ...say("linux_x11", "ControlRight MetaLeft+AltLeft+Space MetaLeft+ShiftLeft+KeyM")],
    };
  });
  for (const [severity, got] of Object.entries(verdicts)) check(`${got.length} key combinations are ${severity}`, got.every((g) => g === severity), got.join());
  await c.kill();
}

/* What went wrong for a tester on a fresh Ubuntu */
async function faults() {
  const linux = { platform: "linux_wayland", keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space" };
  const pack = (id, languages, nameEn, status) => ({ id, filename: `${id}.tzf.gz`, sizeBytes: 32e6, languages, nameEn, nameNative: nameEn, rtl: false, status, sha256Verified: status === "installed" });
  const packs = (english, french = "available") => ({ core: { sileroVad: "installed", tinyLid: "installed", tinyPar: "available" }, packs: [pack("en-ru-uk", ["en", "ru", "uk"], "English, Russian, Ukrainian", english), pack("fr-de", ["fr", "de"], "French, German", french)] });
  const tell = (page, method, params) => page.evaluate((msg) => window.__LEDE_ON_MESSAGE__(msg), { jsonrpc: "2.0", method, params });
  const failed = { phase: "error", elapsedMs: 0, error: { code: "LANG_PACK_NOT_INSTALLED", message: "French is not installed.", action: "open_models", lang: "fr" } };

  /* A language that is not installed: the button brings this one */
  const d = await app("missing", "linux", { ...linux, models: packs("installed") });
  const page = await d.open();
  await tell(page, "dictation.state", failed);
  const offer = page.locator("[data-error-action=install]");
  check("the missing language is offered, not English", (await offer.innerText()) === "Install French" && !/Install English|fr-de/.test(await text(page)), await text(page));
  await offer.click();
  await page.waitForTimeout(100);
  const loaded = d.called("model.download").map((c) => c.params.packId);
  check("and the button downloads it, and nothing that is here already", loaded.includes("fr-de") && !loaded.includes("en-ru-uk"), loaded.join());
  await tell(page, "dictation.state", { phase: "error", elapsedMs: 0, error: { code: "ASR_MODEL_LOAD_FAILED", message: "The language could not be loaded.", action: "open_models" } });
  await go(page, "dictate");
  check("with a language here, no error offers to install English", await page.locator("[data-error-action=install]").count() === 0 && await page.locator("[data-error-action=open-models]").count() === 1);
  await d.kill();

  /* A finished recording shows its text */
  const words = "The harbor was quiet in the morning, and nobody was in a hurry.";
  const f = await app("files", "linux", { ...linux, captureTab: "files" });
  const files = await f.open();
  await go(files, "files");
  await tell(files, "file.job_progress", { jobId: "j1", filename: "good.wav", status: "done", progress: 1, rtfSpeed: "", transcriptId: "tr-1" });
  await tell(files, "file.job_progress", { jobId: "j2", filename: "silence.wav", status: "done", progress: 1, rtfSpeed: "" });
  check("a finished recording shows its text, and a silent one says so", (await has(files, words)) && (await has(files, "No words were heard")), await text(files));
  await files.locator("[data-job-open]").click();
  check("from there it opens in History", (await files.locator(".nav-item[aria-current=page]").innerText()).trim() === "History" && (await has(files, words)));
  await f.kill();

  /* The guide */
  for (const [name, english, heading, says] of [["nothing", "available", "Almost Ready", "No language is installed yet."], ["a download", "downloading", "Almost Ready", "still being downloaded"], ["a language", "installed", "Ready", ""]]) {
    const g = await app("guide", "linux", { ...linux, models: packs(english), onboardingCompleted: false });
    const guide = await g.open();
    await guide.locator("[data-onboard-next]").waitFor();
    while (await guide.locator("[data-onboard-next]").count()) await guide.locator("[data-onboard-next]").click();
    const title = await guide.locator(".modal-dialog h3").innerText();
    check(`the guide with ${name}: ${heading}`, title === heading && (!says || (await has(guide, says))), await guide.locator(".modal-dialog").innerText());
    let left = "";
    for (let i = 0; i < 24 && !left; i++) {
      await guide.keyboard.press("Tab");
      left = await guide.evaluate(() => { const el = document.activeElement; return el === document.body || el.closest(".modal-dialog") ? "" : el.outerHTML.slice(0, 80); });
    }
    check(`the guide with ${name}: Tab stays in it`, left === "", left);
    await guide.keyboard.press("Escape");
    await guide.waitForTimeout(80);
    check(`the guide with ${name}: Esc closes it`, await guide.locator(".modal-dialog").count() === 0 && g.called("onboarding.complete").length === 1 && await guide.evaluate(() => !document.querySelector(".studio-shell").inert));
    await g.kill();
  }

  /* The display never has the keyboard on Linux and Windows */
  for (const [os, more] of [["linux", linux], ["windows", { platform: "windows", keyMode: "raw" }], ["macos", { platform: "macos", keyMode: "raw" }]]) {
    const h = await app("display", os, { ...more, models: packs("available", "installed"), hudVisible: true, ui: { preset: "glass-pill", theme: "dark", hudShowLivePreview: true } });
    const hud = await h.open("/hud.html", { width: 560, height: 400 });
    await hud.locator("[data-lang-toggle]").first().click();
    await hud.locator(".hud-lang-popover").waitFor();
    const fields = await hud.locator(".hud-lang-popover input").count();
    const first = await hud.locator(".hud-lang-popover [data-lang-pick]").nth(1).getAttribute("data-lang-pick");
    check(`${os}: the language list of the display ${os === "macos" ? "has its search" : "has no search, and begins with an installed language"}`, os === "macos" ? fields === 1 : fields === 0 && ["fr", "de"].includes(first), `${fields} ${first}`);
    await hud.locator("[data-lang-toggle]").first().click();
    await tell(hud, "dictation.language_chosen", { lang: "fr", rtl: false });
    check(`${os}: the display hears of a language chosen in the window`, (await hud.locator("[data-lang-toggle]").first().innerText()).trim() === "FR", await hud.locator("[data-lang-toggle]").first().innerText());
    await tell(hud, "dictation.state", failed);
    const seen = await text(hud);
    check(`${os}: an error in the display leads to Languages, a page that is there`, /Languages/.test(seen) && !/Models/.test(seen), seen);
    await h.kill();
  }

  /* While speaking: no sound, and a text that only waits for the keys */
  const s = await app("silent", "linux", { ...linux, models: packs("installed") });
  const silent = await s.open();
  await tell(silent, "dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 2100, clipboardOnlyNotice: "No sound comes from the microphone." });
  const told = await has(silent, "No sound comes from the microphone.");
  await tell(silent, "dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 2600, clipboardOnlyNotice: "" });
  check("a silent microphone is told while speaking, and taken back", told && !/No sound comes/.test(await text(silent)));
  await tell(silent, "dictation.final", { sessionId: "s1", transcriptId: "tr-9", rawText: "one", cleanedText: "One", lang: "en", rtl: false, wordCount: 1, injected: false, pasteWaits: true, durationMs: 900, words: [] });
  check("a text that waits for the keys is not called unpasted", !/Not pasted/.test(await text(silent)), await text(silent));
  const plain = await silent.evaluate(async () => {
    const { failText } = await import("./js/ipc.js");
    return [failText("Export failed", new Error("Bloodhush may not use “/etc/x.txt”. Choose another folder.")), failText("Export failed", new Error("timeout"))];
  });
  check("a whole sentence of the app speaks for itself", plain[0].startsWith("Bloodhush may not use") && plain[1] === "Export failed: timeout", plain.join(" | "));
  await s.kill();
}

/* What the person has collected: old entries of History, settings that were lost, and the Style page */
async function kept() {
  const linux = { platform: "linux_wayland", keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space" };
  const all = Array.from({ length: 320 }, (_, i) => ({ ...spoken, id: `tr-${i}`, createdAtMs: 1e12 - i, source: i % 2 ? "file" : "dictation", rawText: `entry number ${i}.`, cleanedText: `Entry number ${i}.` }));
  const a = await app("history", "linux", { ...linux, all, history: all.slice(0, 50) });
  const page = await a.open();
  await go(page, "history");
  const rows = () => page.locator(".history-row").count();
  const shows = async (n, what) => { await page.waitForFunction(([want]) => document.querySelectorAll(".history-row").length === want, [n]).catch(() => {}); check(what, await rows() === n, `${await rows()} rows`); };
  await page.locator("[data-action=history-more]").waitFor();
  for (const size of [{ width: 1100, height: 760 }, { width: 900, height: 640 }, { width: 1440, height: 1000 }]) {
    await page.setViewportSize(size);
    const [over, unused] = await page.evaluate(() => {
      const main = document.querySelector(".studio-main");
      return [main.scrollHeight - main.clientHeight, main.getBoundingClientRect().bottom - document.querySelector("[data-action=history-more]").getBoundingClientRect().bottom];
    });
    check(`a long History scrolls in its list, not the page as well, ${size.width}x${size.height}`, over <= 0 && await has(page, "50 of 320"), `${over} px too high, ${unused} px below`);
  }
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.locator("[data-action=history-more]").click();
  await shows(250, "History shows more than the newest 50");
  await page.locator("#history-search").fill("number 311");
  await shows(1, "the search finds an old entry");
  check("and shows its text", await has(page, "Entry number 311."));
  check("the search field keeps the keyboard", await page.evaluate(() => document.activeElement?.id === "history-search"));
  await page.locator("[data-delete-history]").click();
  await shows(0, "an old entry can be deleted");
  check("and is gone for the app too", a.called("history.delete")[0]?.params.id === "tr-311" && await has(page, "No matches"), await text(page));
  const undo = page.locator(".toast [data-toast-action]");
  check("with a way back", await undo.innerText() === "Undo");
  await undo.click();
  await shows(1, "Undo brings it back to the list");
  check("and its text, and the button goes", a.called("history.undoDelete").at(-1).params.id === "tr-311" && await has(page, "Entry number 311.") && await undo.count() === 0, await text(page));
  await page.locator("[data-delete-history]").click();
  await shows(0, "and it can be deleted again");
  await page.locator("#history-search").fill("");
  await page.locator("[data-history-source=file]").click();
  await shows(50, "only recordings of files, from all entries");
  check("with their number", await has(page, "50 of 159"), await text(page));
  await a.kill();

  // Date, time and the name of the recording, in the list and in the name of an export
  const at = new Date(2027, 0, 2, 14, 5).getTime();
  const c = await app("dates", "linux", { ...linux, history: [
    { ...spoken, id: "tr-3", createdAtMs: at, source: "file", sourceFile: "Interview: part 1?.final.mp3" },
    { ...spoken, id: "tr-2", createdAtMs: at - 60000 },
    { ...spoken, id: "tr-1", createdAtMs: at - 120000, source: "file", sourceFile: `${"ß".repeat(300)}.wav` },
  ] });
  const dated = await c.open();
  await go(dated, "history");
  const here = await dated.evaluate((ms) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(ms), at);
  const plain = (s) => s.replace(/\s/g, " ");
  const said = await dated.locator(".history-row").allInnerTexts();
  check("History says when, the way the system writes it", plain(said[0]).includes(plain(here)), `${here} || ${said}`);
  check("and for a file which recording", said[0].includes("Interview: part 1?.final.mp3") && !/mp3|wav/.test(said[1]), String(said));
  for (const [id, name] of [["tr-3", "2027-01-02 14-05 Interview part 1 .final.txt"], ["tr-2", "2027-01-02 14-04.txt"]]) {
    await dated.locator(`[data-history-id="${id}"]`).click();
    await dated.locator('[data-export-fmt="txt"]').click();
    await dated.waitForTimeout(50);
    check(`the export of ${id} is named after its date`, c.called("history.export").at(-1).params.fileName === name, c.called("history.export").at(-1).params.fileName);
  }
  await dated.locator('[data-history-id="tr-1"]').click();
  await dated.locator('[data-export-fmt="srt"]').click();
  await dated.waitForTimeout(50);
  const long = c.called("history.export").at(-1).params.fileName;
  check("a very long name still fits into a file system", Buffer.byteLength(long) < 220 && long.endsWith("ß.srt"), long);
  for (const width of [1100, 860, 390]) {
    await dated.setViewportSize({ width, height: 760 });
    const over = await dated.evaluate(() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll(".history-row, .history-detail > .row-between")].map((e) => e.scrollWidth - e.clientWidth)]);
    check(`and into the page, ${width} wide`, over.every((px) => px <= 0), String(over));
    if (process.env.SHOTS) await dated.screenshot({ path: `${process.env.SHOTS}/history-${width}.png` });
  }
  await dated.setViewportSize({ width: 1100, height: 760 });

  // A language is a download: it is asked about first
  await go(dated, "languages");
  const bin = dated.locator("[data-model-delete]").first();
  await bin.click();
  check("deleting a language asks first, with the size, and Keep has the keyboard", c.called("model.delete").length === 0 && /To get it back you download [\d.]+ MiB again/.test(await text(dated)) && await dated.evaluate(() => document.activeElement.matches("[data-model-keep]")), await text(dated));
  if (process.env.SHOTS) await dated.screenshot({ path: `${process.env.SHOTS}/pack.png` });
  await dated.setViewportSize({ width: 390, height: 760 });
  const asked = await dated.evaluate(() => { const row = document.querySelector("[data-model-keep]").closest(".pack-row"); return [row.scrollWidth - row.clientWidth, document.documentElement.scrollWidth - innerWidth, row.firstElementChild.clientWidth]; });
  check("the question fits a narrow window", asked[0] <= 0 && asked[1] <= 0 && asked[2] > 100, String(asked));
  if (process.env.SHOTS) await dated.screenshot({ path: `${process.env.SHOTS}/pack-390.png` });
  await dated.setViewportSize({ width: 1100, height: 760 });
  await dated.keyboard.press("Escape");
  check("Esc keeps it", c.called("model.delete").length === 0 && await dated.locator("[data-model-keep]").count() === 0 && await dated.evaluate(() => document.activeElement.matches("[data-model-delete]")));
  await bin.click();
  await dated.locator("[data-model-delete-yes]").click();
  check("Delete deletes it", c.called("model.delete").length === 1 && await dated.locator("[data-model-keep]").count() === 0);
  check("dates and languages: no error in the page", c.problems.length === 0, c.problems.join(" | "));
  await c.kill();

  const lost = "The settings file was damaged, so all settings are new.";
  const b = await app("lost", "linux", { ...linux, dataNotice: lost, ui: { preset: "glass-pill", theme: "light", accent: "cobalt", customAccentHsl: { h: 137, s: 78, l: 52 }, hudShowLivePreview: true } });
  const other = await b.open();
  check("lost settings are told", await has(other, lost));
  await other.locator("[data-action=data-notice-read]").click();
  await other.waitForTimeout(100);
  check("until somebody has read it", !(await has(other, lost)) && b.called("data.noticeRead").length === 1);

  await go(other, "style");
  check("the hue stands at the colour of the dot", await other.locator("#custom-hue-slider").inputValue() === "216", await other.locator("#custom-hue-slider").inputValue());
  await other.tell("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 10000 });
  await other.tell("dictation.partial", { sessionId: "s1", openText: "We mended the nets", tailText: "today", eouProb: 0.2 });
  const during = await text(other);
  await other.tell("dictation.final", { sessionId: "s1", transcriptId: "tr-9", rawText: "we mended the nets today", cleanedText: "We mended the nets today.", lang: "en", rtl: false, wordCount: 5, injected: true, durationMs: 10000, words: [] });
  await other.waitForTimeout(150);
  const after = await other.locator("#appearance-live-hud").innerText();
  check("the preview is the sample again once a dictation has ended", /We mended/.test(during) && /This is how your words/.test(after) && !/We mended|0:10/.test(after), `${during} || ${after}`);
  // The sample moves, and then stands still until somebody points at it. How many pictures come in half a second is up to the computer: 7 when it was busy
  const drawn = (ms) => other.evaluate((wait) => new Promise((done) => {
    let n = 0;
    const real = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (...a) { n += 1; return real.apply(this, a); };
    setTimeout(() => { CanvasRenderingContext2D.prototype.clearRect = real; done(n); }, wait);
  }), ms);
  const moving = () => other.evaluate(() => document.getAnimations().filter((a) => a.playState === "running" && a.effect.getTiming().iterations === Infinity).map((a) => `${a.animationName} ${a.effect.target.className}${a.effect.pseudoElement || ""}`));
  await other.mouse.move(5, 5);
  await go(other, "dictate");
  await go(other, "style");
  const first = await drawn(500);
  await other.waitForTimeout(4200);
  const then = await drawn(500);
  check("the sample on the Style page moves at first and then rests", first > 3 && then === 0 && (await moving()).length === 0, `${first} then ${then} pictures, ${await moving()} animations`);
  await other.locator("#appearance-live-hud").hover();
  const again = await drawn(500);
  check("and moves again under the pointer", again > 3 && (await moving()).length > 0, `${again}`);
  await go(other, "settings/shortcuts");
  check("the page says where the desktop keeps the key", await has(other, "Custom Shortcuts"));
  await go(other, "settings/vocabulary");
  check("the system does not correct a word that is taught letter by letter", await other.locator("#dict-term-form input").evaluateAll((all) => all.length === 2 && all.every((i) => i.getAttribute("autocorrect") === "off" && !i.spellcheck)));
  await b.kill();
}

/* Settings > Shortcuts > record: which keys are taken, and from whom the page hears them */
async function recording() {
  for (const [name, os, more] of [["windows", "windows", { platform: "windows", keyMode: "raw" }], ["macos", "macos", { platform: "macos", keyMode: "raw" }], ["x11", "linux", { platform: "linux_x11", keyMode: "raw" }]]) {
    const a = await app(`record ${name}`, os, more);
    const page = await a.open();
    await go(page, "settings/shortcuts");
    await page.locator('[data-select-action="ui.cycle_preset"]').click();
    const capture = page.locator('[data-role="capture-btn"]');
    const says = () => page.locator(".conflict-box").innerText();
    // On X11 the app hears the keys too, and it does not name a letter that somebody writes
    const app_ = (type, keyCode) => (name === "x11" ? page.tell("shortcut.key_event", { type, keyCode, activeKeys: [], elapsedMs: 0 }) : null);
    const saves = () => a.called("shortcut.save").map((c) => c.params.keys.join("+"));
    const press = async (...codes) => {
      for (const c of codes) { await app_("down", codes.length > 1 && !/^Shift/.test(codes[0]) || !/^(Key|Digit|Space)/.test(c) ? c : "Key0"); await page.keyboard.down(c); }
      await page.waitForTimeout(90);
      for (const c of codes.reverse()) { await page.keyboard.up(c); await app_("up", c); }
    };
    for (const keys of [["KeyA"], ["Digit4"], ["Space"], ["Comma"], ["ShiftLeft", "KeyD"]]) {
      if (await capture.getAttribute("aria-pressed") !== "true") await capture.click();
      await press(...keys);
      await page.waitForTimeout(420); // longer than a modifier alone needs to be taken
      const told = await says();
      check(`${name}: ${keys.join("+")} is refused, with the reason`, /Not saved/.test(told) && /You need it for your text/.test(told) && !saves().length, `${told} ${saves()}`);
    }
    check(`${name}: and the field still waits for a key`, await capture.getAttribute("aria-pressed") === "true");
    await press("ControlRight");
    await page.waitForTimeout(420);
    check(`${name}: the key of another action is refused, and the action is named`, /Not saved/.test(await says()) && /Dictate/.test(await says()) && !saves().length, `${await says()} ${saves()}`);
    if (await capture.getAttribute("aria-pressed") !== "true") await capture.click();
    await press("F8");
    await page.waitForTimeout(100);
    check(`${name}: a function key is saved, once`, saves().join() === "F8" && /Clean/.test(await says()), `${saves()} ${await says()}`);
    // Modifiers alone: taken when all are up
    const shown = async () => (await capture.locator("kbd").allInnerTexts()).join("+");
    for (const [action, mode, label] of [["ui.cycle_preset", "chord", ""], ["dictate.primary", "hybrid", "Tap or Hold"]]) {
      const keys = action === "dictate.primary" ? ["AltLeft", "ControlLeft"] : ["ControlLeft", "MetaLeft"];
      await page.locator(`[data-select-action="${action}"]`).click();
      await capture.click();
      for (const c of keys) { await app_("down", c); await page.keyboard.down(c); }
      await page.waitForTimeout(500);
      check(`${name}: two modifiers are not taken while they are held`, !saves().includes(keys.join("+")));
      for (const c of keys) { await app_("up", c); await page.keyboard.up(c); }
      const saved = () => a.called("shortcut.save").at(-1).params;
      for (let i = 0; i < 60 && !(saved().actionId === action && await capture.getAttribute("aria-pressed") === "false"); i++) await page.waitForTimeout(50);
      const last = saved();
      check(`${name}: ${keys.join("+")} is saved for ${action} when both are up, and named right`, last.actionId === action && last.keys.join("+") === keys.join("+") && last.mode === mode
        && await capture.getAttribute("aria-pressed") === "false" && (await page.locator('[data-role="mode-select"] option:checked').allInnerTexts()).join() === label, JSON.stringify(last));
    }
    // What was refused does not stay in the field
    await page.locator('[data-select-action="ui.cycle_preset"]').click();
    const had = await shown();
    if (name !== "macos") {
      await capture.click();
      await press("AltLeft", "F4");
      await page.waitForTimeout(100);
      check(`${name}: a refused key is named, and the field shows the key that the action has`, /Not saved: Left Alt \+ F4/.test(await says()) && await shown() === had, `${await says()} ${await shown()} ${had}`);
    }
    // Cancel and Commit & Return: only what writes nothing
    await page.locator('[data-select-action="dictate.cancel"]').click();
    for (const keys of [["ControlLeft", "KeyX"], ["ShiftLeft"]]) {
      if (await capture.getAttribute("aria-pressed") !== "true") await capture.click();
      await press(...keys);
      await page.waitForTimeout(420);
      check(`${name}: ${keys.join("+")} is refused for Cancel`, /Not saved/.test(await says()) && /function key/.test(await says()) && await shown() === "Esc", `${await says()} ${await shown()}`);
    }
    if (name === "x11") {
      // A quick press: all keys are up again before the page has asked itself what the app heard
      if (await capture.getAttribute("aria-pressed") !== "true") await capture.click();
      await app_("down", "ControlLeft"); await app_("down", "KeyX"); await page.keyboard.press("x"); await app_("up", "KeyX"); await app_("up", "ControlLeft");
      await page.waitForTimeout(150);
      check("x11: a quick Ctrl+X is named in full", /Ctrl \+ X/.test(await says()), await says());
    }
    if (await capture.getAttribute("aria-pressed") !== "true") await capture.click();
    await press("F9");
    await page.waitForTimeout(100);
    check(`${name}: F9 is saved for Cancel, and Esc can be had back`, a.called("shortcut.save").at(-1).params.keys.join() === "F9" && (await page.locator('[data-role="quick-pick"]').first().innerText()) === "Esc", await says());
    await page.locator('[data-role="quick-pick"]').first().click();
    await page.waitForTimeout(60);
    check(`${name}: one click brings Esc back`, a.called("shortcut.save").at(-1).params.keys.join() === "Escape");
    a.state.refuseSave = true;
    await capture.click();
    await press("F7");
    await page.waitForTimeout(150);
    check(`${name}: when the app refuses a key, the field shows the old one`, await shown() === "Esc", await shown());
    a.state.refuseSave = false;
    await page.locator('[data-select-action="ui.cycle_preset"]').click();
    a.calls.length = 0;
    for (const actionId of ["dictate.primary", "ui.cycle_preset"]) await page.evaluate(async ([id, keys]) => { const { mutate } = await import("./js/ipc.js"); await mutate("shortcut.save", { actionId: id, keys, mode: "hybrid" }); }, [actionId, actionId === "dictate.primary" ? ["ControlRight"] : ["F8"]]);

    if (name === "x11") {
      await capture.click();
      // Super never reaches the page; the letter does, and late
      await app_("down", "MetaLeft"); await page.keyboard.down("ShiftLeft"); await app_("down", "ShiftLeft");
      await page.keyboard.down("KeyP"); await app_("down", "KeyP");
      await page.waitForTimeout(120);
      check("x11: Super is in the chord, though the page never hears it", saves().at(-1).split("+").sort().join("+") === "KeyP+MetaLeft+ShiftLeft" && saves().length === 3, saves().join());
      await page.keyboard.up("KeyP"); await page.keyboard.up("ShiftLeft");
      for (const c of ["KeyP", "ShiftLeft", "MetaLeft"]) await app_("up", c);
      // The desktop takes the keyboard for as long as Super is down
      const on = async () => await capture.getAttribute("aria-pressed") === "true";
      const blur = () => page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await capture.click();
      await app_("down", "MetaLeft"); await blur();
      await page.waitForTimeout(2300);
      check("x11: Super may be held for long before the rest", await on());
      await app_("down", "ShiftLeft"); await app_("down", "KeyO");
      await page.waitForTimeout(120);
      check("x11: and the chord is saved then", saves().at(-1).split("+").sort().join("+") === "KeyO+MetaLeft+ShiftLeft" && saves().length === 4, saves().join());
      for (const c of ["KeyO", "ShiftLeft", "MetaLeft"]) await app_("up", c);
      await capture.click();
      await app_("down", "AltLeft"); await app_("down", "MetaLeft"); await blur();
      await page.waitForTimeout(1200);
      await app_("up", "MetaLeft"); await app_("up", "AltLeft");
      await page.waitForTimeout(1200);
      check("x11: who lets go and stays in another app ends the recording", !(await on()) && saves().length === 4, saves().join());
    }
    // The page is drawn again when a toast goes away: a recording goes on, and so does what was said about a key
    const again = () => page.evaluate(async () => { const { store } = await import("./js/store.js"); store.pushToast("something else"); });
    await capture.click();
    await again();
    check(`${name}: a toast does not end the recording`, await capture.getAttribute("aria-pressed") === "true");
    await press("ControlRight");
    await page.waitForTimeout(420);
    await again();
    check(`${name}: nor does it take the reason away`, /Not saved/.test(await says()), await says());
    const quick = await page.locator('[data-role="quick-pick"]').allInnerTexts();
    check(`${name}: no quick pick is the key of another action`, quick.every((q) => !/Right Ctrl/.test(q)), quick.join());
    check(`${name}: no page error`, a.problems.length === 0, a.problems.join(" | "));
    await a.kill();
  }
  const t = await app("taken", "linux", { platform: "linux_x11", keyMode: "raw", shortcutsTaken: ["dictate.toggle"] });
  const page = await t.open();
  await go(page, "settings/shortcuts");
  const before = await page.locator(".conflict-box").innerText();
  await page.locator('[data-select-action="dictate.toggle"]').click();
  check("x11: a chord that another program holds is told, at that action only", /Another program has this key too/.test(await page.locator(".conflict-box").innerText()) && !/Another program/.test(before), before);
  await t.kill();
}

/* From 1.0.1, where no key worked: told once, and nothing is set up without a click */
async function news() {
  const ask = { ...none, accessibility: "not_determined" };
  for (const [name, os, more, says, buttons] of [
    ["gnome", "linux", { platform: "linux_wayland", keyMode: "desktop_setup", permissions: ask }, "a key to dictate with", ["Set Up the Key", "Allow Auto-Paste"]],
    ["the key is there", "linux", { platform: "linux_wayland", keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space", permissions: ask }, "hold Ctrl+Alt+Space and speak", ["Allow Auto-Paste"]],
    ["x11", "linux", { platform: "linux_x11", keyMode: "raw" }, "hold Right Ctrl and speak", []],
    ["windows", "windows", { platform: "windows", keyMode: "raw" }, "hold Right Ctrl and speak", []],
  ]) {
    const a = await app(`news ${name}`, os, { ...more, keyNews: true });
    const page = await a.open();
    const bar = page.locator("[data-key-news]");
    const got = (await bar.locator("button").allInnerTexts()).filter(Boolean);
    check(`news, ${name}: the window says it, with its buttons`, (await bar.innerText()).includes(says) && got.join() === buttons.join(), `${await bar.innerText()} ${got}`);
    check(`news, ${name}: nothing is set up by itself`, !a.called("shortcut.setupKey").length && !a.called("permissions.request").length);
    for (const b of buttons) await bar.getByRole("button", { name: b }).click();
    await page.waitForTimeout(80);
    check(`news, ${name}: each button asks for its thing`, a.called("shortcut.setupKey").length === Number(buttons.includes("Set Up the Key")) && a.called("permissions.request").length === Number(buttons.includes("Allow Auto-Paste")));
    await bar.locator('[data-action="key-news-read"]').click();
    await page.waitForTimeout(80);
    check(`news, ${name}: once read it is gone`, await bar.count() === 0 && a.called("shortcut.newsRead").length === 1 && a.problems.length === 0, a.problems.join());
    await a.kill();
  }
  for (const [name, os, more] of [
    ["a new person, in the guide", "linux", { platform: "linux_wayland", keyMode: "desktop_setup", keyNews: true, onboardingCompleted: false }],
    ["somebody who knows", "linux", { platform: "linux_wayland", keyMode: "desktop_setup" }],
    ["a desktop without keys", "linux", { platform: "linux_wayland", keyMode: "none", keyNews: true }],
  ]) {
    const a = await app(`no news ${name}`, os, more);
    const page = await a.open();
    check(`no news for ${name}`, await page.locator("[data-key-news]").count() === 0);
    await a.kill();
  }
}

/* Settings > Shortcuts > Test: the key must not start a dictation meanwhile */
async function keyTest() {
  const a = await app("key test", "windows", { platform: "windows", keyMode: "raw" });
  const page = await a.open();
  await go(page, "settings/shortcuts");
  const button = page.locator('[data-role="test-toggle"]');
  const capture = page.locator('[data-role="capture-btn"]');
  await capture.click();
  check("nothing about Fn where there is none", !(await capture.innerText()).includes("Fn"));
  await page.keyboard.press("Escape");
  a.calls.length = 0;
  const mac = await app("fn", "macos", { platform: "macos", keyMode: "raw" });
  const macPage = await mac.open();
  await go(macPage, "settings/shortcuts");
  await macPage.locator('[data-role="capture-btn"]').click();
  check("on the Mac the field says that Fn cannot be recorded", (await macPage.locator('[data-role="capture-btn"]').innerText()).includes("Fn cannot be recorded."));
  await mac.kill();

  await button.click();
  check("the app is told to leave the key alone", a.called("shortcut.beginCapture").length === 1 && a.called("shortcut.endCapture").length === 0);
  await page.keyboard.down("ControlRight");
  await page.waitForTimeout(60);
  await page.keyboard.up("ControlRight");
  check("the key gives a result", /Matched/.test(await text(page)), await text(page));
  await button.click();
  check("and after the test the key works again", a.called("shortcut.endCapture").length === 1);
  await button.click();
  await page.locator('[data-nav="history"]').click();
  await page.waitForTimeout(60);
  check("also when the page is left during the test", a.called("shortcut.endCapture").length === 2);

  // Who goes to another app must find the key working there
  await go(page, "settings/shortcuts");
  const ended = () => a.called("shortcut.endCapture").length;
  const tell = (what) => page.evaluate((name) => window.dispatchEvent(new Event(name)), what);
  for (const [what, start] of [["test", button], ["recording", capture]]) {
    let before = ended();
    await start.click();
    await tell("blur");
    await page.waitForTimeout(300);
    await tell("focus");
    await page.waitForTimeout(1100);
    check(`a desktop that takes the keyboard for a moment does not end the ${what}`, ended() === before);
    await tell("blur");
    await page.waitForTimeout(1200);
    check(`another app in front ends the ${what}`, ended() === before + 1);
    await start.click();
    before = ended();
    await page.evaluate(() => { Object.defineProperty(document, "hidden", { value: true, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); delete document.hidden; });
    await page.waitForTimeout(60);
    check(`a closed window ends the ${what}`, ended() === before + 1);
    await tell("blur");
    await page.waitForTimeout(1100);
    check(`and nothing ends twice`, ended() === before + 1);
  }
  await a.kill();
}

// Only some of it: node tests/ui/native.mjs layout
const wanted = (part) => !process.argv[2] || process.argv.slice(2).includes(part);
const byName = (name) => WHO.find((w) => w[0] === name);
const permission = ["windows with a question", "windows", { platform: "windows", keyMode: "raw", permissions: { ...none, microphone: "denied" } }];
const hold = byName("linux hold");
/** Without a key Dictate says so and leads to one; the key for Switch Profile says which profile is on. */
async function way() {
  const a = await app("no key", "linux", { platform: "linux_wayland", keyMode: "desktop_setup" });
  const page = await a.open();
  const notice = page.locator("[data-no-key-notice]");
  check("no key: Dictate says that there is none and offers it", /No key yet/.test(await notice.innerText()) && await notice.locator('[data-action="setup-key"]').count() === 1, await text(page));
  await notice.locator('[data-action="setup-key"]').click();
  check("no key: the button asks the desktop for it", a.called("shortcut.setupKey").length + a.called("shortcut.setup_key").length + a.called("shortcut.requestKey").length === 1, JSON.stringify(a.calls.slice(-2)));
  await page.tell("shortcut.key_mode_changed", { keyMode: "desktop_hold", keyLabel: "Ctrl+Alt+Space", globalShortcuts: true });
  await page.waitForTimeout(60);
  check("no key: the notice goes when there is one", await notice.count() === 0);

  const select = page.locator("#capture-profile-select");
  check("profile: the one that the app in front chose is called automatic", /^Automatic · /.test(await select.locator("option:checked").innerText()), await select.locator("option:checked").innerText());
  await page.tell("context.active_app_changed", { appId: "x", appName: "X", matchedProfileId: "chat", effectiveProfileId: "chat", pinnedProfileId: "chat" });
  await page.waitForTimeout(60);
  check("profile: one chosen by hand stays chosen, also when the app in front would choose the same", await select.inputValue() === "chat");
  await select.selectOption("");
  check("profile: Automatic can be had back", a.called("profile.pin").at(-1).params.profileId === "" && await select.inputValue() === "");

  for (const preset of ["glass-pill", "caption-bar", "notch-island", "kinetic-orb", "studio-dock"]) {
    a.state.ui.preset = preset;
    const hud = await a.open("/hud.html", { width: 520, height: 320 });
    await hud.tell("dictation.final", { sessionId: "s", transcript: spoken });
    await hud.tell("dictation.state", { phase: "committed", sessionId: null, elapsedMs: 0 });
    await hud.tell("context.active_app_changed", { appId: "x", appName: "X", matchedProfileId: "code", effectiveProfileId: "chat", pinnedProfileId: "chat" });
    await hud.tell("profile.switched", { profileId: "chat", automatic: false });
    await hud.waitForTimeout(100);
    const said = await hud.locator("[data-profile-notice]").innerText();
    const box = await hud.locator("[data-profile-notice]").boundingBox();
    check(`profile: the ${preset} display says which one is on, and not the text before`, said.trim() === "Profile: Chat" && box.width > 60 && !/harbor|Pasted|Copied/.test(await text(hud)), await text(hud));
    if (process.env.SHOTS) await hud.screenshot({ path: `${process.env.SHOTS}/profile-${preset}.png` });
    await hud.tell("profile.switched", { profileId: "code", automatic: true });
    await hud.waitForTimeout(60);
    check(`profile: the ${preset} display names the automatic one`, (await hud.locator("[data-profile-notice]").innerText()).trim() === "Profile: Automatic · Code");
    await hud.close();
  }
  check("no key and profile: no error in the page", a.problems.length === 0, a.problems.join(" | "));
  a.kill();
}

/** Small words, lists that obey the keyboard, and Ctrl+A. */
async function small() {
  const a = await app("small", "linux", { platform: "linux_x11", keyMode: "raw", rewriteConfig: { enabled: true, endpoint: "http://127.0.0.1:11434/v1", model: "m" } });
  const page = await a.open();
  const shot = (name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });

  await page.locator('[data-lang-toggle="capture"]').click();
  const at = () => page.evaluate(() => document.activeElement.dataset.langPick || document.activeElement.dataset.langSearch);
  await page.keyboard.press("ArrowDown");
  const first = await at();
  await page.keyboard.press("ArrowDown");
  const second = await at();
  const below = await page.evaluate(() => { const r = (e) => e.getBoundingClientRect(); const a = r(document.activeElement); const first = r(document.querySelector("[data-lang-pick=auto]")); return a.top > first.top && a.left === first.left; });
  check("arrow keys walk through the list of languages", first === "auto" && second && below, `${first} ${second} ${below}`);
  await shot("langs-at");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  check("and back into the search", await at() === "capture", await at());
  const marked = await page.evaluate(async () => {
    const { store } = await import("./js/store.js");
    const s = store.getState();
    const here = new Set(s.models.packs.filter((p) => p.status === "installed").map((p) => p.id));
    return [...document.querySelectorAll("[data-lang-pick]")].filter((b) => b.dataset.langPick !== "auto")
      .every((b) => here.has(s.languageOptions.find((o) => o.code === b.dataset.langPick).packId) !== /Not installed/.test(b.innerText)) && here.size > 0;
  });
  check("languages that are not installed say so", marked);
  await shot("langs");
  await page.keyboard.press("Escape");

  const marks = () => page.evaluate(() => getSelection().toString());
  await page.keyboard.press("ControlOrMeta+a");
  check("Ctrl+A outside a text does not mark the window", await marks() === "", await marks());
  await go(page, "history");
  await page.locator(".history-detail .transcript-surface").click();
  await page.keyboard.press("ControlOrMeta+a");
  check("in a text it marks that text", (await marks()).trim() === spoken.cleanedText, await marks());
  await page.locator("#history-search").fill("harbor");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  check("and in a field what is in the field", await page.locator("#history-search").inputValue() === "");

  await go(page, "style");
  await page.locator("#style-customize > summary").click();
  await page.locator('[data-action="toggle-custom-import"]').first().click();
  await page.locator("#custom-hud-import-text").fill("hello");
  await page.locator('[data-action="apply-custom-import"]').click();
  const toast = await page.locator(".toast").last().innerText();
  check("a wrong text in Import is answered in words", /Copy JSON/.test(toast) && !/Unexpected|parse|Invalid/i.test(toast), toast);
  await shot("import");

  await go(page, "settings/profiles");
  check("no program of another system among the apps", !/Xcode|iTerm|Apple Mail|FaceTime/.test(await text(page)), await text(page));
  a.state.rewriteAnswer = "No answer from the rewrite program. Check that it runs, and that the address and the port are right.";
  await page.locator('[data-action="test-rewrite"]').click();
  const answer = page.locator("[data-rewrite-error]");
  await answer.waitFor();
  check("the answer of the rewrite test is there in full", await answer.innerText() === a.state.rewriteAnswer && await answer.evaluate((e) => e.scrollWidth <= e.clientWidth), await answer.innerText());
  await shot("rewrite");

  for (const section of SECTIONS) {
    await go(page, section);
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
    await page.waitForTimeout(60);
    const hints = await page.evaluate(() => [...document.querySelectorAll("[title], [aria-label]")].map((e) => `${e.title} ${e.ariaLabel || ""}`).join(" "));
    const odd = `${await text(page)} ${hints}`.match(/\bPTT\b|\bHID\b|Arm test|\bEOU\b|\bMENA\b|\bBeam\b|TinyLID|TinyPAR|\bVAD\b|× RT|Language-ID/gi);
    check(`${section}: no word that only its makers know`, !odd, String(odd));
    if (section === "guide" || section === "languages") await shot(`small-${section}`);
  }
  await page.evaluate(async () => { const { store } = await import("./js/store.js"); store.update((s) => { s.showOnboarding = true; }); });
  while (await page.locator("[data-onboard-prev]:not([disabled])").count()) await page.locator("[data-onboard-prev]").click();
  check("the guide says that there are more languages", /many more under Languages/.test(await text(page)), await text(page));
  await shot("small-guide1");

  // The display has no keyboard here: the app hears Esc for it
  const hud = await a.open("/hud.html", { width: 560, height: 420 });
  await hud.tell("dictation.state", { phase: "listening_speech", sessionId: "s1", elapsedMs: 900 });
  await hud.locator('[data-lang-toggle="hud"]').click();
  await hud.waitForTimeout(60);
  check("the display tells the app that its list is open", a.called("ui.hudMenu").at(-1)?.params.open === true);
  if (process.env.SHOTS) await hud.screenshot({ path: `${process.env.SHOTS}/hud-langs.png` });
  await hud.tell("ui.hud_menu", { open: false });
  await hud.waitForTimeout(60);
  check("and closes it when the app says so", await hud.locator(".hud-lang-popover").count() === 0 && a.called("ui.hudMenu").at(-1).params.open === false);
  check("small things: no error in the page", a.problems.length === 0, a.problems.join(" | "));
  await a.kill();
}

/** What the floating display asks of its window, says and closes by itself. */
async function display() {
  const said = (n) => ({ sessionId: "s1", openText: "harbor ".repeat(n).trim(), tailText: "was", interimText: "", stableText: "", words: [], lang: "en" });
  const speak = (phase = "listening_speech") => ["dictation.state", { phase, sessionId: "s1", elapsedMs: 900 }];
  const PRESETS = ["glass-pill", "kinetic-orb", "caption-bar", "studio-dock"];
  const show = (os, preset, more = {}) => app(`display ${os} ${preset}`, os, { platform: os === "linux" ? "linux_x11" : os, keyMode: "raw", hudVisible: true, ...more, ui: { preset, theme: "dark", uiDirection: "ltr", hudShowLivePreview: true, ...more.ui } });

  /* A window that changes its size while somebody speaks shows the display beside its place for a frame */
  await Promise.all(["macos", "linux", "windows"].flatMap((os) => PRESETS.map(async (preset) => {
    const bad = [];
    const d = await show(os, preset);
    const hud = await d.open("/hud.html", { width: 560, height: 140 });
    for (const theme of ["dark", "blood", "cyberpunk"]) {
      await hud.tell("ui.preferences_changed", { ui: { theme } });
      const asked = [];
      const look = async () => {
        // The display measures itself in the next frame
        const [w, h] = await hud.evaluate(async () => {
          for (let i = 0; i < 3; i += 1) await new Promise(requestAnimationFrame);
          const r = document.querySelector(".hud-root").getBoundingClientRect();
          return [r.width, r.height];
        });
        const last = d.called("ui.setHudGeometry").at(-1).params;
        asked.push({ size: `${last.width}x${last.height}`, w, h });
      };
      await hud.tell(...speak("arming"));
      await look();
      for (const n of [1, 5, 8, 10, 14, 30, 90]) { await hud.tell("dictation.partial", said(n)); await look(); }
      await hud.tell(...speak("processing"));
      await look();
      await hud.tell("dictation.state", { phase: "idle", sessionId: null, elapsedMs: 0 });
      const words = asked.slice(1), [w, h] = words[0].size.split("x").map(Number);
      const same = new Set((os === "macos" ? asked : words).map((a) => a.size)).size === 1;
      // Where clicks do not go through, the window is no larger than the display and its shadow
      const fits = words.every((a) => w >= a.w && h >= a.h && (os === "macos" || preset === "caption-bar" || w - a.w <= 32));
      if (!same || !fits) bad.push(`${theme}: ${JSON.stringify(asked)}`);
    }
    bad.push(...d.problems);
    await d.kill();
    check(`${os} ${preset}: the window keeps its size while the text grows`, bad.length === 0, bad.join(" | "));
  })));

  /* The glow follows the voice. What it follows is not taken over by the elements below: WebKit made and kept a style for
     each of them twenty times a second, 2 MB for every dictation */
  await Promise.all([...PRESETS.filter((p) => p !== "kinetic-orb"), "notch-island"].map(async (preset) => {
    const d = await show("linux", preset);
    const hud = await d.open("/hud.html", { width: 560, height: 180 });
    await hud.tell(...speak());
    await hud.tell("dictation.partial", said(5));
    const glow = async (level) => {
      await hud.tell("audio.spectrum", { bands: Array(16).fill(level), rms: level, vad: level, clip: false });
      await hud.waitForTimeout(700);
      return hud.evaluate(() => {
        const shape = document.querySelector(".hud-custom-target");
        const read = (el, name) => parseFloat(getComputedStyle(el).getPropertyValue(name)) || 0;
        const energy = (el) => read(el, "--hud-energy");
        return { shape: energy(shape), wide: new DOMMatrix(getComputedStyle(shape, "::after").transform).a, border: getComputedStyle(shape).boxShadow, below: [...shape.querySelectorAll("*")].filter((el) => energy(el) !== 0 || read(el, "--hud-kept") !== 0).length };
      });
    };
    const quiet = await glow(0), loud = await glow(255);
    check(`${preset}: the line below the display follows the voice, and nothing else has to`, quiet.shape < 0.1 && loud.shape > 0.9 && loud.wide > quiet.wide + 0.1 && loud.below === 0, JSON.stringify([quiet, loud]));
    // The two other places that use the voice: the border "Glow" of an own style, and the line of the Notch in Cyberpunk
    await hud.evaluate(() => { Object.assign(document.querySelector(".hud-root").dataset, { custom: "true", customBorder: "acoustic-glow" }); document.documentElement.dataset.theme = "cyberpunk"; });
    const calm = await glow(0), lively = await glow(255);
    check(`${preset}: the glowing border of an own style, and the line in Cyberpunk, follow the voice`, calm.border !== lively.border && lively.wide > calm.wide + 0.08, JSON.stringify([calm, lively]));
    await d.kill();
  }));

  /* "New line" said alone */
  await Promise.all([...PRESETS, "notch-island"].map(async (preset) => {
    const d = await show("linux", preset);
    const hud = await d.open("/hud.html", { width: 560, height: 180 });
    await hud.tell(...speak());
    const line = hud.locator(".hud-preview-line, .hud-caption-body, .hud-dock-transcript");
    const seen = [];
    for (const [now, words] of [["\n", "New line"], ["\n\n", "New paragraph"]]) {
      await hud.tell("dictation.partial", { ...said(0), tailText: "", stableText: now });
      seen.push((await line.innerText()).trim() === words);
      // The orb folds when a dictation ends
      await hud.tell("dictation.final", { sessionId: "s1", transcriptId: "", rawText: "New line.", cleanedText: now, lang: "en", rtl: false, injected: true });
      if (preset !== "kinetic-orb") seen.push((await line.innerText()).trim() === words);
      if (preset === "notch-island") seen.push((await hud.locator(".hud-notch-pasted-badge").innerText()).trim() === "Pasted");
      if (process.env.SHOTS) await hud.screenshot({ path: `${process.env.SHOTS}/new-line-${preset}.png` });
      await hud.tell(...speak());
    }
    await hud.tell("dictation.partial", { ...said(0), tailText: "", stableText: "\nHello" });
    check(`${preset}: a line break said alone is named, and only then`, seen.every(Boolean) && (await line.innerText()).trim() === "Hello", JSON.stringify(seen));
    await d.kill();
  }));

  /* An open menu: the end of the dictation closes it, and where the desktop has the key, a pointer that stays away */
  await Promise.all([["desktop_hold", true], ["desktop_toggle", true], ["raw", false]].map(async ([keyMode, closes]) => {
    const d = await show("linux", "glass-pill", { platform: keyMode === "raw" ? "linux_x11" : "linux_wayland", keyMode });
    const hud = await d.open("/hud.html", { width: 560, height: 420 });
    const menus = () => hud.locator(".hud-lang-popover, .hud-profile-popover").count();
    for (const toggle of ['[data-lang-toggle="hud"]', '[data-hud-action="toggle-profiles"]']) {
      await hud.tell(...speak());
      await hud.locator(toggle).click();
      const opened = await menus();
      await hud.tell(...speak("listening_silence"));
      const stays = await menus();
      await hud.tell(...speak("processing"));
      check(`${keyMode}: ${/lang/.test(toggle) ? "the languages" : "the profiles"} stay open in a pause and close with the dictation`, opened === 1 && stays === 1 && await menus() === 0 && d.called("ui.hudMenu").at(-1).params.open === false, `${opened} ${stays}`);
    }
    await hud.tell(...speak());
    await hud.locator('[data-lang-toggle="hud"]').click();
    const pointer = (type) => hud.evaluate((type) => { document.documentElement.dispatchEvent(new PointerEvent(type)); }, type);
    await pointer("pointerleave");
    await hud.waitForTimeout(1500);
    await pointer("pointerenter");
    await hud.waitForTimeout(2200);
    const back = await menus();
    await pointer("pointerleave");
    await hud.waitForTimeout(2300);
    const soon = await menus();
    await hud.waitForTimeout(1200);
    check(`${keyMode}: a menu ${closes ? "closes 3 seconds after the pointer has left, not when it comes back" : "stays open without the pointer, Esc closes it"}`, back === 1 && soon === 1 && await menus() === (closes ? 0 : 1), `${back} ${soon} ${await menus()}`);
    if (!closes) return d.kill();
    // XWayland never says that the pointer left. Moving and scrolling keep the menu, a pointer that does nothing does not
    await hud.locator('[data-lang-toggle="hud"]').click();
    await hud.waitForTimeout(3500);
    await hud.mouse.move(280, 200);
    await hud.waitForTimeout(3500);
    await hud.mouse.wheel(0, 40);
    await hud.waitForTimeout(3500);
    const used = await menus();
    await hud.waitForTimeout(3000);
    check(`${keyMode}: a menu closes when the pointer did nothing for 6 seconds`, used === 1 && await menus() === 0, `${used} ${await menus()}`);
    await d.kill();
  }));
}

/** One way to press for everything but Dictate, and no message over the guide. */
async function oneWay() {
  const a = await app("one way", "linux", { platform: "linux_x11", keyMode: "raw", shortcuts: keys(false).map((k) => ({ ...k, mode: "double_tap" })), models: { core: { sileroVad: "installed", tinyLid: "installed", tinyPar: "installed" }, packs: [{ id: "en-ru-uk", status: "downloading" }, { id: "fr-de", status: "downloading" }] } });
  const page = await a.open();
  await go(page, "settings/shortcuts");
  const offers = {};
  for (const { actionId } of a.state.shortcuts) {
    const row = page.locator(`[data-select-action="${actionId}"]`);
    await row.click();
    offers[actionId] = [await page.locator('[data-role="mode-select"] option').count(), await page.locator(".timing-bar-wrap").count(), /Double-Tap/.test(await row.innerText())];
  }
  const { "dictate.primary": dictate, ...others } = offers;
  check("only Dictate has more than one way to press", JSON.stringify(dictate) === "[5,1,true]" && Object.values(others).length === 4 && Object.values(others).every((o) => JSON.stringify(o) === "[0,0,false]"), JSON.stringify(offers));

  const installed = (packId) => page.tell("model.download_progress", { packId, status: "installed", downloadedBytes: 2, totalBytes: 2 });
  await go(page, "guide");
  await installed("en-ru-uk");
  await page.waitForTimeout(150);
  const over = await page.locator(".toast").count() > 0;
  await go(page, "dictate");
  await installed("fr-de");
  check("a language that is ready is news, but not over the guide", !over && await page.locator(".toast", { hasText: "is ready. It works without the internet" }).first().waitFor({ timeout: 6000 }).then(() => true, () => false), `${over} ${await text(page)}`);
  await a.kill();
}

const parts = {
  display: () => [display(), oneWay()],
  words: () => WHO.map(words),
  rest: () => [rest()],
  person: () => [person()],
  faults: () => [faults()],
  kept: () => [kept(), keyTest()],
  keys: () => [recording(), news()],
  way: () => [way()],
  small: () => [small()],
  layout: () => [
    layout(hold, ["light", "dark"]), layout(hold, ["oled", "blood"]), layout(hold, ["cyberpunk"]),
    layout(permission, ["light", "cyberpunk"]), layout(byName("linux setup"), ["dark"]), layout(byName("linux none"), ["blood"]),
  ],
  clicks: () => [
    clicks(byName("windows"), ["dictate", "files", "history", "style", "guide"]), clicks(byName("windows"), ["languages"]),
    clicks(byName("windows"), ["settings", "settings/shortcuts", "settings/profiles", "settings/vocabulary"]),
    clicks(hold, ["dictate", "settings", "settings/shortcuts", "guide"]), clicks(byName("linux setup"), ["settings/shortcuts", "guide"]),
  ],
};
await Promise.all(Object.entries(parts).flatMap(([part, run]) => (wanted(part) ? run() : [])));
await finish();
