/* Ink: shared drawing kit. Classic script, so pages also open from file://. Exposes window.Ink. */
(() => {
  // 8x8 ordered dither, thresholds in 0..1
  let m = [[0]];
  while (m.length < 8) {
    const n = m.length;
    m = Array.from({ length: n * 2 }, (_, y) => Array.from({ length: n * 2 }, (_, x) => 4 * m[y % n][x % n] + [[0, 2], [3, 1]][+(y >= n)][+(x >= n)]));
  }
  const BAYER = m.map((r) => r.map((v) => (v + 0.5) / 64));
  const hash = (n) => { const s = Math.sin(n * 91.7 + 11.3) * 47453.21; return s - Math.floor(s); };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (t) => 1 - (1 - clamp(t)) ** 3;
  // stands still when the system asks for it, or when the page does: calm.hold(true). used like the media query itself
  const wish = matchMedia("(prefers-reduced-motion: reduce)"), told = []; let held = null;
  const calm = { get matches() { return held ?? wish.matches; }, addEventListener: (_, f) => told.push(f), hold(v) { held = v; told.forEach((f) => f()); } }; wish.addEventListener("change", () => held ?? told.forEach((f) => f()));
  const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const pack = (hex) => { const v = parseInt(hex.slice(1), 16); return ((255 << 24) | ((v & 255) << 16) | (((v >> 8) & 255) << 8) | (v >> 16)) >>> 0; };
  let tones, paper = false, sheet;
  // asked before every picture: a page that remembers the paper turns to it after this file has run
  const readTones = () => { const now = document.documentElement.dataset.theme || "dark"; if (now === sheet) return; sheet = now; paper = now === "paper"; tones = { w: ["--w1", "--w2", "--w3"].map((n) => pack(css(n))), r: ["--r1", "--r2", "--r3"].map((n) => pack(css(n))) }; };

  /**
   * A dithered picture. `draw(p, t, dt)` runs about 25 times a second, only while on screen.
   * With reduced motion (or live:false) nothing loops: call `redraw()` after a state change.
   * `smooth` draws every frame, and falls back to 25 by itself where the machine is too slow for it.
   * Coordinates are in dots (1 dot = `dot` CSS px); p.w and p.h are the size in dots.
   */
  function screen(canvas, { dot = 2, height, draw, live = true, smooth = false }) {
    const g = canvas.getContext("2d");
    let img, px, seen = false, raf = 0, last = 0, gap = smooth ? 12 : 38, cost = 0;
    const p = {
      w: 0, h: 0, dot,
      get paper() { return paper; },
      /** light 0..1 in ink "w" (paper white) or "r" (blood); dithers between nothing and three tones */
      put(x, y, light, ink = "w") {
        x |= 0; y |= 0;
        if (x < 0 || y < 0 || x >= p.w || y >= p.h) return;
        const v = clamp(light, 0, 0.999) * 3, n = Math.floor(v) + (v % 1 > BAYER[y & 7][x & 7] ? 1 : 0);
        if (n) px[y * p.w + x] = tones[ink][n - 1];
      },
      /** a lit solid surface: like put, but on paper the shade is printed instead of the light */
      lit(x, y, light, ink) { p.put(x, y, paper ? 1 - clamp(light) * 0.96 : light, ink); },
      /** one solid dot, tone 1..3 */
      dotAt(x, y, tone = 3, ink = "w") { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < p.w && y < p.h) px[y * p.w + x] = tones[ink][tone - 1]; },
      /** back to the bare ground */
      cut(x, y) { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < p.w && y < p.h) px[y * p.w + x] = 0; },
      /** fills a box; light is a number or (u, v, x, y) => number, u and v from 0 to 1 */
      box(x, y, w, h, light, ink) {
        const f = typeof light === "function";
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) p.put(x + i, y + j, f ? light(i / w, j / h, x + i, y + j) : light, ink);
      },
      /** a lit ball, light from the top left */
      ball(cx, cy, r, ink = "w", power = 1) {
        for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
          const d = (x * x + y * y) / (r * r);
          if (d > 1) continue;
          p.lit(cx + x, cy + y, clamp((-x / r * 0.55 - y / r * 0.5 + Math.sqrt(1 - d) * 0.62) * power, 0.02), ink);
        }
      },
      line(x0, y0, x1, y1, tone = 2, ink) {
        const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
        for (let i = 0; i <= n; i++) p.dotAt(Math.round(lerp(x0, x1, i / n)), Math.round(lerp(y0, y1, i / n)), tone, ink);
      },
      /** a soft pool of dots under a thing standing at cx */
      shadow(cx, y, w, ink = "w", power = 0.3) {
        for (let j = 0; j < 9; j++) for (let x = -w; x <= w; x++) p.put(cx + x, y + j, power * (1 - (x / w) ** 2) * (1 - Math.abs(j - 3) / 6), ink);
      },
      /** wet ground: repeats what stands above row y, squeezed, fading, pulled sideways by wave(j) */
      mirror(y, depth, wave = () => 0, squeeze = 1.7) {
        for (let j = 0; j < depth && y + j < p.h; j++) {
          const from = Math.round(y - 1 - j * squeeze) * p.w, to = (y + j) * p.w, dx = Math.round(wave(j)), keep = 0.62 * (1 - j / depth); if (from < 0) return;
          for (let x = 0; x < p.w; x++) { const v = x + dx >= 0 && x + dx < p.w ? px[from + x + dx] : 0; if (v && keep > BAYER[(y + j) & 7][x & 7]) px[to + x] = v; }
        }
      },
      /** still specks in the air */
      dust(n = 40, seed = 1, tone = 2) { for (let i = 0; i < n; i++) p.dotAt(hash(i * 3 + seed) * p.w, hash(i * 7 + seed * 5) * p.h, hash(i + seed) > 0.7 ? 3 : tone); },
    };
    const paint = (t, dt) => { if (!px) return; readTones(); px.fill(0); draw(p, t, dt); g.putImageData(img, 0, 0); };
    const size = () => {
      const w = canvas.clientWidth;
      if (!w) return;
      const h = typeof height === "function" ? height(w) : height;
      p.w = canvas.width = Math.ceil(w / dot); p.h = canvas.height = Math.ceil(h / dot);
      canvas.style.height = h + "px";
      img = g.createImageData(p.w, p.h); px = new Uint32Array(img.data.buffer);
      paint(last, 0);
    };
    const loop = (t) => {
      if (!seen) return;
      raf = requestAnimationFrame(loop);
      if (t - last < gap) return;
      const dt = Math.min(100, t - last), from = performance.now();
      last = t; paint(t, dt); if (smooth) { cost = lerp(cost, performance.now() - from, 0.1); gap = cost > 11 ? 38 : cost < 7 ? 12 : gap; }
    };
    const start = () => { cancelAnimationFrame(raf); if (seen && live && !calm.matches) raf = requestAnimationFrame(loop); };
    let was = 0;
    // reserve the room at once: observers sleep in frames that are off screen
    if (canvas.clientWidth) canvas.style.height = (typeof height === "function" ? height(canvas.clientWidth) : height) + "px";
    new ResizeObserver(() => { if (canvas.clientWidth !== was) { was = canvas.clientWidth; size(); } }).observe(canvas.parentElement);
    new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; start(); }).observe(canvas);
    calm.addEventListener("change", start);
    new MutationObserver(() => paint(last, 0)).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const at = (e) => { const b = canvas.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width) * p.w, y: ((e.clientY - b.top) / b.height) * p.h }; };
    return { p, at, resize: size, redraw: () => paint(last, 0), get time() { return last; }, get cost() { return cost; } };
  }

  /** Tabs with arrow keys. names: strings, or [value, label]. pick(value, index, byUser) */
  function tabs(box, names, pick, first = 0) {
    box.setAttribute("role", "tablist");
    const all = names.map((n) => {
      const [v, label] = Array.isArray(n) ? n : [n, n], b = document.createElement("button");
      b.type = "button"; b.textContent = label; b.dataset.v = v; b.setAttribute("role", "tab");
      return b;
    });
    box.replaceChildren(...all);
    let was = -1;
    const choose = (i, focus, user) => {
      if (user && was >= 0 && was !== i) slide(all[was], all[i], "::after");
      was = i;
      all.forEach((b, j) => { b.setAttribute("aria-selected", i === j); b.tabIndex = i === j ? 0 : -1; });
      if (focus) all[i].focus();
      pick(all[i].dataset.v, i, !!user);
    };
    all.forEach((b, i) => {
      b.onclick = () => choose(i, false, true);
      b.onkeydown = (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); choose((i + d + all.length) % all.length, true, true); } };
    });
    choose(first);
    return choose;
  }

  /* ---- small motions. three lengths: answer 90, move 180, arrive 250. hard steps, and nothing at all when motion is unwanted ---- */
  const T = { answer: 90, move: 180, arrive: 250 };
  const play = (el, frames, ms, steps, pseudo) => { if (calm.matches || !el.animate) return; try { return el.animate(frames, { duration: ms, easing: steps ? `steps(${steps}, end)` : "cubic-bezier(.22,1,.36,1)", pseudoElement: pseudo }); } catch { /* an old browser just skips it */ } };
  /** the mark of what is chosen travels from the old place to the new one */
  function slide(from, to, pseudo) {
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect(); if (!a.width || !b.width) return;
    play(to, [{ transformOrigin: "0 50%", transform: `translate(${a.left - b.left}px,${a.top - b.top}px) scaleX(${a.width / b.width})` }, { transformOrigin: "0 50%", transform: "none" }], T.move, 6, pseudo);
  }
  /** a strip lands: every row of it comes in at its own length, then all of them stand at the edge */
  const TORN = "polygon(38% 0,100% 0,100% 100%,62% 100%,62% 84%,24% 84%,24% 67%,71% 67%,71% 50%,45% 50%,45% 34%,83% 34%,83% 17%,38% 17%)";
  const land = (el) => play(el, [{ clipPath: TORN }, { clipPath: "inset(-4px)" }], T.arrive, 5, "::before");
  /** a word on a button is typed, not swapped */
  const typed = (el) => play(el, [{ clipPath: "inset(-6px 100% -6px -6px)" }, { clipPath: "inset(-6px -6px -6px -6px)" }], T.move, 6);
  const known = new WeakMap(), look = () => {
    for (const el of document.querySelectorAll(".stamp")) { const k = el.closest("[data-land]") || el.parentElement, t = el.textContent; if (known.has(k) && known.get(k) !== t && t) land(el); known.set(k, t); }
    for (const el of document.querySelectorAll(".act,.btn")) { const t = el.textContent; if (known.has(el) && known.get(el) !== t) typed(el); known.set(el, t); }
  };
  addEventListener("DOMContentLoaded", () => {
    look(); new MutationObserver(look).observe(document.body, { childList: true, characterData: true, subtree: true });
    // the small arrow of a caption nudges twice, once, when it is first seen
    const seen = new IntersectionObserver((es) => es.forEach((e) => { if (!e.isIntersecting) return; seen.unobserve(e.target); setTimeout(() => play(e.target, [{ transform: "none" }, { transform: "translateX(5px)" }, { transform: "none" }, { transform: "translateX(5px)" }, { transform: "none" }], 900, 3, "::before"), 500); }), { threshold: 1 });
    document.querySelectorAll(".cap").forEach((c) => { const b = c.querySelector("b"); if (b) seen.observe(b); });
  });

  readTones();
  // Inside index.html: report the height, follow the theme.
  if (window.parent !== window) {
    document.documentElement.classList.add("framed");
    if (location.hash === "#lite") document.documentElement.classList.add("lite");
    addEventListener("message", (e) => { if (e.source === window.parent && ["dark", "paper"].includes(e.data?.inkTheme)) document.documentElement.dataset.theme = e.data.inkTheme; });
    new MutationObserver(() => window.parent.postMessage({ inkSheet: document.documentElement.dataset.theme || "dark" }, "*")).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    // Browsers pause ResizeObserver in frames that are off screen, so also report once on load and once the fonts are in.
    const report = () => window.parent.postMessage({ inkHeight: Math.ceil(document.body.getBoundingClientRect().height) }, "*");
    addEventListener("load", () => { report(); document.fonts.ready.then(report); new ResizeObserver(report).observe(document.body); });
  }
  // the torn edge of a stamp and of a big word: noise that pushes the edge about, drawn by the browser itself
  const tear = (id, seed, size, far) => `<filter id="${id}" x="-12%" y="-25%" width="124%" height="150%"><feTurbulence type="fractalNoise" baseFrequency="${size}" numOctaves="2" seed="${seed}"/><feDisplacementMap in="SourceGraphic" scale="${far}" xChannelSelector="R" yChannelSelector="G"/></filter>`;
  document.body.insertAdjacentHTML("beforeend", `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${tear("torn-1", 7, ".055 .085", 3.6)}${tear("torn-2", 23, ".055 .085", 3.6)}${tear("torn-big", 4, ".03 .05", 4)}</svg>`);

  window.Ink = { BAYER, hash, clamp, lerp, ease, calm, css, screen, tabs, move: { T, play, slide, land, typed } };
})();
