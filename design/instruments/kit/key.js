/* The keycap: a small solid, marched once per size, then moved as a whole. Classic script, needs ink.js. */
(() => {
  const { clamp, lerp } = Ink;
  const E = 28 * Math.PI / 180, SE = Math.sin(E), CE = Math.cos(E);
  const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
  const SUN = norm([-0.55, -0.3, 0.8]), HALF = norm([SUN[0], SUN[1] - CE, SUN[2] + SE]);
  const smax = (a, b, k) => { const h = clamp(0.5 + (a - b) / (2 * k)); return b + (a - b) * h + k * h * (1 - h); };
  const square = (x, y, s, r) => { const a = Math.abs(x) - s + r, b = Math.abs(y) - s + r; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - r; };
  const slab = (x, y, z, s, r, z0, z1, k = 0.03) => smax(square(x, y, s, r), Math.max(z0 - z, z - z1), k);
  const REST = 0.88, DOWN = 0.27, PLATE = 1.28;
  // sides lean in, the top tips toward the typist and is scooped out
  const capShape = (x, y, z) => {
    const u = clamp(z / 0.95), side = square(x, y, 1 - 0.27 * u + 0.05 * u * u, 0.26) * 0.95;
    const top = 0.88 + 0.24 * y - 0.15 + 0.15 * Math.min(1.35, (x * x * 1.15 + y * y * 0.75) / 0.58);
    return smax(smax(side, (z - top) * 0.88, 0.05), -z, 0.03);
  };
  const cross = (x, y) => Math.min(Math.max(Math.abs(x) - 0.3, Math.abs(y) - 0.13), Math.max(Math.abs(x) - 0.13, Math.abs(y) - 0.3));
  const bedShape = (x, y, z) => Math.min(
    slab(x, y, z, PLATE, 0.16, -0.17, 0),
    slab(x, y, z, 0.7 - 0.3 * clamp(z), 0.08, -0.1, 0.13),
    slab(x, y, z, 0.42, 0.42, 0, 0.2),
    Math.max(cross(x, y), 0.1 - z, z - 1.1));
  function bake(S, shape, v0, v1, half) {
    const w = Math.ceil(half * 2 * S) + 2, h = Math.ceil((v1 - v0) * S) + 2, L = new Float32Array(w * h).fill(-1), at = new Float32Array(w * h * 3);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = (i + 0.5 - w / 2) / S, v = v1 - j / S;
      let y = v * SE - CE * 3, z = v * CE + SE * 3, d = 1, k = 0;
      for (; k < 90 && d > 0.0025; k++) { d = shape(x, y, z); y += CE * d * 0.8; z -= SE * d * 0.8; if (z < -1.2) break; }
      if (d > 0.012) continue;
      const e = 0.012, n = norm([shape(x + e, y, z) - shape(x - e, y, z), shape(x, y + e, z) - shape(x, y - e, z), shape(x, y, z + e) - shape(x, y, z - e)]);
      const dot = (a) => n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
      const o = j * w + i;
      L[o] = 0.07 + 0.8 * Math.max(0, dot(SUN)) + 0.3 * Math.max(0, dot(HALF)) ** 40;
      at[o * 3] = x; at[o * 3 + 1] = y; at[o * 3 + 2] = z;
    }
    return { w, h, L, at, v1 };
  }
  /** g: { S size, cx, cy, cap, bed } from bake; lift from DOWN to REST */
  const draw = (p, g, lift) => {
    const sx = -SUN[0] / SUN[2], sy = -SUN[1] / SUN[2];
    const blit = (b, y, shade) => {
      const ox = Math.round(g.cx - b.w / 2), oy = Math.round(y - b.v1 * g.S);
      for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
        const o = j * b.w + i; let v = b.L[o];
        if (v < 0) continue;
        if (shade) v = shade(v, b.at[o * 3], b.at[o * 3 + 1], b.at[o * 3 + 2]);
        const edge = p.paper && (b.L[o - 1] < 0 || b.L[o + 1] < 0 || !(b.L[o - b.w] >= 0) || !(b.L[o + b.w] >= 0));
        p.cut(ox + i, oy + j);
        if (edge) p.dotAt(ox + i, oy + j, 2); else p.lit(ox + i, oy + j, v);
      }
    };
    blit(g.bed, g.cy, (v, x, y, z) => {
      const up = Math.max(0, lift - z), d = square(x - sx * up, y - sy * up, 0.98, 0.26), soft = 0.05 + up * 0.3;
      const seam = z < 0.03 && z > -0.02 && Math.abs(square(x, y, 0.78, 0.08)) < 0.025 ? 0.3 : 1;
      return v * seam * lerp(z > 0.235 ? 1.7 : 0.24, z > 0.235 ? 1.7 : 1, clamp(0.5 + d / soft / 2));
    });
    if (p.cap) p.lit = p.cap; // a cap of its own colour
    blit(g.cap, g.cy - lift * CE * g.S, (v, x, y, z) => (y < -0.6 && z < 0.62 ? v * (0.62 + 0.6 * z) : v));
  };
  window.Keycap = { REST, DOWN, PLATE, CE, bake, capShape, bedShape, draw };
})();
