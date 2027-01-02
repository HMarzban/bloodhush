#!/usr/bin/env python3
"""Start, stop and drive the Windows guest. `win help` lists the commands."""

import json, os, socket, subprocess, sys, time

R = os.path.join(os.environ["LAB"], "windows")
J = lambda *a: os.path.join(R, *a)
QMP = J("run", "qmp")
SSH = 2244
VNC = 45
DISK = os.environ.get("DISK", "win")  # DISK=clean: the second Windows, without developer tools. One runs at a time.


def qmp(*cmds):
    s = socket.socket(socket.AF_UNIX)
    s.settimeout(20)
    s.connect(QMP)
    f = s.makefile("rw")
    json.loads(f.readline())
    out = []
    for c in ({"execute": "qmp_capabilities"},) + cmds:
        f.write(json.dumps(c) + "\n")
        f.flush()
        while True:
            r = json.loads(f.readline())
            if "return" in r or "error" in r:
                break
        if "error" in r:
            raise SystemExit(r["error"]["desc"])
        out.append(r["return"])
    s.close()
    return out[1:]


def up():
    try:
        qmp({"execute": "query-status"})
        return True
    except OSError:
        return False


def start(*a):
    if up():
        return print("runs already")
    q = [
        "qemu-system-aarch64",
        "-name",
        "bloodhush-windows",
        "-M",
        "virt,highmem=on",
        "-accel",
        "hvf",
        "-cpu",
        "host",
        "-smp",
        "4",
        "-m",
        "8192",
        "-nodefaults",
        "-drive",
        "if=pflash,format=raw,readonly=on,file=/opt/homebrew/share/qemu/edk2-aarch64-code.fd",
        "-drive",
        "if=pflash,format=raw,file=" + J("img", ("vars" if DISK == "win" else DISK) + ".fd"),
        "-device",
        "qemu-xhci,id=usb",
        "-device",
        "usb-kbd,bus=usb.0",
        "-device",
        "usb-tablet,bus=usb.0",
        "-device",
        "nvme,drive=sys,serial=sys",
        "-drive",
        "if=none,id=sys,format=qcow2,discard=unmap,detect-zeroes=unmap,cache=writeback,file=" + J("img", DISK + ".qcow2"),
        "-device",
        "virtio-net-pci,netdev=n,romfile=",
        "-netdev",
        f"user,id=n,hostfwd=tcp:127.0.0.1:{SSH}-:22",
        "-audiodev",
        "none,id=quiet",
        "-device",
        "intel-hda",
        "-device",
        "hda-duplex,audiodev=quiet",
        "-rtc",
        "base=utc",
        "-qmp",
        "unix:" + QMP + ",server=on,wait=off",
        "-vnc",
        f"127.0.0.1:{VNC}",
        "-daemonize",
        "-pidfile",
        J("run", "pid"),
        "-D",
        J("log", "qemu.log"),
    ]
    q += (
        ["-device", "ramfb"]
        if "ramfb" in a or "install" in a
        else ["-device", "virtio-gpu-pci,xres=1600,yres=1000"]
        if "two" not in a
        else ["-device", "virtio-gpu-pci,id=gpu1,xres=1600,yres=1000", "-device", "virtio-gpu-pci,id=gpu2,xres=1280,yres=800"]
    )
    if "install" in a:
        q += [
            "-device",
            "usb-storage,bus=usb.0,drive=med,removable=on,bootindex=1",
            "-drive",
            "if=none,id=med,format=raw,file=" + J("img", "media.dmg"),
        ]
    if "nonet" in a:
        q[q.index("-netdev") + 1] += ",restrict=on"
    sys.exit(subprocess.call(q))


def ssh_args():
    return [
        "-i",
        J("keys", "id"),
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=" + J("run", "known_hosts"),
        "-o",
        "LogLevel=ERROR",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "ControlMaster=auto",
        "-o",
        "ControlPath=" + J("run", "c"),
        "-o",
        "ControlPersist=600",
    ]


def run(*a):
    import base64

    t = " ".join(a) if a and a != ("-",) else sys.stdin.read()
    t = (
        r"""$ProgressPreference='SilentlyContinue'; $env:PATH="$env:USERPROFILE\.cargo\bin;$env:LOCALAPPDATA\Programs\Blood\bin;C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Tools\Llvm\x64\bin;$env:PATH"; $env:BLOOD_CPU='generic'
"""
        + t
    )
    import re, html

    p = subprocess.Popen(
        ["ssh", "-p", str(SSH)]
        + ssh_args()
        + [
            "tester@127.0.0.1",
            "powershell -NoProfile -ExecutionPolicy Bypass -OutputFormat Text -EncodedCommand "
            + base64.b64encode(t.encode("utf-16-le")).decode(),
        ],
        stderr=subprocess.PIPE,
    )
    e = p.stderr.read().decode("utf-8", "replace")
    rc = p.wait()
    if "CLIXML" in e:
        e = "".join(html.unescape(x).replace("_x000D__x000A_", "\n") for x in re.findall(r'<S S="Error">(.*?)</S>', e, re.S))
    sys.stderr.write(e)
    sys.exit(rc)


def desk(*a):
    # A task of the signed-in user, so that it starts on the visible desktop and without administrator rights
    import base64

    b = base64.b64encode((" ".join(a)).encode("utf-16-le")).decode()
    run(f"""$a=New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand {b}'
$p=New-ScheduledTaskPrincipal -UserId tester -LogonType Interactive -RunLevel Limited
$s=New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -MultipleInstances Parallel -Priority 4 -AllowStartIfOnBatteries
Register-ScheduledTask -TaskName lab-desk -Action $a -Principal $p -Settings $s -Force | Out-Null; Start-ScheduledTask lab-desk""")


def put(src, dst):
    subprocess.run(["scp", "-q", "-r", "-P", str(SSH)] + ssh_args() + [src, "tester@127.0.0.1:" + dst], check=True)


def get(src, dst):
    subprocess.run(["scp", "-q", "-r", "-P", str(SSH)] + ssh_args() + ["tester@127.0.0.1:" + src, dst], check=True)


def shot(p, dev=None):
    qmp({"execute": "screendump", "arguments": {"filename": os.path.abspath(p), "format": "png", **({"device": dev} if dev else {})}})
    print(p)


def ev(*e):
    qmp({"execute": "input-send-event", "arguments": {"events": list(e)}})


def key(k, d):
    return {"type": "key", "data": {"down": d, "key": {"type": "qcode", "data": k}}}


def press(c, hold=0.04):
    ks = c.split("+")
    for k in ks:
        ev(key(k, True))
        time.sleep(0.02)
    time.sleep(hold)
    for k in reversed(ks):
        ev(key(k, False))
        time.sleep(0.01)


NAMES = {
    " ": "spc",
    "-": "minus",
    "=": "equal",
    "[": "bracket_left",
    "]": "bracket_right",
    "\\": "backslash",
    ";": "semicolon",
    "'": "apostrophe",
    ",": "comma",
    ".": "dot",
    "/": "slash",
    "`": "grave_accent",
    "\n": "ret",
    "\t": "tab",
}
SH = dict(zip('!@#$%^&*()_+{}|:"<>?~', "1234567890-=[]\\;',./`"))


def type_(t):
    for ch in t:
        s = ch.isupper() or ch in SH
        b = SH.get(ch, ch.lower())
        k = NAMES.get(b, b)
        press(("shift+" if s else "") + k, 0.01)


def size():
    import struct

    p = J("run", "s.png")
    shot_q = qmp({"execute": "screendump", "arguments": {"filename": p, "format": "png"}})
    b = open(p, "rb").read(32)
    return struct.unpack(">II", b[16:24])


def move(x, y):
    w, h = size()
    ev(
        {"type": "abs", "data": {"axis": "x", "value": int(int(x) * 32767 / w)}},
        {"type": "abs", "data": {"axis": "y", "value": int(int(y) * 32767 / h)}},
    )


def btn(b, d):
    ev({"type": "btn", "data": {"down": d, "button": b}})


def click(x, y, b="left", n="1"):
    move(x, y)
    time.sleep(0.06)
    for _ in range(int(n)):
        btn(b, True)
        time.sleep(0.04)
        btn(b, False)
        time.sleep(0.06)


def drag(x, y, x2, y2):
    move(x, y)
    time.sleep(0.1)
    btn("left", True)
    time.sleep(0.2)
    w, h = size()
    for i in range(1, 21):
        X = int(x) + (int(x2) - int(x)) * i / 20
        Y = int(y) + (int(y2) - int(y)) * i / 20
        ev(
            {"type": "abs", "data": {"axis": "x", "value": int(X * 32767 / w)}},
            {"type": "abs", "data": {"axis": "y", "value": int(Y * 32767 / h)}},
        )
        time.sleep(0.03)
    time.sleep(0.3)
    btn("left", False)


def wheel(x, y, n):
    move(x, y)
    time.sleep(0.1)
    for _ in range(abs(int(n))):
        b = "wheel-down" if int(n) > 0 else "wheel-up"
        btn(b, True)
        btn(b, False)
        time.sleep(0.03)


def stop():
    qmp({"execute": "system_powerdown"})


def kill():
    qmp({"execute": "quit"})


def status():
    print(qmp({"execute": "query-status"})[0] if up() else "down")


def wait(t="300"):
    e = time.time() + int(t)
    while time.time() < e:
        if (
            subprocess.call(
                ["ssh", "-p", str(SSH)] + ssh_args() + ["tester@127.0.0.1", "exit"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            == 0
        ):
            return print("ssh is up")
        time.sleep(2)
    sys.exit("no ssh")


C = {
    "start": start,
    "stop": stop,
    "kill": kill,
    "status": status,
    "wait": wait,
    "run": run,
    "desk": desk,
    "put": put,
    "get": get,
    "shot": shot,
    "press": press,
    "hold": lambda k, s: press(k, float(s)),
    "down": lambda k: ev(key(k, True)),
    "up": lambda k: ev(key(k, False)),
    "type": type_,
    "move": move,
    "click": click,
    "drag": drag,
    "wheel": wheel,
}
if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in C:
        print(__doc__, *C)
        sys.exit(2)
    C[sys.argv[1]](*sys.argv[2:])
