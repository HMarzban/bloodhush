# case_keys.py: keys Enter and Escape in another app, before, during and after dictations. The page writes down each key it gets
# case_keys.py cancel|send|quit|early [N] : early is for X11, the keys of the first half second, while the microphone may still open
from lib3 import *

x11_only()
kb()
part = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 3
open(os.path.expanduser("~/fin/k.html"), "w").write(
    "<title>none</title><textarea id=f autofocus cols=60 rows=5></textarea><script>var c=[];document.addEventListener('keydown',e=>{if(!['Control','v'].includes(e.key)){c.push((e.ctrlKey?'C-':'')+e.key);document.title='k '+c.join(' ')}},true)</script>"
)
noff()
sh("bash ~/open.sh ff firefox --new-window file:///home/admin/fin/k.html")
for _ in range(100):  # the first start of Firefox takes its time
    W = sh("xdotool search --onlyvisible --name '^none ' 2>/dev/null").split()[:1]
    if W:
        break
    time.sleep(0.2)
else:
    sys.exit("BAD the page did not open")
W = W[0]
sh(f"xdotool windowactivate --sync {W}")
time.sleep(1)
S = States()
seen = []


def got():
    global seen
    time.sleep(0.25)
    t = sh(f"xdotool getwindowname {W}").split(" — ")[0].split()[1:]
    d = t[len(seen) :]
    seen = t
    if len(t) > 25:  # Firefox cuts a long title, and the keys are in there
        key("ctrl+r")
        time.sleep(1.5)
        seen = []
    return d


def live():
    return "live" in sh(
        f"gdbus call --session -d {S.item} -o /StatusNotifierItem -m org.freedesktop.DBus.Properties.Get org.kde.StatusNotifierItem IconName"
    )


def normal(tag):
    key("enter")
    key("esc")
    key("enter")
    g = got()
    ok = g == ["Enter", "Escape", "Enter"]
    say("ok " if ok else "BAD", tag, g)
    return ok


R = []
if part == "cancel":
    R.append(normal("nobody dictates"))
    for mode in ("tap", "hold"):
        for i in range(N):
            h = n()
            down(*KEY) if mode == "hold" else key("+".join(KEY))
            time.sleep(0.25)
            p = say_clip("p1.wav")
            time.sleep(1.0)
            a = live()
            key("esc")
            time.sleep(0.3)
            b = live()
            if mode == "hold":
                up(*KEY)
            time.sleep(1.2)
            g = got()
            ok = a and not b and g == [] and n() == h
            R.append(ok)
            say("ok " if ok else "BAD", mode, "listening", a, "after Escape", b, "page got", g, "new texts", n() - h)
            R.append(normal("  after the cancelled one"))
if part == "send":
    for i in range(N):
        h = n()
        key("+".join(KEY))
        time.sleep(0.2)
        p = say_clip("p2.wav")
        time.sleep(1.5)
        key("+".join(KEY))
        time.sleep(1.2)
        g = got()
        ok = g == [] and n() == h + 1
        R.append(ok)
        say("ok " if ok else "BAD", "finished dictation", g)
        R.append(normal("  after it"))
if part == "early":
    KC["8"] = 9
    for i in range(N):
        for what, ms, right in (
            [("tap, Escape", ms, []) for ms in (50, 70, 100, 150, 250, 400)]
            + [("held, Enter", ms, ["C-Enter"]) for ms in (60, 150, 300, 420)]
            + [("held, Escape", ms, ["C-Escape"]) for ms in (150, 300)]
            + [("a sign, then Enter", ms, ["C-8", "Enter"]) for ms in (10, 40, 100)]
        ):
            h = n()
            t = down(*KEY)
            if what == "tap, Escape":
                time.sleep(0.03)
                up(*KEY)
                time.sleep(max(0, t + ms / 1000 - time.time()))
                key("esc")
            elif what.startswith("held"):
                time.sleep(max(0, t + ms / 1000 - time.time()))
                key("esc" if "Escape" in what else "enter")
                up(*KEY)
            else:
                time.sleep(0.02)
                key("8")
                up(*KEY)
                time.sleep(ms / 1000)
                key("enter")
            time.sleep(0.9)
            a = live()
            g = got()
            began = any("live" in l for l in S.since(t))
            ok = began and g == right and not a and n() == h
            R.append(ok)
            say("ok " if ok else "BAD", what, ms, "ms: began", began, "page got", g, "still listening", a, "new texts", n() - h)
            if a:
                key("esc")
                time.sleep(0.5)
                got()
    R.append(normal("  after them"))
if part == "quit":
    for how in ("quit while nobody speaks", "quit during a dictation", "kill during a dictation", "kill during, key held"):
        h = n()
        pid = sh("pgrep -x bloodhush")
        if "during" in how:
            (down(*KEY) if "held" in how else key("+".join(KEY)))
            time.sleep(0.2)
            p = say_clip("p2.wav")
            time.sleep(0.9)
            a = live()
        else:
            a = None
        sh("kill -9 " + pid) if "kill" in how else sh("bloodhush --quit")
        if "held" in how:
            time.sleep(0.2)
            up(*KEY)
        time.sleep(1)
        ok = normal(how + f" (was listening: {a}, runs now: {run()}, texts {n() - h})") and not run() and a is not False
        R.append(ok)
        sh("bash ~/open.sh bh /usr/bin/bloodhush")
        time.sleep(2.2)
        S.p.kill()
        S = States()
        sh(f"xdotool windowactivate --sync {W}")
        time.sleep(0.4)
        got()
        R.append(normal("  started again"))
say(f"RESULT esc {part}: {sum(R)} of {len(R)}")
