import gi, sys, os, json, time, struct, fcntl, subprocess, re

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

A = Atspi
T = A.StateType
W, H = int(os.environ.get("SW", 1680)), int(os.environ.get("SH", 1050))
DATA = os.path.expanduser("~/.local/share/app.bloodhush.desktop/")
# absolute pointer
fd = os.open("/dev/uinput", os.O_WRONLY)
for c, v in (
    (0x40045564, 1),
    (0x40045564, 3),
    (0x40045564, 2),
    (0x40045565, 272),
    (0x40045565, 273),
    (0x40045567, 0),
    (0x40045567, 1),
    (0x40045566, 8),
):
    fcntl.ioctl(fd, c, v)
mx = [0] * 64
mx[0] = 32767
mx[1] = 32767
os.write(fd, struct.pack("80sHHHHi64i64i64i64i", b"qa-tab", 3, 2, 2, 1, 0, *mx, *([0] * 192)))
fcntl.ioctl(fd, 0x5501)
time.sleep(0.8)


def ev(*l):
    for t, c, v in l:
        os.write(fd, struct.pack("llHHi", 0, 0, t, c, v))
    os.write(fd, struct.pack("llHHi", 0, 0, 0, 0, 0))


def move(x, y):
    ev((3, 0, int(x * 32767 / W)), (3, 1, int(y * 32767 / H)))
    time.sleep(0.05)


def btn(v):
    ev((1, 272, v))
    time.sleep(0.04)


def click(x, y, n=1):
    move(x - 3, y)
    move(x, y)
    for _ in range(n):
        btn(1)
        btn(0)
    time.sleep(0.25)


def drag(x, y, x2, y2):
    move(x, y)
    btn(1)
    for i in range(1, 9):
        move(x + (x2 - x) * i / 8, y + (y2 - y) * i / 8)
    btn(0)
    time.sleep(0.3)


def wheel(n, x=None, y=None):
    if x:
        move(x, y)
    for _ in range(abs(n)):
        ev((2, 8, -1 if n > 0 else 1))
        time.sleep(0.06)
    time.sleep(0.35)


def kbd(*a):
    subprocess.run(["sudo", "python3", os.path.expanduser("~/qa/kbd.py"), *a])


def app():
    D = A.get_desktop(0)
    for i in range(D.get_child_count()):
        a = D.get_child_at_index(i)
        if a and "bloodhush" in (a.get_name() or "").lower():
            return a


def frame(title="Bloodhush"):
    a = app()
    return a and [a.get_child_at_index(i) for i in range(a.get_child_count())]


class C:
    def __init__(s, o, r, n, x, y, w, h, st):
        s.o, s.r, s.n, s.x, s.y, s.w, s.h, s.st = o, r, n, x, y, w, h, st

    def __repr__(s):
        return f"{s.r}|{s.n[:70]}|{s.st}|{s.x},{s.y} {s.w}x{s.h}"


def origin():
    o = subprocess.run(
        "xdotool search --onlyvisible --name '^Bloodhush$' getwindowgeometry --shell", shell=True, capture_output=True, text=True
    ).stdout
    m = dict(re.findall(r"(X|Y|WIDTH|HEIGHT)=(-?\d+)", o))
    return m


def controls(everything=False):
    out = []

    def walk(o):
        try:
            n = o.get_child_count()
        except Exception:
            return
        for i in range(n):
            try:
                c = o.get_child_at_index(i)
                if not c:
                    continue
                r = c.get_role_name()
                nm = c.get_name() or ""
                s = c.get_state_set()
                e = c.get_extents(A.CoordType.WINDOW)
                if r not in ("scroll pane", "list item", "document web") or everything:
                    st = "".join(
                        k for k, v in dict(C=T.CHECKED, P=T.PRESSED, S=T.SELECTED, F=T.FOCUSED, X=T.EXPANDED).items() if s.contains(v)
                    ) + ("" if s.contains(T.ENABLED) else "-off")
                    if (
                        everything
                        or s.contains(T.FOCUSABLE)
                        or r
                        in ("push button", "toggle button", "page tab", "combo box", "entry", "slider", "check box", "option", "menu item")
                    ):
                        out.append(C(c, r, nm, e.x + e.width // 2, e.y + e.height // 2, e.width, e.height, st))
            except Exception:
                continue
            walk(c)

    a = app()
    if a:
        walk(a)
    return out


def recal():
    global OX, OY
    m = origin()
    if m:
        OX, OY = int(m["X"]) + 26, int(m["Y"]) + 61


OX, OY = 313, 187
recal()


def find(n, r=None, k=0):
    l = [c for c in controls() if (c.n == n or (n.endswith("*") and c.n.startswith(n[:-1]))) and (not r or c.r == r)]
    return l[k] if len(l) > k else None


VH = int(os.environ.get("VH", 740))
VT = 50


def nav(p, wait=0.7):
    c = [c for c in controls() if c.n == p and c.w > 100 and c.x < 300][0]
    click(OX + c.x, OY + c.y)
    time.sleep(wait)


def press(n, r=None, k=0, wait=0.5, quiet=False):
    recal()
    for _ in range(14):
        c = find(n, r, k)
        if not c:
            print("  NOT FOUND", n, r, k)
            return None
        if c.y < VT + c.h // 2 + 4 and c.x > 200 and c.y < VT:
            wheel(-2, OX + 660, OY + 400)
        elif c.y > VH - 14:
            wheel(2, OX + 660, OY + 400)
        else:
            break
    click(OX + c.x, OY + c.y)
    time.sleep(wait)
    return c


def settings():
    try:
        return json.load(open(DATA + "settings.json"))
    except Exception as e:
        return {"ERR": str(e)}


def flat(d, p=""):
    o = {}
    for k, v in d.items() if isinstance(d, dict) else enumerate(d):
        if isinstance(v, (dict, list)) and v:
            o.update(flat(v, f"{p}{k}."))
        else:
            o[f"{p}{k}"] = v
    return o


def diff(a, b):
    a, b = flat(a), flat(b)
    return {k: (a.get(k), b.get(k)) for k in sorted(set(a) | set(b)) if a.get(k) != b.get(k)}


def shot(n):
    print("SHOT", n, flush=True)
    sys.stdin.readline()


def say(*a):
    print(*a, flush=True)


def texts():
    return [c.n for c in controls(True) if c.n]


def hud():
    """controls of the HUD window with screen coordinates"""
    a = app()
    o = subprocess.run(
        "xdotool search --onlyvisible --name '^Bloodhush HUD$' getwindowgeometry --shell", shell=True, capture_output=True, text=True
    ).stdout
    m = dict(re.findall(r"(X|Y)=(-?\d+)", o))
    if not m:
        return []
    l = controls()
    i = [
        k
        for k, c in enumerate(l)
        if k and c.y < l[k - 1].y and ("profile" in c.n or "dictation" in c.n or "orb" in c.n.lower() or "HUD" in c.n or "Studio" in c.n)
    ]
    out = []
    fr = [a.get_child_at_index(i) for i in range(a.get_child_count())]
    for f in fr:
        if "HUD" not in (f.get_name() or ""):
            continue

        def walk(o):
            for i in range(o.get_child_count()):
                c = o.get_child_at_index(i)
                if not c:
                    continue
                e = c.get_extents(A.CoordType.WINDOW)
                s = c.get_state_set()
                if s.contains(T.FOCUSABLE) or c.get_role_name() in ("push button", "option", "menu item"):
                    out.append(
                        C(
                            c,
                            c.get_role_name(),
                            (c.get_name() or "").replace("\n", " "),
                            int(m["X"]) + e.x + e.width // 2,
                            int(m["Y"]) + e.y + e.height // 2,
                            e.width,
                            e.height,
                            "",
                        )
                    )
                walk(c)

        walk(f)
    return out


def hpress(n, wait=0.7):
    for c in hud():
        if c.n.startswith(n):
            click(c.x, c.y)
            time.sleep(wait)
            return c
    say("  HUD NOT FOUND", n, [c.n for c in hud()])
