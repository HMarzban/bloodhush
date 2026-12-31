/* A clip goes into Chromium's microphone, the right words must come out, and the microphone must be free after.
   PLAYWRIGHT=<path to playwright-core> [CLIP=<16 kHz mono 16-bit wav>] [BROWSER=firefox|webkit] node check.mjs
   Needs build.sh and fetch.sh done, cargo, and (without CLIP) macOS for its voice. The other browsers have no made-up
   microphone that takes a file, so there the clip is played into a stream. */
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, "../../.."), SITE = join(ROOT, "website/ear"), tmp = mkdtempSync(join(tmpdir(), "ear-"));
const which = process.env.BROWSER || "chromium", { [which]: kind } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "playwright-core");
let bad = 0, n = 0; const ok = (name, yes, saw) => { n++; if (!yes) { bad++; console.log("FAILED", name, saw === undefined ? "" : JSON.stringify(saw)); } };
const plain = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, "").split(/\s+/).filter(Boolean);
const wrong = (a, b) => { let row = b.map((_, j) => j + 1); a.forEach((x, i) => { let diag = i, left = i + 1; row = row.map((up, j) => { const v = Math.min(up + 1, left + 1, diag + (x !== b[j])); diag = up; left = v; return v; }); }); return row.at(-1); };

let clip = process.env.CLIP; const SAID = "The harbour was quiet in the morning. We mended the nets, drank our coffee, and talked about the weather. Then the boats came back.";
if (!clip) { clip = join(tmp, "clip.wav"); execFileSync("say", ["-v", "Samantha", "-o", join(tmp, "clip.aiff"), SAID]); execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", join(tmp, "clip.aiff"), clip]); }
const wav = readFileSync(clip), at = wav.indexOf("data") + 8, seconds = (wav.length - at) / 32000;
for (const f of ["en-ru-uk.tzf", "silero_vad.onnx"]) writeFileSync(join(tmp, f), gunzipSync(readFileSync(join(SITE, f + ".gz"))));
const [live, whole] = execFileSync("cargo", ["run", "-q", "--release", "--example", "native", "--", join(tmp, "en-ru-uk.tzf"), join(tmp, "silero_vad.onnx"), clip, "en"], { cwd: HERE }).toString().trim().split("\n");

const kit = readFileSync(join(HERE, "../kit/ear.js"), "utf8"), catalog = readFileSync(join(ROOT, "packages/core_models/src/catalog.blood"), "utf8");
for (const [, file, size, sha] of kit.matchAll(/file: "([^"]+)".*?bytes: (\d+), sha: "(\w+)"/g)) { const e = catalog.slice(catalog.indexOf(`"${file}"`)).slice(0, 700); ok(`${file} is the one in the app's catalog`, e.includes(sha) && e.replaceAll("_", "").includes(size + "u64")); }

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".gz": "application/gzip", ".wav": "audio/wav" }; let asked = [], spoil = false;
const server = createServer((q, r) => { // no special headers, like GitHub Pages
  const path = decodeURIComponent(q.url.split("?")[0]); asked.push(path);
  try { const body = readFileSync(path === "/clip.wav" ? clip : join(ROOT, path)); if (spoil && path.endsWith("vad.onnx.gz")) body[999] ^= 1; r.writeHead(200, { "content-type": TYPES[extname(path)] || "text/plain" }); r.end(body); } catch { r.writeHead(404); r.end(); }
}).listen(0, "127.0.0.1"); await new Promise((f) => server.once("listening", f));
const URL_ = `http://127.0.0.1:${server.address().port}/design/instruments/ear.html`;
// a real profile: private windows of webkit forget the cache when the worker ends
const profile = (name) => kind.launchPersistentContext(join(tmp, name), which === "chromium" ? { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${clip}%noloop`] } : {});
const ctx = await profile("one"); let other;
try {
  const tab = await ctx.newPage(); tab.on("pageerror", (e) => ok("no errors", false, e.message));
  await tab.goto(URL_); ok("able", await tab.evaluate(() => Ear.able()));
  await tab.evaluate((fake) => { // what the page does with the microphone is written down
    window.MIC = []; const real = MediaDevices.prototype.getUserMedia.bind(navigator.mediaDevices);
    const get = fake ? async () => { const a = new AudioContext(), s = a.createBufferSource(), out = a.createMediaStreamDestination(); s.buffer = await a.decodeAudioData(await (await fetch("/clip.wav")).arrayBuffer()); s.connect(out); setTimeout(() => s.start(), 100); return out.stream; } : real;
    MediaDevices.prototype.getUserMedia = async (c) => { const s = await get(c); MIC.push(...s.getTracks()); return s; };
  }, which !== "chromium");
  const loaded = () => tab.evaluate(async () => { let last, calls = 0; const t = performance.now(); window.EAR = await Ear.load({ base: "../../website/ear/", onprogress: (p) => { last = p; calls++; } }); return { ms: Math.round(performance.now() - t), last, calls }; });
  const cold = await loaded(); ok("progress ends at the whole", cold.last.done === cold.last.total && cold.calls > 1, cold);
  await tab.evaluate(() => EAR.free()); asked = []; const warm = await loaded(); ok("the second load takes the models from the cache", !asked.some((p) => p.endsWith(".gz")), asked);

  // the same samples as the native engine gets, twice: cold code first, then warm
  const fed = () => tab.evaluate(async () => { const b = await (await fetch("/clip.wav")).arrayBuffer(), v = new Uint8Array(b); let at = 12; while (String.fromCharCode(...v.subarray(at, at + 4)) !== "data") at++; const pcm = Float32Array.from(new Int16Array(b.slice(at + 8, b.byteLength - (b.byteLength - at) % 2)), (x) => x / 32768); for (let i = 0; i < pcm.length; i += 1600) await EAR.feed(pcm.slice(i, i + 1600)); const t = performance.now(), text = await EAR.stop(); return { text, ms: Math.round(performance.now() - t), stats: EAR.stats }; });
  const first = await fed(), again = await fed(); ok("the text is what the native engine writes", again.text === live || again.text === whole, { page: again.text, live, whole });

  const got = await tab.evaluate(async (ms) => {
    const seen = []; let gap = 0, last = performance.now(), run = true; requestAnimationFrame(function f(t) { gap = Math.max(gap, t - last); last = t; if (run) requestAnimationFrame(f); }); const t0 = performance.now();
    const began = await EAR.start((e) => { if (e.final.length + e.guess.length) seen.push([Math.round(performance.now() - t0), e.final.length, e.guess.length]); }), opened = Math.round(performance.now() - t0), lit = MIC.at(-1).readyState; last = performance.now(); gap = 0;
    await new Promise((f) => setTimeout(f, ms)); const t = performance.now(), end = EAR.stop(), after = MIC.at(-1).readyState, text = await end; run = false;
    return { began, opened, lit, after, text, ms: Math.round(performance.now() - t), gap: Math.round(gap), seen, stats: EAR.stats };
  }, seconds * 1000 + 400);
  const off = wrong(plain(whole), plain(got.text)); ok("clip in, right text out, through the microphone", off <= Math.floor(plain(whole).length / 25), { off, heard: got.text, native: whole }); if (!process.env.CLIP) ok("and it is what was said", wrong(plain(SAID), plain(got.text)) <= 1, got.text);
  ok("the microphone was on, and is free the moment stop is called", got.began && got.lit === "live" && got.after === "ended", got); ok("words come while speaking", got.seen.length > 5 && got.seen[0][0] < 3500, got.seen); ok("the page does not stutter", got.gap < 60, got.gap);

  const odd = await tab.evaluate(async () => {
    const o = {}; const early = EAR.start(); o.early = await EAR.stop(); o.began = await early; await new Promise((f) => setTimeout(f, 300)); o.freed = MIC.every((t) => t.readyState === "ended");
    await EAR.start(); o.twice = await EAR.start().then(() => "", (e) => e.message); await EAR.stop(); await EAR.start(); await EAR.stop(); o.idle = await EAR.stop();
    const G = MediaDevices.prototype.getUserMedia; MediaDevices.prototype.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; o.refused = await EAR.start().then(() => "", (e) => e.name); MediaDevices.prototype.getUserMedia = G;
    const A = AudioContext; window.AudioContext = function () { throw new Error("boom"); }; o.boom = await EAR.start().then(() => "", (e) => e.message); window.AudioContext = A;
    const told = []; await EAR.start((e) => told.push(e)); const mic = MIC.at(-1); mic.stop(); mic.dispatchEvent(new Event("ended")); o.lost = told.at(-1)?.lost; await EAR.stop();
    await EAR.start(); EAR.free(); o.all = MIC.every((t) => t.readyState === "ended"); o.dead = await EAR.start().then(() => "", (e) => e.message); o.lang = await Ear.load({ lang: "de" }).then(() => "", (e) => e.message); return o;
  });
  ok("stopped while it was still opening", odd.early === "" && odd.began === false && odd.freed, odd); ok("a microphone that goes away is told", odd.lost === true, odd); ok("one at a time", odd.twice.includes("already") && odd.idle === "", odd); ok("a refusal is told, and it can start again", odd.refused === "NotAllowedError" && odd.boom === "boom", odd); ok("free lets go of everything", odd.all && odd.dead.includes("freed"), odd); ok("a language that is not here is refused", odd.lang.includes("de"), odd);

  other = await profile("two"); const t2 = await other.newPage(); spoil = true; await t2.goto(URL_); const spoiled = await t2.evaluate(() => Ear.load({ base: "../../website/ear/" }).then(() => "", (e) => e.message)); spoil = false; ok("a changed model is refused", spoiled.includes("not the published file"), spoiled);

  const wasm = readFileSync(join(SITE, "ear.wasm")), share = (s) => +(s.busy / s.sound).toFixed(3);
  console.log(JSON.stringify({ browser: which, agent: await tab.evaluate(() => navigator.userAgent.split(" ").slice(-2).join(" ")), seconds: +seconds.toFixed(1), wasm: wasm.length, gzipped: gzipSync(wasm, { level: 9 }).length, loadMs: { cold: cold.ms, cached: warm.ms }, share: { first: share(first.stats), again: share(again.stats), microphone: share(got.stats) }, stopToTextMs: { first: first.ms, again: again.ms, microphone: got.ms }, openMs: got.opened, firstWordMs: got.seen[0]?.[0], longestFrameMs: got.gap, engineMiB: +(got.stats.memory / 2 ** 20).toFixed(1), text: got.text }, null, 1));
} finally { await Promise.all([ctx.close(), other?.close()]); server.close(); rmSync(tmp, { recursive: true }); }
console.log(bad ? `${bad} of ${n} failed` : `all ${n} fine`); process.exit(bad ? 1 : 0);
