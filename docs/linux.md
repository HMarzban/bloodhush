# Bloodhush on Linux

Bloodhush for Linux is an app with its own window, an icon in the panel and a key that works in every app. It was tested on Ubuntu 24.04 with three desktops: GNOME 46 and KDE Plasma 5.27, each with Wayland and with X11, and Xfce 4.18 with X11. That was in a virtual machine and not on a physical computer. Plasma 6, Cinnamon, MATE, Sway and Hyprland were not tested. Reports are welcome in the [issues](https://github.com/HMarzban/bloodhush/issues).

## Requirements

- An x86_64 computer.
- Ubuntu 22.04, Debian 12 or newer, or another system with glibc 2.35 or newer.
- WebKitGTK 4.1, GTK 3 and ALSA. The `.deb` brings them.
- A microphone.

## Install on Ubuntu and Debian

1. Download `bloodhush-linux-x86_64.deb` from the [latest release](https://github.com/HMarzban/bloodhush/releases/latest).
2. Open the file. On Ubuntu, App Center shows **Potentially unsafe**. It says so about every package that does not come from Ubuntu. Choose **Install**.

Or in a terminal, in the folder of the download:

```bash
sudo apt install ./bloodhush-linux-x86_64.deb
```

To be sure that the file is the one from the release, download `SHA256SUMS.txt` too and run `sha256sum -c SHA256SUMS.txt --ignore-missing`.

## Install on other systems

```bash
tar -xzf bloodhush-linux-x86_64.tar.gz
cd bloodhush-linux-x86_64
./install.sh
```

It installs for your user only, without `sudo`. If WebKitGTK is missing, it names the command that installs it.

## Dictate

1. Open Bloodhush from your app menu. A short guide downloads a language and sets up the key.
2. Click into the app where the text should go.
3. Hold the key, speak, and let go. Bloodhush puts the text there. You can also tap the key to start and tap it again to stop.

Which key it is depends on the desktop:

| Desktop | Key | Typing into other apps |
| --- | --- | --- |
| GNOME with Wayland, the default on Ubuntu | **Ctrl+Alt+Space**. The guide sets it up, and you can change it in the keyboard settings of GNOME. | GNOME asks once. Turn on **Allow Remote Interaction** and press **Share**. |
| KDE Plasma 5.27 with Wayland | **Ctrl+Alt+Space**. The guide sets it up, and you can change it in **System Settings**, **Shortcuts**, **Bloodhush**. | Plasma asks **Remote control requested** each time Bloodhush starts. Press **Share**. |
| X11: Xfce, and GNOME or Plasma with X11 | The right **Ctrl** key. Change it in **Settings**, **Shortcuts**. | Works without a question. |

On Wayland, GNOME shows an orange sign in the top bar for a few seconds after each text. It is GNOME's sign for an app that may type. Bloodhush does not look at your screen.

Without the permission the text goes to the clipboard, and you press Ctrl+V.

Two things Wayland does not let Bloodhush know:

- **Which terminal is in front, on GNOME.** In foot, kitty and Alacritty the text stays on the clipboard, and you press Ctrl+Shift+V. GNOME Terminal works, and on Plasma and with X11 all of them do.
- **What stands before the cursor, in some apps.** Then no space is put between two dictations. That is so in Firefox, and in all apps on Plasma.

For a key of your own on any desktop, let the keyboard settings run `bloodhush --toggle`. Tap the key to start and tap it again to stop. On GNOME and Xfce you can also hold it.

Holding the key on GNOME needs **Repeat Keys**, in Settings, Accessibility, Typing. With it switched off, tap the key to start and tap it again to stop. Bloodhush says so at the key, in Settings, Shortcuts.

When you lock the screen on GNOME, a running dictation ends and its text is in History. A meeting goes on. Plasma and Xfce report a lock in the same way, but nobody has tried it there. i3lock and swaylock do not report it, so end a dictation before you lock.

## The window and the icon

The **Close** button of the window and **Ctrl+W** only hide it. The icon in the panel opens it again and has **Quit**, and so does **Ctrl+Q** in the window. The window comes back where it was and as large as it was.

With the display style **Tray** there is only the icon. When a text could not be put at your cursor, a notification says so.

GNOME on Debian and Fedora shows no such icons unless you add the extension [AppIndicator](https://extensions.gnome.org/extension/615/appindicator-support/). Without it, open Bloodhush again from the app menu to see its window. **Quit** is in **Settings**, **General**.

## When something does not work

- **No sound arrives.** Open the sound settings of your system, choose the microphone under **Input** and speak: the bar there must move. Bloodhush uses that microphone.
- **The key does nothing.** In GNOME, open **Settings**, **Keyboard**, **View and Customize Shortcuts**, **Custom Shortcuts**. The entry for Bloodhush must be there, and no other may use the same keys. In Plasma, look in **System Settings**, **Shortcuts**, **Bloodhush**.
- **On Wayland the text only reaches the clipboard.** The question of the desktop was answered with no. Press **Grant** in **Settings**, **General**, **Auto-Paste**, and say yes this time.
- **The app says `GLIBC_2.35 not found`.** The system is too old for Bloodhush.

## In a terminal

`bloodhush --help` lists what the app can do without a window, for example `bloodhush --transcribe recording.wav`. The commands are on the page [Command line](command-line.md).

## Update

Install the new file in the same way. Settings, languages and texts stay. Press **Quit** first, or open the app again after the update: a running app stays the old one until it ends. `install.sh` ends it for you.

Did you install 1.0.1 with its `install.sh`? Remove it before you install the `.deb`, or you have the app twice: run `./install.sh --uninstall` in the folder of 1.0.1. Your data stays.

## Data

Settings, languages and the history of your texts are in `~/.local/share/app.bloodhush.desktop`, or under `XDG_DATA_HOME` if it is set. What can be made again is in `~/.cache/app.bloodhush.desktop`. Nothing is sent anywhere.

With `--ui-server`, the app works on a copy of each recording you choose and deletes it when it ends. If it was killed, the copy stays in `~/.cache/app.bloodhush.desktop/uploads`. You can delete it.

## Remove

1. Press **Quit** in the menu of the icon.
2. With the `.deb`: `sudo apt remove bloodhush`. With the archive: `~/.local/share/bloodhush/install.sh --uninstall`.
3. After the `.deb`, GNOME keeps the key. Delete it in **Settings**, **Keyboard**, **View and Customize Shortcuts**, **Custom Shortcuts**. Plasma keeps an entry too, in **System Settings**, **Shortcuts**.
4. Delete the two folders named under [Data](#data) if you do not want your texts, settings and languages any more.
