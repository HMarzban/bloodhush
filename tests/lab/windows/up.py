#!/usr/bin/env python3
"""up.py ZIP : makes a started guest ready for the cases. ZIP is bloodhush-windows-x86_64.zip, from CI or your own. The clips come
from OUT/audio. In the guest: C:\\lab\\speaker.ps1 plays them, C:\\lab\\app.ps1 starts the app on the desktop."""

import glob
import sys
from lab import *

zip_ = sys.argv[1]
for d in ("logs", "pictures"):
    os.makedirs(f"{O}/{d}", exist_ok=True)
ps(r"Stop-Process -Name bloodhush -Force -ea 0; New-Item -ItemType Directory -Force C:\lab\final, C:\lab\audio, C:\lab\say")
put(zip_, "C:/lab/kit.zip")
for f in glob.glob(f"{O}/audio/*.wav"):
    put(f, "C:/lab/audio/")
ps(r"Remove-Item -Recurse -Force C:\lab\zip -ea 0; Expand-Archive C:\lab\kit.zip C:\lab\zip")
desktop(r"powershell -NoProfile -ExecutionPolicy Bypass -File C:\lab\speaker.ps1")
time.sleep(2)
start_app()
print(ps(r"& C:\lab\zip\bloodhush-windows-x86_64\bloodhush.com --version; (Get-FileHash C:\lab\zip\bloodhush-windows-x86_64\bloodhush.exe).Hash"))
if not running():
    raise SystemExit("the app does not run")
