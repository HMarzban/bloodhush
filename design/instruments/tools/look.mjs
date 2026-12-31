/* Takes a picture of a page and lists anything wrong with it.
   PLAYWRIGHT=<path to playwright-core> node tools/look.mjs page.html out.png [width] [dark|paper] [locale] ["js to run first"] [ms to wait] */
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const [page, out, width = "1280", theme = "dark", locale = "en-US", js = "", wait = "500"] = process.argv.slice(2);
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: +width, height: 900 }, deviceScaleFactor: 1, locale, hasTouch: +width < 700 });
const wrong = [];
tab.on("pageerror", (e) => wrong.push("error: " + e.message)); tab.on("console", (m) => { if (m.type() === "error") wrong.push("console: " + m.text()); });
await tab.goto(pathToFileURL(resolve(page)).href); await tab.evaluate(() => document.fonts.ready);
if (theme === "paper") await tab.evaluate(() => { document.documentElement.dataset.theme = "paper"; });
if (js) console.log(JSON.stringify(await tab.evaluate(js)) ?? "");
await tab.waitForTimeout(+wait);
const over = await tab.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (over > 0) wrong.push(`wider than the screen by ${over}`);
await tab.screenshot({ path: out, fullPage: true });
console.log(page, width, theme, locale, wrong.length ? wrong.join("; ") : "fine"); await browser.close();
