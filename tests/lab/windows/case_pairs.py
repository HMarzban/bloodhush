#!/usr/bin/env python3
"""case_pairs.py LOG edge|np COUNT [KEY+KEY] : pairs of dictations 0.3, 0.5 and 0.8 s apart. Right: both texts are in History and the document has exactly them, in order."""

import sys
from lab import *

name, app, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
ks = (sys.argv[4] if len(sys.argv) > 4 else "ctrl_r").split("+")
W = ["a", "c", "red", "blue", "green", "gold", "table", "river"]
G = [0.3, 0.5, 0.8]
good = 0


def dn():
    for k in ks:
        down(k)
        time.sleep(0.02)


def rel():
    for k in reversed(ks):
        up(k)
        time.sleep(0.02)


if app == "edge":
    serve()
    edge_open()
else:
    np_new()
k0 = ids()
off = int(time.time()) % 8
want = []
for i in range(n):
    x, y, g = W[(2 * i + 2 * off) % 8] if i % 3 else "a", W[(2 * i + 1 + 2 * off) % 8] if i % 3 else "c", G[i % 3]
    clear() if app == "edge" else np_clear()
    dn()
    time.sleep(0.12)
    say(x)
    time.sleep(dur(x) + 0.35)
    rel()
    t = time.time()
    time.sleep(g)
    dn()
    real = time.time() - t
    time.sleep(0.3)
    say(y)
    time.sleep(dur(y) + 0.35)
    rel()
    time.sleep(1.9)
    got = value() if app == "edge" else np_read()
    hs = [SAID[x], SAID[y]]
    want += hs
    ok = got == " ".join(hs)
    good += ok
    log(name, f"{app} {i + 1} {x}+{y} gap {g} (real {real:.2f})", "OK" if ok else "WRONG", repr(got), "" if ok else f"said {hs}")
log(name, f"{app} {'+'.join(ks)}: {good} of {n} right")
hs = texts(k0)
log(name, "History has all of them in order" if hs == want else f"History differs: {hs}")
