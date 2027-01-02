# case_pairs.py GAP N [hold|tap]: N pairs of dictations GAP seconds apart, each pair on a line of its own in the Text Editor
from lib3 import *
import array

REC = "rec" in sys.argv


def peaks(f):
    b = open(f, "rb").read()
    a = array.array("h")
    d = b[44:]
    a.frombytes(d[: len(d) // 2 * 2])
    W = 4800
    return " ".join(f"{max(map(abs, a[i : i + W])) // 328}" for i in range(0, len(a) - W, W))


G = float(sys.argv[1])
N = int(sys.argv[2])
mode = sys.argv[3] if len(sys.argv) > 3 else "hold"
kb()
editor()
S = States()
RR = []


def one(c):
    if mode == "hold":
        a = down(*KEY)
    else:
        a = key("+".join(KEY))
    r = (
        subprocess.Popen(
            [
                "pw-record",
                "--target",
                "qa_mic",
                "--rate",
                "48000",
                "--channels",
                "1",
                "--format",
                "s16",
                os.path.expanduser("~/fin/r%d.wav" % len(RR)),
            ]
        )
        if REC
        else None
    )
    RR.append(r)
    time.sleep(0.2)
    p = say_clip(c)
    time.sleep(secs(c) + 0.3)
    b = up(*KEY) if mode == "hold" else key("+".join(KEY))
    if REC:
        time.sleep(0.1)
        r.send_signal(2)
    return b, p


words = lambda t: re.sub(r"[^a-z ]", "", t.lower()).split()
ok = 0
for i in range(N):
    h0 = n()
    c = [("p1.wav", "p2.wav"), ("p3.wav", "p4.wav"), ("p2.wav", "p3.wav")][i % 3]
    was = saved()
    t0 = time.time()
    b, p = one(c[0])
    time.sleep(max(0, b + G - time.time()))
    g = time.time() - b
    one(c[1])
    time.sleep(1.7)
    new = n() - h0
    H = (
        [x["cleanText"] if "cleanText" in x else x.get("text") or x.get("cleanedText") or x.get("rawText") for x in last(new)]
        if new
        else []
    )
    now = saved()[len(was) :] if saved().startswith(was) else "CHANGED " + saved()
    good = new == 2 and words(now) == words(" ".join(H))
    ok += good
    say(
        "ok " if good else "BAD",
        round(g, 2),
        "history",
        new,
        H,
        "document",
        repr(now),
        [x.get("injected") for x in last(new)] if not good else "",
    )
    if REC:
        say("   mic", *["| " + peaks(os.path.expanduser("~/fin/r%d.wav" % k)) for k in (len(RR) - 2, len(RR) - 1)])
    if not good:
        say(sh("pw-top -b -n 2 | tail -9"))
        print("HOSTLOAD", flush=True)
    if not good:
        say("   states", S.since(t0), S.tip(), sh("pgrep -a pw-play; pgrep -x bloodhush"))
        shot(f"10-bad-{int(time.time())}")

    key("enter")
    time.sleep(0.2)
say(f"RESULT pairs {os.environ['XDG_SESSION_TYPE']} {mode} gap {G}: {ok} of {N}")
