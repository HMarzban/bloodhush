#!/usr/bin/env python3
"""case_escape.py LOG COUNT : Escape in Edge. Held and tapped: no new text, the page gets no Escape. Afterwards, with nobody dictating, Escape and Enter reach the page."""

import sys
from lab import *

name, n = sys.argv[1], int(sys.argv[2])
serve()
edge_open()
good = 0
k0 = ids()
for i in range(n):
    mode = "hold" if i % 2 else "tap"
    clear()
    down() if mode == "hold" else tap()
    time.sleep(0.12)
    say("red")
    time.sleep(1.2)
    press("esc")
    time.sleep(0.5)
    if mode == "hold":
        up()
    time.sleep(1.0)
    during = [k for k in keys_seen() if k[1] in ("Escape", "Enter")]
    txt = value()
    LOG.clear()
    press("esc")
    time.sleep(0.15)
    press("ret")
    time.sleep(0.4)
    after = [k for k in keys_seen()]
    ok = (
        not during and not txt and after == [("down", "Escape"), ("up", "Escape"), ("down", "Enter"), ("up", "Enter")] and len(sends()) == 1
    )
    good += ok
    log(name, f"{mode} {i + 1}", "OK" if ok else "WRONG", f"during {during} text {txt!r} after {after}")
new = texts(k0)
log(name, f"Escape: {good} of {n} right; new texts in History: {new}")
