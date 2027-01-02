# in the guest, in points: c X Y | d X Y | m X Y | drag X Y X2 Y2 | s X Y LINES(neg=down) | t TEXT | k NAME (cmd+a, tab, ...) | p SEC
import ctypes, sys, time

c = ctypes.CDLL("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices")


class P(ctypes.Structure):
    _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]


V = ctypes.c_void_p
U = ctypes.c_uint32


def f(n, r, *a):
    g = getattr(c, n)
    g.restype = r
    g.argtypes = a
    return g


me = f("CGEventCreateMouseEvent", V, V, U, P, U)
post = f("CGEventPost", None, U, V)
seti = f("CGEventSetIntegerValueField", None, V, U, ctypes.c_int64)
ke = f("CGEventCreateKeyboardEvent", V, V, ctypes.c_uint16, ctypes.c_bool)
uni = f("CGEventKeyboardSetUnicodeString", None, V, ctypes.c_ulong, V)
fl = f("CGEventSetFlags", None, V, ctypes.c_uint64)
sw = f("CGEventCreateScrollWheelEvent2", V, V, U, U, ctypes.c_int32, ctypes.c_int32, ctypes.c_int32)


def m(t, x, y, n=0):
    e = me(None, t, P(x, y), 0)
    if n:
        seti(e, 1, n)
    post(0, e)


K = dict(
    enter=36,
    tab=48,
    space=49,
    esc=53,
    left=123,
    right=124,
    down=125,
    up=126,
    a=0,
    c=8,
    v=9,
    q=12,
    w=13,
    n=45,
    r=15,
    l=37,
    f5=96,
    delete=51,
    home=115,
    end=119,
    comma=43,
    o=31,
    s=1,
    option=61,
    plus=24,
    minus=27,
    zero=29,
    i=34,
    j=38,
    m=46,
    pgdn=121,
)
F = dict(cmd=1 << 20, shift=1 << 17, alt=1 << 19, ctrl=1 << 18, fn=1 << 23)
a = sys.argv[1:]


def n(k):
    r = [float(v) for v in a[:k]]
    del a[:k]
    return r


while a:
    o = a.pop(0)
    if o in ("c", "d"):
        x, y = n(2)
        m(5, x, y)
        time.sleep(0.12)
        for i in range(1, 3 if o == "d" else 2):
            m(1, x, y, i)
            time.sleep(0.05)
            m(2, x, y, i)
            time.sleep(0.06)
        time.sleep(0.2)
    elif o == "rc":
        x, y = n(2)
        m(5, x, y)
        time.sleep(0.2)
        for t in (3, 4):
            e = me(None, t, P(x, y), 1)
            post(0, e)
            time.sleep(0.08)
    elif o == "m":
        m(5, *n(2))
        time.sleep(0.15)
    elif o == "drag":
        x, y, X, Y = n(4)
        m(5, x, y)
        time.sleep(0.2)
        m(1, x, y, 1)
        time.sleep(0.3)
        for q in range(1, 16):
            m(6, x + (X - x) * q / 15, y + (Y - y) * q / 15, 1)
            time.sleep(0.04)
        time.sleep(0.5)
        m(2, X, Y, 1)
        time.sleep(0.3)
    elif o == "s":
        x, y, l = n(3)
        m(5, x, y)
        time.sleep(0.1)
        for q in range(abs(int(l))):
            post(0, sw(None, 0, 1, 40 if l > 0 else -40, 0, 0))
            time.sleep(0.012)
        time.sleep(0.4)
    elif o == "t":
        for ch in a.pop(0):
            for dn in (True, False):
                e = ke(None, 0, dn)
                fl(e, 0)
                b = (ctypes.c_uint16 * 1)(ord(ch))
                uni(e, 1, ctypes.cast(b, V))
                post(0, e)
            time.sleep(0.02)
        time.sleep(0.15)
    elif o == "k":
        p = a.pop(0).split("+")
        g = 0
        for q in p[:-1]:
            g |= F[q]
        for dn in (True, False):
            e = ke(None, K[p[-1]], dn)
            fl(e, g)
            post(0, e)
            time.sleep(0.03)
        time.sleep(0.15)
    elif o == "p":
        time.sleep(n(1)[0])
