# case_row.py N: N dictations in a row into the Text Editor, tap and hold in turns. Each text must stand once, in order, in the document and in History
from lib3 import *

WANT = {"p2.wav": "Insert signature.", "p3.wav": "Home address.", "p1.wav": "SNIPPET-OK"}
N = int(sys.argv[1])
kb()
editor()
h = n()
exp = []
for i in range(N):
    c = list(WANT)[i % 3]
    dictate(c, mode=("hold", "tap")[i % 2], tail=0.45, after=2.05)
    exp.append(WANT[c])
got = saved().strip()
H = [x["cleanedText"] for x in last(n() - h)]
if H != exp or got != " ".join(exp):
    say("History", H, "| document", repr(got))
say(f"RESULT row {os.environ['XDG_SESSION_TYPE']}: History", "ok" if H == exp else "BAD", len(H), "of", N, "| document", "ok" if got == " ".join(exp) else "BAD")
