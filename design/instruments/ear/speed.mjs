/* How the engine keeps up on slower machines, without owning one: the engine only knows time from the clock it is given, so
   a clock that runs k times faster, and costs counted k times, are a machine k times slower. Sound arrives in real time (simulated).
   node speed.mjs <ear.wasm> <model.tzf> <silero_vad.onnx> <16 kHz mono 16-bit wav> <seconds> [k ...] [low] */
import { readFileSync } from "node:fs";
const [wasm, tzf, vad, wav, secs, ...rest] = process.argv.slice(2), low = rest.includes("low") ? 1 : 0, ks = rest.filter((x) => x !== "low").map(Number);
let k = 1, base = 0;
const E = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(wasm)), { env: { now: () => (performance.now() - base) * k / 1000 } }).exports;
const put = (b) => { const p = E.tinylid_alloc(b.length); new Uint8Array(E.memory.buffer).set(b, p); return p; };
const str = (p) => { const m = new Uint8Array(E.memory.buffer); return new TextDecoder().decode(m.subarray(p, m.indexOf(0, p))); };
const a = readFileSync(tzf), v = readFileSync(vad), pa = put(a), pv = put(v), err = put(new Uint8Array(512)), lang = put(new TextEncoder().encode("en\0"));
const m = E.tinyasr_load(pa, a.length, pv, v.length, err, 512); if (!m) throw new Error(str(err)); E.tinylid_dealloc(pa, a.length); E.tinylid_dealloc(pv, v.length);
const w = readFileSync(wav), at = w.indexOf("data") + 8, pcm = Float32Array.from({ length: Math.min(secs * 16000, (w.length - at) >> 1) }, (_, i) => w.readInt16LE(at + i * 2) / 32768);
const STEP = 1600, buf = E.tinylid_alloc(STEP * 4);
const run = (n) => { const s = E.tinyasr_session_new(m, lang, E.ear_clock(), 0, low, err, 512); let free = 0, busy = 0, lag = 0; base = performance.now(); const words = [];
  const did = (f) => { const t = performance.now(), p = f(); const ms = (performance.now() - t) * k; busy += ms; for (const e of JSON.parse(str(p))) if (e.type === "commit") words.push(...e.words.map((x) => x.text)); return ms; };
  for (let i = 0; i < n; i += STEP) { const x = pcm.subarray(i, Math.min(i + STEP, n)), here = (i + x.length) / 16; new Float32Array(E.memory.buffer).set(x, buf / 4); free = Math.max(free, here) + did(() => E.tinyasr_session_push(s, buf, x.length)); lag = Math.max(lag, free - here); }
  const end = n / 16, pushes = busy; free = Math.max(free, end) + did(() => E.tinyasr_session_finish(s)); E.tinyasr_session_free(s);
  return { slower: k, low, busy: +(pushes / end).toFixed(2), worstLagMs: Math.round(lag), stopToTextMs: Math.round(free - end), words: words.length }; };
run(80000); // the compiler warms up
for (k of ks) console.log(JSON.stringify(run(pcm.length)));
