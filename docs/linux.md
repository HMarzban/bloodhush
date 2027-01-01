# Bloodhush on Linux

The Linux release does part of what the macOS app does. It was tested on Ubuntu 24.04 in a virtual machine, not on a physical computer. Reports are welcome in the [issues](https://github.com/HMarzban/bloodhush/issues).

## What works

| Function | On Linux |
| --- | --- |
| Window | Opens as a page in your browser, on `127.0.0.1` |
| Start and stop | The **Dictate** and **Stop** buttons in the page. No key works in other apps. |
| Text | Goes to the clipboard, and you paste it |
| Recordings | WAV only |
| Floating display, menu bar item | Not available |

## Requirements

- An x86_64 computer.
- glibc 2.39: Ubuntu 24.04, Debian 13 or newer. On Ubuntu 22.04 and Debian 12 the app does not start and reports `GLIBC_2.39 not found`.
- The ALSA library: `libasound2`, or `libasound2t64` on Ubuntu.
- For copying: `xclip` on X11 or `wl-clipboard` on Wayland. Without them, use the **Copy** button in the page.

## Install

1. Download `bloodhush-linux-x86_64.tar.gz` and `SHA256SUMS.txt` from the [latest release](https://github.com/HMarzban/bloodhush/releases/latest).
2. Check the file, unpack it and start the app:

   ```bash
   sha256sum -c SHA256SUMS.txt --ignore-missing
   tar -xzf bloodhush-linux-x86_64.tar.gz
   cd bloodhush-linux-x86_64
   ./bloodhush
   ```

3. Optional: run `./install.sh` in the same folder. It adds Bloodhush to your application menu and to `~/.local/bin`, without `sudo`.

## Dictate

1. Open **Languages** and download a language.
2. Press **Dictate** and speak.
3. Press **Stop**. Bloodhush copies the text.
4. Paste it where you need it.

Closing the page leaves the app running. To get the page back, open Bloodhush again. To end the app, press **Quit** in the page.

## Data

Settings, languages and the history of your texts are in `~/.local/share/app.bloodhush.desktop`. If `XDG_DATA_HOME` is set, the folder is there instead.

The page accepts only the user who started the app. Other users of the same computer cannot read the history.

While you transcribe a recording, a copy is in `~/.cache/app.bloodhush.desktop/uploads`, or under `XDG_CACHE_HOME` if it is set. If the app is killed before it has finished, that copy stays. You can delete it.

## Remove

1. Press **Quit** in the page.
2. If you used the installer, run `./install.sh --uninstall` in the unpacked folder.
3. Delete the unpacked folder and the two folders named under [Data](#data).
