# case_new_line.py N: "new line" alone, between two texts
from lib3 import *

kb()
editor()
N = int(sys.argv[1])
R = []
f = sh("ls -t ~/fin/doc-*.txt | head -1")
raw = lambda: (key("ctrl+s"), time.sleep(0.5), open(f).read())[2]
dictate("p2.wav", after=1.2)
H = lambda: open(H_).read().count("\n")
H_ = DATAD + "/history.ndjson"
for i in range(N):
    c = ("nl-Samantha.wav", "nl-Karen.wav", "nl-Daniel.wav")[i % 3]
    a = raw()
    h = n()
    dictate(c, mode=("hold", "tap")[i // 3 % 2], after=1.3)
    b = raw()
    k = n() - h
    d = b[len(a.rstrip("\n")) :] if b.startswith(a.rstrip("\n")) else b
    ok = k == 0 and b.rstrip("\n") == a.rstrip("\n") and len(b) == len(a) + 1
    R.append(ok)
    say(
        "ok " if ok else "BAD",
        c,
        "new in History",
        k,
        [x["cleanedText"] for x in last(k)],
        "added to the document",
        repr(b[len(a) :] if b.startswith(a) else b),
    )
dictate("p3.wav", after=1.3)
say("whole document", repr(raw()))
say(f"RESULT new line {os.environ['XDG_SESSION_TYPE']}: {sum(R)} of {N}")
