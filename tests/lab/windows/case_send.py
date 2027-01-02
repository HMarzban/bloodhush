#!/usr/bin/env python3
"""case_send.py LOG edge KEY hold|tap COUNT : Commit & Return with KEY while speaking. Right: the page sends exactly the text of History, once, and gets no Enter before it, and never KEY itself."""

import sys
from lab import *

name, _, K, mode, n = sys.argv[1:6]
n = int(n)
serve()
edge_open()
good = 0
W = ["red", "blue", "green", "gold", "table", "river"]
for i in range(n):
    c = W[i % 6]
    clear()
    h = ids()
    down() if mode == "hold" else tap()
    time.sleep(0.12)
    say(c)
    time.sleep(dur(c) + 0.35)
    press(K)
    time.sleep(0.5)
    if mode == "hold":
        up()
    time.sleep(2.2)
    hs = texts(h)
    s = sends()
    ent = [e for e in LOG if e["ev"] == "down" and e["key"] == "Enter"]
    other = [k for k in keys_seen() if K != "ret" and k[1].lower() == K]
    ok = len(hs) == 1 and s == hs and len(ent) == 1 and not other and value() == ""
    good += ok
    log(
        name,
        f"{K} {mode} {i + 1} {c}",
        "OK" if ok else "WRONG",
        f"sent {s} history {hs}",
        "" if ok else f"keys {keys_seen()} value {value()!r}",
    )
log(name, f"{K} {mode}: {good} of {n} right")
