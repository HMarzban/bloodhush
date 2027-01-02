#!/usr/bin/env python3
"""case_other_key.py LOG COUNT : another key in the middle of a held dictation. After 1 s the text must still come (the page gets the key too: that is the person's). Right Ctrl + C within 0.5 s copies, cancels without a word and leaves nothing in History."""

import sys
from lab import *

name, n = sys.argv[1], int(sys.argv[2])
serve()
edge_open()
good = 0
part = sys.argv[3] if len(sys.argv) > 3 else "both"
K = ["shift", "f7", "c", "left", "x"]
for i in range(n if part != "copy" else 0):
    k = K[i % 5]
    clear()
    h = ids()
    down()
    time.sleep(0.12)
    say("a")
    time.sleep(1.0)
    press(k)
    time.sleep(dur("a") - 0.5)
    up()
    time.sleep(2.0)
    hs = texts(h)
    ok = hs == [SAID["a"]] and SAID["a"] in value()
    good += ok
    log(name, f"after 1 s {k} {i + 1}", "OK" if ok else "WRONG", f"page {value()!r} history {hs}")
if part != "copy":
    log(name, f"another key after 1 s: {good} of {n} right")
good = 0
for i in range(n if part != "touch" else 0):
    w = f"copied {i} {int(time.time()) % 1000}"
    clear(w)
    h = ids()
    down()
    time.sleep([0.05, 0.12, 0.2, 0.3, 0.4][i % 5])
    press("c")
    time.sleep(0.1)
    up()
    time.sleep(0.3)
    if i == 0:
        pic("04-ctrl-c")
    time.sleep(1.2)
    typed = value()
    cp = any(e["ev"] == "copy" for e in LOG)
    press("delete")
    press("ctrl+v")
    time.sleep(0.4)
    c = value()
    hs = texts(h)
    ok = cp and not hs and typed == "" and c == w
    good += ok
    log(name, f"Right Ctrl + C {i + 1}", "OK" if ok else "WRONG", f"copy event {cp} pasted back {c!r} typed {typed!r} history {hs}")
if part != "touch":
    log(name, f"Right Ctrl + C within 0.5 s: {good} of {n} right")
