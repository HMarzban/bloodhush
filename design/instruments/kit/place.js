/* Five places for a cursor: a drafting board with code, a terminal, a letter, the minutes of a meeting, a tape machine.
   Front views, lit from the top left, printed in the same halftone as the clock and the files in cords.js. The cursor is the only red:
   it has one size everywhere and walks from thing to thing when the place changes. Each thing answers the pointer once in its own way.
   Place(canvas) -> { show(id), get state(){ id } }. 280 x 280 px. Classic script, needs ink.js. */
(() => {
  const { clamp, lerp, hash, ease, calm } = Ink, { abs, max, min, hypot, sin, cos, exp, atan2, PI, floor, round } = Math;
  const SIZE = 280, RIM = 2, INK = 3, LX = -0.56, LY = -0.62, LZ = 0.55, CW = 2.5, CH = 9; // RIM a line of light, INK a dark mark, 0 to 1 a lit surface, undefined is air
  const rbox = (x, y, a, b, r) => { const u = abs(x) - a + r, v = abs(y) - b + r; return hypot(max(u, 0), max(v, 0)) + min(max(u, v), 0) - r; };
  const lit = (nx, ny) => clamp(nx * LX + ny * LY + Math.sqrt(max(0, 1 - nx * nx - ny * ny)) * LZ);
  const edge = (x, y, a, b, r, s) => { const u = max(abs(x) - a + r, 0), v = max(abs(y) - b + r, 0), l = hypot(u, v) || 1, nx = u || v ? u / l * Math.sign(x) : abs(x) - a > abs(y) - b ? Math.sign(x) : 0, ny = u || v ? v / l * Math.sign(y) : nx ? 0 : Math.sign(y); return 0.1 + 0.9 * lit(nx * s, ny * s); };
  const grain = (x, y) => (hash(floor(x * 2) * 3.1 + floor(y * 2) * 57.7) - 0.5) * 0.1;
  const screw = (x, y, turn, r = 4.6) => { const d = hypot(x, y); if (d > r) return; if (d > r - 0.9) return INK; if (d > r - 2) return RIM; return abs(x * sin(turn) + y * cos(turn)) < 0.7 ? RIM : 0.12; };
  // a plate with a rounded edge. -1: you are on its face, go on
  const plate = (x, y, a, b, r, w) => { const e = rbox(x, y, a, b, r); if (e > 0) return; if (e > -1.1) return RIM; if (e > -2.2) return INK; if (e > -w) return edge(x, y, a, b, r, cos((e + 2.2) / (2.2 - w) * PI) * 0.9); return e > -w - 1 ? INK : -1; };
  const knob = (x, y, r) => { const d = hypot(x, y); if (d > r) return; if (d > r - 1.1) return RIM; if (d > r - 2.2) return INK; return lit(x / r * 1.05, y / r * 1.05) * 1.15; };

  /* ---- writing nobody can read. machines set small letters of 3 x 5 points, a hand leaves loops ---- */
  const SIGN = { "{": "011010110010011", "}": "110010011010110", "(": "010100100100010", ")": "010001001001010", "=": "000111000111000", ">": "100010001010100", "-": "000000111000000", ".": "000000000000010", ";": "000010000010100" };
  const SHAPE = ["000000111101001", "000000110010011", "000000101111001", "000000100111101", "000000111010011", "000000001111101", "000000011010111", "000000111001011", "000000110011001", "100100111001011", "001001111100110", "010010111010011", "100111001011000"]; // no letter of any alphabet we know
  const mono = (x, y, text, q = 1.5) => { const c = floor(x / q / 4), i = floor(x / q) - c * 4, j = floor(y / q + 2.5), s = text[c]; if (c < 0 || !s || s === " " || i > 2 || j < 0 || j > 4) return false; if (SIGN[s]) return SIGN[s][j * 3 + i] === "1";
    return SHAPE[floor(hash(c * 13 + text.length * 71 + s.charCodeAt(0)) * SHAPE.length)][j * 3 + i] === "1"; };
  const loops = (x, y, len, seed, fat = 0.6) => {
    x += y * 0.3; if (x < 0 || x > len || y > 5 || y < -9) return false; let at = 0, w = 0, n = 0;
    for (; at + (w = 3.4 + hash(n * 3.3 + seed) * 2.8) < x; n++) at += w; // the stroke under x
    if ((n + seed) % (4 + floor(hash(floor(n / 6) + seed) * 4)) === 3) return false; // between two words
    const q = hash(n * 7.7 + seed * 31), h = q > 0.86 ? 7.4 : q > 0.74 ? -3.8 : 2.6 + q * 1.6, v = (x - at) / w, c = sin(v * PI), dy = h * PI * 1.3 * max(c, 0.05) ** 0.3 * cos(v * PI) / w; return abs(y + h * c ** 1.3) < fat * Math.sqrt(1 + dy * dy);
  };

  /* ---- code: a sheet on a drafting board. the rule lies under the line you point at, the cursor stands at its end ---- */
  const LINES = ["ab cdefgh(ijkl) {", "  mno pqrs = tuvwxyz;", "  ab cdef.ghijk(lm) {", "    nopq = rst.uvwxy;", "    abcdef -> ghijkl", "  }", "  mnopq rstu {", "    vwx.yzabcd(efgh)", "  }"], ROW = (i) => -96 + i * 15, HOME = 7, CX = -46;
  const code = ({ row }) => (x, y) => {
    const ry = ROW(row) + 17, hx = x + 94, hy = y - ry, d = hypot(hx, hy);
    // the head: a protractor with a knob
    if (d < 25) { if (d > 23.9) return RIM; if (d > 22.8) return INK; if (d > 13) { const a = atan2(hy, hx) / PI * 18, off = abs(a - round(a)) / 18 * PI * d; return d > (round(a) % 3 ? 19 : 16) && off < 0.6 ? INK : 0.9 - (hx + hy) / 170; } if (d > 11.9) return INK; if (d > 10.8) return RIM; return lit(hx / 11, hy / 11) * 1.1; }
    // the two rules
    if (hx > 0 && hx < 206 && abs(hy) < 6.5) { if (hx > 204.9 || abs(hy) > 5.4) return RIM; const t = floor(hx / 4), on = hx - t * 4 < 1; return on && hy < (t % 5 ? -1.8 : 1.4) ? INK : hx > 190 && hypot(hx - 197, hy) < 2.6 ? INK : 0.78 + hy * 0.03; }
    if (hy > 0 && hy < 66 && abs(hx) < 6.5) { if (hy > 64.9 || abs(hx) > 5.4) return RIM; const t = floor(hy / 4); return hy - t * 4 < 1 && hx > (t % 5 ? 1.8 : -1.4) ? INK : hypot(hx, hy - 58) < 2.4 ? INK : 0.7 - hx * 0.03; }
    // its shadow
    const low = hx > 3 && hx < 208 && hy > 0 && hy < 10;
    // the rail and the carriage that runs along the top
    if (abs(x + 94) < 17 && abs(y + 128) < 8) { const e = rbox(x + 94, y + 128, 17, 8, 2); if (e < 0) return e > -1.1 ? RIM : e > -2.2 ? INK : screw(abs(x + 94) - 10, y + 128, 0.6, 3.4) ?? 0.8 - (y + 128) * 0.03; }
    if (abs(x + 94) < 5 && y > -122 && y < 100) return abs(x + 94) > 3.9 ? RIM : abs(x + 94) < 0.7 ? INK : 0.3 + 0.5 * lit((x + 94) / 5, 0);
    if (abs(y + 128) < 4 && abs(x - 4) < 128) return abs(y + 128) > 2.9 || abs(x - 4) > 126.9 ? RIM : 0.34 - (y + 128) * 0.08;
    // the ledge, with a pencil on it
    if (y > 91 && y < 98 && x > -20 && x < 92) { const v = y - 94.5, tip = clamp((x + 20) / 14), h = 3.4 * tip; if (abs(v) < h) return x < -15 ? INK : x < -6 ? 0.92 : x > 86 ? 0.9 : x > 80 ? (floor(x / 1.6) % 2 ? RIM : INK) : abs(v) > h - 0.9 ? RIM : v < -1 ? 0.95 : v < 1.2 ? 0.55 : 0.16; }
    if (y > 98 && y < 111 && abs(x - 4) < 134) { const e = rbox(x - 4, y - 104.5, 134, 6.5, 2); return e > 0 ? undefined : e > -1.1 ? RIM : e > -2.1 ? INK : y < 102 ? 0.9 : 0.42; }
    // a trestle: two legs that stand apart, and a bar between them
    if (y >= 111) { const u = abs(x - 4) - 88 - (y - 111) * 0.75; if (y > 137) return; if (abs(u) < 7) return abs(u) > 5.9 || y > 135.9 ? RIM : y < 113 ? INK : 0.62 - u * 0.05 * Math.sign(x - 4); const v = y - 123; return abs(v) < 3.6 && u < 0 ? (abs(v) > 2.5 ? RIM : 0.35 - v * 0.12) : undefined; }
    // the board
    const e = plate(x - 4, y + 12, 124, 112, 5, 7); if (e === undefined) return; if (e >= 0) return e;
    const sx = x - 14, sy = y + 13, s = rbox(sx, sy, 98, 97, 1);
    for (const [cx, cy, t] of [[-94, -93, -1], [94, -93, 1], [94, 93, -1], [-94, 93, 1]]) { const u = (sx - cx) * 0.707 + (sy - cy) * 0.707 * t, v = (sx - cx) * 0.707 * -t + (sy - cy) * 0.707, q = rbox(t > 0 ? u : v, t > 0 ? v : u, 5, 13, 0.5); if (q < 0) return q > -0.9 ? INK : 0.62; }
    if (s < 0) {
      if (s > -1) return RIM; if (low) return 0.4;
      const n = round((y + 96) / 15), ly = y - ROW(n);
      if (LINES[n]) { if (mono(x - CX, ly, LINES[n])) return INK; if (mono(x + 66, ly, n < 1 ? "b" : n % 2 ? "o" : "a", 1.3)) return 0.35; }
      if (abs(x + 54) < 0.5) return 0.45;
      return 0.95 - (sx + sy) * 0.0004 + grain(x, y) * 0.5;
    }
    return rbox(sx - 3, sy - 3, 98, 97, 2) < 0 || low ? 0.08 : 0.34 + 0.05 * sin(y * 0.55 + 3 * sin(x * 0.02 + floor((y + 124) / 32) * 2)) - (x + y) * 0.0004;
  };

  /* ---- shell: a terminal with a tube. every key you touch goes down and leaves one letter ---- */
  const KEYS = [13, 13, 12, 5], KY = [62, 77, 92.5, 108.5, 125], WIDE = [0, 0.13, 0.24, 0.77, 0.88, 1], SX = -12, SY = -46;
  const half = (y) => lerp(108, 132, (y - 54) / 80);
  const keyAt = (x, y) => { let r = 0; if (y < KY[0] || y > KY[4]) return; while (y > KY[r + 1]) r++; const w = half(y) * 0.935 - (r === 2 ? 5 : 0), u = (x / w + 1) / 2; if (u < 0 || u >= 1) return; let c, from, to; if (r < 3) { c = floor(u * KEYS[r]); from = c / KEYS[r]; to = (c + 1) / KEYS[r]; } else { c = WIDE.findIndex((v) => v > u) - 1; from = WIDE[c]; to = WIDE[c + 1]; } return { id: r * 20 + c, r, c, x: x - ((from + to) - 1) * w, y: y - (KY[r] + KY[r + 1]) / 2, a: (to - from) * w, b: (KY[r + 1] - KY[r]) / 2 }; };
  const OUT = ["> abcd efgh -ij", "klmnop   qrst uvw", "xyzab    cdef ghi", "jklmnopq rstu vwx", "> yza bcdefg", "hijk lmno pq.rst", "> "], TYPED = "uvwxyzabcdefghijkl", TX = SX - 66, TY = (i) => SY - 45 + i * 14;
  const shell = ({ key, said }) => (x, y) => {
    if (y > 54) {
      const w = half(y); if (y > 136 || abs(x) > w) return; if (y < 55.1 || y > 134.9 || abs(x) > w - 1.1) return RIM; if (abs(x) > w - 2.2 || y < 56.2) return INK; if (y > 128) return y < 129.1 ? INK : 0.34 - x * 0.0008;
      const q = keyAt(x, y); if (q) { const down = q.id === key ? 2 : 0, e = rbox(q.x, q.y - down * 0.5, q.a - 0.9, q.b - 0.9 - down * 0.5, 2.4); if (e > 0) return INK; if (e > -1) return down ? 0.5 : RIM; const t = rbox(q.x, q.y + 1.7 - down, q.a - 3.4, q.b - 4, 1.6); if (t < 0) return down ? 0.5 : 0.97 - (q.y + q.x * 0.4) * 0.02; return down ? 0.1 : q.y > 0 ? 0.26 : 0.55; }
      return y < 62 || y > 125 ? 0.62 : 0.4;
    }
    const xx = x * (1 - (y + 42) * 0.00035), e = plate(xx, y + 43, 126, 88, 15, 8);
    if (e === undefined) return y > 44 && abs(x) < 96 ? (abs(x) > 94.8 ? RIM : 0.1) : undefined; if (e >= 0) return e;
    const gx = xx - SX, gy = y - SY, s = rbox(gx, gy, 97, 71, 17);
    if (s < 0) {
      if (s > -1.1) return INK; if (s > -9) return edge(gx, gy, 97, 71, 17, -0.85) * 0.8; if (s > -10.1) return RIM; if (s > -13) return INK;
      const u = abs(gx) / 85, v = abs(gy) / 59, d = (u ** 3.4 + v ** 3.4) ** (1 / 3.4); if (d > 1) return 0; if (d > 0.985) return 0.6;
      const n = round((y - TY(0)) / 14), line = n === 6 ? OUT[6] + TYPED.slice(0, said) : OUT[n]; if (line && mono(x - TX, y - TY(n), line, 1.6)) return n > 3 ? 1 : 0.82;
      // a window of the room in the glass
      const wx = gx + 58 + gy * 0.12, wy = gy + 41 + gx * 0.1, glare = rbox(wx, wy, 17, 8, 5) < 0 ? 0.16 : 0;
      return 0.06 + 0.13 * (1 - d) ** 0.8 + glare * +(d < 0.95) + 0.3 * clamp((d - 0.9) * 10) * lit(gx / 90, gy / 64);
    }
    if (xx > 92 && xx < 113) { const cx = xx - 102.5; if (y > -110 && y < -34) { const m = (y + 110) % 7.6; if (abs(cx) < 9.5) return m < 4 ? (m > 3 ? RIM : INK) : 0.62; } for (const at of [-16, 12]) { const q = knob(cx, y - at, 9); if (q !== undefined) return hypot(cx, y - at) < 7 && abs(cx * 0.8 + (y - at) * (at > 0 ? 0.6 : -0.6)) < 0.8 && y < at ? INK : q; if (hypot(cx - 2, y - at - 3) < 9.4) return 0.1; } }
    return 0.66 - (x + y) * 0.0009 + grain(x, y) * 0.8;
  };

  /* ---- chat: a letter in its envelope. point at it and it comes up a little further ---- */
  const LEFT = -66, LETTER = [118, 128, 96, 122, 58];
  const chat = ({ out }) => (x, y) => {
    if (y > 0) {
      const e = rbox(x, y - 66, 128, 68, 4); if (e < 0) {
        if (e > -1.1) return RIM; if (e > -2) return INK;
        if (e > -9) return ((x + y * (abs(x) > 119 ? 1 : -1) + 400) % 22 + 22) % 22 < 9 ? 0.1 : 0.93; if (e > -9.8) return 0.4;
        // postmark, over the stamp
        const px = x - 37, py = y - 40, pr = hypot(px, py), worn = hash(floor(x * 1.2) + floor(y * 1.2) * 91) > 0.1, wave = x > 58 && x < 114 && y > 25 && y < 56 && abs(((y - 1.8 * sin(x * 0.36) - 25) % 7.4) - 3.7) < 0.75;
        if (worn && (abs(pr - 20) < 0.8 || abs(pr - 12.5) < 0.6 || wave || (pr > 14.4 && pr < 18 && mono((atan2(py, px) + PI) * 16, 16.2 - pr, "abcdef ghijk  lmnop", 0.85)) || (pr < 9 && abs(abs(py) - 3) < 0.9 && abs(px) < 7 && hash(floor(px / 1.6) + 9) > 0.25))) return INK;
        const sx = x - 87, sy = y - 42, s = rbox(sx, sy, 23, 28, 0.5), hole = (v, h) => abs(((v + h) % 5.11) - 2.555);
        if (s < 0.6) { const bite = abs(sx) > 20 && hypot(abs(sx) - 23.4, hole(sy, 28.1)) < 1.6 || abs(sy) > 25 && hypot(abs(sy) - 28.4, hole(sx, 23)) < 1.6; if (!bite && s < 0) { if (s > -4) return 0.99; const q = rbox(sx, sy, 19, 24, 0.5); if (q > -1) return INK;
          // the picture: a moon over the sea
          const m = hypot(sx - 3, sy + 8); if (m < 9) return hypot(sx - 6, sy + 10) < 7.6 ? 0.72 : 1; if (m < 10) return INK; if (sy > 8) return abs(((sy + 0.7 * sin(sx * 0.9 + sy)) % 3) - 1.5) < 0.62 || abs(sx - 3) < 2 + (sy - 8) * 0.35 && (sy % 3) < 1.7 ? 0.98 : 0.08; return (sy + 40) % 2.6 < 0.9 ? 0.75 : 0.16 + (m < 15 ? 0.2 : 0); } return s < 0 || !bite ? 0.42 : 0.5; }
        if (loops(x + 66, y - 78, 92, 4, 0.8) || loops(x + 66, y - 93, 112, 9, 0.8) || loops(x + 66, y - 108, 64, 6, 0.8)) return INK;
        if (loops((x + 108) * 1.3, (y - 26) * 1.3, 52, 2) || loops((x + 108) * 1.3, (y - 35) * 1.3, 40, 3)) return 0.3;
        return 0.84 - (x * 0.35 + y - 66) * 0.0011 + grain(x, y);
      }
    }
    // the letter
    const top = -104 - out * 18, ly = y - top;
    if (y < 6 && ly > 0 && abs(x) < 84) {
      if (abs(x) > 82.9 || ly < 1.1) return RIM; const n = round((ly - 19) / 17), v = ly - 19 - n * 17; if (n >= 0 && LETTER[n] && loops(x - LEFT, v - 2, LETTER[n], n + 11, 0.8)) return INK;
      const fold = ly - 63; if (abs(fold) < 0.5) return 0.35; const dark = clamp((y + 12) / 12) * 0.75; return 0.97 - dark - (fold < 0 ? clamp(1 + fold / 34) * 0.2 : 0) - (x + 84) * 0.0004;
    }
    // the open flap, lined
    if (y < 6 && y > -136) { const w = lerp(56, 126, clamp((y + 136) / 134)), e = max((abs(x) - w) * 0.88, -136 - y), round9 = rbox(x, y - 20, w, 156, 10); if (round9 > 0) return; if (e > -1.2 || round9 > -1.2) return RIM; if (e > -5) return 0.8; if (e > -6) return INK; if (abs(x) < 87 && ly > -3 && x > -84) return 0.06; const a = (x + y + 600) % 7, b = (x - y + 600) % 7; return a < 1.3 || b < 1.3 ? 0.66 : 0.16; }
  };

  // a turned thing: half its width at every height. the outline follows each step of it
  const turned = (u, v, w) => { const h = w(v); return abs(u) > h ? undefined : abs(u) > min(h, w(v - 1.1), w(v + 1.1)) - 1.1 ? RIM : u / h; };
  const HEAD = (v) => { const a = abs(v); return a > 31 ? 0 : a > 22 ? 27 : a > 19.5 ? 24 : a > 15 ? 26 : a > 12.5 ? 22.5 : 24.5 - (a / 12.5) ** 2 * 1.2; };
  const GRIP = (t) => t < 0 || t > 160 ? 0 : t < 5 ? 9.5 : t < 8 ? 6.5 : t < 12 ? 8.6 : t < 14 ? 5.2 : t < 125 ? 5.2 + 4 * sin(clamp((t - 14) / 111) * PI * 0.62) ** 2 : t < 129 ? 5.4 : 9 * Math.sqrt(max(0, 1 - ((t - 141) / 19) ** 2));
  const BLOCK = (y) => y < 104 || y > 125 ? 0 : y < 108 ? 46 : y < 110.5 ? 42 : y < 121 ? 48 : 53;

  /* ---- notes: the minutes, and the gavel of who leads the meeting ---- */
  const PAGE = [[92, 84, 88, 40, 0, 90, 86, 62], [88, 92, 70, 0, 84, 90, 34]], GX = 128, GY = 84;
  const gavel = (X, Y, up) => {
    const c = cos(up), s = sin(up), x = (X - GX) * c + (Y - GY) * s + GX, y = (Y - GY) * c - (X - GX) * s + GY - 12, hx = x + 56;
    const v = y - 62, a = abs(v), u = turned(hx, v, HEAD);
    if (u !== undefined) return u === RIM ? RIM : abs(a - 22) < 0.7 || abs(a - 15) < 0.7 ? INK : 0.05 + (a > 15 && a < 22 ? 1.5 : 1.2) * lit(u * 0.98, 0) + (a < 12.5 || a > 22 ? 0.08 * sin(hx * 1.1 + 2 * sin(v * 0.12)) : 0);
    const t = x + 31, q = turned(v, t, GRIP); if (q === undefined || q === RIM) return q;
    return 0.05 + 1.2 * lit(t > 129 ? (t - 141) / 22 : 0, q * 0.97) + (t > 14 && t < 125 ? 0.07 * sin(y * 1.6 + sin(t * 0.07) * 3) : 0);
  };
  const notes = ({ up }) => (x, y) => {
    if (y > -26) { const g = gavel(x, y, up); if (g !== undefined) return g; if (up && y < 26 && [[1.4, 0], [0, 1.4], [-1.4, 0], [1, 1]].some(([a, b]) => gavel(x + a, y + b, up) !== undefined)) return INK; } // a dark line around it, where it is lifted over the page
    if (y > 103) { // the block and the edge of the desk
const u = turned(x + 56, y, BLOCK); if (u !== undefined) return u === RIM ? RIM : abs(y - 108) < 0.6 || abs(y - 121.4) < 0.6 ? INK : 0.06 + (y < 108 ? 1.3 : 0.95) * lit(u * 0.96, 0) + (y > 110.5 && y < 121 ? 0.07 * sin(y * 1.9) : 0);
      if (y > 125) { const e = rbox(x, y - 131, 138, 6, 2); return e > 0 ? undefined : e > -1.1 ? RIM : e > -2 ? INK : y < 129 ? 0.86 : 0.4; } return;
    }
    const py = y + 55, ax = abs(x); if (abs(x - 14) < 4 && y > 20 && y < 48 - abs(x - 14) * 1.2) return abs(x - 14) > 2.9 ? RIM : 0.25; // a ribbon
    const cover = rbox(x, py, 137, 80, 5); if (cover > 0) return; if (cover > -1.1) return RIM; if (cover > -2.2) return INK;
    const dip = 7 * exp(-ax / 15), v = py - dip + 3; if (v < -74 || v > 71 || ax > 131) return 0.2 + 0.2 * edge(x, py, 137, 80, 5, 0.9);
    if (ax > 120) return ax > 130 ? INK : floor((ax - 120) / 1.9) % 2 ? 0.92 - (ax - 120) * 0.03 : 0.12; if (v < -72.9 || v > 69.9) return RIM; if (ax < 0.8) return INK;
    const right = x > 0, d = ax / 120, base = right ? 0.98 - 0.6 * exp(-d * 15) - 0.16 * d ** 3 : 0.96 - 0.86 * exp(-d * 8.5) - 0.04 * d, from = right ? 16 : -112, n = round((v + 57) / 15.6), ly = v + 57 - n * 15.6, len = PAGE[+right][n];
    if (len && loops(x - from, ly - 2, len, n * 3 + 40 + right * 9, 0.78)) return INK;
    if (n >= 0 && n < 9 && abs(ly - 4.4) < 0.42 && ax > 8 && ax < 116) return base * 0.62;
    return base + grain(x, y) * 0.4;
  };

  /* ---- raw: a tape machine. point at it: the key goes down, the reels turn, the needles move ---- */
  const REEL = 59, RY = -69, RX = 65, PACK = [47, 31], TURNS = 12, KW = 41;
  const reel = (x, y, pack, turn) => {
    const d = hypot(x, y); if (d > REEL) return; if (d > REEL - 1.2) return RIM; if (d > REEL - 2.4) return INK;
    const a = atan2(y, x), shine = 0.62 + 0.36 * cos(2 * (a + PI * 0.75)); if (d > REEL - 3.6) return 0.95;
    const step = PI * 2 / 3, th = abs((((a - turn) % step) + step * 1.5) % step - step / 2), q1 = max(18.5 - d, d - (REEL - 9.5)), q2 = (th - 0.76) * d, u = max(q1 + 7, 0), v = max(q2 + 7, 0), e = hypot(u, v) + min(max(q1, q2) + 7, 0) - 7;
    if (e < 0) { if (e > -1.1) return INK; if (e > -2.1) return d > 40 && y > 0 || q1 < q2 ? 0.9 : 0.45; if (d < pack) return d > pack - 1.2 ? 0.8 : 0.1 + 0.62 * max(0, cos(2 * (a + PI * 0.75))) ** 5 + 0.07 * sin(d * 2.1); return d < pack + 2 ? INK : 0.24; }
    if (d < 13) { if (d > 11.9) return INK; if (d > 10.8) return RIM; const lug = abs((((a - turn) % step) + step * 1.5) % step - step / 2) * d; if (d < 3.4) return d > 2.4 ? RIM : INK; return d < 9.4 && lug < 1.5 ? INK : 0.3 + 0.75 * lit(x / 13, y / 13); }
    const hole = hypot(d - 45, (th - step / 2) * d); if (hole < 2.6) return INK;
    return clamp(shine + 0.04 * sin(d * 2.4), 0.12, 1);
  };
  const near = (x, y, ax, ay, bx, by) => { const dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)); return hypot(x - ax - dx * t, y - ay - dy * t); };
  const meter = (x, y, at) => { const e = rbox(x, y, 41, 21, 3); if (e > 0) return; if (e > -1.1) return RIM; if (e > -3.4) return INK; const d = hypot(x, y - 25), a = atan2(x, 25 - y); if (y > 12) return y < 13 ? INK : 0.3; if (near(x, y, 0, 25, 35 * sin(at), 25 - 35 * cos(at)) < 0.75) return INK; if (abs(a) < 0.86) { if (abs(d - 32) < (a > 0.42 ? 1.3 : 0.5)) return INK; const m = a / 0.172, off = abs(m - round(m)) * 0.172 * d; if (d > 32 && d < (round(m) % 2 ? 35 : 38) && off < 0.6) return INK; } return 0.95 - clamp((-14 - y) / 6) * 0.4 - (x + y) * 0.001; };
  const mark = (i, x, y) => [() => (x < 0 ? abs(y) < (x + 7) * 0.8 : abs(y) < x * 0.8) && abs(x) < 7 && x > -7, () => x > -5 && abs(y) < (6 - x) * 0.55, () => (x < 0 ? abs(y) < -x * 0.8 : abs(y) < (7 - x) * 0.8) && abs(x) < 7, () => abs(x) < 4.6 && abs(y) < 4.6, () => abs(abs(x) - 3) < 1.5 && abs(y) < 5, () => hypot(x, y) < 5][i]();
  const raw = ({ run, turn, vu }) => (x, y) => {
    const e = plate(x, y, 134, 138, 9, 6); if (e === undefined) return; if (e >= 0) return e;
    const side = x < 0 ? 0 : 1, sx = x - (side ? RX : -RX), r = reel(sx, y - RY, PACK[side], turn); if (r !== undefined) return r;
    // rollers, tape, the cover of the heads
    const ax = abs(x), o = hypot(ax - 113, y - 9); if (o < 8.5) return knob(ax * Math.sign(x) - 113 * Math.sign(x), y - 9, 8.5);
    const c = rbox(x, y - 18, 46, 17, 4);
    if (c < 0) { const w = rbox(x, y - 18, 17, 12.5, 2); if (w > 0) { if (c > -1.1) return RIM; if (c > -2.2) return INK; if (w < 1.1) return RIM; if (ax > 17 && abs(y - 18) < 2.6) return abs(y - 18) < 0.9 ? 0.75 : INK; return screw(ax - 32, y - 9, x, 3) ?? 0.8 - (y - 18) * 0.022 - x * 0.003; } if (abs(y - 18) < 1.5) return 0.95; if (ax > 7 && ax < 13 && y > 18 && w < -1) return ax < 8 || ax > 12 ? RIM : 0.4; return INK; }
    if (ax < 106 && abs(y - 18) < 1.3) return RIM; if (near(ax, y, 113 + 8, 9, RX + PACK[side], RY) < 1.1 && y < 9) return RIM; if (ax < 107 && abs(y - 21) < 2) return 0.06;
    for (const cx of [68]) { const k = knob(ax - cx, y - 26, 6.5); if (k !== undefined) return k; }
    const m = meter(ax * (side ? 1 : -1) - (side ? 78 : -78), y - 67, side ? vu * 0.8 - 0.08 : vu); if (m !== undefined) return m;
    // the wheel in the middle
    const d = hypot(x, y - 67); if (d < 22) { if (d > 20.9) return RIM; if (d > 14.5) { const a = atan2(y - 67, x); return floor((a + PI) / PI * 18) % 2 ? lit(cos(a) * 0.9, sin(a) * 0.9) + 0.12 : INK; } if (d > 13.4) return RIM; return abs(x + (y - 67) * 0.7) < 1 && y < 67 ? INK : 0.4 + 0.5 * lit(x / 22, (y - 67) / 22) + 0.2 * cos(2 * (atan2(y - 67, x) + PI * 0.75)); } if (hypot(x - 2, y - 70) < 22.6) return 0.06;
    // keys
    if (y > 96 && y < 128 && ax < KW * 3) { const i = floor(x / KW + 3), kx = x - (i - 2.5) * KW, down = i === 1 ? run * 4 : 0, ky = y - 111 - down * 0.5, q = rbox(kx, ky, KW / 2 - 1.2, 14.5 - down * 0.5, 2.5); if (q > 0) return INK; if (q > -1.1) return RIM; if (q > -2) return INK; const lip = 125 - y - (down ? 0 : 6); if (mark(i, kx, y - 107 - down)) return INK; return lip < 0 && !down ? (lip > -1 ? INK : 0.3) : down ? 0.5 : 0.93 - (ky + 14) * 0.012; }
    const s = screw(ax - 124, abs(y) - 128, x + y, 3.6); if (s !== undefined) return s;
    if (hypot(sx - 3, y - RY - 4) < REEL + 1) return 0.05;
    return 0.33 + 0.1 * (hash(floor(y * 1.3)) - 0.5) - (x + y) * 0.0005;
  };

  /* rest: how it stands. cur: where the text lands. parts: what differs from rest, as [key, box, state] */
  const ALL = [-140, -140, 140, 140], VU = [-0.5, -0.3, -0.12, 0.05, 0.22, 0.4];
  const THINGS = {
    code: { f: code, rest: { row: HOME }, cur: (s) => [CX + LINES[s.row].length * 6 + 3, ROW(s.row)], parts: (s) => s.row === HOME ? [] : [["r" + s.row, ALL, s]] },
    shell: { f: shell, rest: { key: -1, said: 5 }, cur: (s) => [TX + (OUT[6].length + s.said) * 6.4 + 3, TY(6)], parts: (s) => [...(s.said === 5 ? [] : [["t" + s.said, [TX - 2, TY(6) - 7, TX + 140, TY(6) + 7], { key: -1, said: s.said }]]), ...(s.key < 0 ? [] : [["k" + s.key, s.box, { key: s.key, said: 5 }]])] },
    chat: { f: chat, rest: { out: 0 }, cur: (s) => [LEFT + LETTER[4] + 7, -104 - s.out * 18 + 19 + 4 * 17], parts: (s) => s.out ? [["o" + s.out, [-134, -140, 134, 8], s]] : [] },
    notes: { f: notes, rest: { up: 0 }, cur: () => [16 + 34 + 7, -55 - 3 - 57 + 6 * 15.6], parts: (s) => s.up ? [["u" + s.up, [-140, -26, 140, 126], s]] : [] },
    raw: { f: raw, rest: { run: 0, turn: 0, vu: VU[0] }, cur: () => [0, 18], parts: (s) => [...(s.turn ? [["w" + s.turn.toFixed(3), [-RX - REEL, RY - REEL, RX + REEL, RY + REEL], { ...s, run: 0 }]] : []), ...(s.run ? [["k", [-KW * 2, 95, -KW, 129], s]] : []), ...(s.vu !== VU[0] ? [["v" + s.vu, [-122, 44, 122, 90], s]] : [])] },
  };

  /** the tones, set once in a halftone of small round dots. two sheets: light on the night, ink on paper. it stops after every row, so it can be done bit by bit */
  const SUB = [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]];
  const bake = function* (f, box, k, side, dot) {
    const [x0, y0, x1, y1] = box.map((v, i) => clamp(i < 2 ? floor((v + 140) * k) : Math.ceil((v + 140) * k), 0, side)), w = x1 - x0, h = y1 - y0, night = new Uint8Array(w * h), day = new Uint8Array(w * h), pitch = dot < 0.8 ? 2.5 : 2.83, q = 2 * PI / pitch * Math.SQRT1_2;
    for (let j = 0, n = 0; j < h; j++, yield) for (let i = 0; i < w; i++, n++) {
      let a = 0, b = 0, hard = 0;
      for (const [u, v] of SUB) { const L = f((x0 + i + u) / k - 140, (y0 + j + v) / k - 140); if (L === undefined) continue; if (L === RIM) { a++; b++; hard++; } else if (L === INK) { b++; hard++; } else { const c = clamp(L); a += c; b += 1 - c * 0.97; } }
      const X = (x0 + i) * dot, Y = (y0 + j) * dot, t = 0.25 * (cos((X + Y) * q) + cos((X - Y) * q)) * (1 - hard / 4) * 1.75;
      night[n] = a ? clamp(floor(a / 4 * 3 + 0.5 + t), 0, 3) : 0; day[n] = clamp(floor(b / 4 * 3 + 0.5 + t * clamp(b * 1.6)), 0, 3); // on bare paper the dots shrink to nothing
    }
    return { x: x0, y: y0, w, h, night, day };
  };

  window.Place = (canvas) => {
    const dot = 1 / clamp(devicePixelRatio || 1, 1, 2), store = new Map(), STEPS = 5, STEP = 48, STRIPS = 11;
    let id = "code", s = { ...THINGS.code.rest }, on = true, near = false, seen = false, wide = 0, over = null, swap = null, timer = 0, beat = 0;
    canvas.style.imageRendering = "pixelated";
    const print = (what, [, box], state) => bake(THINGS[what].f(state), box, pic.p.w / SIZE, pic.p.w, dot), name = (what, key) => what + key;
    const sheet = (what, key, box, state) => { const n = name(what, key); if (!store.has(n)) { const g = print(what, [key, box], state); let r; do r = g.next(); while (!r.done); store.set(n, r.value); } return store.get(n); };
    // the thing as it stands now, one tone for every dot
    const whole = (what, state) => { const p = pic.p, T = THINGS[what], side = p.paper ? "day" : "night", out = sheet(what, "", ALL, T.rest)[side].slice(); for (const a of T.parts(state)) { const b = sheet(what, ...a), from = b[side]; for (let j = 0; j < b.h; j++) out.set(from.subarray(j * b.w, (j + 1) * b.w), (b.y + j) * p.w + b.x); } return out; };
    const pic = Ink.screen(canvas, { dot, live: false, height: (w) => w, draw(p) {
      if (!near) return; if (wide !== p.w) { wide = p.w; store.clear(); jobs = null; ahead(); }
      const k = p.w / SIZE, next = whole(id, s); let [cx, cy] = THINGS[id].cur(s);
      const old = swap && swap.w === p.w ? (swap.from ||= whole(swap.id, swap.s)) : null;
      for (let y = 0; y < p.h; y++) {
        let from = next, dx = 0; if (old) { const strip = floor(y / p.h * STRIPS), at = floor(hash(strip * 5 + 2) * (STEPS - 1)); if (swap.n < at) from = old; else if (swap.n === at) dx = round((hash(strip * 9 + 1) - 0.5) * 34 * k); }
        for (let x = 0; x < p.w; x++) { const v = x + dx >= 0 && x + dx < p.w ? from[y * p.w + x + dx] : 0; if (v) p.dotAt(x, y, v); }
      }
      if (old) { const q = ease((swap.n + 1) / STEPS), a = THINGS[swap.id].cur(swap.s); cx = lerp(a[0], cx, q); cy = lerp(a[1], cy, q); }
      if (on || old || calm.matches) for (let y = round((cy - CH + 140) * k); y < round((cy + CH + 140) * k); y++) for (let x = round((cx - CW + 140) * k); x < round((cx + CW + 140) * k); x++) p.dotAt(x, y, 2, "r");
    } });

    /* ---- what each one does when it is touched. a hard step every 48 ms, then it rests ---- */
    const KNOCK = [0.1, 0.2, 0.26, 0.26, 0.12, 0, 0.05, 0];
    let act = -1;
    const step = () => {
      let busy = false; beat++;
      if (swap) { if (++swap.n >= STEPS) swap = null; busy = true; }
      if (id === "chat") { const want = +!!over, d = want - s.out; if (d) { s.out = clamp(round((s.out + Math.sign(d) * 0.25) * 4) / 4); busy = true; } }
      else if (id === "code") { const want = over ? clamp(round((over.y + 96) / 15), 0, LINES.length - 1) : HOME; if (want !== s.row) { s.row += Math.sign(want - s.row); busy = true; } }
      else if (id === "notes") { if (act >= 0) { s.up = KNOCK[act++]; if (act >= KNOCK.length) act = -1; busy = true; } }
      else if (id === "raw") { if (over) { s.run = 1; if (beat % 2) s.turn = (s.turn / (PI * 2 / 3) * TURNS + 1) % TURNS / TURNS * PI * 2 / 3; if (beat % 3 === 0) s.vu = VU[1 + floor(hash(beat) * 5)]; busy = true; } else if (s.run || s.vu !== VU[0]) { s.run = 0; s.vu = VU[max(0, VU.indexOf(s.vu) - 1)]; busy = true; } }
      if (busy) pic.redraw(); if (!busy || !seen) { clearInterval(timer); timer = 0; }
    };
    const wake = () => { if (!timer && seen) { step(); timer ||= setInterval(step, STEP); } };
    const touch = (e) => {
      const q = pic.at(e), k = pic.p.w / SIZE, was = over; over = { x: q.x / k - 140, y: q.y / k - 140 }; on = true;
      if (id === "shell") { const at = keyAt(over.x, over.y), key = at ? at.id : -1; if (key !== s.key) { s.key = key; if (at) { const [x, y] = [over.x - at.x, over.y - at.y]; s.box = [x - at.a - 4, y - at.b - 1, x + at.a + 4, y + at.b + 1]; s.said = s.said >= 17 ? 0 : s.said + 1; } pic.redraw(); } return; }
      if (calm.matches) { if (id === "code") { s.row = clamp(round((over.y + 96) / 15), 0, LINES.length - 1); pic.redraw(); } return; }
      if (id === "notes" && act < 0 && (!was || e.type === "pointerdown")) act = 0; wake();
    };
    const leave = () => { over = null; if (id === "shell" && s.key >= 0) { s.key = -1; pic.redraw(); } if (calm.matches) { s = { ...THINGS[id].rest }; pic.redraw(); } else wake(); };
    canvas.addEventListener("pointermove", touch); canvas.addEventListener("pointerdown", touch);
    canvas.addEventListener("pointerleave", leave); canvas.addEventListener("pointercancel", leave);
    setInterval(() => { if (seen && !calm.matches && !document.hidden && !swap && !timer) { on = !on; pic.redraw(); } }, 530);
    new IntersectionObserver((es) => { seen = es.at(-1).isIntersecting; }).observe(canvas);
    const soon = new IntersectionObserver((es) => { if (!es.at(-1).isIntersecting) return; soon.disconnect(); near = true; pic.redraw(); }, { rootMargin: "900px" });

    // the other four, and the steps in between, are drawn ahead when nothing else is going on
    const idle = window.requestIdleCallback || ((f) => setTimeout(() => { const to = performance.now() + 6; f({ timeRemaining: () => to - performance.now() }); }, 30)); let jobs = null;
    const ahead = () => {
      const third = PI * 2 / 3, list = [...Object.keys(THINGS).map((n) => [n, THINGS[n].rest]), ...[0.25, 0.5, 0.75, 1].map((out) => ["chat", { out }]), ...KNOCK.map((up) => ["notes", { up }]), ...VU.map((vu) => ["raw", { run: 1, turn: 0, vu }]), ...Array.from({ length: TURNS }, (_, i) => ["raw", { run: 0, turn: i / TURNS * third, vu: VU[0] }]), ...LINES.map((_, row) => ["code", { row }])]
        .flatMap(([n, st], i) => i < 5 ? [[n, ["", ALL, st]]] : THINGS[n].parts(st).map((a) => [n, a])), mine = jobs = list;
      let now = null; const more = (left) => {
        if (jobs !== mine) return; // another width: these are of no use
        while (left.timeRemaining() > 2) { if (!now) { const j = list.shift(); if (!j) return; const n = name(j[0], j[1][0]); if (store.has(n)) continue; now = { n, g: print(j[0], j[1], j[1][2]) }; } const r = now.g.next(); if (r.done) { store.set(now.n, r.value); now = null; } }
        idle(more);
      }; idle(more);
    };
    soon.observe(canvas);

    const show = (next) => {
      if (!THINGS[next] || next === id) return; const from = { id, s, w: pic.p.w, n: -1 }; id = next; s = { ...THINGS[id].rest }; act = -1; on = true; over = null;
      if (calm.matches || !seen) { swap = null; pic.redraw(); } else { swap = from; clearInterval(timer); timer = 0; wake(); }
    };
    return { show, get state() { return { id, ...s, cursor: THINGS[id].cur(s), swapping: !!swap, baked: store.size, ahead: jobs ? jobs.length : -1 }; } };
  };
  window.Place.IDS = Object.keys(THINGS);

  /* ---- for other machines of the same make (press.js): the parts, and the tones as colours. at(x, y, light), red(x, y, light): 0 is bare ground ---- */
  const pack = (hex) => { const v = parseInt(hex.slice(1), 16); return ((255 << 24) | ((v & 255) << 16) | (v & 0xff00) | (v >> 16)) >>> 0; };
  const tone = () => {
    const paper = document.documentElement.dataset.theme === "paper", w = (paper ? ["#b9b2a6", "#6b655e", "#141210"] : ["#4c4744", "#a39c96", "#f3efea"]).map(pack), r = (paper ? ["#ec9aa5", "#d9485c", "#c81a34"] : ["#6e0d1e", "#c41c35", "#f02a48"]).map(pack), ground = pack(paper ? "#f4f2ec" : "#0a0a0a");
    const pick = (list, x, y, v) => { const q = clamp(v, 0, 0.999) * 3, n = floor(q) + (q % 1 > Ink.BAYER[y & 7][x & 7] ? 1 : 0); return n ? list[n - 1] : ground; };
    return { paper, ground, rim: w[2], mark: paper ? w[2] : ground, shade: paper ? w[0] : w[1], at: (x, y, v) => pick(w, x, y, paper ? 1 - clamp(v) * 1.02 : v), red: (x, y, v) => pick(r, x, y, v) };
  };
  window.Place.draw = { RIM, INK, rbox, lit, plate, screw, grain, tone };
})();
