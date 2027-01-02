# The lab: real keys, a microphone and other apps in clean guests

The best drivers that the testers of 1.1.1 and 1.2 wrote, kept so that nobody writes them again. `macos/` and `windows/` were run from this folder on 2027-01-02: a fresh clone of macOS 27 was ready in 45 seconds, a fresh copy of Windows 11 in 50. `linux/` is a copy with shortened paths, formatted and checked for syntax, **not yet run from here**. When you use one, repair it here.

The guests themselves are not in this repository. `LAB` is their folder, `VM` the name of the guest, `OUT` the folder for logs and pictures. Never run them on a computer that somebody works on: they press keys and empty documents.

| | Keys and clip | What arrived | Cases |
|---|---|---|---|
| `linux/` (inside the guest) | `lib3.py`: `dictate()`, `down()`, `up()`, a virtual kernel keyboard | `doc()` by accessibility, `saved()` by the file, `States` for the tray icon with times | `pairs`, `send`, `keys`, `new_line`, `repeats` |
| `macos/` (`q.sh`, `on.sh`, `up12.sh`, `inst12.sh` on the Mac, the rest inside) | `seq.c`: an exact sequence of keys, pauses and clips, with key repeat; `bh.m` makes BlackHole the microphone | `ax.m` the text of the other app, `srv.py` a page that writes down every key and Enter, `clicks.m` every click that passes the display, `micwatch.m` whether the app takes sound in | `pairs`, `send`, `repeats_enter`, `repeats_chord`, `chords`, `other_key`, `idle_keys`, `new_line`, `first_timer`, `beside`, `growing`, `update` (do the permissions survive a new build?); `mem12.sh` for the memory of the display |
| `windows/` (on the Mac; `up.py ZIP` sets the guest up) | `win.py`: keys through QEMU, `lab.py`: one PowerShell that stays open | `page.html` logs every key, text and sending; `np_read()` the saved file | `pairs`, `send`, `escape`, `other_key`, `new_line`, `long_press` |

- macOS: `perm15.sh` and `perm27c.sh` give the installed build its permissions without clicks. They need a guest of your own with SIP off. Keep a second guest where the app has never started, for the real dialogs.
- Windows: give `up.py` the zip that CI built (`gh run download RUN -n release-windows-x86_64`), then the case tries what people get. `DISK` is the name of your own copy of the disk: `qemu-img create -f qcow2 -b win.qcow2 -F qcow2 NAME.qcow2`.
- macOS: system protection can be switched on in a clone, for questions about permissions: `sudo bputil -f -u USER -p PASSWORD` inside it, answer `y` three times, restart. Then nobody can write into the databases, every permission needs a click, and the Tart agent hangs: use ssh. `sudo spctl --global-enable` switches Gatekeeper on; check that it says "App Store & Known Developers" as on a normal Mac.
- macOS: what was allowed, and for which signature, can be read over ssh also with system protection: `sudo sqlite3 "/Library/Application Support/com.apple.TCC/TCC.db" "select service,auth_value,hex(csreq) from access where client='app.bloodhush.desktop'"`, then `csreq -r FILE -t`. The microphone is in the same file under `~/Library`, on 27.3 nobody may read that one. `tccutil reset All app.bloodhush.desktop` takes everything back.
- macOS: places for clicks need a screen of 1440 x 900 points: `tart set NAME --display 2880x1800` before the start, then `./mode 1440 900` inside.
- macOS 27.3: `vncdo capture` can end the whole virtual machine (a crash in Apple's VNC server, twice). Take the picture inside, with `screencapture` over ssh.
- macOS: a picture through the Tart agent makes macOS ask for a permission, and the question hangs over the test. So the scripts take none without `PICS=1`; `scr` of `q.sh` takes them from outside.
- macOS: a click into the page can take the focus from its field: reload, and it has it. A script that was cut off can leave a dictation running, and every result after it is turned round.
- Linux: `session.sh x11|wayland` logs in again and sets up the microphone: a null sink with a clock of its own. A loopback stands still while nobody records.
- The clips are computer voices and are not here. `SAID` in `windows/lab.py` has the sentences; 16-bit WAV.
