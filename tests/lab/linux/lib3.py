from lib2 import *
import atexit

atexit.register(lambda: subprocess.run("pkill -x pw-record", shell=True))
H = DATAD + "/history.ndjson"


def n():
    try:
        return sum(1 for _ in open(H))
    except FileNotFoundError:
        return 0


def last(k=1):
    return sorted([json.loads(l) for l in open(H).read().splitlines()], key=lambda j: j["createdAtMs"])[-k:] if k else []


def play(c):
    return f"!bash ~/mic.sh play ~/clips/{c}"


KEY = ["ctrl", "alt", "space"] if os.environ.get("XDG_SESSION_TYPE") == "wayland" else ["rctrl"]


def secs(c):
    b = open(os.path.expanduser("~/clips/" + c), "rb").read()
    i = b.index(b"fmt ") + 8
    rate = struct.unpack("<I", b[i + 8 : i + 12])[0]
    return (len(b) - b.index(b"data") - 8) / struct.unpack("<I", b[i + 8 : i + 12])[0]


def hold(c, after=2.0, pre=0.3, tail=0.35):
    kbd(*["+" + k for k in KEY], str(pre), play(c), str(round(secs(c) + tail, 2)), *["-" + k for k in KEY[::-1]], str(after))


def tap(c, after=2.0, pre=0.3, tail=0.5):
    kbd("+".join(KEY), str(pre), play(c), str(round(secs(c) + tail, 2)), "+".join(KEY), str(after))


def editor(extra=""):
    """a new empty file of my own, in a Text Editor that restores nothing: the drafts of others stay as they are"""
    sh("pkill -x gnome-text-edit; sleep .4; gsettings set org.gnome.TextEditor restore-session false")
    f = os.path.expanduser(f"~/fin/doc-{int(time.time())}.txt")
    open(f, "w").close()
    sh(f"bash ~/open.sh gte gnome-text-editor --standalone --new-window {f} " + extra)
    time.sleep(3)


def doc():
    """the text that stands in the Text Editor: marked and copied like a person does, the old clipboard is lost"""
    D = A.get_desktop(0)
    out = []

    def walk(o, d=0):
        for i in range(o.get_child_count()):
            c = o.get_child_at_index(i)
            if not c:
                continue
            if c.get_role_name() == "text" and c.get_state_set().contains(T.MULTI_LINE):
                out.append(A.Text.get_text(c, 0, -1))
            if d < 30:
                walk(c, d + 1)

    for i in range(D.get_child_count()):
        a = D.get_child_at_index(i)
        if a and "text-edit" in (a.get_name() or "").lower():
            walk(a)
    return out


def sink_default(name):
    return sh(
        f"wpctl set-default $(pw-dump | python3 -c \"import json,sys;[print(o['id']) for o in json.load(sys.stdin) if (o.get('info') or {{}}).get('props',{{}}).get('node.name')=='{name}']\")"
    )


def hudwin():
    return sh("xdotool search --onlyvisible --name '^Bloodhush HUD$' getwindowgeometry --shell 2>/dev/null | tr '\\n' ' '")


def pss():
    o = []
    for p in sh("pgrep -x bloodhush | head -1; pgrep -f '[W]ebKitWebProcess'").split():
        o.append(int(sh(f"sudo awk '/^Pss:/{{print $2}}' /proc/{p}/smaps_rollup")) // 1024)
    return o


def cpu(sec=10):
    def t():
        return {
            p: sum(map(int, open(f"/proc/{p}/stat").read().rsplit(")", 1)[1].split()[11:13]))
            for p in sh("pgrep -x bloodhush; pgrep -f '[W]ebKitWebProcess'; pgrep -x gnome-shell").split()
        }

    a = t()
    time.sleep(sec)
    b = t()
    return {sh(f"cat /proc/{p}/comm"): round((b[p] - a[p]) / sec, 2) for p in b if p in a}


# ---- a keyboard that stays plugged in, with the time of every press
KC = dict(
    ctrl=29,
    alt=56,
    space=57,
    esc=1,
    enter=28,
    tab=15,
    shift=42,
    rctrl=97,
    ralt=100,
    super=125,
    f4=62,
    f8=66,
    f9=67,
    f10=68,
    f11=87,
    up=103,
    down=108,
    left=105,
    right=106,
    home=102,
    end=107,
    bsp=14,
    delete=111,
    **{c: k for c, k in zip("qwertyuiop", range(16, 26))},
    **{c: k for c, k in zip("asdfghjkl", range(30, 39))},
    **{c: k for c, k in zip("zxcvbnm", range(44, 51))},
)
_k = None


def kb():
    global _k
    if _k is None:
        _k = os.open("/dev/uinput", os.O_WRONLY)
        fcntl.ioctl(_k, 0x40045564, 1)
        for k in range(1, 200):
            fcntl.ioctl(_k, 0x40045565, k)
        os.write(_k, struct.pack("80sHHHHi64i64i64i64i", b"qa-kbd2", 3, 1, 1, 1, 0, *([0] * 256)))
        fcntl.ioctl(_k, 0x5501)
        time.sleep(0.8)
    return _k


def kev(n, v):
    os.write(kb(), struct.pack("llHHi", 0, 0, 1, KC[n], v) + struct.pack("llHHi", 0, 0, 0, 0, 0))
    time.sleep(0.004)


def down(*k):
    for x in k:
        kev(x, 1)
    return time.time()


def up(*k):
    for x in k[::-1]:
        kev(x, 0)
    return time.time()


def key(c, t=0.03):
    k = c.split("+")
    a = down(*k)
    time.sleep(t)
    up(*k)
    return a


def say_clip(c):
    return subprocess.Popen(["pw-play", "--target", "qa_sink", os.path.expanduser("~/clips/" + c)])


def dictate(c, mode="hold", pre=0.25, tail=0.35, after=1.5):
    """one dictation by the real key; (time of start, time of end)"""
    a = down(*KEY) if mode == "hold" else key("+".join(KEY))
    time.sleep(pre)
    p = say_clip(c)
    time.sleep(secs(c) + tail)
    b = up(*KEY) if mode == "hold" else key("+".join(KEY))
    p.wait()
    time.sleep(after)
    return a, b


class Rec:
    """records what the speaker gets: the monitor of QA-Out"""

    def __init__(s, f):
        s.f = os.path.expanduser("~/fin/" + f)
        s.p = subprocess.Popen(
            [
                "pw-record",
                "--target",
                "qa_out",
                "-P",
                "{ stream.capture.sink=true }",
                "--rate",
                "48000",
                "--channels",
                "1",
                "--format",
                "s16",
                s.f,
            ]
        )
        time.sleep(0.7)

    def stop(s):
        s.p.send_signal(2)
        s.p.wait()


def cues(f, t_end, thr=90, gap=0.12):
    """(start, length, peak) of every sound in the recording that ended at t_end"""
    import array

    b = open(os.path.expanduser("~/fin/" + f), "rb").read()
    a = array.array("h")
    d = b[44:]
    a.frombytes(d[: len(d) // 2 * 2])
    t0 = t_end - len(a) / 48000
    o = []
    W = 480
    for i in range(0, len(a) - W, W):
        m = max(map(abs, a[i : i + W]))
        if m > thr:
            t = t0 + i / 48000
            if o and t - o[-1][1] < gap:
                o[-1][1] = t + 0.01
                o[-1][2] = max(o[-1][2], m)
            else:
                o.append([t, t + 0.01, m])
    return [(x[0], round(x[1] - x[0], 2), x[2]) for x in o]


def saved():
    key("ctrl+s")
    time.sleep(0.5)
    return sh("cat $(ls -t ~/fin/doc-*.txt | head -1)")


def record(action, keys, t=0.15):
    """chooses the row of an action in Settings > Shortcuts, and records keys for it by pressing them"""
    press(action + "*", wait=0.5)
    press("Click here*" if find("Click here*") else "Click to record*", wait=0.7)
    key(keys, t)
    time.sleep(0.9)
    return keyof(action)


IDS = {
    "Show Window": "studio.toggle",
    "Cancel": "dictate.cancel",
    "Commit & Return": "dictate.send",
    "Switch Profile": "profile.switcher",
    "Dictate": "dictate.primary",
    "Hands-Free": "dictate.toggle",
}


def keyof(a):
    return [(s["keys"], s["displayLabel"], s["mode"]) for s in settings()["shortcuts"] if s["actionId"] == IDS[a]]


class States:
    """what the app tells the desktop while this runs: icon and tooltip with the time, to see why a dictation gave nothing"""

    def __init__(s):
        s.f = os.path.expanduser("~/fin/states.txt")
        item = sh(
            "gdbus call --session -d org.freedesktop.DBus -o / -m org.freedesktop.DBus.ListNames | tr -d \"'(),[]\" | tr ' ' '\\n' | grep StatusNotifierItem- | head -1"
        )
        code = "import sys,time\nfor l in sys.stdin:\n  if 'PropertiesChanged' in l or 'NewToolTip' in l: print(round(time.time(),3),l.strip()[:230],flush=True)"
        s.item = item
        s.p = subprocess.Popen(f'exec gdbus monitor --session -d {item} | python3 -u -c "{code}" > {s.f}', shell=True)
        atexit.register(lambda: subprocess.run("pkill -x gdbus", shell=True))
        time.sleep(0.5)

    def since(s, t):
        return [
            f"{float(l.split()[0]) - t:.2f} {'/'.join(re.findall(r'bloodhush-([a-z]+)-symbolic', l)) or 'tip'}"
            for l in open(s.f)
            if float(l.split()[0]) >= t
        ]

    def tip(s):
        return sh(
            f"gdbus call --session -d {s.item} -o /StatusNotifierItem -m org.freedesktop.DBus.Properties.Get org.kde.StatusNotifierItem ToolTip"
        )


def bh(page=None, tab=None):
    """the app's window to the front, on a page"""
    sh("pkill -x gnome-text-edit; bash ~/open.sh bh /usr/bin/bloodhush")
    time.sleep(0.8)
    sh("xdotool windowactivate --sync $(xdotool search --onlyvisible --name '^Bloodhush$' | head -1)")
    time.sleep(0.3)
    recal()
    if page:
        nav(page, 0.6)
    if tab:
        press(tab, wait=0.5)


def x11_only():
    if os.environ.get("XDG_SESSION_TYPE") == "wayland":
        sys.exit("only for X11: a Wayland desktop tells the app about its own key and no other")


def noff():
    sh("pkill -f '[f]irefox'")
    time.sleep(0.5)


_hud = hud


def hud():
    """the controls of the floating display; the tree can change while it is read, then it is read again"""
    for _ in range(6):
        try:
            return list(_hud())
        except Exception:
            time.sleep(0.05)
    return []
