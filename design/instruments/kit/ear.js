/* The real TinyASR in the page: hears the microphone and writes words, with nothing sent anywhere.

     // signal: an AbortSignal that stops the loading
     if (Ear.able()) {
       const ear = await Ear.load({ base: "ear/", lang: "en", onprogress: ({ done, total }) => {} });   // Ear.bytes to fetch, once
       await ear.start(({ final, guess }) => {});   // call it from a click or a key. false if stop() came first. rejects if refused
       const text = await ear.stop();               // the microphone is free before this returns
       ear.free();
     }

   final: every word that is settled, from the start. guess: the words after them, still changing.
   { lost: true } comes with them if the microphone or the engine went away by itself: call stop() then.
   Everything heavy is in a worker, and the sound goes there straight from the audio thread. How it is made: ear/README.md */
{
  const PACKS = [{ file: "en-ru-uk.tzf.gz", langs: ["en", "ru", "uk"], bytes: 33400935, sha: "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53" }];
  const VAD = { file: "silero_vad.onnx.gz", bytes: 1936861, sha: "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13" };

  // runs in the worker
  const work = () => {
    let E, models, err, lang, buf, room = 0, run = null;
    const bytes = () => new Uint8Array(E.memory.buffer);
    const put = (b) => { const p = E.tinylid_alloc(b.length); if (!p) throw new Error("not enough memory"); bytes().set(b, p); return p; };
    const read = (p) => { const m = bytes(); return new TextDecoder().decode(m.subarray(p, m.indexOf(0, p))); };

    const fetched = async (url, { file, bytes: size, sha }, tell) => {
      const cache = await caches.open("bloodhush-ear").catch(() => null); // some private windows have none
      for (let turn = 0; turn < 2; turn++) {
        const kept = turn === 0 && cache && await cache.match(url), res = kept || await fetch(url, turn ? { cache: "reload" } : {});
        if (!res.ok) throw new Error(`${file}: the server says ${res.status}`);
        const all = new Uint8Array(size), from = res.body.getReader(); let n = 0;
        for (let r; !(r = await from.read()).done;) { if (n + r.value.length > size) { n = -1; from.cancel(); break; } all.set(r.value, n); n += r.value.length; tell(n); }
        if (n === size && [...new Uint8Array(await crypto.subtle.digest("SHA-256", all))].map((b) => b.toString(16).padStart(2, "0")).join("") === sha) {
          if (cache && !kept) await cache.put(url, new Response(all)).catch(() => {}); // no room: it is fetched again next time
          return all;
        }
        if (cache) await cache.delete(url);
      }
      throw new Error(`${file}: this is not the published file`);
    };

    // straight into the engine's memory: the unpacked model is never held twice
    const unpacked = async (gz) => {
      const size = new DataView(gz.buffer).getUint32(gz.length - 4, true), p = E.tinylid_alloc(size); if (!p) throw new Error("not enough memory");
      const from = new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip")).getReader(); let n = 0;
      for (let r; !(r = await from.read()).done; n += r.value.length) bytes().set(r.value, p + n);
      return [p, size];
    };

    const load = async ({ base, pack, vad, lang: want }) => {
      const env = { now: () => performance.now() / 1000 }, total = pack.bytes + vad.bytes, got = [0, 0];
      const tell = (i) => (n) => { got[i] = n; postMessage({ progress: { done: got[0] + got[1], total } }); };
      const engine = async () => { const res = await fetch(base + "ear.wasm"); if (!res.ok) throw new Error(`ear.wasm: the server says ${res.status}`); return WebAssembly.instantiate(await res.arrayBuffer(), { env }); };
      const [made, a, v] = await Promise.all([engine(), fetched(base + pack.file, pack, tell(0)), fetched(base + vad.file, vad, tell(1))]);
      E = made.instance.exports; err = put(new Uint8Array(512)); lang = put(new TextEncoder().encode(want + "\0"));
      const asr = await unpacked(a), ear = await unpacked(v);
      models = E.tinyasr_load(...asr, ...ear, err, 512); if (!models) throw new Error(read(err));
      E.tinylid_dealloc(...asr); E.tinylid_dealloc(...ear);
    };

    // any rate to 16 kHz: a windowed sinc, one row of weights for each place between two samples
    const sieve = (rate) => {
      if (rate === 16000) return (x) => x;
      let g = rate; for (let b = 16000; b;) [g, b] = [b, g % b];
      const up = 16000 / g, down = rate / g, cut = Math.min(1, 16000 / rate) * 0.91, half = Math.ceil(32 / cut), wide = half * 2;
      const rows = Array.from({ length: up }, (_, p) => {
        const row = Float32Array.from({ length: wide }, (_, i) => { const t = i - half + 1 - p / up, a = Math.PI * t; return (t ? Math.sin(cut * a) / a : cut) * (0.42 + 0.5 * Math.cos(a / half) + 0.08 * Math.cos(2 * a / half)); });
        const sum = row.reduce((a, b) => a + b); return row.map((w) => w / sum);
      });
      let held = new Float32Array(half - 1), at = 0, phase = 0;
      return (x) => {
        const all = new Float32Array(held.length + x.length); all.set(held); all.set(x, held.length);
        const out = []; for (; at + wide <= all.length; phase += down, at += Math.floor(phase / up), phase %= up) { const row = rows[phase]; let s = 0; for (let i = 0; i < wide; i++) s += all[at + i] * row[i]; out.push(s); }
        const gone = Math.min(at, all.length); held = all.slice(gone); at -= gone; return Float32Array.from(out);
      };
    };

    const heard = (json) => {
      const final = [], began = []; let guess = null, open = [];
      for (const e of JSON.parse(json)) {
        if (e.type === "commit") for (const w of e.words) { final.push(w.text); began.push(w.start * 1000); run.text += (run.text && !w.join ? " " : "") + w.text; }
        if (e.type === "partial") { const all = [...e.open, ...e.tail]; guess = all.map((w) => w.text); open = all.map((w) => w.start * 1000); }
      }
      if (final.length || guess) postMessage({ id: run.id, final, guess: guess || [], began, open });
    };
    const timed = (f) => { const t = performance.now(), p = f(); run.busy += performance.now() - t; heard(read(p)); };
    const push = (pcm) => {
      const x = run.sieve(pcm); if (!x.length) return;
      if (x.length > room) { if (room) E.tinylid_dealloc(buf, room * 4); room = Math.max(x.length, 4096); buf = E.tinylid_alloc(room * 4); if (!buf) throw new Error("not enough memory"); }
      new Float32Array(E.memory.buffer).set(x, buf / 4); run.sound += x.length / 16; timed(() => E.tinyasr_session_push(run.s, buf, x.length));
    };
    const end = (id) => {
      if (run?.id !== id) return; // it was over already
      timed(() => E.tinyasr_session_finish(run.s)); E.tinyasr_session_free(run.s);
      postMessage({ id, text: run.text, stats: { sound: run.sound, busy: run.busy, memory: E.memory.buffer.byteLength } }); run = null;
    };
    const begin = ({ id, rate, port }) => {
      if (run) end(run.id);
      // low_cpu: half the work while you speak, the full search when a sentence ends
      const s = E.tinyasr_session_new(models, lang, E.ear_clock(), 0, 1, err, 512); if (!s) throw new Error(read(err));
      run = { id, s, sieve: sieve(rate), text: "", busy: 0, sound: 0 };
      if (port) port.onmessage = safe(({ data }) => { if (data === "end") { port.close(); end(id); } else if (run?.id === id) push(data); });
    };
    const safe = (f) => async (e) => { try { await f(e); } catch (x) { postMessage({ error: String(x?.message || x) }); } };
    onmessage = safe(async ({ data }) => {
      if (data.load) { await load(data.load); postMessage({ ready: true }); }
      if (data.begin) begin(data.begin);
      if (data.sound && run?.id === data.id) { push(data.sound); postMessage({ id: data.id, fed: true }); }
      if (data.end) end(data.end);
    });
  };

  // runs on the audio thread: one channel, in pieces of about 40 ms, to the worker
  const tap = () => registerProcessor("ear", class extends AudioWorkletProcessor {
    constructor() { super(); this.have = []; this.n = 0; this.port.onmessage = ({ data }) => { if (data === "end") { this.send(); this.to?.postMessage("end"); this.over = true; } else this.to = data; }; }
    send() { if (!this.to || !this.n) return; const all = new Float32Array(this.n); let at = 0; for (const x of this.have) { all.set(x, at); at += x.length; } this.to.postMessage(all, [all.buffer]); this.have = []; this.n = 0; }
    process([input]) {
      if (this.over) return false;
      if (input.length) { const x = new Float32Array(input[0].length); for (const c of input) for (let i = 0; i < x.length; i++) x[i] += c[i] / input.length; this.have.push(x); this.n += x.length; if (this.n >= sampleRate * 0.04) this.send(); }
      return true;
    }
  });
  const file = (f) => URL.createObjectURL(new Blob([`(${f})()`], { type: "text/javascript" }));

  // the smallest module that uses 128-bit vectors: i32.const 0, i8x16.splat, i8x16.popcnt, drop
  const VECTORS = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  const able = () => {
    try {
      return isSecureContext && location.protocol.startsWith("http") && !!navigator.mediaDevices?.getUserMedia && !!crypto.subtle && typeof Worker === "function" && typeof caches === "object"
        && typeof AudioWorkletNode === "function" && typeof DecompressionStream === "function" && WebAssembly.validate(VECTORS);
    } catch { return false; }
  };

  const load = ({ base = "ear/", lang = "en", onprogress = () => {}, signal } = {}) => new Promise((ready, fail) => {
    const pack = PACKS.find((p) => p.langs.includes(lang)); if (!pack) throw new Error(`no words for ${lang} here, only ${Ear.langs.join(", ")}`);
    if (!able()) throw new Error("this browser cannot do it");
    const home = new URL(base.replace(/\/?$/, "/"), document.baseURI).href, src = file(work), worker = new Worker(src);
    let now = null, ids = 0, dead = null; const waiting = new Map(); // runs that owe an answer
    const release = (r) => { r.over = true; r.stream?.getTracks().forEach((t) => t.stop()); };
    const gone = (r) => r.on({ final: r.final.slice(), guess: [], lost: true });
    const shut = (r) => { clearTimeout(r.late); if (r.ctx && r.ctx.state !== "closed") r.ctx.close().catch(() => {}); };
    const die = (why, asked) => { if (dead) return; dead = new Error(why); if (!asked && now) gone(now); worker.terminate(); URL.revokeObjectURL(src); for (const r of new Set([...waiting.values(), now].filter(Boolean))) { release(r); shut(r); r.fail(dead); } waiting.clear(); now = null; fail(dead); };
    signal?.addEventListener("abort", () => die("stopped", true), { once: true }); if (signal?.aborted) die("stopped", true);
    const open = (onevent) => {
      if (dead) throw dead; if (now) throw new Error("it is listening already");
      const r = { id: ++ids, on: onevent || (() => {}), final: [], fed: [], over: false }; r.done = new Promise((ok, no) => { r.ok = ok; r.fail = (e) => { r.fed.forEach((f) => f.no(e)); no(e); }; }); r.done.catch(() => {});
      waiting.set(r.id, r); return now = r;
    };

    const engine = {
      stats: null, // of the last run: ms of sound, ms of work, bytes of memory
      async start(onevent, onopen) { // onopen(context, source): the same microphone, for a picture of the sound
        const r = open(onevent), tapped = file(tap);
        try {
          const ctx = r.ctx = new AudioContext({ latencyHint: "interactive" }); ctx.resume().catch(() => {}); // before any wait, or Safari keeps it asleep
          // the app hears the plain microphone too; only quiet ones are helped
          const mic = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } }).then((s) => { r.stream = s; if (r.over) release(r); else s.getAudioTracks()[0].onended = () => { if (!r.over) gone(r); }; });
          await Promise.all([mic, ctx.audioWorklet.addModule(tapped)]);
          if (r.over) return false;
          const { port1, port2 } = new MessageChannel(), node = r.node = new AudioWorkletNode(ctx, "ear");
          worker.postMessage({ begin: { id: r.id, rate: ctx.sampleRate, port: port1 } }, [port1]); node.port.postMessage(port2, [port2]);
          const source = ctx.createMediaStreamSource(r.stream); onopen?.(ctx, source); source.connect(node).connect(ctx.destination); // it plays silence; unconnected, some browsers do not run it
          return true;
        } catch (e) { if (r.over && !dead) return false; release(r); shut(r); waiting.delete(r.id); if (now === r) now = null; r.ok(""); throw dead || e; } finally { URL.revokeObjectURL(tapped); }
      },
      stop() {
        const r = now; if (!r) return dead ? Promise.reject(dead) : Promise.resolve("");
        now = null; release(r);
        if (r.node) { r.node.port.postMessage("end"); r.late = setTimeout(() => { shut(r); worker.postMessage({ end: r.id }); }, 250); } // the last 40 ms come through the audio thread, if it still runs
        else if (r.fed.begun) worker.postMessage({ end: r.id });
        else { shut(r); waiting.delete(r.id); r.ok(""); } // it was still asking for the microphone
        return r.done;
      },
      feed(pcm, onevent, rate = 16000) { // sound from elsewhere: a clip, a test. as often as you like, then stop()
        if (now?.ctx) return Promise.reject(new Error("the microphone is on"));
        const r = now || open(onevent); if (!r.fed.begun) { r.fed.begun = true; worker.postMessage({ begin: { id: r.id, rate } }); }
        return new Promise((ok, no) => { r.fed.push({ ok, no }); worker.postMessage({ id: r.id, sound: pcm }); });
      },
      free() { die("the engine was freed", true); },
    };

    worker.onerror = (e) => die(e.message || "the worker did not start");
    worker.onmessage = ({ data }) => {
      if (data.error) return die(data.error);
      if (data.progress) return onprogress(data.progress);
      if (data.ready) { URL.revokeObjectURL(src); return ready(engine); }
      const r = waiting.get(data.id); if (!r) return;
      if (data.fed) r.fed.shift().ok();
      if (data.final) { r.final.push(...data.final); (r.began ||= []).push(...data.began); r.on({ final: r.final.slice(), guess: data.guess, times: [...r.began, ...data.open] }); }
      if (data.stats) { engine.stats = data.stats; waiting.delete(r.id); shut(r); r.ok(data.text); }
    };
    worker.postMessage({ load: { base: home, pack, vad: VAD, lang } });
  });

  window.Ear = { able, load, langs: PACKS.flatMap((p) => p.langs), bytes: PACKS[0].bytes + VAD.bytes };
}
