/* Takes the share picture from tools/card.html and counts its red square. Also the still block and the home screen icon.
   PLAYWRIGHT=<path to playwright-core> node tools/card.mjs
   tools/preview.html becomes website/press.png: the picture for GitHub, and the still of "at work" for readers without scripts. */
import { createRequire } from "node:module"; import { readFileSync, statSync } from "node:fs"; import { dirname, resolve } from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const HERE = dirname(fileURLToPath(import.meta.url)), SITE = resolve(HERE, "../../../website"), page = pathToFileURL(resolve(HERE, "card.html")).href, bytes = +readFileSync(resolve(HERE, "../landing.js"), "utf8").match(/APP = (\d+)/)[1];
const b = await chromium.launch(), take = async (out, width, height, hash = "") => {
  const t = await b.newPage({ viewport: { width, height }, deviceScaleFactor: 1, reducedMotion: "reduce" }); t.on("pageerror", (e) => { console.log("error:", e.message); process.exitCode = 1; });
  await t.goto(hash === "#press" ? page.replace("card.html", "preview.html") : page + hash); if (!hash || hash === "#press") await t.waitForSelector("[data-ready]"); await t.waitForTimeout(300); const shot = await t.screenshot({ path: out, omitBackground: hash === "#block" }), kb = statSync(out).size / 1000; let said = "";
  if (!hash) { // the claim, counted in the finished picture
    const [red, wide] = await t.evaluate(async (data) => { const i = new Image(); i.src = "data:image/png;base64," + data; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d"); g.drawImage(i, 0, 0); const r = document.getElementById("app").getBoundingClientRect(), d = g.getImageData(r.x - 9, r.y - 9, r.width + 18, r.height + 18).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] === 220 && d[k + 1] === 31 && d[k + 2] === 58) n++; return [n, document.documentElement.scrollWidth]; }, shot.toString("base64"));
    said = `${red} red pixels for ${Math.round(bytes / 1000)} KB`; if (Math.abs(red - bytes / 1000) > 30 || wide > width || kb > 300) { said += ", WRONG"; process.exitCode = 1; }
  }
  console.log(out, `${width}x${height}`, Math.round(kb) + " KB", said); await t.close();
};
await take(resolve(SITE, "og-card.png"), 1200, 630); await take(resolve(SITE, "block.png"), 640, 600, "#block"); await take(resolve(SITE, "apple-touch-icon.png"), 180, 180, "#touch"); await take(resolve(SITE, "press.png"), 1280, 640, "#press"); await b.close();
