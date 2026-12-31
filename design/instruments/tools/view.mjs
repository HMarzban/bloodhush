/* A picture of the screen, not of the whole page: PLAYWRIGHT=… node tools/view.mjs page.html out.png width height theme locale "js" ms */
import { createRequire } from "node:module"; import { pathToFileURL } from "node:url"; import { resolve } from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const [page, out, w = "1280", h = "900", theme = "dark", locale = "en-US", js = "", wait = "600"] = process.argv.slice(2), b = await chromium.launch(), t = await b.newPage({ viewport: { width: +w, height: +h }, locale, hasTouch: +w < 700 });
t.on("pageerror", (e) => console.log("error:", e.message)); await t.goto(pathToFileURL(resolve(page)).href); await t.evaluate(() => document.fonts.ready); if (theme === "paper") await t.evaluate(() => { document.documentElement.dataset.theme = "paper"; });
await t.waitForTimeout(400); if (js) await t.evaluate(js); await t.waitForTimeout(+wait); await t.screenshot({ path: out }); console.log(out.split("/").pop(), "wider by", await t.evaluate(() => document.documentElement.scrollWidth - innerWidth)); await b.close();
