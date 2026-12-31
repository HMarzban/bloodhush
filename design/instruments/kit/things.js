/* Small night machines, cut from the same stuff as the key. Used where an icon would stand.
   They have lit windows, neon and light shafts, stand on wet ground, and turn toward the pointer. It rains on the one you point at.
   Things.mount(canvas, "archive", { size, near }) returns { live(yes) }. Classic script, needs ink.js and key.js. */
(() => {
  const { clamp, calm, hash } = Ink, abs = Math.abs, max = Math.max, min = Math.min, hyp = Math.hypot, CE = Keycap.CE, SE = Math.sqrt(1 - CE * CE);
  const box = (x, y, z, cx, cy, cz, a, b, c, r = 0.03) => { const u = abs(x - cx) - a + r, v = abs(y - cy) - b + r, w = abs(z - cz) - c + r; return hyp(max(u, 0), max(v, 0), max(w, 0)) + min(max(u, v, w), 0) - r; };
  const seg = (x, z, ax, az, bx, bz) => { const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)); return hyp(x - ax - dx * t, z - az - dz * t); };
  const rod = (x, y, z, cx, cy, r, z0, z1) => max(hyp(x - cx, y - cy) - r, z0 - z, z - z1);
  const fold = (v, n) => abs(((v % n) + n) % n - n / 2); // distance to the middle of a repeated cell
  /** lines of writing on a pane: u and v from 0 to 1, v downward, said counts lines. 1 lit, 2 the cursor */
  const writing = (u, v, rows, said, seed = 0) => { const r = Math.floor(v * rows), done = said - r; if ((v * rows) % 1 > 0.5 || done <= 0) return 0; if (done < 1 && u > done && u < done + 0.05) return 2; return u < min(done, 0.55 + hash(r * 7 + seed) * 0.45) && hash(Math.floor(u * 11) + r * 31 + seed) > 0.2 ? 1 : 0; };
  const bubble = (x, z) => { const u = abs(x - 0.12) - 0.52, w = abs(z - 1.2) - 0.2; return hyp(max(u, 0), max(w, 0)) + min(max(u, w), 0) - 0.3; };

  /* cut: the solid. glow(x, y, z, t, o): what shines by itself, 0 to 1, below 0 is a hole. neon: the red bar, where the cursor stands.
     shaft: [x, y, z from, half width there, z to, half width there, power] */
  const THINGS = {
    // a tower between two brackets. its lit windows are lines of code
    code: { cut: (x, y, z) => { const u = abs(x), d = min(seg(u, z, 0.66, 1.86, 1.2, 1.02), seg(u, z, 1.2, 1.02, 0.66, 0.2)) - 0.13; return min(max(d, abs(y) - 0.34), box(x, y, z, 0, 0.05, 0.86, 0.42, 0.34, 0.86), box(x, y, z, 0.1, 0.05, 1.84, 0.2, 0.2, 0.14), box(x, y, z, 0, 0, 0.04, 1.3, 0.55, 0.05)); },
      glow: (x, y, z, t) => { if (y > -0.26 || abs(x) > 0.37 || z > 1.64 || z < 0.18) return 0; const r = Math.floor((1.64 - z) / 0.146), a = [0, 1, 2, 2, 1, 2, 3, 1, 0, 0][r], b = [6, 5, 6, 4, 3, 6, 5, 2, 4, 0][r], c = Math.floor((x + 0.37) / 0.105); return ((1.64 - z) / 0.146) % 1 < 0.55 && c >= a && c < b && hash(r * 9 + c + (t / 2600 | 0)) > 0.12 ? 0.95 : 0; }, neon: [0.33, -0.36, 0.95, 0.055, 0.06, 0.66] },
    // a street terminal under a hood
    shell: { cut: (x, y, z) => { const lean = y + (z - 1.1) * 0.22; return min(max(box(x, lean, z, 0, 0.16, 1.14, 0.88, 0.42, 0.56, 0.05), -box(x, lean, z, 0, -0.26, 1.14, 0.72, 0.1, 0.42, 0.02)), box(x, y, z, 0, -0.26, 1.8, 0.98, 0.46, 0.06), box(x, y, z, 0, 0.22, 0.34, 0.34, 0.26, 0.36), box(x, y, z, 0.74, 0.3, 0.9, 0.09, 0.12, 0.9), box(x, y, z, 0, 0.08, 0.05, 0.95, 0.6, 0.06)); },
      glow: (x, y, z, t) => { const l = y + (z - 1.1) * 0.22; if (abs(x) > 0.69 || z < 0.74 || z > 1.54 || l > -0.1 || l < -0.24) return 0; const w = writing((x + 0.69) / 1.38, (1.54 - z) / 0.8, 5, 4.2, 3); return w === 1 ? 1 : fold(z + (t / 9000), 0.11) < 0.02 ? 0.42 : 0.2; }, neon: [-0.36, -0.2, 0.86, 0.05, 0.04, 0.1], shaft: [0, -0.4, 1.1, 0.6, 0, 1.0, 0.3] },
    // a sign that hangs in the street and says something
    chat: { cut: (x, y, z) => { const t = max(x + z * 0.5 - 0.42, -x - 0.34, z - 0.8, 0.42 - z); return min(max(min(bubble(x, z), t), abs(y) - 0.15), rod(x, y, z, -1.05, 0.1, 0.075, 0, 2.02), box(x, y, z, -0.4, 0.1, 1.94, 0.7, 0.05, 0.05), box(x, y, z, -0.2, 0.05, 1.8, 0.03, 0.03, 0.14), box(x, y, z, 0.26, 0.05, 1.8, 0.03, 0.03, 0.14), box(x, y, z, -0.9, 0.1, 0.05, 0.36, 0.34, 0.06)); },
      glow: (x, y, z, t) => { if (y > -0.12) return 0; const d = bubble(x, z), q = hash((t / 90 | 0) * 3) > 0.985 ? 0.3 : 1; if (d < -0.045 && d > -0.13) return q; return d < -0.2 && fold(z - 1.2, 0.17) < 0.032 && abs(x - 0.12) < 0.42 - 0.3 * +(z < 1.12) && x < 0.2 ? 0.75 * q : 0; }, neon: [0.5, -0.17, 1.18, 0.055, 0.05, 0.22] },
    // a table under one low lamp
    notes: { cut: (x, y, z) => min(box(x, y, z, 0, 0, 0.6, 1.2, 0.58, 0.055), box(x, y, z, -0.92, 0, 0.28, 0.07, 0.46, 0.29), box(x, y, z, 0.92, 0, 0.28, 0.07, 0.46, 0.29), max(abs(hyp(x, y) - (0.1 + (1.86 - z) * 1.25)) - 0.05, 1.54 - z, z - 1.88) * 0.65, rod(x, y, z, 0, 0, 0.03, 1.86, 2.14), box(x, y, z, -0.62, 0.22, 0.76, 0.12, 0.12, 0.13)),
      glow: (x, y, z) => { if (z > 1.5 && z < 1.6 && hyp(x, y) < 0.4) return 1; if (z < 0.63 || z > 0.7) return 0; for (const [a, b] of [[-0.42, -0.22], [0.16, 0.02], [0.72, -0.2]]) { const u = x - a - (y - b) * 0.25, v = y - b; if (abs(u) < 0.2 && abs(v) < 0.24) return fold(v, 0.13) < 0.022 && abs(u) < 0.14 ? 0.35 : 1; } return hyp(x, y * 1.4) < 0.95 ? 0.5 : 0; }, neon: [0.16, 0.0, 0.92, 0.05, 0.05, 0.25], shaft: [0, 0, 1.54, 0.46, 0.64, 1.02, 0.42] },
    // a recorder as tall as a door. the reels really turn
    raw: { cut: (x, y, z) => { const u = abs(x) - 0.45; return min(box(x, y, z, 0, 0.14, 0.99, 1.0, 0.36, 0.95, 0.05), max(hyp(u, z - 1.4) - 0.4, abs(y + 0.28) - 0.06), max(hyp(u, z - 1.4) - 0.1, abs(y + 0.32) - 0.1), box(x, y, z, 0, -0.26, 0.86, 0.34, 0.08, 0.07), box(x, y, z, 0, 0.1, 0.05, 1.12, 0.52, 0.06)); },
      glow: (x, y, z, t) => { if (y > -0.2) return 0; const s = x < 0 ? -1 : 1, u = x - s * 0.45, r = hyp(u, z - 1.4); if (r < 0.34 && r > 0.13) return ((Math.atan2(z - 1.4, u) + t / 900) / (Math.PI * 2 / 3) % 1 + 1) % 1 < 0.42 ? -1 : 0; if (r >= 0.34 && r < 0.39) return 0.9; if (z > 0.3 && z < 0.62 && abs(x) > 0.2 && abs(x) < 0.8) { const e = parseFloat(window.SPEECH?.env[Math.floor(t / 40) % SPEECH.env.length] ?? 0.5), q = (abs(x) - 0.2) / 0.6; return fold(q, 0.125) < 0.045 && q < 0.15 + e * (s < 0 ? 0.85 : 0.7) ? 1 : 0.16; } return 0; }, neon: [0, -0.28, 0.46, 0.055, 0.06, 0.2] },
    // a lifter that comes down once, with one crate
    lifter: { cut: (x, y, z) => { const w = z - 1.66 + abs(y + 0.1) * 0.1; return min(max(box(x, y, w, 0, 0, 0, 0.86, 0.5, 0.17, 0.08), (abs(x) * 0.35 - y * 0.9 + abs(w) * 1.4) - 0.68), box(x, y, z, -1.02, 0.12, 1.62, 0.2, 0.5, 0.24, 0.12), box(x, y, z, 1.02, 0.12, 1.62, 0.2, 0.5, 0.24, 0.12), box(x, y, z, 0, 0.25, 1.92, 0.06, 0.2, 0.14), box(x, y, z, 0, 0, 0.32, 0.42, 0.36, 0.32, 0.02), box(x, y, z, 0, 0, 0.33, 0.09, 0.385, 0.34, 0.01)); },
      glow: (x, y, z, t) => { if (z > 1 && z < 1.5 && abs(x) < 0.5) return 1; if (abs(x) < 0.52 && y < -0.2 && z > 1.68 && z < 1.76) return 0.95; if (abs(x) > 0.86 && y < -0.3 && abs(z - 1.62) < 0.07) return (t / 420 | 0) % 2 === +(x > 0) ? 1 : 0.2; return 0; }, shaft: [0, 0, 1.46, 0.4, 0, 0.78, 0.5] },
    // a wall of drawers, one of them open and lit from inside
    archive: { cut: (x, y, z) => { const g = max(min(fold(x + 0.2, 0.4) * -1 + 0.2, fold(z, 0.29) * -1 + 0.145) - 0.016, y + 0.27); return min(max(box(x, y, z, 0, 0.2, 1.02, 0.82, 0.5, 1.02, 0.02), -g, -box(x, y, z, 0, -0.1, 1.015, 0.185, 0.4, 0.13, 0.01)), max(box(x, y, z, 0, -0.55, 1.0, 0.18, 0.42, 0.125, 0.01), -box(x, y, z, 0, -0.52, 1.06, 0.135, 0.36, 0.12, 0.01)), box(x, y, z, 0, 0.1, 0.04, 0.98, 0.66, 0.05)); },
      glow: (x, y, z, t) => { if (y < -0.9) return 0; if (abs(x) < 0.15 && y < -0.14 && z > 0.92 && z < 1.12) return 1; if (y > -0.28 || y < -0.36 || (abs(x) < 0.2 && abs(z - 1.015) < 0.16)) return 0; const c = Math.round(x / 0.4), r = Math.floor(z / 0.29); return abs(x - c * 0.4) < 0.06 && abs(z - r * 0.29 - 0.17) < 0.03 ? (hash(c * 5 + r * 17 + (t / 1900 | 0)) > 0.45 ? 0.95 : 0.25) : 0; }, shaft: [0, -0.52, 1.1, 0.14, 2.1, 0.42, 0.55] },
    // somebody in the rain. no face, no name. only the handle of the umbrella shines
    nobody: { rain: true, cut: (x, y, z) => { const X = x - 0.1, Y = y + 0.05, h = hyp(X, Y), rib = abs(Math.sin(Math.atan2(Y, X) * 4 + 0.4)), top = 2.02 - h * h * 0.42 - rib * h * 0.09, u = max(abs(z - top) - 0.03, h - 0.8 - rib * 0.06) * 0.6;
        const coat = max(hyp(x / (0.27 + max(0, 0.95 - z) * 0.2), y / (0.19 + max(0, 0.95 - z) * 0.16)) - 1, 0.42 - z, z - 1.28) * 0.17, legs = max(hyp(abs(x) - 0.12, y - 0.03 * Math.sign(x)) - 0.075, 0.02 - z, z - 0.5);
        return min(u, rod(X, Y, z, 0, 0, 0.03, 1.9, 2.14), rod(x, y, z, 0.1, -0.05 - 0.2, 0.035, 0.98, 1.9), coat, legs, hyp(x, y * 1.05, (z - 1.45) * 0.9) - 0.125, seg(x, z, 0.26, 1.18, 0.34, 0.86) + abs(y + 0.02) * 0.6 - 0.09, box(x, y, z, -0.12, -0.07, 0.05, 0.075, 0.13, 0.05), box(x, y, z, 0.12, -0.03, 0.05, 0.075, 0.13, 0.05), hyp(x * 0.8, y - 0.02, (z - 1.3) * 1.6) - 0.16); },
      glow: (x, y, z) => (hyp(x - 0.1, y + 0.25) < 0.055 && z > 0.96 && z < 1.88 ? 1 : 0), shaft: [0.1, -0.05, 1.7, 0.5, 0, 0.8, 0.3] },
    // a thin machine that opens, and lights your face
    laptop: { cut: (x, y, z) => { const v = y - 0.42 - (z - 0.1) * 0.22; return min(max(box(x, v, z, 0, 0.08, 0.92, 1.12, 0.05, 0.8, 0.05), -box(x, v, z, 0, 0, 0.94, 1.0, 0.06, 0.68, 0.02)), max(box(x, y, z, 0, -0.18, 0.06, 1.12, 0.68, 0.07, 0.04), -max(box(x, y, z, 0, -0.02, 0.16, 0.94, 0.3, 0.06, 0.02), 0.035 - min(fold(x + 0.1, 0.2) * -1 + 0.1, fold(y, 0.2) * -1 + 0.1)), -box(x, y, z, 0, -0.62, 0.15, 0.3, 0.16, 0.035, 0.01))); },
      glow: (x, y, z, t, o) => { const v = y - 0.42 - (z - 0.1) * 0.22; if (abs(x) > 0.92 || z < 0.34 || z > 1.54 || v < 0.03 || v > 0.1) return 0; const w = writing((x + 0.92) / 1.84, (1.54 - z) / 1.2, 7, o.said ?? (t / 1500) % 9); return w === 2 ? 2 : w ? 1 : 0.13; }, shaft: [0, 0.2, 0.7, 0.9, 0, 1.25, 0.24] },
    // a black slab that blinks to itself
    slab: { cut: (x, y, z) => min(max(box(x, y, z, 0, 0.05, 1.0, 0.56, 0.6, 1.0, 0.02), -max(0.03 - (fold(y, 0.2) * -1 + 0.1), 0.54 - x) * 1, -box(x, y, z, 0, -0.6, 1.06, 0.4, 0.08, 0.78, 0.01)), rod(x, y, z, 0.34, 0.3, 0.035, 1.9, 2.14), box(x, y, z, -0.86, 0.1, 0.3, 0.2, 0.42, 0.3, 0.02), max(abs(hyp(x + 0.62, z - 0.62) - 0.24) - 0.045, abs(y) - 0.05, 0.6 - z), box(x, y, z, -0.12, 0.05, 0.04, 1.1, 0.75, 0.05)),
      glow: (x, y, z, t) => { if (y > -0.42) return z > 2.06 && hyp(x - 0.34, y - 0.3) < 0.1 && t % 1400 < 700 ? 1 : 0; if (abs(x) > 0.38 || z < 0.3 || z > 1.82) return 0; const c = Math.floor((x + 0.38) / 0.127), r = Math.floor(z / 0.138); return fold(x + 0.38, 0.127) < 0.036 && fold(z, 0.138) < 0.034 ? (hash(c * 13 + r * 7 + Math.floor(t / (240 + hash(r) * 900))) > 0.5 ? 1 : 0.12) : 0; } },
    // four panes on a frame, each busy with its own thing
    panes: { cut: (x, y, z) => min(max(box(x, y, z, 0, 0.16, 1.2, 1.2, 0.14, 0.86, 0.03), -max(abs(abs(x) - 0.58) - 0.5, abs(abs(z - 1.2) - 0.41) - 0.35, y - 0.1)), box(x, y, z, -0.8, 0.2, 0.2, 0.07, 0.4, 0.2), box(x, y, z, 0.8, 0.2, 0.2, 0.07, 0.4, 0.2), box(x, y, z, 0, 0.55, 1.1, 0.5, 0.26, 0.4), box(x, y, z, 0, 0.2, 0.04, 1.1, 0.56, 0.05)),
      glow: (x, y, z, t) => { const u = (abs(abs(x) - 0.58) < 0.47 && abs(abs(z - 1.2) - 0.41) < 0.32 && y < 0.14 && y > 0) ? 1 : 0; if (!u) return 0; const L = x < 0, T = z > 1.2, a = (x + (L ? 1.05 : -0.11)) / 0.94, b = ((T ? 1.93 : 1.11) - z) / 0.64; if (L && T) return writing(a, b, 4, (t / 1100) % 6, 5) === 1 ? 1 : 0.14; if (!L && T) return b > 1 - hash(Math.floor(a * 8) + (t / 700 | 0) * 3) * 0.85 && fold(a, 0.125) < 0.045 ? 0.95 : 0.14; if (L) return hyp(a - 0.5, (b - 0.5) * 0.75) < 0.3 && hyp(a - 0.42, (b - 0.42) * 0.75) > 0.12 ? 0.8 : 0.14; return abs(b - 0.5 - Math.sin(a * 12 + t / 300) * 0.28) < 0.09 ? 1 : 0.14; } },
    // the network: a tower far away. o.on puts its lights out
    relay: { cut: (x, y, z) => min(box(x, y, z, 0, 0, 0.42, 0.72, 0.6, 0.42), box(x, y, z, 0, 0, 1.12, 0.5, 0.42, 0.34), box(x, y, z, 0, 0, 1.6, 0.27, 0.24, 0.18), rod(x, y, z, 0, 0, 0.04, 1.7, 2.14), rod(x, y, z, -0.4, 0.2, 0.03, 1.4, 1.86), rod(x, y, z, 0.42, -0.1, 0.03, 1.4, 1.74), max(hyp(x - 0.46, z - 1.62) - 0.17, abs(y + 0.16) - 0.04), box(x, y, z, 0, 0, 0.03, 0.95, 0.8, 0.04)),
      glow: (x, y, z, t, o) => { if (o.on === false) return 0; if (z > 2.04) return t % 1200 < 600 ? 1 : 0; const side = z < 0.84 ? 0.55 : z < 1.46 ? 0.37 : 0.2; if (y > -side || z < 0.14 || abs(z - 0.82) < 0.07 || abs(z - 1.44) < 0.07 || z > 1.7) return 0; const c = Math.floor((x + 2) / 0.14), r = Math.floor(z / 0.15); return fold(x + 2, 0.14) < 0.038 && fold(z, 0.15) < 0.042 && hash(c * 11 + r * 23 + (t / 1700 | 0)) > 0.34 ? 1 : 0; } },
  };
  const LOW = -0.75, TOP = 2.2, WIDE = 1.5, REST = -0.42;
  const turned = (f, a) => { const c = Math.cos(a), s = Math.sin(a); return (x, y, z) => f(x * c + y * s, y * c - x * s, z); };
  const bake = (name, S, a = REST) => {
    const T = THINGS[name], b = Keycap.bake(S, turned(T.cut, a), LOW, TOP, WIDE), c = Math.cos(a), s = Math.sin(a), at = b.at; b.T = T; b.S = S; b.a = a; b.foot = 0;
    for (let o = 0; o < b.L.length; o++) if (b.L[o] >= 0) { const x = at[o * 3], y = at[o * 3 + 1]; at[o * 3] = x * c + y * s; at[o * 3 + 1] = y * c - x * s; b.foot = Math.floor(o / b.w); }
    b.neon = T.neon && Keycap.bake(S, turned((x, y, z) => box(x, y, z, ...T.neon, 0.02), a), LOW, TOP, WIDE); return b;
  };
  /** cx and ground in dots. o: { t, live 0 to 1, on, said } */
  const draw = (p, b, cx, ground, o = {}) => {
    const { S, T } = b, t = o.t ?? 0, ox = Math.round(cx - b.w / 2), oy = Math.round(ground - b.v1 * S), c = Math.cos(b.a), s = Math.sin(b.a), spot = (x, y, z) => [cx + (x * c - y * s) * S, ground - ((x * s + y * c) * SE + z * CE) * S];
    // light in the wet air, behind the thing. it ends in a pool on the ground
    if (T.shaft && o.on !== false) { const [x, y, z0, a0, z1, a1, power] = T.shaft, [, y0] = spot(x, y, z0), [mx, y1] = spot(x, y, z1), up = y1 < y0 ? -1 : 1, H = abs(y1 - y0);
      for (let j = 0; j <= H; j++) { const q = j / H, half = (a0 + (a1 - a0) * q) * S; for (let i = -half; i <= half; i++) p.put(mx + i, y0 + j * up, power * (1 - q * 0.55) * (1 - (i / half) ** 2 * 0.7)); }
      if (up > 0) { const half = a1 * S; for (let j = -half * SE; j <= half * SE; j++) for (let i = -half; i <= half; i++) { const d = (i / half) ** 2 + (j / (half * SE)) ** 2; if (d < 1) p.put(mx + i, y1 + j, power * 0.8 * (1 - d)); } } }
    for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
      const k = j * b.w + i, L = b.L[k]; if (L < 0) continue; const X = ox + i, Y = oy + j, g = T.glow ? T.glow(b.at[k * 3], b.at[k * 3 + 1], b.at[k * 3 + 2], t, o) : 0;
      p.cut(X, Y); if (g < 0) continue; if (g === 2) { p.dotAt(X, Y, 3, "r"); continue; }
      if (p.paper) { if (g > 0.5) continue; if (!(b.L[k - 1] >= 0 && b.L[k + 1] >= 0 && b.L[k - b.w] >= 0 && b.L[k + b.w] >= 0)) p.dotAt(X, Y, 3); else p.put(X, Y, 1 - 0.8 * L); } // at night in ink: dark walls, bare windows
      else p.put(X, Y, g > 0 ? max(g, 0.05) : 0.03 + 0.92 * L ** 1.75);
    }
    if (o.live > 0 && b.neon) { const n = b.neon; for (let j = 0; j < n.h; j++) for (let i = 0; i < n.w; i++) { const v = n.L[j * n.w + i]; if (v >= 0) p.put(ox + i, oy + j, (0.6 + v * 0.5) * o.live, "r"); } }
    return oy + b.foot;
  };
  function mount(canvas, name, { size = 190, near = canvas.closest("button,a,li,.row") || canvas } = {}) {
    canvas.style.width = size + "px"; canvas.setAttribute("aria-hidden", "true");
    let a = REST, to = REST, timer = 0, b = null, S = 0, live = false, since = -1e4, wet = 0, over = false; const always = !!THINGS[name].rain;
    const drops = Array.from({ length: 16 }, (_, i) => ({ x: hash(i * 3 + 1), y: hash(i * 7 + 2), v: 0.8 + hash(i) * 0.5 }));
    const scr = Ink.screen(canvas, { height: (w) => Math.round(w * 1.12), draw(p, t, dt) {
      if (calm.matches) t = 5200; if (S !== p.w / 3.02) { S = p.w / 3.02; b = bake(name, S, a); } const g = p.h - S * 0.95, on = t - since, lit = !live ? 0 : calm.matches || on > 460 ? 1 : hash((on / 45 | 0) * 7) > 0.45 ? 1 : 0.15; // neon stutters before it burns
      wet = calm.matches ? +always : clamp(wet + (over || always ? dt : -dt) / 350);
      const low = draw(p, b, p.w / 2, g, { t, live: lit });
      p.mirror(low + 1, p.h - low - 1, (j) => (calm.matches ? 0 : Math.sin(j * 0.9 + t / 380)) * (0.4 + j / 7), 1.5);
      // rain, in front, on the one you point at. it breaks where it lands
      if (wet > 0) for (let i = 0; i < drops.length * wet; i++) { const d = drops[i]; if (!calm.matches) { d.y += (d.v * dt) / 520; if (d.y > 1) { d.y = 0; d.x = Math.random(); } } const x = Math.round(d.x * p.w - d.y * 9), y = Math.round(d.y * low), k = b.L[(y - Math.round(g - b.v1 * S)) * b.w + x - Math.round(p.w / 2 - b.w / 2)] >= 0; if (k) { p.dotAt(x - 2, y - 2, 2); p.dotAt(x + 2, y - 3, 2); d.y = 0; d.x = calm.matches ? d.x : Math.random(); } else for (let j = 0; j < 6; j++) p.dotAt(x + (j > 2), y - j, 2); }
    } });
    // it turns in hard steps of about five degrees, and only while there is somewhere to turn to
    const step = () => { const d = to - a; if (abs(d) < 0.05) { a = to; clearInterval(timer); timer = 0; } else a += clamp(d, -0.09, 0.09); if (S) b = bake(name, S, a); };
    const go = (v) => { to = v; if (calm.matches || timer || abs(to - a) < 0.05) return; timer = setInterval(step, 50); };
    near.addEventListener("pointermove", (e) => { if (e.pointerType === "touch") return; over = true; const r = canvas.getBoundingClientRect(); go(clamp((e.clientX - r.left - r.width / 2) / r.width, -1, 1) * 0.6); });
    const leave = () => { over = false; go(REST); }; near.addEventListener("pointerleave", leave); near.addEventListener("blur", leave); near.addEventListener("focus", () => { if (near.matches(":focus-visible")) { over = true; go(0.3); } });
    return { live(yes) { if (yes && !live) since = scr.time; live = yes; if (calm.matches) scr.redraw(); }, get turned() { return a; }, get raining() { return wet; } };
  }
  window.Things = { names: Object.keys(THINGS), bake, draw, mount };
})();
