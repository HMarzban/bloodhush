"""Stands in for GNOME Shell on an empty X screen that is still starting: SECONDS later it says that it is there, draws shadows
and has a compositor. Then it prints "ready" and shows every window that wants to be shown."""
import ctypes as c
import sys
import time

X = c.CDLL("libX11.so.6")
P, W = c.c_void_p, c.c_ulong
for name, result, arguments in [
    ("XOpenDisplay", P, [c.c_char_p]), ("XDefaultRootWindow", W, [P]), ("XInternAtom", W, [P, c.c_char_p, c.c_int]),
    ("XCreateSimpleWindow", W, [P, W] + [c.c_int] * 2 + [c.c_uint] * 3 + [W, W]), ("XSync", c.c_int, [P, c.c_int]),
    ("XChangeProperty", c.c_int, [P, W, W, W, c.c_int, c.c_int, P, c.c_int]), ("XSetSelectionOwner", c.c_int, [P, W, W, W]),
]:
    getattr(X, name).restype, getattr(X, name).argtypes = result, arguments
display = X.XOpenDisplay(None)
root = X.XDefaultRootWindow(display)


def atom(name):
    return X.XInternAtom(display, name, 0)


def tell(window, name, kind, *values):
    X.XChangeProperty(display, window, atom(name), atom(kind), 32, 0, (W * len(values))(*values), len(values))


time.sleep(float(sys.argv[1]))
me = X.XCreateSimpleWindow(display, root, 0, 0, 1, 1, 0, 0, 0)
for window in (root, me):
    tell(window, b"_NET_SUPPORTING_WM_CHECK", b"WINDOW", me)
tell(root, b"_NET_SUPPORTED", b"ATOM", *map(atom, [b"_NET_SUPPORTING_WM_CHECK", b"_NET_WM_STATE", b"_GTK_FRAME_EXTENTS"]))
X.XSetSelectionOwner(display, atom(b"_NET_WM_CM_S0"), me, 0)
X.XSync(display, 0)
print("ready", flush=True)
time.sleep(60)
