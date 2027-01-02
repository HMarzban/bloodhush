# case_send.py set KEY | web KEY hold|tap N | apps KEY hold|tap N: Commit & Return. The page writes down every keydown and every sending, with its text
from lib3 import *

x11_only()
what = sys.argv[1]
K = sys.argv[2]
kb()


def speak(c, mode, after=1.5):
    a = n()
    if mode == "hold":
        down(*KEY)
    else:
        key("+".join(KEY))
    time.sleep(0.25)
    p = say_clip(c)
    time.sleep(max(0.8, secs(c) + 0.3))
    key(K)
    time.sleep(0.12)
    if mode == "hold":
        up(*KEY)
    time.sleep(after)
    p.wait()
    return n() - a


if what == "set":
    noff()
    bh("Settings", "Shortcuts")
    say("now", keyof("Commit & Return"))
    say(K, "for Commit & Return:", record("Commit & Return", K))
    shot("20-send-" + K)
if what == "web":
    mode, N = sys.argv[3], int(sys.argv[4])
    h = os.path.expanduser("~/fin/")
    ok = 0
    tot = 0
    js = "<script>var c=[];function w(v){c.push(v);document.title=c.join(' ; ')}document.addEventListener('keydown',e=>{if(!['Control','v'].includes(e.key))w('<'+(e.ctrlKey?'C-':'')+e.key+' '+(e.isTrusted)+'>')},true);function s(v){w('SENT['+v+']')}</script>"
    open(h + "a.html", "w").write(
        "<title>none</title>" + js + "<form onsubmit=\"s(f.value);f.value='';return false\"><input id=f autofocus size=60></form>"
    )
    open(h + "b.html", "w").write(
        "<title>none</title>"
        + js
        + "<textarea id=f autofocus cols=60 rows=5 onkeydown=\"if(event.key=='Enter'){s(f.value);f.value='';return false}\"></textarea>"
    )
    first = True
    for f, name in (("a", "one-line field"), ("b", "text area")):
        sh(f"bash ~/open.sh ff firefox --new-window file:///home/admin/fin/{f}.html")
        time.sleep(5 if first else 2.5)
        first = False
        W = sh("xdotool getactivewindow")
        ok = 0
        seen = ""
        for i in range(N):
            c = ("p1.wav", "p2.wav", "p3.wav")[i % 3]
            k = speak(c, mode)
            t = sh(f"xdotool getwindowname {W}").split(" — ")[0]
            d = t[len(seen) :].strip(" ;") if t.startswith(seen) else t
            seen = t
            text = last(1)[0]["cleanedText"]
            good = k == 1 and re.fullmatch(r"(none)?<Enter true> ; SENT\[" + re.escape(text) + r" ?\]", d) is not None
            ok += good
            say("ok " if good else "BAD", c, "new", k, d, last(1)[0]["injected"])
        say(f"RESULT send {K} {mode} {name}: {ok} of {N}")
if what == "apps":
    mode, N = sys.argv[3], int(sys.argv[4])
    noff()
    f = os.path.expanduser("~/fin/term.txt")
    open(f, "w").close()
    ok = 0
    sh(
        f'bash ~/open.sh term gnome-terminal --wait --geometry 90x12 -- bash -c "while IFS= read -r l; do echo [$l] >> {f}; echo \\"got \\$l\\"; printf \'%s\\n\' \\"\\$l\\" >> {f}; done"'
    )
    time.sleep(2.5)
    for i in range(N):
        c = ("p2.wav", "p3.wav")[i % 2]
        open(f, "w").close()
        k = speak(c, mode)
        got = open(f).read()
        text = last(1)[0]["cleanedText"]
        good = k == 1 and got.replace("[]\n", "") == text + "\n"
        ok += good
        say("ok " if good else "BAD", c, "new", k, repr(got), last(1)[0]["injected"])
    say(f"RESULT send {K} {mode} terminal: {ok} of {N}")
    key("ctrl+c")
    sh("pkill -x gnome-terminal-")
