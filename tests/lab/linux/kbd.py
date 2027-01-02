# sudo python3 kbd.py tok...  tokens: +name down, -name up, name tap, number sleep, combo a+b+c tap, '!cmd' run in bg as admin
import fcntl, struct, time, sys, os, subprocess

K = dict(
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
    f11=87,
    up=103,
    down=108,
    left=105,
    right=106,
    pgup=104,
    pgdn=109,
    home=102,
    end=107,
    bsp=14,
    delete=111,
    grave=41,
    **{c: k for c, k in zip("qwertyuiop", range(16, 26))},
    **{c: k for c, k in zip("asdfghjkl", range(30, 39))},
    **{c: k for c, k in zip("zxcvbnm", range(44, 51))},
    **{c: k for c, k in zip("1234567890", range(2, 12))},
)
K["."] = 52
K[","] = 51
K["-"] = 12
K["/"] = 53
f = os.open("/dev/uinput", os.O_WRONLY)
fcntl.ioctl(f, 0x40045564, 1)
for k in range(1, 200):
    fcntl.ioctl(f, 0x40045565, k)
os.write(f, struct.pack("80sHHHHi64i64i64i64i", b"qa-kbd", 3, 1, 1, 1, 0, *([0] * 256)))
fcntl.ioctl(f, 0x5501)
time.sleep(0.6)


def ev(k, v):
    os.write(f, struct.pack("llHHi", 0, 0, 1, k, v) + struct.pack("llHHi", 0, 0, 0, 0, 0))
    time.sleep(0.004)


for t in sys.argv[1:]:
    if t[0] == "!":
        subprocess.Popen(["sudo", "-u", "admin", "bash", "-c", t[1:]])
        continue
    try:
        time.sleep(float(t)) if not (len(t) == 1 and t.isdigit() and 0) else 0
        continue
    except ValueError:
        pass
    if t.startswith("type:"):
        for c in t[5:]:
            k = K["space"] if c == " " else K[c.lower()]
            up = c.isupper()
            if up:
                ev(42, 1)
            ev(k, 1)
            ev(k, 0)
            if up:
                ev(42, 0)
        continue
    if len(t) > 1 and t[0] == "+":
        ev(K[t[1:]], 1)
    elif len(t) > 1 and t[0] == "-":
        ev(K[t[1:]], 0)
    else:
        ks = [K[x] for x in t.split("+")]
        for k in ks:
            ev(k, 1)
        time.sleep(0.03)
        for k in ks[::-1]:
            ev(k, 0)
time.sleep(0.2)
