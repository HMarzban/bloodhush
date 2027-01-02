# The lab: real keys, a microphone and other apps in clean guests

The best drivers that the testers of 1.1.1 and 1.2 wrote, kept so that nobody writes them again. **They are copies: shortened paths, formatted, checked for syntax. They have not been run from this folder yet.** When you use one, repair it here.

The guests themselves are not in this repository. `LAB` is their folder, `VM` the name of the guest, `OUT` the folder for logs and pictures. Never run them on a computer that somebody works on: they press keys and empty documents.

| | Keys and clip | What arrived | Cases |
|---|---|---|---|
| `linux/` (inside the guest) | `lib3.py`: `dictate()`, `down()`, `up()`, a virtual kernel keyboard | `doc()` by accessibility, `saved()` by the file, `States` for the tray icon with times | `pairs`, `send`, `keys`, `new_line`, `repeats` |
| `macos/` (`q.sh` on the Mac, the rest inside) | `seq.c`: an exact sequence of keys, pauses and clips, with key repeat | `ax.m` the text of the other app, `hl.py` History, `chat.py` a page that writes down every Enter, `clicks.m` every click that passes the display | `escape`, `other_key`, `hands_free`; `dictate.sh` for any sequence |
| `windows/` (on the Mac) | `win.py`: keys through QEMU, `lab.py`: one PowerShell that stays open | `page.html` logs every key, text and sending; `np_read()` the saved file | `pairs`, `send`, `escape`, `other_key`, `new_line`, `long_press` |

- macOS: `perm.sh` moves permissions that were once given by clicks to a new build. It needs a guest without SIP. Keep a second guest where the app has never started, for the real dialogs.
- Linux: `session.sh x11|wayland` logs in again and sets up the microphone: a null sink with a clock of its own. A loopback stands still while nobody records.
- The clips are computer voices and are not here. `SAID` in `windows/lab.py` has the sentences; 16-bit WAV.
