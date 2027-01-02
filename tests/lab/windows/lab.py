"""Shared by the checks: real keys through QEMU, clips into the virtual cable, a chat page in Edge whose log lands on the Mac.
Page server: 127.0.0.1:18765 of the Mac, the guest reaches it as 10.0.2.2:18765."""

import sys, subprocess, time, json, os, threading, wave, http.server

T = os.path.dirname(os.path.abspath(__file__))
O = os.environ.get("OUT") or os.path.join(T, "out")  # audio, logs and pictures
from win import *

_P = None


def ps(t):
    """One PowerShell stays open for the whole script: starting one takes a second or two."""
    global _P
    import base64

    if _P is None:
        _P = subprocess.Popen(
            ["ssh", "-p", str(SSH)] + ssh_args() + ["tester@127.0.0.1", "powershell -NoProfile -ExecutionPolicy Bypass -Command -"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
        )
        _P.stdin.write("$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8\n")
    _P.stdin.write(
        "iex ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"
        + base64.b64encode(t.encode()).decode()
        + "'))) | Out-String -Width 9999 -Stream; '<<end>>'\n"
    )
    _P.stdin.flush()
    o = []
    while True:
        l = _P.stdout.readline()
        if not l:
            raise SystemExit("PowerShell of the guest ended")
        if l.rstrip() == "<<end>>":
            return "\n".join(o).strip()
        o.append(l.rstrip("\r\n"))


def desktop(t):
    import base64

    e = base64.b64encode(t.encode("utf-16-le")).decode()
    ps(f"""$a=New-ScheduledTaskAction -Execute powershell.exe -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand {e}'
$p=New-ScheduledTaskPrincipal -UserId tester -LogonType Interactive -RunLevel Limited
$s=New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -MultipleInstances Parallel -Priority 4 -AllowStartIfOnBatteries
Register-ScheduledTask -TaskName lab-desk -Action $a -Principal $p -Settings $s -Force | Out-Null; Start-ScheduledTask lab-desk""")


def say(n):
    ps(f"[IO.File]::WriteAllText('C:\\lab\\say\\now','{n}')")


def dur(n):
    w = wave.open(f"{O}/audio/{n}.wav")
    return w.getnframes() / w.getframerate()


def down(k="ctrl_r"):
    ev(key(k, True))


def up(k="ctrl_r"):
    ev(key(k, False))


def tap(k="ctrl_r"):
    down(k)
    time.sleep(0.06)
    up(k)


def pic(n):
    shot(f"{O}/pictures/{n}.png")


H = r"$env:LOCALAPPDATA\app.bloodhush.desktop\history.ndjson"


def ids():
    return {h["id"] for h in history(())}


def history(known):
    """New texts, oldest first. The file itself is not in order: a text that was pasted later rewrites it."""
    out = ps(f'if(Test-Path {H}){{[IO.File]::ReadAllLines("{H}")}}')
    r = []
    for l in out.splitlines():
        try:
            r.append(json.loads(l))
        except ValueError:
            pass
    return sorted((h for h in r if h["id"] not in known), key=lambda h: (h["createdAtMs"], h["id"]))


def texts(known):
    return [h.get("cleanedText") for h in history(known)]


SAID = {
    "a": "Please send the report to the office before lunch on Friday.",
    "c": "I left the keys on the kitchen table next to the blue folder.",
    "red": "The red car is fast.",
    "blue": "A blue bird sings.",
    "green": "We like green tea.",
    "gold": "She found some gold.",
    "table": "The table is ready.",
    "river": "The river is cold.",
}
LOG = []
CMD = []


class S(http.server.BaseHTTPRequestHandler):
    def log_message(s, *a):
        pass

    def ok(s, b, t="text/plain"):
        s.send_response(200)
        s.send_header("Content-Type", t)
        s.send_header("Content-Length", str(len(b)))
        s.send_header("Cache-Control", "no-store")
        s.end_headers()
        s.wfile.write(b)

    def do_GET(s):
        s.ok(
            (CMD.pop(0) if CMD else "").encode() if s.path == "/cmd" else open(T + "/page.html", "rb").read(),
            "text/plain" if s.path == "/cmd" else "text/html",
        )

    def do_POST(s):
        LOG.append(json.loads(s.rfile.read(int(s.headers["Content-Length"]))))
        s.ok(b"")


def serve():
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    h = http.server.ThreadingHTTPServer(("127.0.0.1", 18765), S)
    threading.Thread(target=h.serve_forever, daemon=True).start()


def edge_open():
    ps("Stop-Process -Name msedge -Force -ea 0; sleep -m 400")
    LOG.clear()
    desktop('Start-Process msedge "--no-first-run --hide-crash-restore-bubble --app=http://10.0.2.2:18765/"')
    end = time.time() + 25
    while time.time() < end and not any(e["ev"] == "loaded" for e in LOG):
        time.sleep(0.2)
    time.sleep(1)
    click(700, 300)
    time.sleep(0.3)


def clear(v=None):
    LOG.clear()
    CMD.append("clear" if v is None else "set " + v)
    end = time.time() + 5
    while time.time() < end and not any(e["ev"] == "cleared" for e in LOG):
        time.sleep(0.03)
    assert LOG, "the page does not answer"
    press("ctrl+a")
    press("delete") if v is None else None
    time.sleep(0.12)
    LOG.clear()


def value():
    v = ""
    for e in sorted(LOG, key=lambda e: e["at"]):
        if e["ev"] == "input":
            v = e["value"]
        if e["ev"] == "SEND":
            v = ""
    return v


def sends():
    return [e["value"] for e in LOG if e["ev"] == "SEND"]


def keys_seen():
    return [(e["ev"], e["key"]) for e in sorted(LOG, key=lambda e: e["at"]) if e["ev"] in ("down", "up")]


N = r"C:\lab\final\n.txt"


def np_new():
    ps(
        r'Stop-Process -Name notepad -Force -ea 0; sleep -m 300; del "$env:LOCALAPPDATA\Packages\Microsoft.WindowsNotepad_8wekyb3d8bbwe\LocalState\TabState\*" -Force -ea 0; Set-Content '
        + N
        + ' "" -NoNewline'
    )
    desktop("Start-Process notepad " + N)
    time.sleep(3)


def np_clear():
    press("ctrl+a")
    press("delete")
    time.sleep(0.1)


def np_read():
    press("ctrl+s")
    time.sleep(0.5)
    return ps('"["+[IO.File]::ReadAllText("' + N + '")+"]"')[1:-1].replace("\r\n", "\n")


def start_app():
    ps("Stop-Process -Name bloodhush -Force -ea 0")
    desktop(r"& C:\lab\app.ps1")
    time.sleep(6)


def running():
    return int(ps("@(Get-Process bloodhush -ea 0).Count") or 0)


def log(name, *w):
    l = " ".join(str(x) for x in w)
    print(l, flush=True)
    open(f"{O}/logs/{name}.txt", "a").write(l + "\n")
