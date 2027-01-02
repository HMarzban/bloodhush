# case_menu.py N: the language menu of the floating display while it records, with a pointer that glides like a person's. It closes 6 s after
# the last movement on the display; movement and the wheel keep it open; the recording goes on
from lib3 import *

if os.environ.get("XDG_SESSION_TYPE") != "wayland":
    sys.exit("only for Wayland: on X11 Escape and a click beside it close the menu, and it waits for them")
N = int(sys.argv[1])
kb()
editor()
good = 0


def menu():
    return [c for c in hud() if c.r in ("option", "menu item", "list item")]


def is_open():
    """quick: the window is tall while the menu is open"""
    return int(re.search(r"HEIGHT=(\d+)", hudwin()).group(1)) > 200


def boxes():
    return [c for c in hud() if c.r == "combo box"]


def glide(x, y, x2, y2, k=10):
    for i in range(1, k + 1):
        move(x + (x2 - x) * i / k, y + (y2 - y) * i / k)


for i in range(N):
    move(200, 900)
    key("+".join(KEY))
    time.sleep(2.8)
    B = boxes()[0]
    glide(200, 900, B.x, B.y)
    click(B.x, B.y)
    time.sleep(0.6)
    o = menu()
    M = o[2]
    glide(B.x, B.y, M.x, M.y)
    time.sleep(4)
    glide(M.x, M.y, M.x + 30, M.y + 20, 3)
    time.sleep(4)
    moved = is_open()
    for _ in range(3):
        ev((2, 8, -1))
        time.sleep(0.1)
    time.sleep(4)
    wheel = is_open()
    glide(M.x + 30, M.y + 20, 200, 900)
    t = time.time()
    shut = None
    while time.time() - t < 9 and not shut:
        if not is_open():
            shut = round(time.time() - t, 1)
        time.sleep(0.1)
    live = len(boxes()) == 1
    key("+".join(KEY))
    time.sleep(1.3)
    ok = len(o) > 3 and moved and wheel and shut and 5 < shut < 7.6 and live
    good += bool(ok)
    say("ok " if ok else "BAD", "choices", len(o), "| open after moving", moved, "after the wheel", wheel, "| closed after", shut, "s | still recording", live)
say(f"RESULT menu {os.environ['XDG_SESSION_TYPE']}: {good} of {N}")
