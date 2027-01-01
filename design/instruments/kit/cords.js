/* Written in Blood: the real package.blood of our packages, one real function of each, and what they declare.
   A red cord runs from the word in `caps` to the thing it names. What is not declared goes dim and its cord hangs loose.
   The network has a cable too, but no package declares it: its plug lies about and finds no hole.
   Every quote is the exact text of the source. `..` on its own line is a cut. Classic script, needs ink.js. Exposes window.Cords(host). */
(() => {
  const { clamp, lerp, hash, ease, calm } = Ink, { abs, max, min, hypot, sin, cos, PI, floor, round } = Math;
  const pkg = (dir, caps) => ({ file: "package.blood", text: `Package {\n    name: "${dir}"\n    caps: [${caps}]\n    ..\n}` });
  // may: what the caps line says, in plain words. tools/check.mjs can look up every chunk between two cuts in packages/<dir>/<file>
  const PACKS = [
    { id: "store", tab: "files", dir: "core_store", may: ["files"], cap: "saves your settings. <b>compare it with check.</b>", says: "store declares files. nothing else.", code: [pkg("core_store", ".Fs"), { file: "src/store.blood", line: 108, text: `pub fn atomic_write_text(dest_path: str, content: str) needs { std.sys.Fs } fails { StoreError } {
    ..
    let tmp_path = "\${dest_path}.tmp"
    std.sys.Fs.write(tmp_path, std.bytes.of_str(content)) catch {
        e => fail map_io_err(tmp_path, e)
    }
    std.sys.Fs.rename(tmp_path, dest_path) catch {
        e => fail map_io_err(dest_path, e)
    }
}` }] },
    { id: "core", tab: "clock", dir: "lede_core", may: ["files", "clock"], cap: "times how long your text takes to land. <b>compare it with check.</b>", says: "core declares files and the clock. this function needs both.", code: [pkg("lede_core", ".Fs, .Clock"), { file: "src/controller.blood", line: 1761, text: `priv fn finalize_dictation_commit(
    mut ctrl: LedeController,
    move payload: CommitPayload,
    now_ms: u64,
) -> str needs { std.sys.Fs, std.sys.Clock, DesktopHost } {
    ..
    let now_ns = std.sys.Clock.now()
    let commit_latency_ms = if now_ns >= payload.commit_started_ns {
        (now_ns - payload.commit_started_ns) / 1_000_000u64
    } else {
        0u64
    }
    ..
}` }] },
    { id: "models", tab: "check", dir: "core_models", may: [], cap: "refuses a damaged language file. it needs nothing. <b>compare it with files.</b>", says: "models declares nothing. it only gets the bytes.", code: [pkg("core_models", ""), { file: "src/catalog.blood", line: 777, text: `pub fn verify_sha256(gz_bytes: [u8], expected_hex: str) fails { ModelError } {
    if gz_bytes.len == 0u64 {
        fail ModelError.EmptyPayload
    }
    let expected = std.text.ascii_lower_str(expected_hex.trim())
    let actual = sha256_hex(gz_bytes)
    if actual != expected {
        fail ModelError.ModelCorrupt { expected_sha256: expected, actual_sha256: actual }
    }
}` }] },
    { id: "context", tab: "full stop", dir: "core_context", may: [], cap: "drops the full stop in the code editor. it needs nothing. <b>compare it with files.</b>", says: "context declares nothing. text goes in, text comes out.", code: [pkg("core_context", ""), { file: "src/context.blood", line: 803, text: `priv fn strip_trailing_single_period(text: str) -> str {
    let trimmed = text.trim()
    let n = trimmed.len()
    if n == 0u64 { return trimmed }
    if trimmed.ends_with(".") && !trimmed.ends_with("..") {
        return trimmed[0u64..n - 1u64].trim()
    }
    trimmed
}` }] },
  ];

  /* ---- blood, coloured ---- */
  const KEYS = new Set("pub priv fn mut move let if else for in while return match needs fails fail catch try true false defer is struct".split(" ")), KINDS = new Set("str bool u8 u32 u64 i64".split(" "));
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const tint = (line, caps) => line.replace(/("[^"]*")|(\b\d\w*)|((?<=[[ ])\.(?:Fs|Clock)\b)|([A-Za-z_]\w*)(?=(\(?))|(\s+)|((?:(?!(?<=[[ ])\.(?:Fs|Clock)\b)[^\w\s"])+)/g, (all, text, num, cap, word, call) => {
    if (text || num) return `<span class="s">${all}</span>`;
    if (cap && caps) return `<span class="stamp" data-cap="${cap === ".Fs" ? "files" : "clock"}">${cap}</span>`;
    if (word) return KEYS.has(word) ? `<span class="k">${word}</span>` : KINDS.has(word) || /^[A-Z]/.test(word) ? `<span class="t">${word}</span>` : call ? `<span class="f">${word}</span>` : word;
    return /\s/.test(all) ? all : `<span class="p">${esc(all).replace(/\($/, "(<wbr>")}</span>`;
  });
  // the empty list of a package that asks for nothing is the brightest thing in its file
  // a long signature is folded before needs and fails, for the eye only
  const fold = (l) => { const [head, ...rest] = /^(pub |priv )?fn /.test(l) ? l.split(/(?=needs \{|fails \{)/) : [l]; return tint(head) + (rest.length ? rest.map((r, i) => `<span class="fold">${tint(r)}${i === rest.length - 1 ? "\n" : ""}</span>`).join("") : "\n"); };
  // on a phone a function stands as its head: what it needs and how it fails. the first line of the body turns into ".."
  const rest = (all, i) => { const head = all.findIndex((l) => l.endsWith("{")); return !/ fn /.test(all[0]) || i <= head || i === all.length - 1 ? "" : i === head + 1 ? " cd-dots" : " cd-body"; };
  const print = (text) => text.split("\n").map((l, i, all) => { const pad = l.match(/^ */)[0].length; return `<span class="ln${rest(all, i)}" style="--in:${pad}">${l.trim().startsWith("caps") ? `<span data-caps>${l.endsWith("[]") ? tint(l.slice(0, -2)) + '<b data-none>[]</b>' : tint(l, true)}\n</span>` : rest(all, i) === " cd-dots" ? `<span>${fold(l)}</span>` : fold(l)}</span>`; }).join("");

  /* ---- things, drawn as a tone for every point: 0 to 1 is a lit surface, RIM a bright line, INK a dark mark, null is air ---- */
  const RIM = 2, INK = 3, LX = -0.56, LY = -0.62, LZ = 0.55;
  const rbox = (x, y, a, b, r) => { const u = abs(x) - a + r, v = abs(y) - b + r; return hypot(max(u, 0), max(v, 0)) + min(max(u, v), 0) - r; };
  const lit = (nx, ny) => { const nz = Math.sqrt(max(0, 1 - nx * nx - ny * ny)); return clamp(nx * LX + ny * LY + nz * LZ); };
  // a rounded edge around a flat plate: which way it faces, from the nearest side
  const edge = (x, y, a, b, r, s) => { const u = max(abs(x) - a + r, 0), v = max(abs(y) - b + r, 0), l = hypot(u, v) || 1, nx = u || v ? u / l * Math.sign(x) : abs(x) / a > abs(y) / b ? Math.sign(x) : 0, ny = u || v ? v / l * Math.sign(y) : nx ? 0 : Math.sign(y); return 0.1 + 0.9 * lit(nx * s, ny * s); };
  const screw = (x, y, turn) => { const d = hypot(x, y); if (d > 6.4) return; if (d > 5.6) return INK; if (d > 4) return 0.96; return abs(x * sin(turn) + y * cos(turn)) < 0.8 ? 0.96 : 0.12; };
  const grain = (x, y) => (hash(floor(x * 2) * 3.1 + floor(y * 2) * 57.7) - 0.5) * 0.12;

  // 200 x 184. the case is a ring of turned metal, the dial lies below it, so its upper left is in shade
  const dial = (x, y) => {
    const d = hypot(x, y), nx = x / (d || 1), ny = y / (d || 1);
    if (x > 80 && abs(y) < 11) { if (d > 87.4) { if (x > 98) return; const e = max(abs(y) - 10, x - 97); return e > -1 ? RIM : lit(0, y / 11) * (floor((y + 40) / 2.2) % 2 ? 1.1 : 0.3); } }
    if (d > 87.4) return; if (d > 86.2) return RIM; if (d > 84.6) return INK;
    if (d > 83.4) return 0.75;
    if (d > 67) { const s = (d - 75.2) / 8.4; return 0.06 + 1.08 * lit(nx * s, ny * s) ** 1.25; }
    if (d > 65.4) return INK; if (d > 64.4) return 0.55;
    const a = Math.atan2(x, -y) / (2 * PI) * 60, m = round(a), off = (a - m) / 60 * 2 * PI * d, hour = m % 5 === 0;
    if (m === 0 || m === 60) { if (d > 46 && d < 61 && abs(abs(x) - 3.1) < 1.6) return INK; } else if (hour ? d > 48 && d < 61 && abs(off) < 1.75 : d > 57 && d < 61 && abs(off) < 0.55) return INK;
    const fall = clamp((d + (nx * LX + ny * LY) * 16 - 52) / 24); return 0.93 - fall * 0.5 + grain(x, y);
  };
  // 200 x 170. a cabinet of three drawers; o pulls the first one out toward you
  const drawer = (x, y, a, b) => {
    const e = rbox(x, y, a, b, 3); if (e > 0) return; if (e > -1) return RIM; if (e > -3) return edge(x, y, a, b, 3, 0.86);
    const card = rbox(x + a * 0.34, y, 23, 9, 1.5); if (card < 0) return card > -1.1 ? INK : card > -2.2 ? RIM : (abs(y + 2.6) < 0.7 && x + a * 0.34 < 13) || (abs(y - 2) < 0.7 && x + a * 0.34 < 4) ? INK : 0.94;
    const kx = x - a * 0.56, ky = y - 1, k = hypot(kx, ky * 1.05); if (k < 9.6) return k > 8.5 ? INK : k > 7.6 ? RIM : lit(kx / 8, ky / 8) * 1.15; if (hypot(kx - 3, ky - 4) < 10) return 0.07;
    return 0.5 - y / b * 0.1 - x / a * 0.08;
  };
  const cabinet = (o) => (x, y) => {
    const big = 1 + o * 0.075, fx = x / big, fy = (y + 48 - o * 29) / big;
    const f = drawer(fx, fy, 72, 20.5); if (f !== undefined) return f;
    const e = rbox(x, y, 88, 80, 9); if (e > 0) return; if (e > -1.1) return RIM; if (e > -2.4) return INK; if (e > -8) return edge(x, y, 88, 80, 9, cos((e + 2.4) / -5.6 * PI) * 0.92); if (e > -9.4) return INK;
    // what stands in the open drawer: cards, the nearest one lowest and widest, each with a tab
    if (o && abs(x) < 72 && y > -68.5 && y < -40 + o * 26) for (let i = 7; i >= 0; i--) {
      const top = -65 + i * 3.3 * o, wide = 60 + i * 1.7, tab = -44 + ((i * 37) % 88), on = abs(x - tab) < 11; if (y < top + 3 - on * 3 || abs(x) > wide) continue;
      return y < top + 4.1 - on * 3 ? RIM : on && y < top + 3 ? (i === 5 ? 9 : 0.95) : y > top + 7 ? 0.16 : 0.78 - (7 - i) * 0.05;
    }
    if (o && abs(x) < 73 && y > -69 && y < -26) return INK;
    // the open one throws its shadow on the one below
    for (const at of [0, 48]) { const d = drawer(x, y - at, 72, 20.5); if (d === undefined) continue; if (!o || at) return d; const s = clamp((y + 19 - o * 24) / 17); return d === INK ? INK : (d === RIM ? 0.95 : d) * s * s; }
    return 0.1;
  };
  // 200 x 136. a plate on a wall with two sockets. the cable of the network leaves from the left one
  const port = (x, y) => max(abs(x) - 17, y < -10 ? (y < -14 ? max(abs(x) - 6, -y - 18) : max(abs(x) - 10, -y - 14)) : y - 12);
  const plate = (x, y) => {
    const e = rbox(x, y, 72, 60, 8); if (e > 0) return; if (e > -1.1) return RIM; if (e > -2.2) return INK; if (e > -7) return edge(x, y, 72, 60, 8, 0.9 * (1 + e / 9)); if (e > -8) return 0.3;
    for (const at of [-46, 46]) { const s = screw(x, y - at, 0.7 + at); if (s !== undefined) return s; }
    for (const at of [-29, 29]) {
      const u = x - at, d = port(u, y); if (d < 2.6) { if (d > 1.3) return edge(u, y, 20, 18, 3, -0.8); if (d > 0) return INK;
        if (at < 0) { const b = rbox(u, y + 1, 11.5, 10, 3); if (b < 0) return b > -1 ? RIM : 0.22 + 0.7 * lit(u / 15, (y + 1) / 14); return INK; }
        return y > -9 && y < 1 && abs(((u + 28) % 3.6) - 1.8) < 0.8 && abs(u) < 14.4 ? lerp(0.95, 0.25, (y + 9) / 10) : y > 8 ? 0.2 : INK; }
      if (hypot(u - 1.5, y - 1.5) < 24 && port(u - 2.4, y - 2.8) < 2.6) return 0.12;
    }
    return 0.56 - (x + y) / 380 + grain(x, y) * 0.6;
  };
  // 96 x 56. the plug, its teeth to the left, tipped a little while it lies there
  const plug = (tip) => (X, Y) => {
    const c = cos(tip), s = sin(tip), x = X * c + Y * s + 40, y = Y * c - X * s;
    if (x < 0 || x > 78) return;
    if (x < 38) { const e = max(abs(y) - 14, -x, x - 38); if (e > 0) return; if (e > -1.1) return RIM; const w = abs(((y + 30.4) % 3.2) - 1.6) < 0.85 && abs(y) < 12.4;
      if (x < 15) return w ? 0.96 : INK; if (x < 17) return 0.3; if (abs(y) < 5 && x > 21 && x < 33) return max(abs(y) - 5, 21 - x, x - 33) > -1 ? INK : 0.85 - y * 0.04; return w ? 0.62 : 0.26; }
    if (x < 44) { const e = abs(y) - 11.5; return e > 0 ? undefined : e > -1 ? RIM : 0.2 + 0.55 * lit(0, y / 13); }
    const h = lerp(10, 4.6, (x - 44) / 34), e = abs(y) - h; return e > 0 ? undefined : e > -1 ? RIM : floor((x - 44) / 4.2) % 2 ? 0.08 : 0.1 + 0.95 * lit(0.1, y / h * 0.94);
  };

  /** the tones, set once in a halftone of small round dots. two sheets: light on the night, ink on paper */
  const bake = (f, w, h, k, dot) => {
    const night = new Uint8Array(w * h), day = new Uint8Array(w * h), pitch = dot < 0.8 ? 2.5 : 2.83, q = 2 * PI / pitch * Math.SQRT1_2, SUB = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let a = 0, b = 0, hard = 0, red = 0;
      for (const [u, v] of SUB) { const L = f((i + u - w / 2) / k, (j + v - h / 2) / k); if (L === undefined) continue; if (L === RIM) { a++; b++; hard++; } else if (L === INK) { b++; hard++; } else if (L === 9) red++; else { const c = clamp(L); a += c; b += 1 - c * 0.97; } }
      if (red > 1) { night[j * w + i] = day[j * w + i] = 9; continue; }
      const X = i * dot, Y = j * dot, t = 0.25 * (cos((X + Y) * q) + cos((X - Y) * q)) * (1 - hard / 4) * 1.75;
      night[j * w + i] = a ? clamp(floor(a / 4 * 3 + 0.5 + t), 0, 3) : 0; day[j * w + i] = b > 0.3 ? clamp(floor(b / 4 * 3 + 0.5 + t), 0, 3) : 0;
    }
    return { night, day };
  };
  const press = (p, sheet) => { const s = p.paper ? sheet.day : sheet.night; for (let y = 0, i = 0; y < p.h; y++) for (let x = 0; x < p.w; x++, i++) { const v = s[i]; if (v) v === 9 ? p.dotAt(x, y, 2, "r") : p.dotAt(x, y, v); } };

  const STYLE = `
.cd-pic{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 200px;grid-template-rows:auto 1fr;column-gap:24px;align-items:start}
.cd-pic>.stack{display:grid;position:relative;z-index:1}.cd-pic>.stack>div{grid-area:1/1;visibility:hidden}.cd-pic>.stack>[data-on]{visibility:visible}
.cd-pic>.fn{margin-top:var(--g3)}
.cd-pic pre.code{overflow:visible}.cd-pic .ln{display:block;white-space:pre-wrap;overflow-wrap:anywhere;padding-inline-start:calc((var(--in) + 4)*1ch);text-indent:calc((var(--in) + 4)*-1ch)}.cd-pic .fold{display:block;text-indent:0}.cd-pic .tiny{margin-bottom:6px;overflow-wrap:anywhere}
.cd-pic .stamp{text-indent:0}.cd-pic .code b{color:var(--white)}
.cd-things{grid-column:2;grid-row:1/3;display:grid;gap:24px}
.cd-things figure{margin:0;text-align:center}.cd-things canvas,.cd-plug canvas{width:100%;display:block;image-rendering:pixelated;transition:opacity var(--move) steps(4)}
.cd-things figcaption{margin-top:8px;font-size:var(--fs-small);line-height:1.45;color:var(--dark)}.cd-things i{font-style:normal}.cd-act{white-space:nowrap;flex:none}.cd-things figcaption b{display:block;color:var(--dark);transition:color var(--move) steps(4)}
.cd-things [data-on] figcaption b{color:var(--white)}.cd-things figure:not([data-on]) canvas{opacity:.36}:root[data-theme=paper] .cd-things figure:not([data-on]) canvas{opacity:.55}
.cd-wire{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;fill:none;stroke-linecap:round;stroke-linejoin:round}
.cd-wire .cord{stroke:var(--red);stroke-width:2}.cd-wire .loose{stroke:var(--r1)}
.cd-wire .tip{fill:var(--red)}.cd-wire .tip.loose{fill:var(--r1);stroke:none}
.cd-wire .jack{fill:var(--red);stroke:var(--ground);stroke-width:2}.cd-wire .ring{stroke:var(--w3);stroke-width:1.2;fill:var(--ground)}.cd-wire .off .jack{fill:var(--ground)}.cd-wire .off .ring{stroke:var(--w2)}
.cd-wire .c1{stroke:var(--w2);stroke-width:6.4}.cd-wire .c2{stroke:var(--ground);stroke-width:4.4}.cd-wire .c3{stroke:var(--w2);stroke-width:4.4;stroke-dasharray:1.3 1.7;stroke-linecap:butt}
.cd-plug{position:absolute;z-index:2;left:0;top:0;width:96px;height:56px;touch-action:none;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:#0000}.cd-plug.held{cursor:grabbing}
.cd-read{margin-top:var(--g4);max-width:72ch}
.cd-pic.slim{overflow-x:clip;grid-template-columns:minmax(0,1fr);grid-template-rows:none}
.slim .cd-things{grid-column:1;grid-row:auto;grid-template-columns:repeat(3,minmax(0,200px));justify-content:space-between;gap:12px;margin-top:44px;align-items:end}.slim .cd-things [data-what=files]{order:-1}
.slim .ln{padding-inline-start:calc((var(--in) + 2)*1ch);text-indent:calc((var(--in) + 2)*-1ch)}
.slim>.cd-read{min-height:8.3em;margin-top:28px;margin-bottom:8px}@media(max-width:640px){.cap:has(+.slim){min-height:3.3em}}@media(max-width:480px){.cap:has(+.slim){min-height:4.95em}}.slim .cd-things i{display:none}
@media(max-width:640px){.cd-pic .cd-body,.cd-pic .cd-dots>span{display:none}.cd-pic .cd-dots::before{content:"  ..";color:var(--type)}}`;

  window.Cords = (host) => {
    if (!document.getElementById("cd-style")) { const s = document.createElement("style"); s.id = "cd-style"; s.textContent = STYLE; document.head.append(s); }
    const thing = (what, name, cap) => `<figure data-what="${what}"><canvas aria-hidden="true"></canvas><figcaption><b>${name}</b>${cap}</figcaption></figure>`;
    const stack = (n) => PACKS.map((q) => `<div data-id="${q.id}"><p class="tiny">packages/${q.dir}/${q.code[n].file}${q.code[n].line ? ":" + q.code[n].line : ""}</p><pre class="code"><code>${print(q.code[n].text)}</code></pre></div>`).join("");
    host.innerHTML = `<div class="bar-top"><div class="tabs" aria-label="a function of the app"></div><button class="act cd-act" type="button">try the network</button></div>
<p class="cap"></p>
<div class="cd-pic"><svg class="cd-wire" aria-hidden="true"></svg><div class="stack pk">${stack(0)}</div><div class="cd-things">${thing("clock", "clock", ".Clock")}${thing("files", "files", ".Fs")}${thing("net", "network", '.Net<i>, declared by none</i>')}</div><div class="stack fn">${stack(1)}</div><div class="cd-plug" aria-hidden="true"><canvas></canvas></div></div>
<div class="cd-read"><p class="white" aria-live="polite"></p><p>14,940 lines of Blood. microphone, windows and download are 20,670 more in Rust, C and <span style="white-space:nowrap">Objective-C.</span></p></div>`;
    const $ = (s) => host.querySelector(s), pic = $(".cd-pic"), svg = $(".cd-wire"), read = $(".cd-read p"), cap = $(".cap"), hold = $(".cd-plug"), act = $(".act"), fig = (w) => $(`[data-what=${w}]`);
    const dot = 1 / clamp(devicePixelRatio || 1, 1, 2);
    let now = PACKS[0], open = 1, want = 1, seen = false, near = false, raf = 0, last = 0, stop = null;

    /* ---- the pictures ---- */
    const store = new Map(), sheet = (name, f, p, k) => { const id = [name, p.w, p.h].join(); if (!store.has(id)) store.set(id, bake(f, p.w, p.h, k, dot)); return store.get(id); };
    const hand = (p, k, turn, from, to, w0, w1, red) => {
      const s = sin(turn * 2 * PI), c = -cos(turn * 2 * PI), R = to * k + 3;
      for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) { const u = (x * s + y * c) / k, v = abs(x * -c + y * s) / k; if (u < from || u > to || v > lerp(w0, w1, (u - from) / (to - from))) continue; const X = p.w / 2 + x, Y = p.h / 2 + y; p.cut(X, Y); if (red) p.dotAt(X, Y, 2, "r"); else if (p.paper) p.dotAt(X, Y, 3); }
    };
    const clock = Ink.screen(fig("clock").querySelector("canvas"), { dot, live: false, height: (w) => w * 0.92, draw(p) { if (!near) return;
      const k = p.w / 200, on = now.may.includes("clock"), d = on ? new Date() : stop || new Date(); if (on) stop = d; press(p, sheet("dial", dial, p, k));
      const m = d.getMinutes() + d.getSeconds() / 60; hand(p, k, (d.getHours() % 12 + m / 60) / 12, -9, 32, 2.6, 1.7); hand(p, k, m / 60, -9, 50, 2.1, 1.1); hand(p, k, d.getSeconds() / 60, -16, 55, 0.75, 0.55, on);
      const r = 4.6 * k; for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { const q = hypot(x, y) / k; if (q > 4.6) continue; const X = p.w / 2 + x, Y = p.h / 2 + y; p.cut(X, Y); if (q > 3 ? p.paper : true) p.dotAt(X, Y, q > 3 ? 3 : 2, q > 3 || !on ? "w" : "r"); }
    } });
    const files = Ink.screen(fig("files").querySelector("canvas"), { dot, live: false, height: (w) => w * 0.85, draw(p) { if (near) press(p, sheet("box" + open, cabinet(open), p, p.w / 200)); } });
    const net = Ink.screen(fig("net").querySelector("canvas"), { dot, live: false, height: (w) => w * 0.64, draw(p) { if (near) press(p, sheet("plate", plate, p, p.w / 200)); } });
    let lying = true; const end = Ink.screen(hold.firstChild, { dot, live: false, height: () => 56, draw(p) { if (near) press(p, sheet("plug" + lying, plug(lying ? -0.2 : 0), p, 1 / dot)); } });

    /* ---- where things are, in the px of the picture ---- */
    const N = 30, slim = () => pic.classList.contains("slim"), box = (el) => { const a = el.getBoundingClientRect(), b = pic.getBoundingClientRect(); return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; };
    const page = (n) => host.querySelector(`.${n} [data-id=${now.id}]`);
    const jack = (what) => { const b = box(fig(what).querySelector("canvas")), k = b.w / 200; return what === "clock" ? (slim() ? { x: b.x + b.w / 2, y: b.y + b.h / 2 - 87 * k } : { x: b.x + b.w / 2 - 87 * k, y: b.y + b.h / 2 }) : slim() ? { x: b.x + b.w / 2, y: b.y + b.h / 2 - 80 * k } : { x: b.x + b.w / 2 - 88 * k, y: b.y + b.h / 2 }; };
    // from the word to the thing. it leaves at the end of the line, or from under its word when another word is in the way
    const course = (what) => {
      const w = page("pk").querySelector(`[data-cap=${what}]`), j = jack(what); if (!w) return null;
      const b = box(w), line = box(page("pk").querySelector("[data-caps]")), under = slim() || (what === "files" && now.may.length > 1), s = under ? { x: b.x + b.w / 2, y: b.y + b.h + 5 } : { x: line.x + line.w + 8, y: b.y + b.h / 2 };
      const flat = j.x - s.x, fall = j.y - s.y, c = slim() ? [s.x, s.y + fall * 0.62, j.x, j.y - fall * 0.62] : under ? [s.x + 6, s.y + 46, 0, 0] : [s.x + flat * 0.88, s.y - 4, j.x - flat * 0.14, j.y];
      return Array.from({ length: N }, (_, i) => {
        const t = 1 - i / (N - 1), u = 1 - t; let x, y;
        if (under && !slim()) { // down out of the word, along the empty line under it, then down again outside of the code
          const a = [s, { x: s.x, y: s.y + 34 }, { x: s.x + 40, y: s.y + 36 }, { x: s.x + flat * 0.5, y: s.y + 36 }], z = [a[3], { x: s.x + flat * 0.97, y: s.y + 36 }, { x: j.x - 86, y: j.y }, j], [A, B, C, D] = t < 0.4 ? a : z, q = t < 0.4 ? t / 0.4 : (t - 0.4) / 0.6, v = 1 - q;
          x = v ** 3 * A.x + 3 * v * v * q * B.x + 3 * v * q * q * C.x + q ** 3 * D.x; y = v ** 3 * A.y + 3 * v * v * q * B.y + 3 * v * q * q * C.y + q ** 3 * D.y;
        } else { x = u ** 3 * s.x + 3 * u * u * t * c[0] + 3 * u * t * t * c[2] + t ** 3 * j.x; y = u ** 3 * s.y + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t ** 3 * j.y; }
        const give = sin(t * PI) * 0.9 * (sin(i * (slim() ? 0.35 : 0.9) + (what === "files" ? 2 : 0)) + 0.6 * sin(i * (slim() ? 0.6 : 1.7))); return slim() ? { x: x + give, y } : { x, y: y + give };
      });
    };

    /* ---- cords. point 0 is in the jack, the last one is in the word. let go, it is reeled in and hangs ---- */
    const cords = ["clock", "files"].map((what) => ({ what, pts: null, old: null, from: null, on: false, ms: 1e9, len: 0 }));
    const reach = (pts) => pts.reduce((n, q, i) => (i ? n + hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) : 0), 0);
    const hang = (c, dt) => {
      const j = jack(c.what), s = slim(), BEND = s ? 24 : 11, k = clamp(c.ms / 420), seg = lerp(c.len, s ? 30 : 78, ease(k)) / (N - 1);
      c.pts.forEach((q, i) => { const o = c.old[i], vx = (q.x - o.x) * 0.88, vy = (q.y - o.y) * 0.88; o.x = q.x; o.y = q.y; q.x += vx; q.y += vy + 0.0011 * dt * dt; });
      for (let n = 0; n < 24; n++) { for (let i = 0; i < BEND; i++) { const q = i / (BEND - 1), g = s ? q * PI : q * PI / 2, rr = seg * (BEND - 1) / (s ? PI : PI / 2); Object.assign(c.pts[i], s ? { x: j.x - rr * (1 - cos(g)), y: j.y - rr * sin(g) } : { x: j.x - rr * sin(g), y: j.y + rr * (1 - cos(g)) }); }
        for (let i = BEND; i < N; i++) { const a = c.pts[i - 1], b = c.pts[i], dx = b.x - a.x, dy = b.y - a.y, d = hypot(dx, dy) || 1, f = (d - seg) / d; if (i === BEND) { b.x -= dx * f; b.y -= dy * f; } else { a.x += dx * f / 2; a.y += dy * f / 2; b.x -= dx * f / 2; b.y -= dy * f / 2; } } }
      c.ms += dt;
    };
    const settle = (c) => { const way = c.on && course(c.what); if (way) { c.pts = way; c.ms = 1e9; } else { const j = jack(c.what); c.len = slim() ? 30 : 78; c.ms = 1e3; c.pts = Array.from({ length: N }, (_, i) => ({ x: j.x - 4 - i * 0.3, y: j.y + i * 2 })); c.old = c.pts.map((q) => ({ ...q })); for (let i = 0; i < 70; i++) hang(c, 38); c.ms = 1e9; } };
    const stepCord = (c, dt) => {
      if (c.ms >= 1e9) return false;
      if (c.on) { c.ms += dt; const way = course(c.what), q = min(1, Math.ceil(c.ms / 250 * 7) / 7), e = ease(q); c.pts = way.map((w, i) => ({ x: lerp(c.from[i].x, w.x, e), y: lerp(c.from[i].y, w.y, e) - sin(e * PI) * 14 * i / N })); if (q >= 1) c.ms = 1e9; }
      else { hang(c, dt); if (c.ms > 2600) c.ms = 1e9; }
      return true;
    };
    const line = (pts) => { let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`; for (let i = 1; i < pts.length - 1; i++) d += `Q${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)} ${((pts[i].x + pts[i + 1].x) / 2).toFixed(1)} ${((pts[i].y + pts[i + 1].y) / 2).toFixed(1)}`; const z = pts.at(-1); return d + `L${z.x.toFixed(1)} ${z.y.toFixed(1)}`; };

    /* ---- the plug of the network ---- */
    const pl = { x: 0, y: 0, vx: 0, vy: 0, held: null, run: null };
    const home = () => { const b = box(fig("net").querySelector("canvas")), g = box(page("pk")); return slim() ? { x: pic.clientWidth - 122, y: g.y + g.h * 0.5 - 28 } : { x: b.x - 186, y: b.y + b.h * 0.6 }; };
    const target = () => { const b = box(page("pk").querySelector("[data-caps]")); return { x: b.x + b.w + 4, y: b.y + b.h / 2 - 28 }; };
    const wire = () => {
      const b = box(fig("net").querySelector("canvas")), k = b.w / 200, s = { x: b.x + b.w / 2 - 29 * k, y: b.y + b.h / 2 - k }, a = lying ? -0.2 : 0, e = { x: pl.x + 48 + 37 * cos(a), y: pl.y + 28 + 37 * sin(a) }, far = hypot(e.x - s.x, e.y - s.y), slack = clamp(1 - (far - 90) / 260), r = lerp(26, 120, slack);
      const c = slim() ? [s.x - 14, s.y - far * 0.6, e.x + 34, e.y - 10] : [s.x - 10 - slack * 60, s.y + r, e.x + 40 + slack * 90, e.y + r * 0.12];
      return `M${s.x} ${s.y}C${c.map((v) => v.toFixed(1)).join(" ")} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
    };
    const lie = (yes) => { if (lying !== yes) { lying = yes; end.redraw(); } };
    const tried = () => { read.textContent = "the plug finds no hole. no package declares .Net."; };
    const stepPlug = (dt) => {
      const h = home(), r = pl.run; if (pl.held) return true;
      if (r) { r.ms += dt; const g = target(), beat = floor((r.ms - 330) / 90);
        if (r.ms < 330) { const q = ease(Math.ceil(r.ms / 330 * 8) / 8); pl.x = lerp(r.x, g.x + 16, q); pl.y = lerp(r.y, g.y, q); }
        else if (beat < 4) { pl.x = g.x + (beat % 2 ? 16 : 0); pl.y = g.y; }
        else { pl.run = null; pl.vx = 0.12; pl.vy = -0.1; pl.loose = true; tried(); act.disabled = false; } return true; }
      if (!pl.loose) return false;
      // it drops, and lands where it lay
      pl.vy += 0.0021 * dt; const down = h.y - pl.y; pl.y += pl.vy * dt; pl.x += (h.x - pl.x) * min(1, dt / max(60, abs(down) * 0.9)); if (pl.y >= h.y && pl.vy > 0) { pl.y = h.y; pl.vy = pl.vy > 0.25 ? -pl.vy * 0.24 : 0; if (!pl.vy && abs(h.x - pl.x) < 1) { Object.assign(pl, h, { loose: false }); lie(true); } }
      if (slim() && !(pl.y < h.y) && !pl.vy) pl.y = h.y; return true;
    };
    const knock = () => { if (pl.run) return; if (calm.matches) { Object.assign(pl, home(), { loose: false }); lie(true); tried(); return draw(); } lie(false); act.disabled = true; Object.assign(pl, { loose: false, run: { ms: 0, x: pl.x, y: pl.y } }); wake(); };

    svg.innerHTML = `<g class="net"><path class="c1"/><path class="c2"/><path class="c3"/></g>` + cords.map((c) => `<g data-c="${c.what}"><path class="cord"/><circle class="tip" r="2.4"/><circle class="ring" r="6.6"/><circle class="jack" r="4.8"/></g>`).join("");
    const cable = svg.querySelectorAll(".net path"), parts = cords.map((c) => { const g = svg.querySelector(`[data-c=${c.what}]`); return { g, path: g.children[0], tip: g.children[1], rings: [g.children[2], g.children[3]] }; });
    const put = (el, q) => { el.setAttribute("cx", q.x.toFixed(1)); el.setAttribute("cy", q.y.toFixed(1)); };
    const draw = () => {
      const d = wire(); cable.forEach((q) => q.setAttribute("d", d)); hold.style.transform = `translate(${round(pl.x)}px,${round(pl.y)}px)`;
      cords.forEach((c, i) => { const q = parts[i]; if (!c.pts) return; q.path.setAttribute("d", line(c.pts)); q.path.classList.toggle("loose", !c.on); q.tip.classList.toggle("loose", !c.on); q.g.classList.toggle("off", !c.on); put(q.tip, c.pts.at(-1)); q.rings.forEach((r) => put(r, c.pts[0])); });
    };
    let slid = 0;
    const loop = (t) => {
      raf = requestAnimationFrame(loop); if (t - last < 38) return; const dt = min(50, t - last); last = t;
      let busy = false; for (const c of cords) busy = stepCord(c, dt) || busy; busy = stepPlug(dt) || busy;
      if (open !== want && (slid += dt) >= 45) { slid = 0; open = want > open ? min(1, open + 0.25) : max(0, open - 0.25); files.redraw(); } busy ||= open !== want;
      draw(); if (!busy || !seen) { cancelAnimationFrame(raf); raf = 0; }
    };
    const wake = () => { if (!raf && seen && !calm.matches) { last = performance.now(); raf = requestAnimationFrame(loop); } };
    /** everything at its end at once: first look, a new width, no motion wanted */
    const still = () => { if (!pic.clientWidth) return; pic.classList.toggle("slim", pic.clientWidth < 800); const says = read.parentElement; if (slim() !== (says.parentElement === pic)) (slim() ? $(".cd-things") : pic).after(says); if (!pl.held && !pl.run) { Object.assign(pl, home(), { loose: false }); lie(true); } if (open !== want) { open = want; files.redraw(); } cords.forEach(settle); draw(); };

    const show = (id, first) => {
      const next = PACKS.find((q) => q.id === id); if (pl.run) { pl.run = null; pl.loose = true; pl.vy = 0; act.disabled = false; } now = next;
      for (const el of host.querySelectorAll(".stack>div")) el.toggleAttribute("data-on", el.dataset.id === id);
      for (const w of ["clock", "files"]) fig(w).toggleAttribute("data-on", now.may.includes(w));
      read.textContent = now.says; cap.innerHTML = now.cap; want = +now.may.includes("files"); clock.redraw();
      for (const c of cords) { const was = c.on; c.on = now.may.includes(c.what); if (first || !c.pts) continue; if (c.on) { c.from = c.pts; c.ms = 0; } else if (was) { c.len = reach(c.pts); c.old = c.pts.map((q) => ({ ...q })); c.ms = 0; } }
      if (first || calm.matches || !seen) still(); else wake();
    };
    const choose = Ink.tabs($(".tabs"), PACKS.map((q) => [q.id, q.tab]), (id, i, user) => show(id, !user));

    /* ---- hands ---- */
    act.onclick = knock;
    const at = (e) => { const b = pic.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    hold.addEventListener("pointerdown", (e) => { if (e.button || pl.run) return; const q = at(e); pl.held = { dx: q.x - pl.x, dy: q.y - pl.y, x: q.x, y: q.y }; pl.loose = false; hold.classList.add("held"); try { hold.setPointerCapture(e.pointerId); } catch { /* fine without */ } lie(false); wake(); });
    hold.addEventListener("pointermove", (e) => { if (!pl.held) return; const q = at(e); pl.x = clamp(q.x - pl.held.dx, -10, pic.clientWidth - 86); pl.y = clamp(q.y - pl.held.dy, -20, pic.clientHeight - 20); if (calm.matches) draw(); });
    const drop = (e) => {
      if (!pl.held) return; const q = at(e), click = hypot(q.x - pl.held.x, q.y - pl.held.y) < 5; pl.held = null; hold.classList.remove("held");
      const all = [box(page("pk").querySelector("pre")), box(page("fn").querySelector("pre"))], tip = { x: pl.x + 8, y: pl.y + 28 }, hit = all.some((b) => tip.x > b.x - 20 && tip.x < b.x + b.w * 0.85 && tip.y > b.y - 16 && tip.y < b.y + b.h + 16);
      if (e.type === "pointerup" && (click || hit)) return knock(); if (calm.matches) { Object.assign(pl, home()); lie(true); return draw(); } pl.loose = true; pl.vy = 0; wake();
    };
    hold.addEventListener("pointerup", drop); hold.addEventListener("pointercancel", drop);

    new IntersectionObserver((es) => { seen = es.at(-1).isIntersecting; if (seen) { clock.redraw(); wake(); } }).observe(pic);
    new ResizeObserver(still).observe(pic); document.fonts?.ready.then(still); calm.addEventListener("change", still);
    setInterval(() => { if (seen && !calm.matches && !document.hidden && now.may.includes("clock")) clock.redraw(); }, 1000);
    // the drawer in between open and shut is drawn ahead, when nothing else is going on
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 300)); let ahead = [0, 0.25, 0.5, 0.75]; const more = () => { const o = ahead.shift(); if (o === undefined || !files.p.w) return; sheet("box" + o, cabinet(o), files.p, files.p.w / 200); idle(more); };
    // nothing is drawn before the reader comes near
    const come = new IntersectionObserver((es) => { if (!es.at(-1).isIntersecting) return; come.disconnect(); near = true; for (const q of [clock, files, net, end]) q.redraw(); idle(more); }, { rootMargin: "900px" }); come.observe(pic);

    return { choose: (id) => choose(PACKS.findIndex((q) => q.id === id), false, true), knock, get state() { return { id: now.id, slim: slim(), open, busy: !!raf, cords: Object.fromEntries(cords.map((c) => [c.what, { on: c.on, jack: c.pts?.[0], end: c.pts?.at(-1) }])), plug: { x: pl.x, y: pl.y, held: !!pl.held, busy: !!(pl.run || pl.loose) }, home: home(), target: target() }; } };
  };
  window.Cords.PACKS = PACKS;
})();
