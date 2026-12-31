/* Puts pieces into a page, each in its own frame, and keeps their height, sheet and language together. Needs ink.js.
   In the one-file bundles window.PIECE(name) hands over the piece as text; otherwise it is loaded from its file. */
(() => {
  const root = document.documentElement, frames = [], turned = [];
  let tongue; // only once someone has chosen one. before that every piece asks the browser
  const now = () => root.dataset.theme || "dark", tell = (f) => f.contentWindow?.postMessage({ inkTheme: now(), inkTongue: tongue }, "*");
  const turn = (to) => { root.dataset.theme = to; if (window === top) try { localStorage.setItem("sheet", to); } catch { /* not remembered */ } frames.forEach(tell); turned.forEach((f) => f(to)); };
  const mount = (host, name, title, lite) => {
    const f = Object.assign(document.createElement("iframe"), { title });
    if (window.PIECE) f.srcdoc = lite ? window.PIECE(name).replace('<html lang="en">', '<html lang="en" class="lite">') : window.PIECE(name); else f.src = name + ".html" + (lite ? "#lite" : "");
    host.append(f); frames.push(f); return f;
  };
  addEventListener("message", (e) => {
    const f = frames.find((x) => x.contentWindow === e.source);
    if (!f) return;
    if (e.data?.inkHeight > 0) { if (!f.dataset.met) { f.dataset.met = 1; tell(f); } f.style.height = Math.min(6000, e.data.inkHeight) + "px"; }
    if (typeof e.data?.inkTongue === "string") { tongue = e.data.inkTongue; window.Tongue?.set(tongue); for (const o of frames) if (o !== f) tell(o); }
    // a switch inside a piece turns the whole page
    if (f.dataset.met && ["dark", "paper"].includes(e.data?.inkSheet) && e.data.inkSheet !== now()) turn(e.data.inkSheet);
  });
  // a button that turns the sheet
  const sheet = (b) => { const say = () => { b.textContent = now() === "paper" ? "on black" : "on paper"; }; b.onclick = () => turn(now() === "paper" ? "dark" : "paper"); turned.push(say); say(); };
  // <div data-piece="city" data-title="..."> is filled shortly before it comes into view, without its side notes (html.lite)
  const near = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { near.unobserve(e.target); mount(e.target, e.target.dataset.piece, e.target.dataset.title, true); } }), { rootMargin: "1400px 0px" });
  document.querySelectorAll("[data-piece]").forEach((n) => near.observe(n));
  window.Frames = { mount, turn, sheet, now, speak(id) { tongue = id; frames.forEach(tell); }, on: (f) => turned.push(f) };
})();
