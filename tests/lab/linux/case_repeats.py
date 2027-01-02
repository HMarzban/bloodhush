# case_repeats.py: keys held 1.5 s with real key repeats. Enter ends a dictation (tap, hold), the Hands-Free chord starts and ends one. The page must get no repeat, the action happens once
from lib3 import *

x11_only()
kb()
noff()
N = 3
h = os.path.expanduser("~/fin/")
S = States()
R = []
js = "<script>var c=[];function w(v){c.push(v);document.title=c.length+': '+c.slice(-5).join(' ; ')}document.addEventListener('keydown',e=>{if(e.key=='F8'){c=[];document.title='none';return}if(!['Control','v','V','Shift','Meta','Super','OS'].includes(e.key))w('<'+(e.ctrlKey?'C-':'')+e.key+(e.repeat?' repeat':'')+'>')},true);function s(v){w('SENT['+v+']')}</script>"
open(h + "a.html", "w").write(
    "<title>none</title>" + js + "<form onsubmit=\"s(f.value);f.value='';return false\"><input id=f autofocus size=60></form>"
)
sh("bash ~/open.sh ff firefox --new-window file:///home/admin/fin/a.html")
time.sleep(4.5)
W = sh("xdotool getactivewindow")


def got():
    t = sh(f"xdotool getwindowname {W}").split(" — ")[0]
    return t


def clear():
    key("f8")
    time.sleep(0.2)


fcntl.ioctl(kb(), 0x40045564, 20) if 0 else None
say("repeat of the X server:", sh('xset q | grep -i "repeat delay"'))
clear()
key("a", 1.5)
time.sleep(0.3)
say('control, an "a" held 1.5 s by this keyboard gives the page:', got())
key("ctrl+a")
key("bsp")
clear()
for mode in ("tap", "hold"):
    for i in range(N):
        clear()
        k = n()
        down(*KEY) if mode == "hold" else key("+".join(KEY))
        time.sleep(0.25)
        p = say_clip("p2.wav")
        time.sleep(secs("p2.wav") + 0.3)
        t = time.time()
        key("enter", 1.5)
        if mode == "hold":
            up(*KEY)
        time.sleep(1.2)
        g = got()
        ok = g == "2: <Enter> ; SENT[Insert signature.]" and n() - k == 1
        R.append(ok)
        say("ok " if ok else "BAD", mode, "Enter held 1.5 s |", g, "| new", n() - k, [s for s in S.since(t) if "tip" not in s])
for i in range(N):
    clear()
    k = n()
    t = time.time()
    key("super+shift+d", 1.5)
    a = S.since(t)
    p = say_clip("p2.wav")
    time.sleep(1.5)
    b = S.since(t)
    t2 = time.time()
    key("super+shift+d", 1.5)
    time.sleep(1)
    c = S.since(t2)
    g = got()
    a, b, c = [[x for x in l if "tip" not in x] for l in (a, b, c)]
    ok = (
        [x.split()[1] for x in b] == ["live"]
        and [x.split()[1] for x in c][-1:] == ["idle"]
        and not any("live" in x for x in c)
        and n() - k == 1
        and g in ("none",)
    )
    R.append(ok)
    say("ok " if ok else "BAD", "Hands-Free held 1.5 s | first:", b, "second:", c, "| page", g, "| new", n() - k)
    key("ctrl+a")
    key("bsp")
say(f"RESULT repeats: {sum(R)} of {len(R)}")
