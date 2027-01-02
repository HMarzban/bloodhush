#!/usr/bin/env python3
"""case_new_line.py LOG COUNT : 'New line' alone, in Notepad after the word start. Right: one line break and nothing in History."""

import sys
from lab import *

name, n = sys.argv[1], int(sys.argv[2])
np_new()
good = 0
C = ["Daniel-new_line", "Samantha-new_line", "Karen-new_line", "np"]
for i in range(n):
    c = C[i % 4]
    np_clear()
    type_("start")
    h = ids()
    down()
    time.sleep(0.12)
    say(c)
    time.sleep(dur(c) + 0.35)
    up()
    time.sleep(1.6)
    t = np_read()
    hs = [(x.get("rawText"), x.get("cleanedText")) for x in history(h)]
    ok = t == ("start\n\n" if c == "np" else "start\n") and not hs
    good += ok
    log(name, c, i + 1, "OK" if ok else "WRONG", repr(t), f"history {hs}")
log(name, f"New line alone: {good} of {n} right")
