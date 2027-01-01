/* A stand-in for the app, and the browser, for the checks beside this file. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
const UI = fileURLToPath(new URL("../../ui/", import.meta.url));
// As the app sends it with every page
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };

export let failed = 0;
export function check(what, ok, seen = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `  ${seen}`}`);
}

/** Serves ui/ like the app. `rpc(method, params)` answers; without it this is a plain file server. */
export async function serve(rpc, port = 0) {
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
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Content-Security-Policy": CSP }).end(body);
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

export const browser = await chromium.launch({ channel: process.env.CHANNEL || "chrome", headless: true });
export async function open(url) {
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check("no error in the page", false, e.message));
  await page.goto(url);
  return page;
}
export const text = (page) => page.locator("body").innerText();
export const has = (page, words) => page.getByText(words).first().waitFor({ timeout: 6000 }).then(() => true, () => false);

export const snapshot = (more = {}) => ({
  schemaVersion: "1.0.0", onboardingCompleted: true, keyMode: more.platform === "macos" ? "raw" : "none", history: [], dictionary: [], snippets: [],
  models: { core: { sileroVad: "installed", tinyLid: "installed", tinyPar: "installed" } }, ...more,
});

export async function finish() {
  await browser.close();
  console.log(failed ? `${failed} failed` : "all passed");
  process.exit(failed ? 1 : 0);
}
