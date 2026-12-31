"""Cuts the wordmark out of Anton, tears its edges and writes it to brand/.

    pip install fonttools brotli shapely
    python tools/word.py            # run from design/instruments

A voice goes quiet inside the word. The large cut is sliced into 22 rows; each row slides sideways by the
level of a real clip, all the way at the B, a little at the D, not at all in HUSH. Every edge is torn, as if
printed by hand; only the line is exact. The last leg turns the same corner as the mark and leaves as the line.
The small cut has no rows, for heights under 72 px.
"""
import json, math, re, sys
from pathlib import Path
from shapely.geometry import Polygon, box
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen

HERE = Path(__file__).resolve().parent.parent
NAME, LOUD = "BLOODHUSH", 5             # letters before LOUD carry sound
TOP, ROWS, SWING = 1760, 22, 116        # ascender height, slices, furthest slide, all in font units
PITCH = TOP / ROWS
LEG, RULE, SEAM = 364, 222, 26          # stem of Anton, thickness of the red line, the cut between the two
ROUGH = 40                              # how far a torn edge strays, in font units
STILL = 74                              # the moment of the clip that the printed files show

font = TTFont(HERE / "kit/fonts/anton.woff2")
glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
speech = (HERE / "kit/speech.js").read_text()
env = json.loads(re.search(r'"env":(\[[^\]]*\])', speech)[1])


def contours(ch, dx):
    pen = DecomposingRecordingPen(glyphs)
    glyphs[cmap[ord(ch)]].draw(pen)
    out, c = [], []
    for op, a in pen.value:
        if op == "moveTo": c = [a[0]]
        elif op == "lineTo": c.append(a[0])
        elif op == "qCurveTo":
            p0 = c[-1]
            for i, q in enumerate(a[:-1]):
                e = a[-1] if i == len(a) - 2 else ((q[0] + a[i + 1][0]) / 2, (q[1] + a[i + 1][1]) / 2)
                for k in range(1, 15):
                    t = k / 14
                    c.append(tuple((1 - t) ** 2 * p0[n] + 2 * t * (1 - t) * q[n] + t * t * e[n] for n in (0, 1)))
                p0 = e
        elif op == "closePath":
            if math.dist(c[0], c[-1]) < 1: c.pop()
            out.append([(x + dx, TOP - y) for x, y in c])   # y runs down, 0 is the top of the b, TOP the baseline
    return out


def solid(cs):
    """one letter as a true area, counters cut out"""
    shape = Polygon()
    for c in sorted((Polygon(c).buffer(0) for c in cs), key=lambda q: -q.area):
        shape = shape.difference(c) if shape.contains(c.representative_point()) else shape.union(c)
    return shape


def noise(x, y, seed):
    """smooth noise in -1..1, the same on every run"""
    at = lambda i, j: (math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453) % 1 * 2 - 1
    i, j = math.floor(x), math.floor(y); u, v = x - i, y - j; u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v


def torn(shape):
    """the same area with edges torn by hand: a slow drift, and small teeth on it"""
    def stray(x, y, seed):
        return ROUGH * (noise(x / 420, y / 250, seed) * 0.55 + noise(x / 130, y / 95, seed + 9) * 0.55 + noise(x / 46, y / 38, seed + 21) * 0.3)
    ring = lambda r: [(x + stray(x, y, 1), y + stray(x, y, 5) * 0.65) for x, y in r.segmentize(26).coords[:-1]]
    parts = [Polygon(ring(g.exterior), [ring(i) for i in g.interiors]).buffer(0) for g in getattr(shape, "geoms", [shape])]
    out = parts[0]
    for q in parts[1:]: out = out.union(q)
    return out.simplify(3.5)


def rings(shape):
    return [list(r.coords)[:-1] for g in getattr(shape, "geoms", [shape]) for r in (g.exterior, *g.interiors)]


def band(shape, k, lap=0):
    """row k of a letter. a counter that spans the row splits it in two, so no hairline is left behind"""
    y0, y1 = (-60 if k == 0 else k * PITCH), (TOP + 60 if k == ROWS - 1 else (k + 1) * PITCH + lap)
    cut = shape.intersection(box(-1e4, y0, 1e5, y1))
    out = []
    for g in getattr(cut, "geoms", [cut]):
        if g.geom_type == "Polygon" and not g.is_empty: out += [list(r.coords)[:-1] for r in (g.exterior, *g.interiors)]
    return out


def path(cs, dx=0):
    d = ""
    for c in cs:
        p = [(round(x + dx), round(y)) for x, y in c]
        p = [q for i, q in enumerate(p) if q != p[i - 1]]
        p = [q for i, q in enumerate(p) if (q[0] - p[i - 1][0]) * (p[(i + 1) % len(p)][1] - q[1]) != (q[1] - p[i - 1][1]) * (p[(i + 1) % len(p)][0] - q[0])]
        if len(p) > 2: d += "M" + "L".join(f"{x} {y}" for x, y in p) + "z"
    return d


def cut(track, rule, tail, seam):
    x, letters = -76, []
    for ch in NAME:
        letters.append(contours(ch, x))
        x += glyphs[cmap[ord(ch)]].width + track
    # the last leg is cut on the slant, and the line starts where it stops
    leg = max(letters[-1], key=len)
    r = max(p[0] for p in leg); l = min(p[0] for p in leg if abs(p[1] - TOP) < 1 and p[0] > r - LEG * 1.4)
    keep = [p for p in leg if not (p[0] > l - 1 and p[1] > TOP - rule)]
    at = max(range(len(keep)), key=lambda i: (abs(keep[i][0] - r) < 1, keep[i][1]))
    side = [(r, TOP - rule), (l, TOP)]
    nxt = keep[(at + 1) % len(keep)]
    letters[-1][letters[-1].index(leg)] = keep[:at + 1] + (side if nxt[0] < r - 1 else side[::-1]) + keep[at + 1:]
    end = round(r + tail)
    line = f"M{round(l + seam)} {TOP}L{round(r + seam)} {TOP - rule}H{{end}}V{TOP}z"
    return letters, line, end


letters, line, end = cut(14, RULE, 640, SEAM)
areas = [torn(solid(cs)) for cs in letters]
rows = [[path(band(a, k, 14)) for k in range(ROWS)] for a in areas]   # they overlap by a hair, so a still word shows no seam
printed = ""
for i, (cs, area) in enumerate(zip(letters, areas)):
    if i >= LOUD: printed += path(rings(area)); continue
    for k in range(ROWS):
        dx = env[STILL + k + i * 4] * SWING * (1 - i / LOUD) * (1 if k % 2 else -1)
        printed += path(band(area, k), dx)
s_letters, s_line, s_end = cut(58, 250, 560, 0)
word = dict(w=end, h=TOP, swing=SWING, loud=LOUD, still=STILL, line=line, ends=[round(max(p[0] for c in cs for p in c)) for cs in letters], rows=rows)
small = dict(w=s_end, h=TOP, line=s_line, d="".join(path(rings(torn(solid(cs)))) for cs in s_letters))

shapes = HERE / "brand/shapes.js"
old = json.loads(shapes.read_text().split("window.SHAPES=", 1)[1].rstrip().rstrip(";"))
data = dict(mark=old["mark"], tray=old["tray"], word=word, small=small)
shapes.write_text("/* outlines of the mark, the tray states and the word. the word is written by tools/word.py */\nwindow.SHAPES=" + json.dumps(data, separators=(",", ":")) + ";\n")
for theme, name_ink, line_ink in (("dark", "#dc1f3a", "#f3efea"), ("paper", "#c81a34", "#0a0a0a")):
    for name, d, ln, e, pad in (("wordmark", printed, line, end, SWING), ("wordmark-small", small["d"], s_line, s_end, 0)):
        (HERE / f"brand/{name}-{theme}.svg").write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-pad} -26 {e + pad} {TOP + 52}"><title>{NAME.lower()}</title><path fill="{name_ink}" d="{d}"/><path fill="{line_ink}" d="{ln.replace("{end}", str(e))}"/></svg>\n')
print("word", end, "small", s_end, "shapes", shapes.stat().st_size, "printed", len(printed))
