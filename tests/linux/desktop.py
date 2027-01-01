#!/usr/bin/env python3
"""The app on a real GNOME desktop, where smoke.sh has none: does it start fast and without a flash, rest when nobody
speaks, match its title bar to its page, follow GNOME's dark switch, and come back when its web process dies?

  python3 tests/linux/desktop.py [--scale] [bloodhush [its options...]]

Run it inside the desktop session, Wayland or X11; about a minute, hands off. Exit code 1 when a check fails.
Needs python3 and libX11, which a GNOME desktop has. The app gets its own empty data and cache folders. The test changes the
dark switch of the desktop and puts it back. --scale also changes the scale of the screen to 2 and back, which needs python3-gi.
START_MS, REST_WAKEUPS and REST_CPU_MS change the limits for a slow computer.
"""
import ctypes as c
import json
import os
import shutil
import signal
import statistics
import subprocess
import sys
import tempfile
import time

START_MS = int(os.environ.get("START_MS", 800))  # to the drawn page; 260 on a loaded arm64 guest without a graphics card
REST_WAKEUPS = int(os.environ.get("REST_WAKEUPS", 200))  # in 5 s, all processes; 30 when this was written, 5359 with an animation
REST_CPU_MS = int(os.environ.get("REST_CPU_MS", 100))  # in 5 s; 0 and 340
SCHEME = ["org.gnome.desktop.interface", "color-scheme"]
failed = False


def check(ok, what):
    global failed
    failed |= not ok
    print(("ok   " if ok else "FAIL ") + what, flush=True)


# ---- X11, which the app also uses on Wayland ----
class Attributes(c.Structure):
    _fields_ = [("x", c.c_int), ("y", c.c_int), ("width", c.c_int), ("height", c.c_int), ("border", c.c_int),
                ("depth", c.c_int), ("visual", c.c_void_p), ("root", c.c_ulong), ("klass", c.c_int), ("bit_gravity", c.c_int),
                ("win_gravity", c.c_int), ("backing_store", c.c_int), ("planes", c.c_ulong), ("pixel", c.c_ulong),
                ("save_under", c.c_int), ("colormap", c.c_ulong), ("installed", c.c_int), ("map_state", c.c_int),
                ("rest", c.c_long * 8)]


class Image(c.Structure):
    _fields_ = [("width", c.c_int), ("height", c.c_int), ("xoffset", c.c_int), ("format", c.c_int), ("data", c.c_void_p),
                ("byte_order", c.c_int), ("unit", c.c_int), ("bit_order", c.c_int), ("pad", c.c_int), ("depth", c.c_int),
                ("bytes_per_line", c.c_int), ("bits_per_pixel", c.c_int), ("rest", c.c_long * 16)]


class Message(c.Structure):
    _fields_ = [("type", c.c_int), ("serial", c.c_ulong), ("sent", c.c_int), ("display", c.c_void_p), ("window", c.c_ulong),
                ("kind", c.c_ulong), ("format", c.c_int), ("data", c.c_long * 5), ("pad", c.c_long * 12)]


X = c.CDLL("libX11.so.6")
P, W = c.c_void_p, c.c_ulong
for name, result, arguments in [
    ("XOpenDisplay", P, [c.c_char_p]), ("XDefaultRootWindow", W, [P]), ("XFree", c.c_int, [P]), ("XFlush", c.c_int, [P]),
    ("XInternAtom", W, [P, c.c_char_p, c.c_int]), ("XGetWindowAttributes", c.c_int, [P, W, c.POINTER(Attributes)]),
    ("XQueryTree", c.c_int, [P, W, c.POINTER(W), c.POINTER(W), c.POINTER(c.POINTER(W)), c.POINTER(c.c_uint)]),
    ("XFetchName", c.c_int, [P, W, c.POINTER(c.c_char_p)]), ("XDestroyImage", c.c_int, [c.POINTER(Image)]),
    ("XGetImage", c.POINTER(Image), [P, W, c.c_int, c.c_int, c.c_uint, c.c_uint, W, c.c_int]),
    ("XGetWindowProperty", c.c_int, [P, W, W, c.c_long, c.c_long, c.c_int, W, c.POINTER(W), c.POINTER(c.c_int), c.POINTER(W),
                                     c.POINTER(W), c.POINTER(c.POINTER(W))]),
    ("XSendEvent", c.c_int, [P, W, c.c_int, c.c_long, P]),
]:
    getattr(X, name).restype, getattr(X, name).argtypes = result, arguments
ERRORS = c.CFUNCTYPE(c.c_int, P, P)(lambda *_: 0)  # a window may be gone before its pixels are read
display = X.XOpenDisplay(None)
if not display or "GNOME" not in os.environ.get("XDG_CURRENT_DESKTOP", ""):
    sys.exit("Run this inside a GNOME session.")
X.XSetErrorHandler(ERRORS)
root = X.XDefaultRootWindow(display)


def atom(name):
    return X.XInternAtom(display, name.encode(), 0)


def numbers(window, name):
    kind, form, count, rest, data = W(), c.c_int(), W(), W(), c.POINTER(W)()
    X.XGetWindowProperty(display, window, atom(name), 0, 64, 0, 0, kind, form, count, rest, data)
    found = [data[i] for i in range(count.value)] if data and form.value == 32 else []
    if data:
        X.XFree(data)
    return found


def find(title, pid, window=root, depth=0):
    """The visible window of this process with this title."""
    attributes, name = Attributes(), c.c_char_p()
    if depth and X.XGetWindowAttributes(display, window, attributes) and attributes.map_state == 2 and attributes.width > 100:
        if X.XFetchName(display, window, name):
            mine = name.value == title and numbers(window, "_NET_WM_PID") == [pid]
            X.XFree(name)
            if mine:
                return window
    if depth == 3:
        return None
    parent, children, count, found = W(), c.POINTER(W)(), c.c_uint(), None
    if X.XQueryTree(display, window, parent, parent, children, count) and children:
        for i in reversed(range(count.value)):
            found = found or find(title, pid, children[i], depth + 1)
        X.XFree(children)
    return found


def size(window):
    a = Attributes()
    X.XGetWindowAttributes(display, window, a)
    return a.width, a.height


def pixels(window, x, y, w, h):
    image = X.XGetImage(display, window, x, y, w, h, 0xFFFFFFFF, 2)
    if not image:
        return []
    i = image.contents
    data, depth = c.string_at(i.data, i.bytes_per_line * i.height), i.depth
    X.XDestroyImage(image)
    found = [data[row * i.bytes_per_line + 4 * col:][:4] for row in range(h) for col in range(w)]
    return [] if depth == 32 and not any(p[3] for p in found) else [p[2::-1] for p in found]  # transparent: nothing drawn yet


def ask(window, kind, *data):
    message = Message(33, 0, 1, display, window, atom(kind), 32, (c.c_long * 5)(*data))
    X.XSendEvent(display, root, 0, 0x180000, c.byref(message))
    X.XFlush(display)


def within(seconds, test):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        found = test()
        if found:
            return found
        time.sleep(0.03)
    return None


# ---- the app ----
arguments = sys.argv[1:]
change_scale = "--scale" in arguments[:1]
command = arguments[change_scale:] or ["bloodhush"]
if not shutil.which(command[0]):
    sys.exit(f"There is no {command[0]}.")
command[0] = os.path.realpath(shutil.which(command[0]))
home = tempfile.mkdtemp(prefix="bloodhush-desktop-")
data = os.path.join(home, "data", "app.bloodhush.desktop")
os.makedirs(data)
log = open(os.path.join(home, "log"), "w+")
environment = {**os.environ, "XDG_DATA_HOME": os.path.join(home, "data"), "XDG_CACHE_HOME": os.path.join(home, "cache")}
app = None


def start(theme=None):
    global app
    stop()
    if theme:
        with open(os.path.join(data, "settings.json"), "w") as f:
            json.dump({"schemaVersion": "1.0.0", "onboardingCompleted": True, "ui": {"theme": theme, "preset": "notch-island"}}, f)
    app = subprocess.Popen(command, env=environment, stdout=log, stderr=log)


def stop():
    if not app or app.poll() is not None:
        return
    app.terminate()
    try:
        app.wait(5)
    except subprocess.TimeoutExpired:
        check(False, "the app ends within 5 s of SIGTERM")
        app.kill()
        app.wait()


def studio():
    return find(b"Bloodhush", app.pid)


def light(pixel):
    return sum(pixel) > 384


def spots(window):
    """One pixel of the title bar and one of the empty ground of the page."""
    left, right, top, bottom = (numbers(window, "_GTK_FRAME_EXTENTS") + [0] * 4)[:4]  # the shadow around the window
    w, h = size(window)
    found = [pixels(window, left + (w - left - right) // 4, top + 6, 1, 1), pixels(window, w - right - 12, h - bottom - 40, 1, 1)]
    return [f[0] for f in found] if all(found) else None


def alike(bar, ground):
    return max(abs(a - b) for a, b in zip(bar, ground)) <= 3


def drawn(window):
    """Text in the side menu: an empty window has one colour there."""
    left, _, top, _ = (numbers(window, "_GTK_FRAME_EXTENTS") + [0] * 4)[:4]
    return len(set(pixels(window, left + 20, top + 70, 160, 170))) > 5


def watch():
    """Starts nothing: looks at the first second of the window. When was the page there, and which grounds were seen?"""
    begun, page, seen = time.monotonic(), None, []
    window = None
    while time.monotonic() - begun < 1.6:
        window = window or studio()
        if not window:
            continue
        now = spots(window)
        # Before its first drawing a window on X11 holds what was on the screen behind it, and nobody sees a difference
        if now and (seen or alike(*now)) and (not seen or seen[-1][1:] != now):
            seen.append([round((time.monotonic() - begun) * 1000), *now])
        if seen and not page and drawn(window):
            page = (time.monotonic() - begun) * 1000
        time.sleep(0.002)
    return page, seen


def processes():
    """The app and everything it has started."""
    found, parents = {app.pid}, {}
    for p in filter(str.isdigit, os.listdir("/proc")):
        try:
            with open(f"/proc/{p}/stat") as f:
                parents[int(p)] = int(f.read().rsplit(")", 1)[1].split()[1])
        except OSError:
            pass
    while True:
        more = {p for p, parent in parents.items() if parent in found} - found
        if not more:
            return found
        found |= more


def web_process():
    for p in processes():
        try:
            with open(f"/proc/{p}/comm") as f:
                if f.read().startswith("WebKitWeb"):
                    return p
        except OSError:
            pass
    return None


def spent():
    """Wake-ups and CPU ticks of every thread."""
    found = {}
    for p in processes():
        try:
            for t in os.listdir(f"/proc/{p}/task"):
                with open(f"/proc/{p}/task/{t}/status") as f:
                    wakeups = sum(int(line.split()[1]) for line in f if line.startswith("voluntary"))
                with open(f"/proc/{p}/task/{t}/stat") as f:
                    found[t] = wakeups, sum(map(int, f.read().rsplit(")", 1)[1].split()[11:13]))
        except OSError:
            pass
    return found


def scheme(value):
    subprocess.run(["gsettings", "set", *SCHEME, value], check=True)


def shows(want_light):
    window = studio()
    now = window and spots(window)
    return bool(now) and all(light(p) == want_light for p in now) and alike(*now) and drawn(window)


def text(pixel):
    return "#" + pixel.hex()


# ---- the checks ----
def starts():
    times = []
    for theme in ("light", "dark"):
        start(theme)  # learns its colours
        check(bool(within(10, lambda: shows(theme == "light"))), f"{theme}: the page is drawn")
        time.sleep(0.5)
        flashes = []
        for _ in range(3):
            start()
            page, seen = watch()
            times.append(page or 9999)
            flashes += [f"{at} ms: title bar {text(bar)}, page {text(ground)}" for at, bar, ground in seen
                        if light(bar) != (theme == "light") or light(ground) != (theme == "light")]
        check(not flashes, f"{theme}: no flash in 3 starts" + "".join("\n       " + f for f in flashes))
        now = spots(studio())
        own = bool(numbers(studio(), "_GTK_FRAME_EXTENTS"))  # a bar that GNOME draws has the colour of the desktop
        check(own and alike(*now), f"{theme}: the title bar {text(now[0])} is as the page {text(now[1])}")
    middle = statistics.median(times)
    check(middle <= START_MS, f"{middle:.0f} ms from the start to the page, at most {START_MS} ({', '.join(f'{t:.0f}' for t in times)})")


def dark_switch():
    scheme("default")
    start("system")
    check(bool(within(10, lambda: shows(True))), "theme System is light on a light desktop")
    scheme("prefer-dark")
    check(bool(within(3, lambda: shows(False))), "and turns dark with it, title bar too")
    scheme("default")
    check(bool(within(3, lambda: shows(True))), "and light again")


def rest():
    check(bool(within(5, lambda: find(b"Bloodhush HUD", app.pid))), "the notch is there")
    time.sleep(6)
    before = spent()
    time.sleep(5)
    spend = [(w - before.get(t, (0, 0))[0], ticks - before.get(t, (0, 0))[1]) for t, (w, ticks) in spent().items()]
    wakeups, cpu = sum(w for w, _ in spend), sum(ticks for _, ticks in spend) * 1000 // os.sysconf("SC_CLK_TCK")
    check(wakeups <= REST_WAKEUPS and cpu <= REST_CPU_MS,
          f"at rest {wakeups} wake-ups and {cpu} ms CPU in 5 s, at most {REST_WAKEUPS} and {REST_CPU_MS}")


def killed():
    for i in range(3):
        old = web_process()
        os.kill(old, signal.SIGKILL)
        if not within(5, lambda: web_process() not in (None, old)):
            return check(False, f"kill {i + 1} of the web process: a new one comes")
    # The window keeps the old picture, so only a page that changes is alive
    scheme("prefer-dark")
    check(bool(within(5, lambda: shows(False))), "3 killed web processes: the page comes back each time")
    os.kill(web_process(), signal.SIGKILL)
    time.sleep(1)
    check(web_process() is None, "the 4th within 10 s stays down")
    subprocess.run(command, env=environment, stdout=log, stderr=log, timeout=10)
    scheme("default")
    check(bool(within(5, lambda: shows(True))), "and comes back when the app is started again")


def scaled():
    from gi.repository import Gio, GLib
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)

    def call(method, arguments=None):
        name = "org.gnome.Mutter.DisplayConfig"
        return bus.call_sync(name, "/org/gnome/Mutter/DisplayConfig", name, method, arguments, None, 0, -1, None).unpack()

    def state():
        serial, monitors, logical, _ = call("GetCurrentState")
        mode = next(m for m in monitors[0][1] if m[6].get("is-current"))
        return serial, monitors[0][0][0], mode, logical[0][2], len(monitors)

    def to(scale):
        serial, connector, mode, _, _ = state()
        call("ApplyMonitorsConfig", GLib.Variant("(uua(iiduba(ssa{sv}))a{sv})",
                                                 (serial, 1, [(0, 0, scale, 0, True, [(connector, mode[0], {})])], {})))

    def fits():
        w, h = size(studio())
        return w <= mode[1] and h <= mode[2] and w > mode[1] * 0.8
    _, _, mode, before, monitors = state()
    if monitors != 1 or before != 1 or 2 not in mode[5]:
        return print("     the scale is not tested: that needs one monitor at scale 1 that can do 2")
    full = (atom("_NET_WM_STATE_MAXIMIZED_HORZ"), atom("_NET_WM_STATE_MAXIMIZED_VERT"))
    ask(studio(), "_NET_WM_STATE", 1, *full, 2)
    check(bool(within(3, fits)), "the maximised window fits the screen")
    try:
        to(2.0)
        time.sleep(2)
        check(set(full) <= set(numbers(studio(), "_NET_WM_STATE")) and fits(), "also after the scale went from 1 to 2: %d x %d" % size(studio()))
    finally:
        to(1.0)
    time.sleep(2)
    check(set(full) <= set(numbers(studio(), "_NET_WM_STATE")) and fits(), "and back to 1: %d x %d" % size(studio()))


was = subprocess.run(["gsettings", "get", *SCHEME], capture_output=True, text=True, check=True).stdout.strip().strip("'")
signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
try:
    starts()
    dark_switch()
    rest()
    if change_scale:
        scaled()
    killed()
except Exception as e:  # a window that is not there, a process that has ended
    check(False, f"{type(e).__name__}: {e}")
finally:
    scheme(was)
    stop()
    if failed:
        log.seek(0)
        print("---- the app said\n" + "".join(log.readlines()[-15:]))
    log.close()
    shutil.rmtree(home, ignore_errors=True)
sys.exit(failed)
