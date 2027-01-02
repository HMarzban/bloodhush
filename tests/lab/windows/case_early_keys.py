#!/usr/bin/env python3
"""case_early_keys.py LOG COUNT : the keys of the first half second, while the microphone may still open. Escape after a tap is ours: the page gets none. Ctrl+Enter with the key held, and Enter after Ctrl+8, are the page's. Nothing gets into History."""

import sys
from lab import *

name, n = sys.argv[1], int(sys.argv[2])
serve()
edge_open()
good = total = 0
k0 = ids()
for i in range(n):
    for what, ms, right in (
        [("tap, Escape", ms, []) for ms in (70, 100, 150, 250, 400)]
        + [("held, Enter", ms, ["Enter"]) for ms in (60, 150, 300)]
        + [("a sign, then Enter", ms, ["8", "Enter"]) for ms in (0, 40, 100)]
    ):
        clear()
        t = time.time()
        if what == "tap, Escape":
            tap()
            time.sleep(max(0, t + ms / 1000 - time.time()))
            press("esc")
        elif what == "held, Enter":
            down()
            time.sleep(ms / 1000)
            press("ret")
            up()
        else:
            down()
            press("8", 0.02)
            up()
            time.sleep(ms / 1000)
            press("ret")
        took = time.time() - t
        time.sleep(0.9)
        # Unidentified: the app's own empty key (0xE8) after one that it kept
        got = [k for e, k in keys_seen() if e == "down" and k not in ("Control", "Unidentified")]
        new = texts(k0)
        ok = got == right and not new
        good += ok
        total += 1
        log(name, "ok " if ok else "BAD", f"{what} {ms} ms: page got {got}, new texts {new}, all keys in {took:.2f} s")
        if "tap" not in what or not ok:  # whatever is left of it ends here
            press("esc")
            time.sleep(0.3)
log(name, f"RESULT early_keys: {good} of {total}")
