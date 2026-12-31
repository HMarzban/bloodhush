"""Paints the signature of the footer, "Bloodhush" with a flat brush, and writes it to brand/sign.js.

    pip install shapely
    python tools/sign.py            # run from design/instruments

No font is in it. Every letter is a few strokes: a list of points, and how hard the hand presses at each of them.
A flat brush, held at NIB degrees, is dragged along; its corners make the cut ends, its hairs run dry where the hand
is fast. The bar of the last letter does not stop: it runs on, and gets quiet. The same on every run.
"""
import math
from pathlib import Path
from shapely import affinity
from shapely.geometry import MultiPoint, Polygon
from shapely.ops import unary_union

HERE = Path(__file__).resolve().parent.parent
NIB, FLAT, SLANT, RISE = -52, 0.34, 19, -7      # the angle of the brush, its thickness, the lean of the letters, the climb of the line

# x, y (0 is the top of a small capital, 100 its foot), pressure
B = [[(20, -44, .8), (15, 0, 1.25), (6, 70, 1.2), (-6, 124, .75), (-19, 170, .08)],
     [(-22, -20, .25), (8, -42, .8), (46, -46, 1.05), (70, -22, 1.15), (54, 8, 1), (14, 30, .5)],
     [(14, 30, .5), (56, 25, .9), (84, 52, 1.25), (66, 92, 1.15), (20, 114, .75), (-46, 126, .1)]]
L = [[(9, -8, .7), (5, 30, 1.05), (0, 74, 1.1), (1, 95, .85)], [(-7, 97, .75), (18, 96, .85), (58, 78, .1)]]
O = [[(33, 6, .5), (12, 18, .95), (1, 56, 1.15), (10, 92, .95), (32, 84, .85), (50, 46, 1.05), (43, 9, .85), (19, 1, .3)]]
O2 = [[(37, -2, .4), (14, 10, .9), (2, 50, 1.15), (8, 88, 1), (30, 90, .8), (53, 50, 1.05), (47, 10, .85), (24, -6, .25)]]
D = [[(10, 0, .7), (5, 46, 1.15), (-3, 104, .6)], [(-13, 9, .2), (22, -4, .75), (53, 18, 1.1), (50, 62, 1.1), (20, 97, .8), (-20, 106, .12)]]
H = [[(8, -4, .7), (4, 44, 1.1), (-4, 106, .4)], [(48, -14, .75), (43, 36, 1.15), (34, 112, .3)], [(-6, 56, .5), (20, 50, .75), (50, 40, .45)]]
U = [[(6, -4, .7), (1, 44, 1.1), (8, 88, 1.05), (26, 92, .7), (42, 58, .85), (50, -10, .7)], [(50, -10, .75), (46, 40, 1.05), (45, 100, .22)]]
S = [[(46, 4, .3), (30, -4, .85), (9, 14, 1.05), (17, 42, 1.05), (36, 62, 1.15), (29, 91, 1), (6, 101, .7), (-18, 92, .12)]]
END = [[(8, -8, .7), (3, 46, 1.15), (-7, 118, .3)], [(50, -30, .8), (44, 30, 1.2), (32, 134, .1)],
       [(-10, 58, .5), (22, 50, .85), (58, 40, .8), (100, 33, .62), (134, 34, .5), (168, 27, .36), (202, 29, .24), (236, 24, .15), (274, 23, .04)]]
WORD = [(B, 0, 0, 1, 15.5), (L, 104, 4, 1, 12.5), (O, 163, 6, .93, 11.5), (O2, 224, -1, 1, 11.5), (D, 299, 0, .97, 12), (H, 370, 1, .98, 12), (U, 441, 5, .93, 11.5), (S, 511, 0, .98, 12), (END, 574, -3, 1.04, 13)]


def noise(x, y, seed):
    at = lambda i, j: (math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453) % 1 * 2 - 1
    i, j = math.floor(x), math.floor(y); u, v = x - i, y - j; u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v


def walk(points, n=26):
    """a smooth way through the points of a stroke"""
    p = [points[0], *points, points[-1]]; out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for k in range(n):
            t = k / n
            out.append(tuple(.5 * (2 * b[i] + (c[i] - a[i]) * t + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t ** 3) for i in range(3)))
    return out + [points[-1]]


def brush(x, y, size):
    """the mark of the brush standing still: a flat lozenge with soft shoulders"""
    a = math.radians(NIB); c, s = math.cos(a), math.sin(a); L_, W_ = size, size * FLAT
    return [(x + u * L_ * c - v * W_ * s, y + u * L_ * s + v * W_ * c) for u, v in ((-1, -.35), (-.8, -1), (.8, -1), (1, -.35), (1, .35), (.8, 1), (-.8, 1), (-1, .35))]


def stroke(points, size, seed):
    way = walk(points); n = len(way); far = [0]
    for a, b in zip(way, way[1:]): far.append(far[-1] + math.dist(a[:2], b[:2]))
    prints = [brush(x + noise(l / 40, 3, seed) * 1.1, y + noise(l / 40, 8, seed) * 1.1, max(.5, size * w * (1 + .1 * noise(l / 26, 1, seed)))) for (x, y, w), l in zip(way, far)]
    body = unary_union([MultiPoint(a + b).convex_hull for a, b in zip(prints, prints[1:])])
    # hairs that ran dry: thin gaps along the way, more of them toward the end
    gaps = []
    for h in range(4):
        side = (h - 1.5) / 2.1 + noise(h, 2, seed) * .15; begin = .52 + .3 * abs(noise(h, 5, seed)); run = []
        for i, ((x, y, w), l) in enumerate(zip(way, far)):
            q = l / far[-1]
            if q > begin and noise(l / 34, h * 3, seed + 4) > -.12:
                a = math.radians(NIB); m = side * size * w; thin = .95 * min(1, (q - begin) * 6) * (.55 + .45 * abs(noise(l / 9, h, seed + 7)))
                run.append((x + m * math.cos(a), y + m * math.sin(a), thin))
            else:
                if len(run) > 5: gaps.append(run)
                run = []
        if len(run) > 5: gaps.append(run)
    for run in gaps:
        up, down = [], []
        for i, (x, y, r) in enumerate(run):
            a, b = run[max(0, i - 1)], run[min(len(run) - 1, i + 1)]; d = math.dist(a[:2], b[:2]) or 1; nx, ny = -(b[1] - a[1]) / d, (b[0] - a[0]) / d; r *= math.sin(math.pi * (i + .2) / (len(run) - .6)) ** .6 if 0 < i < len(run) - 1 else .1
            up.append((x + nx * r, y + ny * r)); down.append((x - nx * r, y - ny * r))
        body = body.difference(Polygon(up + down[::-1]).buffer(0))
    return body


def rough(shape, seed):
    """paper has a grain: a small bite in every edge"""
    ring = lambda r: [(x + 1.0 * noise(x / 7, y / 7, seed) + .5 * noise(x / 2.6, y / 2.6, seed + 3), y + 1.0 * noise(x / 7, y / 7, seed + 5) + .5 * noise(x / 2.6, y / 2.6, seed + 8)) for x, y in r.segmentize(2.4).coords[:-1]]
    return unary_union([Polygon(ring(g.exterior), [ring(i) for i in g.interiors if Polygon(i).area > 5]).buffer(0) for g in getattr(shape, "geoms", [shape]) if g.area > 5])


ink = []
for n, (letter, x, y, k, size) in enumerate(WORD):
    for m, points in enumerate(letter):
        ink.append(stroke([(px * k + x, py * k + y, w) for px, py, w in points], size, n * 7 + m + 1))
shape = rough(unary_union(ink), 11)
shape = affinity.rotate(affinity.skew(shape, xs=-SLANT, origin=(0, 100)), RISE, origin=(0, 100)).simplify(.34)
x0, y0, x1, y1 = shape.bounds; TALL = 640; k = TALL / (y1 - y0)
d = ""
for g in sorted(getattr(shape, "geoms", [shape]), key=lambda g: g.bounds[0]):
    if g.area < 6: continue
    for r in (g.exterior, *g.interiors):
        p = [(round((x - x0) * k), round((y - y0) * k)) for x, y in r.coords[:-1]]; p = [q for i, q in enumerate(p) if q != p[i - 1]]
        if len(p) > 2: d += f"M{p[0][0]} {p[0][1]}l" + " ".join(f"{b[0] - a[0]} {b[1] - a[1]}" for a, b in zip(p, p[1:])).replace(" -", "-") + "z"
wide = round((x1 - x0) * k)
(HERE / "brand/sign.js").write_text(f"""/* the signature under the page: "Bloodhush", painted with a flat brush by tools/sign.py. our own drawing, no font is in it */
window.SIGN='<svg viewBox="0 0 {wide} {TALL}" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="{d}"/></svg>';
""")
print("sign", wide, TALL, "bytes", len(d))
