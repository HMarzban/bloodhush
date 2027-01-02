#!/usr/bin/env python3
"""case_long_press.py LOG : Alt+Shift+D (Hands-Free) held for 1.6 s, twice. Right: one start, one stop, and the page gets no D."""

import sys
from lab import *

name = sys.argv[1]
serve()
edge_open()
good = 0
for i in range(3):
    clear()
    k = ids()
    down("alt")
    down("shift")
    down("d")
    time.sleep(1.6)
    pic(f"work-l{i}")
    up("d")
    up("shift")
    up("alt")
    say("red")
    time.sleep(1.9)
    down("alt")
    down("shift")
    press("d")
    up("shift")
    up("alt")
    time.sleep(1.8)
    d = sum(1 for e in LOG if e["ev"] == "down" and e.get("code") == "KeyD")
    hs = texts(k)
    ok = d == 0 and hs == [SAID["red"]]
    good += ok
    log(name, "Alt+Shift+D held 1.6 s", i + 1, "OK" if ok else "WRONG", "D in the page:", d, "History", hs, "page", repr(value()))
    press("esc")
    time.sleep(0.3)
log(name, f"{good} of 3 right")
