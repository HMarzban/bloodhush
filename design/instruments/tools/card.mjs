/* Takes the still pictures of the website: press.png (tools/preview.html), the one card for the site, for GitHub and for every shared
   link, also the still of "at work" for readers without scripts. block.png and the home screen icon come from tools/card.html.
   PLAYWRIGHT=<path to playwright-core> node tools/card.mjs */
import { createRequire } from "node:module"; import { statSync } from "node:fs"; import { dirname, resolve } from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const HERE = dirname(fileURLToPath(import.meta.url)), SITE = resolve(HERE, "../../../website"), b = await chromium.launch();
const take = async (out, width, height, page, clear = false) => {
  const t = await b.newPage({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: "reduce" }); t.on("pageerror", (e) => { console.log("error:", e.message); process.exitCode = 1; });
  await t.goto(pathToFileURL(HERE).href + "/" + page); if (page === "preview.html") await t.waitForSelector("[data-ready]"); await t.waitForTimeout(300); await t.screenshot({ path: resolve(SITE, out), omitBackground: clear });
  const kb = Math.round(statSync(resolve(SITE, out)).size / 1000); if (kb > 300) process.exitCode = 1; console.log(out, `${width}x${height}`, kb + " KB"); await t.close();
};
await Promise.all([take("press.png", 1280, 640, "preview.html"), take("block.png", 640, 600, "card.html#block", true), take("apple-touch-icon.png", 180, 180, "card.html#touch")]); await b.close();
