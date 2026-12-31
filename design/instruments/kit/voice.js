/* Hears with TinyASR. Sound comes in through a horn as loose dots, two tools of a lathe follow how loud it is, and it leaves
   them as a turned bar: dim while the words under it are a guess, bright when they are final. One picture for a
   recorded run of the engine (take.js, speech.js) and for the visitor's own voice (ear.js).
   Classic script, needs ink.js, key.js, take.js, speech.js and ear.js. Exposes window.Voice(host). */
(() => {
  const { clamp, lerp, hash, calm, move, BAYER } = Ink, HOP = 20, BANDS = 40, NEWS = 1300, TAP = 220;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`), sec = (ms, n = 2) => (ms / 1000).toFixed(n) + " s", bare = (w) => w.toLowerCase().replace(/[.,!?;:…]/g, "");
  /* ================= a run: what was heard, and everything the engine wrote while it heard it ================= */
  const Run = () => ({ steps: [{ ms: 0, done: 0, all: [], fixes: [], rest: 0 }], time: [], level: [], spec: [], fixes: [], end: 0 });
  // what it took back: a whole word that gave way to another whole word. a word that was only half heard does not count. it was
  // half heard if it is a single letter, or if one of the two is a piece of the other: "n" and "and", "net" and "nets", "not" and "nothing"
  const whole = (was, is) => was.length > 1 && is.length > 1 && !is.includes(was) && !was.includes(is);
  const taken = (old, now) => {
    let from = 0; while (from < old.length && from < now.length && bare(old[from]) === bare(now[from])) from++;
    const a = old.slice(from), b = now.slice(from), L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1)), out = [];
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = bare(a[i]) === bare(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    for (let i = 0, j = 0; i < a.length;) {
      const i0 = i, j0 = j; while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && bare(a[i]) === bare(b[j]))) { if (j >= b.length || (i < a.length && L[i + 1][j] >= L[i][j + 1])) i++; else j++; }
      // word for word. "let's" is two words in one, so it takes two to replace it. neighbours are one correction
      for (let k = 0, last = null; i0 + k < i && j0 + k < j; k++) {
        const was = bare(a[i0 + k]); let is = bare(b[j0 + k]); const two = was.startsWith(is + "'") && j0 + k + 1 < Math.min(j + 1, b.length); if (two) is += " " + bare(b[j0 + k + 1]);
        if (!two && !whole(was, is)) { last = null; continue; } if (last) { last.was += " " + was; last.is += " " + is; } else out.push(last = { i: from + j0 + k, was, is });
      }
      i++; j++;
    }
    return out;
  };
  const add = (run, ms, final, guess, times) => {
    const was = run.steps.at(-1), all = [...final, ...guess], step = { ms, done: final.length, all, rest: was.rest, fixes: taken(was.all, all).map((f) => ({ ...f, ms, after: ms - was.ms })) };
    // the engine knows when a word began. where it does not say so, a word stands where it was first written
    if (times) run.time = times.slice(); else { const n = run.time.length, more = all.length - n; for (let i = 0; i < more; i++) run.time.push(lerp(Math.max(was.ms, ms - more * 260), ms, i / more)); run.time.length = Math.max(all.length, 0); }
    if (final.length > was.done) { step.closed = true; step.rest = guess.length ? run.time[final.length] : ms; }
    run.steps.push(step); run.fixes.push(...step.fixes); run.end = Math.max(run.end, ms); return step;
  };
  const recorded = () => {
    const run = Run(), at = SPEECH.words.map((w) => w.startMs), { final, steps, rest } = TAKE;
    for (const [ms, done, guess] of steps) add(run, ms, final.slice(0, done), guess ? guess.split(" ") : [], at);
    for (const s of run.steps) s.rest = rest.filter(([when]) => when <= s.ms).at(-1)?.[1] ?? 0;
    run.level = SPEECH.env; run.spec = SPEECH.spec.map((r) => Uint8Array.from(r, (c) => parseInt(c, 36) * 255 / 35)); run.time = at; return run;
  };
  const at = (run, ms) => { let a = 0, b = run.steps.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (run.steps[m].ms <= ms) a = m; else b = m - 1; } return a; };

  /* ================= the picture. one dot is one pixel, and every dot has its own tone, like a screen print ================= */
  const CY = 126, HIGH = 236, BORE = 60, RAIL = 34, FAT = 45, ORDER = [0, 2, 3, 1];
  const cloud = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, h = (a, b) => hash(a * 13.7 + b * 57.3); return lerp(lerp(h(i, j), h(i + 1, j), u), lerp(h(i, j + 1), h(i + 1, j + 1), u), v); };
  const Picture = (canvas, look) => {
    const g = canvas.getContext("2d"); let W = 0, hx = 0, img, px, still, white, red, paper, seen = false, raf = 0, last = 0, cost = 0, air = [];
    const inks = () => { const n = (hex) => { const v = parseInt(hex.slice(1), 16); return ((v & 255) << 16) | (v & 0xff00) | (v >> 16); }; paper = document.documentElement.dataset.theme === "paper"; white = n(paper ? "#141210" : "#f6f3ee"); red = n(paper ? "#c81a34" : "#f02a48"); };
    // light 0..1. the first dot of four carries the dark tones alone, the others fill in as it gets lighter
    const tone = (x, y, l, ink = white) => { const a = l * 1.9 - ORDER[((y & 1) << 1) | ((x + (y >> 1)) & 1)] * 0.3; return a <= 0.02 ? 0 : (((a >= 1 ? 255 : a * 255) << 24) | ink) >>> 0; };
    const put = (x, y, l, ink) => { if (x >= 0 && y >= 0 && x < W && y < HIGH) px[y * W + x] = tone(x, y, l, ink); };
    /** a lit surface. on paper the shade is printed instead of the light. u is where the grain sits, so it can travel with the bar */
    const lit = (x, y, l, ink, u = x) => { if (x >= 0 && y >= 0 && x < W && y < HIGH) px[y * W + x] = tone(u, y, paper && ink !== red ? 1 - clamp(l) * 0.95 : clamp(l), ink); };
    const mouth = (x) => { const k = clamp((x - hx - 30) / (W - hx - 30)); return BORE + 46 * k ** 1.7; };

    // what never moves: a lathe. the bed with its windows, the posts that steady the bar, the tool post above, the carriage below, the horn
    const wear = (x) => clamp((x - 2) / (W < 560 ? 26 : 74)) ** 1.3, worn = (x, l) => { const f = wear(x); return paper ? 1 - (1 - l) * f : l * f; };
    const block = (x0, y0, w, h, light, slot = () => false) => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const l = y < 2 ? 1 : x < 1 ? 0.95 : x > w - 2 || y > h - 2 ? 0.05 : slot(x, y) ? 0.03 : light * (1 - 0.45 * x / w - 0.25 * y / h) * (y & 1 ? 1 : 0.7); lit(x0 + x, y0 + y, l); } };
    const build = () => {
      px = new Uint32Array(W * HIGH); const over = hx + 30, bed = CY + 58, c = hx + 4;
      for (const at of W < 560 ? [0.4] : [0.26, 0.64]) { const x0 = Math.round(hx * at); for (let y = CY - 82; y < bed; y++) for (let x = -9; x < 9; x++) { const k = y - CY + 82, half = k < 4 ? 3 : k < 7 ? 1.5 : k < 22 ? 9 : y > bed - 12 ? 5 + (y - bed + 12) * 0.34 : 5; if (Math.abs(x + 0.5) > half) continue; lit(x0 + x, y, worn(x0 + x, k < 2 || k === 7 || k === 8 ? 0.8 : x + 0.5 < 1 - half ? 0.7 : (0.3 - x * 0.016) * (y & 1 ? 1 : 0.6))); } }
      for (let x = 0; x < W && x < hx + 45; x++) for (let k = 0; k < 40; k++) {
        const n = cloud(x / 19, k / 7), rib = ((x - c + 6231) % 62) - 31, wide = 22 - Math.max(0, 23.5 - k, k - 29.5) ** 2 * 0.45, open = k > 18 && k < 35 && Math.abs(rib) < wide; if (open || (k > 36 && Math.abs(rib) < 24)) continue;
        const edge = k > 18 && k < 36 && Math.abs(rib) < wide + 1.6, l = k < 2 ? 1 : k < 14 ? 0.34 - k * 0.012 - n * 0.1 : k < 16 ? 0.02 : k < 18 ? 0.8 : edge ? (k > 26 ? 0.75 : 0.3) : k > 34 && k < 36 ? 0.6 : (0.26 - n * 0.1) * (k & 1 ? 1 : 0.5); lit(x, bed + k, worn(x, l));
      }
      // the horn, cut open: a thin wall that swings away from the middle
      for (let x = over; x < W; x++) { const m = mouth(x), far = (x - over) / (W - over), thick = 11 - far * 6; for (let k = 0; k < thick; k++) { const rib = (x - over) % 21 < 2 && k > 1 && k < thick - 2; lit(x, Math.round(CY - m - k), k < 2 ? 1 : k > thick - 2 ? 0.8 : rib ? 0.04 : 0.55 - far * 0.2 - k * 0.02); lit(x, Math.round(CY + m + k), k < 2 ? 1 : k > thick - 2 ? 0.4 : rib ? 0.03 : 0.3 - far * 0.12); } }
      for (let y = -4; y < 15; y++) for (let k = 0; k < 5; k++) { lit(W - 5 + k, Math.round(CY - mouth(W - 1)) - y, k < 1 ? 1 : 0.4); lit(W - 5 + k, Math.round(CY + mouth(W - 1)) + y, k < 1 ? 0.8 : 0.25); }
      // four bolts hold the tool in its post
      for (const b of [-19, -9, 10, 20]) for (let y = 0; y < 11; y++) for (let x = y < 5 ? -3 : -1; x < (y < 5 ? 3 : 1); x++) lit(c + b + x, CY - 95 + y, paper || x > (y < 5 ? 1 : -1) ? 0.25 : 0.9);
      block(c - 25, CY - 84, 52, 31, 0.8, (x) => x > 14 && x < 35); block(c - 15, CY - 53, 30, 6, 0.5, (x) => x > 4 && x < 25);
      block(c - 20, CY + 50, 40, 9, 0.6, (x) => x > 9 && x < 30); block(c - 41, CY + 57, 82, 9, 0.66); block(c - 27, CY + 66, 54, 29, 0.36);
      still = px;
      // the places where the air can carry a dot: a loose grid, bent around the throat
      air = []; for (let r = 24; r < (W - hx) * 1.25; r += 4.2) { const n = Math.max(5, Math.round(r * 1.9 / 4.4)); for (let i = 0; i <= n; i++) { const a = (i / n - 0.5) * 1.9 + ((r / 4.2 | 0) & 1 ? 0.5 / n * 1.9 : 0), x = Math.round(hx + 6 + Math.cos(a) * r + hash(r + i * 3) * 1.6), y = Math.round(CY + Math.sin(a) * r + hash(i + r * 7) * 1.6); if (x < W && x > hx + 20 && Math.abs(y - CY) < mouth(x) - 4) air.push([x, y, r, clamp(Math.round((0.5 - a / 1.9) * (BANDS - 1)), 0, BANDS - 1), hash(x * 3 + y * 7)]); } }
    };

    const paint = (t) => {
      if (!W) return; const s = look(t), { run, ms, rate, jaw } = s, scroll = Math.round(ms * rate), from = performance.now();
      px = new Uint32Array(img.data.buffer); px.set(still);
      // how thick the bar is at a dot of the tape
      const level = (u) => { const q = u / rate / HOP - 0.5; if (q < -1) return 0; const i = Math.floor(q), f = q - i, l = run.level, a = l[i - 1] ?? 0, b = l[i] ?? 0, c = l[i + 1] ?? 0, d = l[i + 2] ?? 0, k = f * f * (3 - 2 * f); return lerp((a + 2 * b + c) / 4, (b + 2 * c + d) / 4, k); };
      const thick = (u) => (u < 0 ? 2.2 : 2.2 + FAT * level(u)), over = Math.round(s.rest * rate), hop = Math.max(3, Math.round(HOP * rate));
      const news = s.news.map((f) => [run.time[f.i] * rate, (run.time[f.i + 1] ?? run.time[f.i] + 320) * rate]);
      // the lead screw turns as the tape goes by, and stops with it
      for (let x = 0; x < hx + 40; x++) { if (Math.abs(x - hx - 4) < 26) continue; for (let y = -5; y <= 5; y++) { const turn = (((x + scroll + y * 0.7) % 7) + 7) % 7, root = turn < 2.6; if (root && Math.abs(y) > 3) continue; lit(x, CY - 68 + y, worn(x, root ? 0.1 : clamp(0.95 - (y + 3) ** 2 * 0.021, 0.12))); } }
      let R0 = thick(scroll - hx - 1), R1 = thick(scroll - hx);
      for (let x = 0; x <= hx; x++) {
        const u = x - hx + scroll, R2 = thick(u + 1), R = R1, lean = 1 + clamp((thick(u + 7) - thick(u - 7)) / 28, -0.45, 0.45), low = Math.min(R0, R2, R), row = u >= 0 ? run.spec[Math.floor(u / rate / HOP)] : null; R0 = R1; R1 = R2;
        const fade = clamp((x - 2) / (W < 560 ? 26 : 74)), solid = u < over, front = s.sweep && Math.abs(u - over) < 5, age = (ms - u / rate) / 190, heat = u >= 0 && s.hot ? clamp(1.15 - age) : 0, back = news.some(([a, b]) => u >= a && u < b), h = Math.ceil(R), groove = u >= 0 && ((u % hop) + hop) % hop === 0;
        for (let y = -h; y <= h; y++) {
          const v = y / R; if (Math.abs(v) > 1) continue; if (fade < 1 && fade < BAYER[(CY + y) & 7][x & 7]) continue;
          const d = clamp(Math.sqrt(1 - v * v) * 0.8 - v * 0.6), b = (0.5 - Math.asin(v) / Math.PI) * (BANDS - 1), sp = row ? lerp(row[b | 0], row[Math.min(BANDS - 1, (b | 0) + 1)], b % 1) / 255 : 0.4;
          let l = (0.05 + 0.62 * d * d) * (0.4 + 1.05 * sp) * lean + 0.6 * Math.exp(-(((v + 0.52) / 0.12) ** 2)) * (0.35 + 0.65 * sp) * lean; if (groove) l *= 0.68; const rim = Math.abs(y) > low - 1.6; if (rim) l = y < 0 ? 1 : Math.max(l, 0.62);
          const hot = heat > BAYER[(CY + y) & 7][u & 7] || (back && 0.9 > BAYER[(CY + y) & 7][u & 7]); if (front) l = 1; else if (hot) l = 0.25 + l * 0.75; else if (!solid) l = paper ? 0.5 + l * 0.42 : l * 0.56; else if (!rim) l = l * 1.45 + 0.08;
          lit(x, CY + y, l, hot && !front ? red : white, u);
        }
      }
      // tenths of a second go by on the bed, and every word has a mark where it begins
      for (let u = Math.ceil((scroll - hx + 6) / (rate * 100)); u * rate * 100 < scroll - 2; u++) { if (u < 0) continue; const x = Math.round(u * rate * 100) + hx - scroll; if (x > hx - 42) continue; for (let k = 0; k < (u % 10 ? 4 : 11); k++) lit(x, CY + 61 + k, worn(x, paper ? 0.95 : 1)); }
      for (const w of s.words) { const x = Math.round(w.t * rate) + hx - scroll; if (x < 14 || x > hx) continue; for (let k = 0; k < 9; k++) put(x, CY + BORE + RAIL + 5 + k, w.news ? 1 : w.done ? 1 : 0.45, w.news ? red : white); }
      // the tools ride on the bar, and the hand wheel goes round
      const gap = Math.round(2.2 + FAT * jaw) + 2; for (const up of [-1, 1]) for (let k = 0; k < (up < 0 ? 80 : 57) - gap; k++) {
        const right = Math.min(10, 1 + k * 0.9), y = CY + up * (gap + k); for (let i = -6; i <= right; i++) { const tip = k < 3, seam = k > 16 && k % 9 === 0; lit(hx + 4 + i, y, tip ? 0.9 : i < -4 ? 1 : i > right - 1 ? 0.2 : seam ? 0.05 : (up < 0 ? 0.8 : 0.42) - i * 0.022 - (k & 1) * 0.12, tip && s.hot ? red : white); }
      }
      for (let y = -12; y <= 12; y++) for (let x = -12; x <= 12; x++) { const d = Math.hypot(x, y), a = Math.atan2(y, x) + scroll / 26, spoke = Math.abs(Math.sin(a * 1.5)) * d < 2 && d < 10; if (d > 12.4) continue; lit(hx + 4 + x, CY + 81 + y, d > 9.4 ? (d > 11.6 || d < 10 ? 0.3 : clamp(0.75 - (x + y) * 0.03)) : d < 3 ? (d < 1.3 ? 0.05 : 0.95) : spoke ? 0.7 : 0.02); }
      // sound in the air: near the throat it is what comes next, dot by dot
      for (const [x, y, r, b, h] of air) {
        const v = s.air(r / rate, b, h); if (v < 0.13) { if (h > 0.986) put(x, y, 0.3); continue; }
        const l = clamp(v * 1.35) * (1 - 0.5 * clamp(r / (W - hx))); put(x, y, l); if (v > 0.34) put(x + 1, y, l); if (v > 0.52) { put(x, y + 1, l); put(x + 1, y + 1, l * 0.8); }
      }
      for (let y = 20; y < 38; y++) { put(hx + 3, y, 1, red); put(hx + 4, y, 1, red); }
      g.putImageData(img, 0, 0); cost = lerp(cost, performance.now() - from, 0.1);
    };
    const size = () => { const w = canvas.clientWidth; if (!w) return; W = canvas.width = Math.round(w); canvas.height = HIGH; hx = Math.round(W * (W < 560 ? 0.72 : 0.775)); img = g.createImageData(W, HIGH); inks(); build(); me.onsize?.(); paint(last); };
    const loop = (t) => { raf = 0; if (!seen) return; const dt = clamp(t - last, 0, 100); last = t; me.tick(t, dt); paint(t); wake(); };
    const wake = () => { if (!raf && seen && me.busy()) raf = requestAnimationFrame(loop); };
    const me = { tick() {}, busy: () => false, wake() { if (!raf) last = performance.now(); wake(); }, paint: () => paint(last), size, get W() { return W; }, get hx() { return hx; }, get cost() { return cost; }, get seen() { return seen; } };
    canvas.style.height = HIGH + "px"; let was = 0;
    new ResizeObserver(() => { if (canvas.clientWidth !== was) { was = canvas.clientWidth; size(); } }).observe(canvas.parentElement);
    new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; if (seen) me.wake(); }).observe(canvas);
    new MutationObserver(() => { if (W) { inks(); build(); paint(last); } }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return me;
  };

  /* ================= the page around it ================= */
  const STYLE = `
.vo-tape{position:relative;touch-action:pan-y;cursor:grab;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:#0000}.vo-tape.held{cursor:grabbing}.vo-tape.fixed{cursor:default}
.vo-tape canvas{display:block;width:100%;image-rendering:pixelated}
.vo-now{position:absolute;top:-6px;transform:translateX(-50%);white-space:nowrap;color:var(--white);font-variant-numeric:tabular-nums}
.vo-words{position:relative;height:3.5em;margin-top:2px;overflow:hidden;-webkit-mask:linear-gradient(90deg,#0000,#000 56px);mask:linear-gradient(90deg,#0000,#000 56px)}
.vo-track{position:absolute;inset:0 auto auto 0;will-change:transform}.vo-track :is(span,s){position:absolute;top:0;white-space:pre;color:var(--dim)}.vo-track .f{color:var(--white)}
.vo-track s{top:1.65em;color:var(--dark);text-decoration:line-through}.vo-track s.on{color:var(--kick);text-decoration-thickness:2px}
.vo-line{position:relative;height:44px;margin:4px 8px 0 5px;cursor:pointer;touch-action:pan-y;--past:0%}
.vo-line::before,.vo-line::after{content:"";position:absolute;top:21px;left:0;height:2px;width:100%;background:var(--line)}.vo-line::after{width:var(--past);background:var(--red)}
.vo-line i{position:absolute;z-index:1;top:17px;width:10px;height:10px;margin-left:-5px;border-radius:50%;background:var(--red)}.vo-line i.wait{background:var(--line)}.vo-line i.now{top:14px;width:16px;height:16px;margin-left:-8px;left:var(--past)}
.vo-line:focus-visible{outline:0;animation:none}.vo-line:focus-visible .now{outline:2px solid var(--ink);outline-offset:4px}
.vo-say{margin-top:6px;color:var(--white);min-height:1.65em}
.vo-under{display:grid;margin-top:var(--g4)}.vo-under>*{grid-area:1/1}.vo-under>.off{visibility:hidden}
.vo-pairs{display:flex;flex-wrap:wrap;gap:8px 26px;align-content:start;align-items:baseline}.vo-pairs button{position:relative;color:var(--dim)}.vo-pairs button::before{content:"";position:absolute;inset:-10px -10px}.vo-pairs s{text-decoration-color:var(--dark)}.vo-pairs button:hover :is(s,b){color:var(--white)}.vo-pairs [aria-current=true] s{color:var(--kick);text-decoration-color:currentColor}.vo-pairs .wait b{color:var(--dim)}
.vo-own{display:grid;grid-template-columns:auto minmax(0,1fr);gap:16px 32px;align-items:start}
.vo-own .push{min-width:252px;min-height:56px;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}.vo-key{flex:none;width:44px;margin:-4px -2px -4px -8px}.vo-key canvas{display:block;width:44px;image-rendering:pixelated}.push span:last-child{margin-inline-start:auto}
.vo-mine{height:4.95em;overflow-y:auto;scrollbar-width:none}.vo-mine.long{-webkit-mask:linear-gradient(#0000,#000 1.65em);mask:linear-gradient(#0000,#000 1.65em)}.vo-mine p{color:var(--dim)}.vo-mine p b{color:var(--white)}
@media(max-width:640px){.vo-own{grid-template-columns:minmax(0,1fr)}.vo-say{min-height:4.95em}.vo-under{margin-top:24px}.vo-mine{height:6.6em}.vo-pairs{gap:14px 20px}}`;

  window.Voice = (host) => {
    if (!document.getElementById("vo-style")) { const s = document.createElement("style"); s.id = "vo-style"; s.textContent = STYLE; document.head.append(s); }
    host.innerHTML = `<div class="bar-top"><div class="tabs" aria-label="whose voice"></div><button class="act" type="button">replay</button></div><p class="cap"></p>
<div class="vo-tape"><canvas aria-hidden="true"></canvas><span class="tiny vo-now" aria-hidden="true"></span></div><div class="vo-words" aria-hidden="true"><div class="vo-track"></div></div>
<div class="vo-line" role="slider" tabindex="0" aria-label="the time in the sound. arrow keys go from guess to guess" aria-valuemin="0"></div>
<p class="vo-say" role="status"><span class="stamp"></span> <span></span></p>
<div class="vo-under"><div class="vo-pairs"></div><div class="vo-own"><button class="push" type="button"><i></i><span class="vo-key" hidden><canvas aria-hidden="true"></canvas></span><b></b><span></span></button><div class="vo-mine"><p></p></div></div></div>`;
    const $ = (q) => host.querySelector(q), tape = $(".vo-tape"), canvas = $("canvas"), track = $(".vo-track"), line = $(".vo-line"), say = $(".vo-say"), cap = $(".cap"), again = $(".act"), push = $(".push"), mine = $(".vo-mine p"), pairs = $(".vo-pairs"), now = $(".vo-now");
    // three lines of your words. more than that: they fade at the top, and a wheel, a finger or the keys reach the rest
    const mark = () => { const box = mine.parentElement, long = box.scrollHeight > box.clientHeight + 2; box.classList.toggle("long", long && box.scrollTop > 2); if (long) { box.tabIndex = 0; box.setAttribute("role", "region"); box.setAttribute("aria-label", "what it heard"); } else box.removeAttribute("tabindex"); }; mine.parentElement.addEventListener("scroll", mark);
    const REC = recorded(), pic = Picture(canvas, (t) => look(t)); pairs.innerHTML = `<span class="stamp">${REC.fixes.length} taken back</span>` + REC.fixes.map((f) => `<button type="button" aria-label="at ${sec(f.ms)} it took back ${esc(f.was)} and wrote ${esc(f.is)}. go there"><s>${esc(f.was)}</s> <b>${esc(f.is)}</b></button>`).join("");
    const WASM = 843878, SPEAKS = { en: "English", ru: "Russian", uk: "Ukrainian" }, NAMES = Ear.langs.map((l) => SPEAKS[l]), lang = navigator.languages.map((l) => l.slice(0, 2)).find((l) => SPEAKS[l]) || "en", TONGUE = SPEAKS[lang], able = Ear.able(), SIZE = `${Math.round((Ear.bytes + WASM) / 1e6)} MB`, OPTION = /Mac/.test(navigator.platform) ? "right Option" : "right Alt";
    let tab = "recording", run = REC, own = null, turn = null, coming = null, live = false, latched = false, down = 0, yours = Run(), held = null, playing = false, seen = false, rate = 0.2, ch = 9.3, jaw = 0, rest = 0, sweep = 0, shown = "", told = "";
    const place = { recording: calm.matches ? REC.fixes[2].ms : 0, voice: 0 }; let ms = place.recording;

    /* ---- the picture asks what to show ---- */
    const news = () => { const k = at(run, ms), s = run.steps[k]; if (playing || live) return run.fixes.filter((f) => f.ms <= ms && ms - f.ms < NEWS); return s.fixes; };
    let xs = [], laid = "";
    const lay = (all) => { const key = all.join(" ") + rate + ch + run.time.length; if (key === laid) return; laid = key; let x = 0; xs = all.map((w, i) => { const a = Math.max(x, (run.time[i] ?? run.end) * rate); x = a + (w.length + 0.9) * ch; return a; }); };
    const look = () => {
      const step = run.steps[at(run, ms)], fresh = news(), first = ms - pic.hx / rate - 400;
      return { run, ms, rate, jaw, rest, sweep: sweep > 0, hot: playing || live, news: fresh, words: step.all.map((w, i) => ({ t: run.time[i], done: i < step.done, news: fresh.some((f) => f.i === i) })).filter((w) => w.t > first),
        air: coming ? (r, b, h) => (h < 0.25 && ((h * 40 + (performance.now() + r * 5) / 210) % 4) < 0.5 ? 0.6 : 0)
          : live ? (r, b) => { const row = run.spec.at(-1); return row ? row[b] / 255 * (0.55 + 0.45 * Math.sin(r / 22 + ms / 34)) : 0; }
          : (r, b) => (run.spec[Math.floor((ms + r) / HOP)]?.[b] ?? 0) / 255 };
    };
    const slide = (dt = 0) => {
      const to = run.steps[at(run, ms)].rest, a = run.level[Math.floor(ms / HOP)] ?? 0; jaw = calm.matches || !dt ? a : lerp(jaw, a, clamp(dt / 45));
      if (to < rest || calm.matches || !dt) { rest = to; sweep = 0; } else if (rest < to) { if (!sweep) sweep = to - rest; rest = Math.min(to, rest + sweep * dt / move.T.arrive); if (rest === to) sweep = 0; }
    };
    pic.tick = (t, dt) => { if (playing) { ms += dt; if (ms >= run.end + 500) { ms = run.end; playing = false; } } else if (live && turn?.open) listen(); slide(dt); write(); };
    pic.busy = () => playing || live || !!coming || (!calm.matches && rest < run.steps[at(run, ms)].rest);
    pic.onsize = () => { rate = pic.W < 560 ? 0.165 : 0.2; const s = document.createElement("span"); s.textContent = "0".repeat(20); track.append(s); ch = s.getBoundingClientRect().width / 20 || 9.3; s.remove(); laid = shown = ""; room(); if (seen || calm.matches || tab === "voice") write(); };

    /* ---- the words, the line and the reading ---- */
    const tell = (stamp, words) => { const key = stamp + words; if (key === told) return; told = key; say.firstElementChild.textContent = stamp; say.lastElementChild.innerHTML = words; };
    const q = (w) => `"${esc(w)}"`, reading = () => {
      const k = at(run, ms), s = run.steps[k], busy = playing || live, close = run.steps.findLast((x) => x.closed && x.ms <= ms), fix = news().at(-1), last = !live && k === run.steps.length - 1;
      if (last && s.closed) return run === REC ? tell("final", "that is all of it.") : tell("final", yours.sum || "that was all.");
      if (busy && close && ms - close.ms < NEWS && !(fix && fix.ms > close.ms) || !busy && s.closed) return tell("final", "the sentence ended, so it went over it again.");
      if (fix) return tell("corrected", `it wrote ${q(fix.was)}. ${sec(fix.after)} later it was ${q(fix.is)}.`);
      const guess = s.all.slice(s.done); if (guess.length) return tell("guess", `it wrote ${q(bare(guess.at(-1)))}.`);
      if (live) return tell("listening", s.all.length ? "go on." : "speak now."); tell("guess", run.steps.some((x) => x.all.length) ? `none yet. the first one comes after ${sec(run.steps.find((x) => x.all.length).ms)}.` : "none yet.");
    };
    const span = () => Math.max(run.end, run === REC ? 0 : 10000), write = () => {
      const k = at(run, ms), step = run.steps[k], fresh = news(), scroll = Math.round(ms * rate), left = scroll - pic.hx, all = step.all; lay(all);
      track.style.transform = `translateX(${pic.hx - scroll}px)`; now.style.left = pic.hx + 4 + "px"; now.textContent = sec(ms, 1); line.style.setProperty("--past", (tab === "voice" && coming ? coming.part : clamp(ms / span())) * 100 + "%");
      let a = xs.findIndex((x, i) => x + (all[i].length + 1) * ch > left); if (a < 0) a = all.length; const old = run.fixes.filter((f) => f.ms <= ms && f.i >= a && f.i < all.length), key = [tab, k, a, fresh.length, old.length, live].join();
      if (key !== shown) {
        const forward = shown.startsWith(`${tab},${k - 1},`) && (playing || live), n = k ? run.steps[k - 1].all.length : 0; shown = key; let end = 0;
        track.innerHTML = all.slice(a).map((w, i) => `<span${a + i < step.done ? ' class="f"' : ""} style="left:${xs[a + i].toFixed(1)}px">${esc(w)}</span>`).join("") + old.map((f) => { const x = Math.max(end, xs[f.i]); end = x + (f.was.length + 1) * ch; return `<s${fresh.includes(f) ? ' class="on"' : ""} style="left:${x.toFixed(1)}px">${esc(f.was)}</s>`; }).join("");
        if (forward) [...track.querySelectorAll("span")].slice(Math.max(0, n - a)).forEach((el) => move.play(el, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }], move.T.answer, 3));
        // the same words as text: white is final, grey can still change
        const html = `<b>${esc(all.slice(0, step.done).join(" "))}</b> ${esc(all.slice(step.done).join(" "))}`; if (tab === "recording") [...pairs.querySelectorAll("button")].forEach((b, i) => { b.setAttribute("aria-current", fresh.includes(REC.fixes[i])); b.classList.toggle("wait", REC.fixes[i].ms > ms); }); else if (own) { mine.innerHTML = all.length ? html : live ? "" : `or hold your own ${OPTION} key.`; const box = mine.parentElement; if (live) box.scrollTop = 1e6; mark(); }
        line.innerHTML = run.fixes.map((f) => `<i${f.ms > ms ? ' class="wait"' : ""} style="left:${f.ms / span() * 100}%"></i>`).join("") + '<i class="now"></i>';
        line.setAttribute("aria-valuemax", run.steps.length - 1); line.setAttribute("aria-valuenow", k); line.setAttribute("aria-valuetext", `${sec(ms, 1)}. final: ${all.slice(0, step.done).join(" ") || "nothing yet"}. guess: ${all.slice(step.done).join(" ") || "none"}`);
      }
      if (tab === "recording" || live || (own && !yours.asks && yours.steps.length > 1)) reading();
      const label = calm.matches ? "next" : playing ? "stop" : "replay"; if (again.textContent !== label) again.textContent = label;
      again.style.visibility = run.steps.length > 1 && !live && (!calm.matches || run.fixes.length) ? "" : "hidden"; say.setAttribute("aria-live", playing || live ? "off" : "polite"); tape.classList.toggle("fixed", live || !run.end);
    };
    const show = () => { slide(0); write(); pic.paint(); }, go = (to) => { playing = false; ms = clamp(to, 0, run.end); show(); };
    const play = (from = 0) => { if (live) return; if (calm.matches) return go((run.fixes.find((f) => f.ms > ms) || run.fixes[0] || run.steps.at(-1)).ms); playing = true; seen = true; ms = from; rest = 0; show(); pic.wake(); };

    /* ---- your hand on the tape, on the line, and the keys ---- */
    again.onclick = () => { seen = true; if (playing) go(ms); else play(); };
    [...pairs.querySelectorAll("button")].forEach((b, i) => { b.onclick = () => { seen = true; go(REC.fixes[i].ms); }; });
    const grab = (el, begin, drag) => {
      el.addEventListener("pointerdown", (e) => { if (e.button || live || !run.end) return; seen = true; held = { el, x: e.clientX, ms }; tape.classList.add("held"); begin(e); try { el.setPointerCapture(e.pointerId); } catch { /* fine without */ } });
      el.addEventListener("pointermove", (e) => { if (held?.el === el) drag(e); }); for (const n of ["pointerup", "pointercancel"]) el.addEventListener(n, () => { held = null; tape.classList.remove("held"); });
    };
    grab(tape, () => go(ms), (e) => go(held.ms - (e.clientX - held.x) / rate));
    const onLine = (e, near) => { const b = line.getBoundingClientRect(), to = (e.clientX - b.left) / b.width * span(), dot = near && run.fixes.find((f) => Math.abs(f.ms - to) / span() * b.width < 14); go(dot ? dot.ms : to); }; grab(line, (e) => onLine(e, true), (e) => { if (Math.abs(e.clientX - held.x) > 3) onLine(e, true); });
    line.addEventListener("keydown", (e) => {
      if (live) return; const k = at(run, ms), end = run.steps.length - 1, to = { ArrowRight: k + 1, ArrowUp: k + 1, ArrowLeft: k - (ms > run.steps[k].ms ? 0 : 1), ArrowDown: k - 1, Home: 0, End: end }[e.key];
      if (to !== undefined) { e.preventDefault(); seen = true; go(run.steps[clamp(to, 0, end)].ms); } else if ([" ", "Enter"].includes(e.key)) { e.preventDefault(); if (!e.repeat && run.steps.length > 1) again.click(); } else if (e.key === "Escape" && playing) go(ms);
    });

    /* ================= your own voice: tinyasr itself, here in the page ================= */
    const caption = (which, has) => {
      const [grey, white] = which === "recording" ? ["a real run on a computer voice, without sound.", "drag the tape."] : !able ? [`this ${location.protocol === "file:" ? "page was opened as a file, so it" : "browser"} cannot run the engine.`, "watch the recording."]
        : has ? ["nothing you say leaves this page.", "hold the key and speak."] : [`the same engine, for ${NAMES.slice(0, -1).join(", ")} and ${NAMES.at(-1)}.`, `load it, ${SIZE}.`];
      cap.innerHTML = `${grey} <b>${white}</b>`;
    }, captions = () => caption(tab, own);
    // the longest caption keeps its room, so nothing below it ever moves
    const room = () => { cap.style.minHeight = ""; let h = 0; for (const [a, b] of [["recording"], ["voice"], ["voice", true]]) { caption(a, b); h = Math.max(h, Math.ceil(cap.getBoundingClientRect().height)); } cap.style.minHeight = h + "px"; captions(); };
    let G = null, up = Keycap.REST; const cap3 = $(".vo-key"), key = Ink.screen(cap3.firstElementChild, { dot: 1, height: 38, smooth: true, draw(p, t, dt) {
      if (!G) { const s = 14; G = { S: s, cx: p.w >> 1, cy: 23, cap: Keycap.bake(s, Keycap.capShape, -0.52, 1.4, 1.02), bed: Keycap.bake(s, Keycap.bedShape, -0.8, 1.2, Keycap.PLATE + 0.02) }; }
      const to = live ? Keycap.DOWN : Keycap.REST; up = calm.matches ? to : up < to ? Math.min(to, up + dt * 0.006) : Math.max(to, up - dt * 0.013); Keycap.draw(p, G, up);
    } });
    const button = () => {
      const [dot, , name, note] = push.children; cap3.hidden = !own; dot.hidden = !!own; 
      name.textContent = !able ? "watch the recording" : own ? (live ? (latched ? "tap to stop" : "let go to stop") : "hold and speak") : coming ? "stop" : "load it"; note.textContent = !able || own ? "" : coming ? Math.floor(coming.part * 100) + "%" : SIZE;
      if (!own) mine.textContent = able ? "once. your browser keeps it." : ""; else if (calm.matches) key.redraw();
    };
    const idle = () => { if (tab !== "voice") return; if (!able) tell("not here", "the recording is a run of the same engine."); else if (own) tell("ready", "the microphone is off."); else tell("not loaded", "nothing has been fetched yet."); };
    const fetchIt = async () => {
      const me = coming = { part: 0, off: new AbortController() }; let was = -1;
      const step = () => { const n = Math.floor(me.part * 100); if (n === was || tab !== "voice") return; was = n; button(); tell("coming", `it is coming, ${n}%. nothing you say will leave this page.`); if (calm.matches) show(); }; me.step = () => { was = -1; step(); }; step(); pic.wake();
      try {
        const engine = await Ear.load({ base: host.dataset.ear, lang, signal: me.off.signal, onprogress: ({ done, total }) => { me.part = done / total; step(); } });
        if (coming !== me) return engine.free(); coming = null; own = engine; shown = ""; captions(); button(); if (tab === "voice") { idle(); show(); }
      } catch { if (coming !== me) return; coming = null; button(); if (tab === "voice") { show(); tell("not here", "it did not arrive. check your connection and press load again."); } }
    };
    // what the picture keeps of your voice: how loud, and which tones. the sound itself is never kept
    const listen = () => {
      const { room, node, wave, bins, loud, from, peak } = turn, t = (room.currentTime - from) * 1000, n = Math.floor(t / HOP), per = Math.round(room.sampleRate * HOP / 1000); ms = Math.max(ms, t); run.end = Math.max(run.end, ms); if (run.level.length > n) return;
      wave.getFloatTimeDomainData(loud); node.getFloatFrequencyData(bins); const hz = room.sampleRate / 2 / bins.length, row = new Uint8Array(BANDS);
      for (let b = 0; b < BANDS; b++) { const f = 90 * 80 ** (b / BANDS), g = 90 * 80 ** ((b + 1) / BANDS); let top = -200; for (let i = Math.floor(f / hz); i <= Math.ceil(g / hz); i++) top = Math.max(top, bins[i] ?? -200); row[b] = clamp((top + 88 + b * 0.4) / 52) * 255; }
      for (let i = run.level.length; i <= n; i++) { const b = Math.max(per, loud.length - (n - i) * per); let s = 0; for (let j = b - per; j < b; j++) s += loud[j] * loud[j]; const v = Math.sqrt(s / per); turn.peak = Math.max(0.03, turn.peak * 0.9985, v); run.level.push(v < 0.0015 ? 0 : clamp((v / turn.peak) ** 0.75) * 0.95); run.spec.push(row); }
    };
    const talk = () => {
      const me = turn = { open: false, peak: 0.03 }; playing = false; run = yours = Run(); ms = 0; rest = 0; live = true; latched = false; shown = laid = ""; button(); show(); tell("asking", "your browser opens the microphone."); pic.wake();
      own.start((e) => { if (turn !== me) return; const mine = me.open ? Math.max(ms, 1) : 1; add(yours, mine, e.final, e.guess, e.times); if (e.lost) return stop(); if (calm.matches || !pic.seen) show(); }, (room, source) => {
        const make = (size, soft) => { const n = room.createAnalyser(); n.fftSize = size; n.smoothingTimeConstant = soft; source.connect(n); return n; }; const node = make(1024, 0.35), wave = make(8192, 0);
        Object.assign(me, { room, node, wave, bins: new Float32Array(node.frequencyBinCount), loud: new Float32Array(8192), from: room.currentTime });
      }).then((on) => { if (!on || turn !== me) return; me.open = true; me.beat = setInterval(() => { if (turn !== me) return clearInterval(me.beat); listen(); if (calm.matches) show(); }, calm.matches ? 160 : 40); told = ""; button(); show(); })
        .catch(() => { if (turn !== me) return; off(); yours.asks = true; show(); tell("no microphone", "the browser gave no microphone. allow it beside the address, then hold the key again."); });
    };
    const off = () => { clearInterval(turn?.beat); turn = null; live = latched = false; button(); };
    const stop = async () => {
      if (!live) return; const engine = own, mine = yours; if (turn.open) listen(); off(); mine.asks = true; ms = mine.end; write(); tell("off", "the microphone is off. it goes over the last sentence once more.");
      try {
        const text = await engine.stop(), words = text.split(/\s+/).filter(Boolean), { sound, busy } = engine.stats || {}; if (own !== engine || yours !== mine) return;
        if (words.length) { add(mine, mine.end, words, []).closed = true; mine.steps.at(-1).rest = mine.end; mine.sum = `${words.length} ${words.length === 1 ? "word" : "words"}. ${(sound / 1000).toFixed(1)} seconds of speech took this browser ${(busy / 1000).toFixed(1)} seconds.`; mine.asks = false; }
        if (tab !== "voice") return; ms = mine.end; shown = ""; write(); pic.wake(); if (calm.matches) show(); if (!words.length) tell("no words", "it heard no words. come closer and try again.");
      } catch { if (own === engine) leave(); }
    };
    const leave = () => { off(); own?.free(); own = null; yours = Run(); place.voice = 0; captions(); button(); if (tab === "voice") { run = yours; ms = 0; shown = laid = ""; show(); tell("stopped", "the engine went away. press load to get it back."); } };

    // hold to talk, a tap keeps it on, the next tap ends it. the app works the same way
    const press = () => { if (down || !own || tab !== "voice") return; down = performance.now(); if (live) { stop(); down = -1; return; } talk(); };
    const lift = () => { const was = down; down = 0; if (was <= 0 || !live) return; if (!turn.open || performance.now() - was < TAP) { latched = true; button(); } else stop(); }; // while the browser is still asking, it stays on
    push.addEventListener("pointerdown", (e) => { if (e.button || !own) return; try { push.setPointerCapture(e.pointerId); } catch { /* fine without */ } press(); });
    push.addEventListener("pointerup", lift); push.addEventListener("pointercancel", lift); push.addEventListener("contextmenu", (e) => own && e.preventDefault()); push.addEventListener("blur", () => down && lift());
    push.addEventListener("keydown", (e) => { if (own && [" ", "Enter"].includes(e.key)) { e.preventDefault(); if (!e.repeat) press(); } }); push.addEventListener("keyup", (e) => { if (own && [" ", "Enter"].includes(e.key)) { e.preventDefault(); lift(); } });
    push.addEventListener("click", (e) => {
      if (!able) return choose(0, true, true); if (own) { if (!e.detail && !live && !down && e.pointerType === "") { /* a screen reader presses without a key */ talk(); latched = true; button(); } return; }
      if (coming) { const c = coming; coming = null; c.off.abort(); button(); show(); idle(); } else fetchIt();
    });
    addEventListener("keydown", (e) => { if (e.code === "AltRight" && !e.repeat && own && tab === "voice" && pic.seen) press(); else if (e.key === "Escape" && live) { down = 0; stop(); } else if (e.altKey && e.code !== "AltRight" && down) { down = 0; stop(); } });
    addEventListener("keyup", (e) => { if (e.code === "AltRight") lift(); }); addEventListener("blur", () => { if (down) lift(); });
    addEventListener("pagehide", () => live && stop()); document.addEventListener("visibilitychange", () => { if (document.hidden && live) { down = 0; stop(); } });

    /* ---- whose voice ---- */
    const pick = (v) => {
      place[tab] = ms; if (live) { down = 0; stop(); } if (playing) { playing = false; place[tab] = run.end; } tab = v; run = v === "recording" ? REC : yours; ms = Math.min(place[v], run.end); if (v === "voice") seen = true; shown = laid = told = "";
      pairs.classList.toggle("off", v !== "recording"); $(".vo-own").classList.toggle("off", v !== "voice"); captions(); button(); show(); if (v === "voice") { if (coming) coming.step(); else if (yours.steps.length < 2) idle(); }
    };
    const choose = Ink.tabs($(".tabs"), [["recording", "recording"], ["voice", "your voice"]], pick);
    // it runs once by itself, when it is first seen
    new IntersectionObserver((e) => { const yes = e.at(-1).isIntersecting; if (yes && !seen && !calm.matches && tab === "recording") play(); else if (!yes && playing) go(run.end); }, { threshold: 0.6 }).observe(canvas);
    calm.addEventListener("change", () => { if (calm.matches && playing) go(ms); captions(); show(); });
    document.fonts.ready.then(() => pic.W && pic.onsize());

    return {
      choose: (v) => choose(v === "voice" ? 1 : 0), stop: () => { if (playing) go(ms); if (live) { down = 0; return stop(); } }, play, go, FIX: REC.fixes.map((f) => [f.ms, f.was, f.is]),
      get state() { const k = at(run, ms), s = run.steps[k]; return { tab, ms, end: run.end, playing, step: k, steps: run.steps.length, final: s.done, said: s.all.length, text: s.all.join(" "), rest, fixes: run.fixes.length, live, latched, open: !!turn?.open, able, own: !!own, coming: coming ? coming.part : null, time: run.time, loud: Math.max(0, ...run.level.slice(-25)), jaw, cost: pic.cost }; },
    };
  };
})();
