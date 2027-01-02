import sys
from gi.repository import Gio, GLib

W, H = int(sys.argv[1]), int(sys.argv[2])
S = float(sys.argv[3]) if len(sys.argv) > 3 else 1.0
b = Gio.bus_get_sync(Gio.BusType.SESSION)


def c(m, a=None):
    return b.call_sync(
        "org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig", "org.gnome.Mutter.DisplayConfig", m, a, None, 0, -1, None
    ).unpack()


serial, mons, log, props = c("GetCurrentState")
name = mons[0][0][0]
modes = [m for m in mons[0][1]]
if W == 0:
    for m in modes:
        print(m[0], m[1], m[2], m[5])
    sys.exit()
m = [x for x in modes if x[1] == W and x[2] == H][0]
c("ApplyMonitorsConfig", GLib.Variant("(uua(iiduba(ssa{sv}))a{sv})", (serial, 1, [(0, 0, S, 0, True, [(name, m[0], {})])], {})))
print("ok", m[0], S)
