# edges.py FOLDER : left and right edge (points) of what stands on the grey window in every picture, and how far it moves
import sys, glob
from PIL import Image

r = []
for f in sorted(glob.glob(sys.argv[1] + "/*.png")):
    i = Image.open(f).convert("L")
    s = i.width / 600
    y = int(48 * s)
    row = [i.getpixel((x, y)) for x in range(i.width)]
    bg = row[2]
    xs = [x for x, v in enumerate(row) if abs(v - bg) > 60]
    if xs:
        r.append((f[-6:-4], xs[0] / s + 340, (xs[-1] + 1) / s + 340))
        print(*r[-1])
    else:
        print(f[-6:-4], "nothing")
c = [(a + b) / 2 for _, a, b in r]
print(
    "pictures with the pill",
    len(r),
    "left",
    min(a for _, a, _ in r),
    "to",
    max(a for _, a, _ in r),
    "right",
    min(b for *_, b in r),
    "to",
    max(b for *_, b in r),
    "middle moves by",
    round(max(c) - min(c), 2),
)
