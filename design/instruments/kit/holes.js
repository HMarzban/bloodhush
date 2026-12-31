/* The eight Blood packages of the app and what each one declares it may touch. A package that declares files or the clock
   has a hole and a cord. Four declare nothing and have a blank face. Nothing has a hole for the network.
   A course of stone is 100 lines of code. Classic script, needs ink.js, key.js, things.js. Exposes window.Holes. */
(() => {
  const { clamp, lerp, hash, calm } = Ink;
  // lines: blood without its tests. may: the caps line of package.blood. tools/check.mjs reads both from the repository
  const PACKS = [
    { id: "core", dir: "lede_core", lines: 5551, may: ["files", "clock"], does: "runs the app" },
    { id: "host", dir: "host_ffi", lines: 2809, may: ["files", "clock"], does: "is the door to the rust code" },
    { id: "store", dir: "core_store", lines: 855, may: ["files"], does: "keeps your history" },
    { id: "context", dir: "core_context", lines: 1036, may: [], does: "cleans the text" },
    { id: "shortcuts", dir: "core_shortcuts", lines: 975, may: [], does: "tells a hold from a tap" },
    { id: "models", dir: "core_models", lines: 951, may: [], does: "checks each language file" },
    { id: "protocol", dir: "core_protocol", lines: 692, may: [], does: "carries messages to the windows" },
    { id: "app", dir: "lede_app", lines: 1345, may: null, does: "starts the others" },
  ];
  // places on a plan 320 dots wide: x, and how far back
  const PLAN = { store: [84, 0], protocol: [114, 0], models: [144, 0], shortcuts: [174, 0], context: [204, 0], host: [98, 34], core: [146, 34] };

  window.Holes = (canvas, { pick, tried }) => {
    let G = null, chosen = null, over = null, lift = {}, plug = { x: 0, y: 0, vy: 0, held: false, run: null }, sparks = [];
    const home = () => ({ x: G.end + 7 * G.k, y: G.floor + 9 });
    const plan = (p) => {
      const k = p.w / 320, floor = p.h - 40, course = p.w < 240 ? 2 : 3, w = Math.round(24 * k), d = Math.round(22 * k), at = {};
      for (const q of PACKS) if (PLAN[q.id]) { const [x, back] = PLAN[q.id], b = back * k; at[q.id] = { x: Math.round(x * k + b * 0.5), y: Math.round(floor - 5 - b * 0.42 - 3), w, d, h: Math.round(q.lines / 100) * course }; }
      const hole = (id, what) => { const b = at[id]; return { x: b.x + Math.round(b.w * (what === "clock" ? 0.66 : 0.32)), up: id === "store" ? Math.round(b.h * 0.5) : Math.round((id === "host" ? (what === "clock" ? 0.84 : 0.66) : what === "clock" ? 0.8 : 0.56) * b.h) }; };
      return { fit: p.w + "/" + p.h, k, floor, course, at, hole, slab: { x: Math.round(74 * k), w: Math.round(162 * k), d: Math.round(62 * k) }, end: Math.round(238 * k), box: Things.bake("archive", Math.max(15, 27 * k)), net: Things.bake("relay", Math.max(14, 21 * k)), clock: { x: Math.round(26 * k), y: Math.round(floor - 128 * course / 3), r: Math.max(9, Math.round(15 * k)) } };
    };
    // an upright solid seen from the front, a little from above and from the right. light from the top left
    const solid = (p, x, y, w, d, h, dim, course) => {
      const dx = (j) => (j * 0.5) | 0, D = Math.round(d * 0.42), put = (X, Y, l, rim) => { p.cut(X, Y); if (p.paper) rim ? p.dotAt(X, Y, dim < 1 ? 1 : 3) : p.put(X, Y, (1 - l) * dim); else p.put(X, Y, l * dim); };
      for (let j = D; j >= 0; j--) for (let i = 0; i < w; i++) put(x + i + Math.round(j * d * 0.5 / D), y - h - j, 1, j === D || i === 0 || i === w - 1);
      for (let i = 1; i <= Math.round(d * 0.5); i++) { const j = Math.round(i / (d * 0.5) * D); for (let v = 0; v < h; v++) put(x + w - 1 + i, y - j - v, v % course === 0 ? 0.03 : 0.2, i === Math.round(d * 0.5) || v === 0); }
      for (let v = 0; v < h; v++) for (let i = 0; i < w; i++) { const seam = v % course === 0; put(x + i, y - v, seam ? 0.34 : i === 0 ? 1 : 0.8 - i / w * 0.16 - (v < 4 ? 0.12 : 0), i === 0 || i === w - 1 || v === 0 || v === h - 1); }
    };
    const curve = (a, b, sag, f) => { const n = Math.max(20, Math.hypot(b.x - a.x, b.y - a.y) * 1.8 + sag); for (let i = 0; i <= n; i++) { const q = i / n, u = 1 - q, A = u ** 3, B = 3 * q * u * u, C = 3 * q * q * u, D = q ** 3; f(a.x * A + (a.x + (b.x - a.x) * 0.35) * B + (b.x - (b.x - a.x) * 0.12) * C + b.x * D, a.y * A + (a.y + sag) * B + (b.y + sag) * C + b.y * D, q, i); } };

    const scr = Ink.screen(canvas, { height: (w) => (w < 480 ? 372 : Math.round(clamp(w * 0.84, 430, 560))), draw(p, t, dt) {
      if (G?.fit !== p.w + "/" + p.h) { G = plan(p); Object.assign(plug, home(), { run: null, vy: 0 }); }
      const still = calm.matches, now = chosen ?? over, { k, floor, at, hole, course } = G, dimOf = (id) => (!now || now === id ? 1 : 0.45);
      for (const id in at) { const to = now === id ? 6 : 0; lift[id] = still ? to : lerp(lift[id] || 0, to, clamp(dt / 60)); }
      // what a package can ask for: files on the left, over them the clock, and far away the network
      const c = G.clock, day = new Date(), [cx, cy, r] = [c.x, c.y, c.r];
      for (let y = cy; y < floor - 2; y++) for (let x = -1; x < 2; x++) p.lit(cx + x, y, x < 0 ? 0.9 : 0.35);
      Things.draw(p, G.box, 30 * k, floor, { t: still ? 0 : t }); Things.draw(p, G.net, p.w - 29 * k, floor - 1, { t: still ? 600 : t });
      for (let y = -r - 2; y <= r + 2; y++) for (let x = -r - 2; x <= r + 2; x++) { const q = Math.hypot(x, y) / r; if (q > 1.12) continue; p.cut(cx + x, cy + y); const a = (Math.atan2(x, -y) / (Math.PI / 6) + 12.5) % 1; p.lit(cx + x, cy + y, q > 0.95 ? 0.95 - (x + y) / r * 0.2 : q > 0.74 && Math.abs(a - 0.5) < 0.1 ? 0.9 : 0.06); }
      for (const [turn, long] of [[(day.getHours() % 12 + day.getMinutes() / 60) / 12, 0.48], [day.getMinutes() / 60, 0.72]]) p.line(cx, cy, cx + Math.sin(turn * Math.PI * 2) * r * long, cy - Math.cos(turn * Math.PI * 2) * r * long, p.paper ? 1 : 3);
      // the slab they all stand on is the eighth package
      const app = dimOf("app"), sl = G.slab; for (let j = Math.round(sl.d * 0.42); j >= 0; j--) for (let i = 0; i < sl.w; i++) { const X = sl.x + i + Math.round(j / 0.42 * 0.5), Y = floor - 4 - j; p.cut(X, Y); p.lit(X, Y, (now === "app" ? 0.95 : 0.34) * (now ? app : 1)); }
      for (let y = 0; y < 5; y++) for (let i = 0; i < sl.w; i++) { p.cut(sl.x + i, floor - 3 + y); p.lit(sl.x + i, floor - 3 + y, (y ? 0.6 : 0.95) * (now ? app : 1)); }
      for (let i = 1; i <= sl.d * 0.5; i++) for (let y = 0; y < 5; y++) { p.cut(sl.x + sl.w + i, floor - 3 + y - Math.round(i * 0.84)); p.lit(sl.x + sl.w + i, floor - 3 + y - Math.round(i * 0.84), 0.16); }
      const cords = [];
      for (const id of ["host", "core", "store", "protocol", "models", "shortcuts", "context"]) {
        const b = at[id], up = Math.round(lift[id]), pack = PACKS.find((q) => q.id === id), y = b.y - up;
        if (up > 1) for (let i = 0; i < b.w; i++) for (let j = 0; j < 6; j++) { p.cut(b.x + i + j, b.y - j + 1); p.lit(b.x + i + j, b.y - j + 1, 0.05); }
        solid(p, b.x, y, b.w, b.d, b.h, dimOf(id), course);
        for (const what of pack.may) { const h = hole(id, what), hy = y - h.up; for (let v = -3; v <= 3; v++) for (let i = -3; i <= 3; i++) { const rim = Math.abs(v) === 3 || Math.abs(i) === 3; p.cut(h.x + i, hy + v); if (rim) p.dotAt(h.x + i, hy + v, p.paper ? 3 : 1); else if (p.paper) p.dotAt(h.x + i, hy + v, 3); } cords.push([id, what, { x: h.x, y: hy }]); }
      }
      // the cords, in front of everything they pass
      for (const [id, what, b] of cords) {
        const from = what === "files" ? { x: 30 * k + G.box.w * 0.24, y: floor - G.box.S * (id === "store" ? 0.3 : 0.9) } : { x: cx + r, y: cy + (id === "host" ? 4 : -3) }, on = !now || now === id;
        curve(from, b, what === "files" ? 26 * k : 20 * k, (x, y, q, i) => { const run = on && !still && ((i / 11 - t / 260) % 1 + 1) % 1 < 0.3; p.dotAt(x, y, run ? 3 : on ? 2 : 1, "r"); p.dotAt(x, y + 1, on ? 2 : 1, "r"); if (on) p.dotAt(x, y - 1, 1, "r"); });
        for (let v = -1; v <= 2; v++) for (let i = -1; i <= 1; i++) p.dotAt(b.x + i, b.y + v, on ? 3 : 1, "r");
      }
      // the plug of the network: it is brought to a face, knocks twice, and drops
      const h0 = home(), run = plug.run;
      if (run) { const a = (run.ms += dt), f = run.to, hop = (q, x, y) => { plug.x = x; plug.y = y; return q; };
        if (a < 420) { const q = Math.floor(clamp(a / 420) * 9) / 9; hop(q, lerp(run.from.x, f.x + 9, q), lerp(run.from.y, f.y + 3, q) - Math.sin(q * Math.PI) * 26 * k); }
        else if (a < 860) { const beat = Math.floor((a - 420) / 110) % 2 === 0; if (beat && run.beat !== Math.floor((a - 420) / 110)) { run.beat = Math.floor((a - 420) / 110); sparks.push({ x: f.x, y: f.y, t }); } hop(0, f.x + (beat ? 1 : 8), f.y + (beat ? 0 : 2)); }
        else { plug.run = null; plug.vx = 0.05; plug.vy = -0.06; tried(run.id); } }
      else if (!plug.held) { plug.vy += dt * 0.0006; plug.y += plug.vy * dt; const away = h0.x - plug.x; if (still) Object.assign(plug, h0, { vy: 0 }); else { if (plug.y < h0.y) plug.x += Math.sign(away) * Math.min(Math.abs(away), dt * 0.09); if (plug.y >= h0.y) { plug.y = h0.y; plug.vy *= Math.abs(plug.vy) > 0.05 ? -0.3 : 0; if (Math.abs(away) > 1) plug.x += Math.sign(away) * Math.min(Math.abs(away), dt * 0.05); } } }
      const tail = { x: p.w - 29 * k - 4, y: floor }, end = { x: plug.x + 11, y: plug.y };
      curve(end, tail, clamp((floor + 14 - Math.max(end.y, tail.y)) * 1.1, 4, 60), (x, y) => { y = Math.min(y, floor + 15); p.dotAt(x, y - 1, 3); p.dotAt(x, y, 2); p.dotAt(x, y + 1, 1); });
      for (let v = -4; v <= 4; v++) for (let i = 0; i <= 11; i++) { p.cut(plug.x + i, plug.y + v); p.lit(plug.x + i, plug.y + v, v < -2 ? 0.98 : (v + i) % 4 === 0 && i > 5 ? 0.3 : 0.76 - (v + 4) * 0.05); if (p.paper && (Math.abs(v) === 4 || i === 0 || i === 11)) p.dotAt(plug.x + i, plug.y + v, 3); }
      for (const v of [-2, 2]) for (let i = 1; i < 6; i++) p.dotAt(plug.x - i, plug.y + v, 3);
      sparks = sparks.filter((s) => t - s.t < 170); for (const s of sparks) { const q = (t - s.t) / 170; for (let i = 0; i < 7; i++) { const a = -2.6 + i * 0.75; p.dotAt(s.x + Math.cos(a) * (3 + q * 9), s.y + Math.sin(a) * (3 + q * 9), q < 0.5 ? 3 : 2); } }
      p.mirror(floor + 5, p.h - floor - 5, (j) => (still ? 0 : Math.sin(j * 0.8 + t / 420)) * (0.4 + j / 9), 1.6);
    } });
    const face = (id) => { const b = G.at[id]; return b ? { x: b.x + b.w - 5, y: b.y - Math.round(b.h * (b.h > 60 ? 0.3 : 0.5)) } : { x: G.slab.x + G.slab.w - 6, y: G.floor }; };
    const hit = (x, y) => { for (const id of ["store", "protocol", "models", "shortcuts", "context", "host", "core"]) { const b = G.at[id], j = Math.max(0, x - b.x - b.w); if (x >= b.x && x <= b.x + b.w + b.d * 0.5 && y <= b.y - j * 0.84 + 2 && y >= b.y - b.h - b.d * 0.42 - 2) return id; } const s = G.slab; return y > G.floor - s.d * 0.42 - 4 && y < G.floor + 4 && x > s.x && x < s.x + s.w + s.d * 0.4 ? "app" : null; };
    const near = (q) => Math.abs(q.x - plug.x - 4) < 20 && Math.abs(q.y - plug.y) < 18;
    canvas.addEventListener("pointermove", (e) => { if (!G) return; const q = scr.at(e); if (plug.held) { plug.x = clamp(q.x - 4, 8, scr.p.w - 14); plug.y = clamp(q.y, 8, G.floor + 9); const id = hit(plug.x, plug.y); if (id !== over) { over = id; pick(id, false); } if (calm.matches) scr.redraw(); return; } if (e.pointerType === "touch") return; const id = hit(q.x, q.y); canvas.style.cursor = near(q) ? "grab" : id ? "pointer" : ""; if (id !== over) { over = id; pick(id, false); if (calm.matches) scr.redraw(); } });
    canvas.addEventListener("pointerdown", (e) => { if (e.button || !G) return; const q = scr.at(e); if (near(q)) { plug.held = true; plug.run = null; plug.vy = 0; canvas.style.cursor = "grabbing"; try { canvas.setPointerCapture(e.pointerId); } catch { /* fine without */ } } });
    canvas.addEventListener("touchmove", (e) => { if (plug.held) e.preventDefault(); }, { passive: false });
    const drop = (e) => { if (!G) return; const q = scr.at(e); if (plug.held) { plug.held = false; canvas.style.cursor = ""; const id = hit(plug.x, plug.y); if (id) me.knock(id); else if (calm.matches) scr.redraw(); } else if (e.type === "pointerup") { const id = hit(q.x, q.y); if (id) { pick(id, true); } } };
    canvas.addEventListener("pointerup", drop); canvas.addEventListener("pointercancel", drop); canvas.addEventListener("pointerleave", () => { if (plug.held) return; over = null; pick(null, false); if (calm.matches) scr.redraw(); });
    const me = {
      show(id) { chosen = id; if (calm.matches) scr.redraw(); },
      knock(id) { if (!G) return; if (calm.matches) { tried(id); return scr.redraw(); } plug.run = { id, ms: 0, from: { x: plug.x, y: plug.y }, to: face(id) }; },
      get state() { return { chosen, over, plug: { x: plug.x, y: plug.y, held: plug.held, busy: !!plug.run }, face: (id) => face(id), home: G && home() }; }, canvas,
    };
    return me;
  };
  window.Holes.PACKS = PACKS;
})();
