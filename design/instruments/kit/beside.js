/* Beside the others: what six ways to dictate on a Mac weigh, drawn by true area at one scale, all from one corner, in dots of 1 KB each where there is room. Red is ours.
   Every figure comes from kit/peers.js. `peers` holds the facts, this file only draws them. window.Beside(host) -> { state, point } */
(() => {
  const P = window.PEERS, NS = "http://www.w3.org/2000/svg", KB = 1000, SHAPE = 882 / 380;
  const of = (row, id) => P.rows[row].facts[id], app = (id) => P.apps.find((a) => a.id === id);
  const mb = (n) => (n / 1e6).toFixed(1) + " MB", day = new Date(P.checked + "T12:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const get = (id) => of("download", id).value, SMALL = 218447648, extra = (id) => id === "handy" ? SMALL : of("model", id).value; // Handy with the smallest model it recommends, docs/benchmarks/peers.md
  const times = (n) => { const r = n / get("bloodhush"); return r < 10 ? r.toFixed(0) : Math.round(r); };
  const TAP = matchMedia("(pointer:coarse)").matches ? "tap" : "point at", dots = (k) => k === 1 ? ". one dot is 1 KB." : ", all at one scale.";
  const VIEWS = {
    app: { name: "the app", cap: (k) => [`what you download, by area${dots(k)}`, `${TAP} an app.`], size: (id) => get(id), says: (id) => id === "apple" ? "part of macOS" : mb(get(id)),
      note: { bloodhush: `a language adds ${Math.round(extra("bloodhush") / 1e6)} MB. that is the next tab.`, apple: "nothing to download. if you are happy with it, keep it.", other: (id) => `${app(id).name} ${app(id).version} is ${times(get(id))} times ours.` } },
    language: { name: "with a language", cap: (k) => [`what it takes before the first English word${dots(k)}`, `${TAP} an app.`], size: (id) => get(id) && get(id) + (extra(id) || 0),
      says: (id) => id === "apple" ? "not stated" : mb(get(id) + (extra(id) || 0)) + (extra(id) === null ? " + model" : extra(id) === 0 ? ", cloud" : ""),
      note: { bloodhush: `the bright part is the app, the rest is English with the voice detector. here we are no smaller than Superwhisper.`, wispr: "nothing more to fetch. it listens in the cloud.", superwhisper: "it starts with a cloud model. to work offline it fetches 75 MB to 3 GB more.", macwhisper: "you choose a model. its site gives no size, so only the app is drawn.", handy: `with the smallest model it recommends. with the first on its list it is ${mb(get("handy") + of("model", "handy").value)}.`, apple: "Apple gives no size for its speech models." } },
    asks: { name: "what it asks", cap: () => ["what it wants from you before you speak.", "ours is the red line."], table: [["", "an account", "without internet", "a year without a word limit"],
      ["bloodhush", "none", "works", "free"], ["wispr", "needed", "does not work", "$144, paid yearly"], ["superwhisper", "not stated", "works, with a local model", "free, Pro $84.99"], ["macwhisper", "not stated", "works", "free, Pro 64 euros once"], ["handy", "none", "works", "free"], ["apple", "not stated", "in many languages", "comes with the Mac"]] },
  };
  const BETTER = [["MacWhisper, Handy", "have been used by many people."], ["Wispr Flow, Superwhisper, MacWhisper, Handy", "run on Intel Macs. we need Apple silicon."], ["Superwhisper, MacWhisper, Handy", "are checked by Apple. macOS blocks ours."], ["Wispr Flow, Superwhisper, MacWhisper", "name 100 languages or more. we have 75."], ["Wispr Flow, Superwhisper, Handy", "run on Windows. we have no file for it."], ["Apple's dictation", "is already on your Mac."]];
  const CSS = `
.bs-field{position:relative;aspect-ratio:882/380}.bs-pic{position:absolute;inset:0}.bs-pic>*{position:absolute;inset:0;width:100%;display:block}.bs-pic svg{z-index:1;height:100%;overflow:visible}
.bs-app rect{fill:#0000}
.bs-names{position:relative;z-index:2;list-style:none;margin:0;padding:0}.bs-names button{all:unset;box-sizing:border-box;cursor:default;display:flex;justify-content:space-between;gap:12px;width:100%;font-size:var(--fs-small);line-height:20px;color:var(--dim);white-space:nowrap}
.bs-names b{color:inherit}.bs-names li.on button,.bs-names button:hover{color:var(--white)}.bs-names li.ours button{color:var(--kick)}.bs-names button:focus-visible{outline:2px solid var(--white);outline-offset:3px}
@media(min-width:641px){.bs-names li{position:absolute;right:14px;width:216px;top:var(--y)}.bs-names button>*{background:var(--ground);padding:0 4px;margin:0 -4px}.bs-names li.out{width:220px}.bs-names li.out button>*{background:none}}
@media(max-width:640px){.bs-names{margin-top:18px;display:grid;gap:4px}.bs-names button{min-height:28px;align-items:center}.bs-field{aspect-ratio:auto}.bs-pic{position:relative;inset:auto;aspect-ratio:882/380}}
.bs-note{min-height:1.65em;margin:18px 0 0}.bs-draw.out-apple .bs-note{margin-top:44px}
.bs-table tbody .ours *{color:var(--kick)}.bs-table :is(th,td):last-child{padding-inline-end:0}
.bs-better{margin-top:var(--g4)}.bs-better p.white{margin:0 0 14px}.bs-better dl{margin:0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.08fr);gap:8px 28px}.bs-better dt{color:var(--dim)}.bs-better dd{margin:0;color:var(--white)}.bs-better .dark{margin-top:18px}
@media(max-width:640px){.bs-better dl{grid-template-columns:minmax(0,1fr);gap:0}.bs-better dd{margin-bottom:12px}}`;

  window.Beside = (host) => {
    if (!document.getElementById("bs-css")) document.head.append(Object.assign(document.createElement("style"), { id: "bs-css", textContent: CSS }));
    host.innerHTML = `<div class="bar-top"><div class="tabs" aria-label="what is compared"></div></div><p class="cap"></p><div class="bs-body"></div>
<div class="bs-better"><p class="white">what they do better</p><dl>${BETTER.map(([a, b]) => `<div style="display:contents"><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl><p class="dark">checked on ${day}. Handy is free, open and offline too. <a class="out" href="https://github.com/HMarzban/bloodhush/blob/main/docs/benchmarks/peers.md">every source</a><br>sizes are for Apple silicon. names belong to their owners. none of them made this page.</p></div>`;
    const el0 = (tag, cls, html) => Object.assign(document.createElement(tag), { className: cls, innerHTML: html }), cap = host.querySelector(".cap"), body = host.querySelector(".bs-body"); let view = "app", on = null, scale = 0;
    const el = (tag, at, up) => { const n = document.createElementNS(NS, tag); for (const k in at) n.setAttribute(k, at[k]); up?.append(n); return n; };
    // long, soft, lying streaks, the same grain as on the plates further down
    const grain = (x, y) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, n = (a, b) => Ink.hash(a * 12.7 + b * 57.3); return (n(i, j) * (1 - u) + n(i + 1, j) * u) * (1 - v) + (n(i, j + 1) * (1 - u) + n(i + 1, j + 1) * u) * v; };
    const box = el0("div", "bs-draw out-apple", `<div class="bs-field"><div class="bs-pic"><canvas aria-hidden="true"></canvas><svg aria-hidden="true"></svg></div><ul class="bs-names"></ul></div><p class="bs-note" aria-live="polite"></p>`); let areas = [], leads = [], shown = 0;
    // the biggest first, every smaller one a little denser on top of it. light comes from the top left, as everywhere on this page
    body.append(box); const pic = Ink.screen(box.querySelector("canvas"), { dot: 1, live: false, height: (w) => Math.round(w / SHAPE), draw(p) {
      areas.slice(0, shown).forEach((a, n) => { const top = p.h - a.h, hot = a.id === on, base = a.ours ? 0.74 : (p.paper ? [0.2, 0.38, 0.56, 0.76] : [0.12, 0.25, 0.4, 0.58])[n] + (hot ? 0.14 : 0); // ink on paper needs more of it than light on black
        for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
          p.cut(x, top + y); const edge = !y || x === a.w - 1 || !x || y === a.h - 1; if (edge) { p.dotAt(x, top + y, a.ours || hot ? 3 : 2, a.ours ? "r" : "w"); continue; }
          const inside = x < a.w * a.solid && a.h - y <= a.h * a.solid, fall = 1.1 - 0.22 * (x / a.w) - 0.24 * (y / a.h) + (grain(x * 0.02 + n * 9, y * 0.11) - 0.5) * 0.5;
          p.put(x, top + y, (a.ours && !inside ? 0.46 : base) * fall * (y & 1 && !(a.ours && inside) ? 0.55 : 1), a.ours ? "r" : "w");
        } });
      // a thread from every area to its name, every other dot
      if (shown >= areas.length) for (const l of leads) { const ours = l.id === "bloodhush", dot = (x, y) => { p.cut(x, y); if ((x + y) & 1 || ours || l.id === on) p.dotAt(x, y, ours || l.id === on ? 3 : 2, ours ? "r" : "w"); }, bend = Math.max(l.x - 20, Math.ceil(l.from));
        for (let x = Math.ceil(l.from); x < bend; x++) dot(x, l.y); for (let y = Math.min(l.y, l.to); y <= Math.max(l.y, l.to); y++) dot(bend, y); for (let x = bend; x < l.x; x++) dot(x, l.to); } } });

    const point = (id) => { on = id; body.querySelectorAll("[data-app]").forEach((n) => n.classList.toggle("on", n.dataset.app === id)); const n = VIEWS[view].note, note = body.querySelector(".bs-note"); if (note) { const k = id || (view === "language" ? "handy" : "bloodhush"); pic.redraw(); note.innerHTML = `${id ? "" : `<span class="dark">${app(k).name}: </span>`}${n[k] ?? n.other(k)}`; } };
    const draw = () => {
      const V = VIEWS[view], field = body.querySelector(".bs-field"); if (!field) return; const svg = field.querySelector("svg"), W = Math.round(field.clientWidth), H = Math.round(W / SHAPE); if (!W) return;
      const list = P.apps.map((a) => ({ id: a.id, size: V.size(a.id) })).filter((a) => a.size).sort((a, b) => b.size - a.size), top = list[0].size / KB / (W * H);
      scale = top < 1.005 ? 1 : Math.ceil(top * 10 - 0.05) / 10; const [says, does] = V.cap(scale); cap.innerHTML = `${says} <b>${does}</b>`;
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.replaceChildren(); const small = W < 560, X = W - 14 - 216 - 12, places = []; areas = []; leads = [];
      list.forEach((a, n) => {
        const dots = a.size / KB / scale, h = Math.min(H, Math.sqrt(dots / SHAPE)), w = Math.min(W, dots / h), ours = a.id === "bloodhush", g = el("g", { class: "bs-app" + (ours ? " ours" : ""), style: `--n:${n}`, transform: `translate(0 ${H})` }, svg); g.dataset.app = a.id;
        el("rect", { x: 0, y: -h, width: w, height: h }, g); areas.push({ id: a.id, w: Math.round(w), h: Math.round(h), ours, solid: Math.sqrt(get(a.id) / a.size) });
        places.push({ id: a.id, y: H - h, w, g, first: !n });
      });
      // a name stands level with the top edge of its area. where two would touch, the lower one gives way
      const names = body.querySelectorAll(".bs-names li"), order = [...places].sort((a, b) => a.y - b.y || (a.id === "bloodhush") - (b.id === "bloodhush")); let last = -99; order.forEach((p) => { p.at = p.first ? 14 : Math.max(last + 25, p.y - 10); last = p.at; }); let low = H - 22; [...order].reverse().forEach((p) => { p.at = Math.min(p.at, low); low = p.at - 25; });
      if (!small) places.forEach((p) => { if (p.first) return; const y = Math.round(p.y - H) + .5, lvl = Math.round(p.at + 10 - H) + .5, to = Math.abs(lvl - y) < 3 ? y : lvl, from = Math.max(p.w, 0); leads.push({ id: p.id, from, y: y + H, to: to + H, x: X }); });
      names.forEach((li) => { const p = places.find((q) => q.id === li.dataset.app); li.style.setProperty("--y", (p ? p.at : H + 12) + "px"); li.classList.toggle("out", !p); });
      point(on);
    };
    const show = (id) => {
      view = id; on = null; const V = VIEWS[id];
      if (V.table) { const [says, does] = V.cap(); cap.innerHTML = `${says} <b>${does}</b>`; const [head, ...rows] = V.table; if (innerWidth > 640) body.style.minHeight = body.offsetHeight + "px"; body.innerHTML = `<table class="grid bs-table"><thead><tr>${head.map((h, i) => `<th scope="col">${h || '<span class="sr">app</span>'}</th>`).join("")}</tr></thead><tbody>${rows.map(([k, ...c]) => `<tr${k === "bloodhush" ? ' class="ours"' : ""}><th scope="row">${app(k).name}</th>${c.map((t, i) => `<td data-h="${head[i + 1]}">${t}</td>`).join("")}</tr>`).join("")}</tbody></table>`; return; }
      const list = [...P.apps].sort((a, b) => (V.size(b.id) || 0) - (V.size(a.id) || 0));
      box.querySelector(".bs-names").innerHTML = list.map((a) => `<li data-app="${a.id}"${a.id === "bloodhush" ? ' class="ours"' : ""}><button type="button"><b>${a.name}</b><span>${V.says(a.id)}</span></button></li>`).join(""); body.style.minHeight = ""; if (!box.isConnected) body.replaceChildren(box); draw();
    };
    const near = (e) => e.target.closest?.("[data-app]")?.dataset.app ?? null;
    body.addEventListener("pointermove", (e) => { const id = near(e); if (id && id !== on) point(id); }); body.addEventListener("pointerleave", () => VIEWS[view].note && point(null)); body.addEventListener("focusin", (e) => near(e) && point(near(e))); body.addEventListener("click", (e) => near(e) && point(near(e)));
    Ink.tabs(host.querySelector(".tabs"), Object.entries(VIEWS).map(([k, v]) => [k, v.name]), show);
    new ResizeObserver(draw).observe(body);
    // the big ones stand first, ours comes last, once
    const eye = new IntersectionObserver(([e]) => { if (!e.isIntersecting) return; eye.disconnect(); const more = () => { shown++; pic.redraw(); if (shown < areas.length) setTimeout(more, 45); }; if (Ink.calm.matches) { shown = 9; pic.redraw(); } else more(); }, { threshold: 0.4 }); eye.observe(body);
    return { point, get state() { return { view, on, scale }; }, better: BETTER, views: VIEWS };
  };
})();
