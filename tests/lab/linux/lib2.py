from qa import *


def sh(c, t=20):
    r = subprocess.run(c, shell=True, capture_output=True, text=True, timeout=t)
    return (r.stdout + r.stderr).strip()


def start(wait=0.8):
    subprocess.run(
        f"systemd-run --user --quiet --collect --unit=app-bh-{os.urandom(3).hex()} $(ls /usr/bin/bloodhush ~/.local/share/bloodhush/bloodhush 2>/dev/null | head -1)",
        shell=True,
    )
    t = time.time()
    while time.time() - t < 15:
        if app() and find("Settings"):
            break
        time.sleep(0.02)
    recal()
    time.sleep(wait)
    return round(time.time() - t - wait, 2)


def run():
    return sh("pgrep -x bloodhush") != ""


def gone():
    t = time.time()
    while time.time() - t < 8:
        if not run():
            return f"quit after {time.time() - t:.1f}s, webkit left: " + sh('pgrep -fa "[W]ebKit.*Process" | wc -l')
        time.sleep(0.05)
    return "STILL RUNNING"


DATAD = os.path.expanduser("~/.local/share/app.bloodhush.desktop")


def closew():
    g = origin()
    c = [c for c in controls() if c.n == "Close"][0]
    click(int(g["X"]) + c.x, int(g["Y"]) + c.y)
    time.sleep(0.5)


def hist(n=1):
    return sh(f"python3 ~/qa/hist.py {n}")
