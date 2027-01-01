# Install Bloodhush on macOS

This guide covers the first start, the permissions, updates, removal and common problems. You need a Mac with Apple silicon and macOS 15 or later.

## Install

1. Download `Bloodhush-macos-arm64.dmg` from the [latest release](https://github.com/HMarzban/bloodhush/releases/latest).
2. Optional: [check the download](#check-the-download).
3. Open the disk image and drag Bloodhush to Applications.

## Open it the first time

Apple has not notarized this build, so macOS says it could not verify Bloodhush. To open it:

1. Open Bloodhush from Applications. In the warning, press **Done**. Do not press **Move to Trash**.
2. Open System Settings, then **Privacy & Security**, and scroll down to **Security**.
3. Press **Open Anyway** next to Bloodhush.
4. Press **Open Anyway** again in the warning and type the password of your Mac.

Bloodhush then asks for the permissions and for a language. You need internet once, for the language you choose.

## Permissions

| Name in Bloodhush | Page in Privacy & Security | Purpose | Without it |
| --- | --- | --- | --- |
| Microphone | **Microphone** | Hears you | No dictation. Recordings still work. |
| Global Hotkeys | **Input Monitoring** | Notices the key in other apps | Start from the menu bar or the window. |
| Auto-Paste | **Accessibility**, or **System & App Protection Override** on macOS 27.3 | Puts the text at your cursor | The text goes to the clipboard. |

1. When macOS asks for the microphone, press **Allow**.
2. Open **Input Monitoring** and switch Bloodhush on. If macOS wants to quit the app, **Quit & Reopen** and **Later** both work.
3. Open **Accessibility** and switch Bloodhush on. On macOS 27.3, continue with [the next section](#choose-apps-on-macos-273).

On macOS 15, a box named **Keystroke Receiving** can open at the first start. It is about the same permission as step 2.

If Bloodhush is not in a list, press **+** and choose it, there or in Applications. macOS may ask for your password each time.

## Choose apps on macOS 27.3

macOS 27.3 can allow pasting for single apps:

1. On the page **System & App Protection Override**, press **+** and choose Bloodhush. In the box that opens, press **Choose Apps**.
2. Press **+** and add the apps you write in.
3. Set each app to **Always**.

macOS asks for your password when you add an app and when you change its setting.

| Setting of the app | What happens to the text |
| --- | --- |
| **Always** | Bloodhush pastes it, and macOS does not ask. |
| **Ask First**, which macOS sets for a new app | macOS asks once a day. That one text waits on the clipboard for you to paste. |
| Not on the list | It stays on the clipboard, and a note says so. |

Bloodhush shows **Chosen Apps** in its settings when pasting depends on the app, and **Granted** when it works everywhere.

## Update

Bloodhush does not look for updates. To hear about them, choose **Watch**, **Custom**, **Releases** on [GitHub](https://github.com/HMarzban/bloodhush).

1. Quit Bloodhush.
2. Replace it in Applications with the new version. Your texts, settings and languages stay.
3. Repeat the steps of [the first start](#open-it-the-first-time). macOS treats the new copy as a new app.
4. If the **Dictate** page says that the key or the pasting does not work, press **Show How** there, or [give the permission again](#the-key-or-the-pasting-stopped-after-an-update).
5. Press the key once. When macOS asks for the microphone, press **Allow** and say it again, because that one dictation is lost. A note about a microphone without sound can appear then. It is wrong, go on.

## Remove

Delete Bloodhush from Applications, then delete this folder:

```text
~/Library/Application Support/app.bloodhush.desktop
```

It holds everything Bloodhush keeps: settings, languages and the history of your texts.

## Check the download

Save `SHA256SUMS.txt` from the same release next to the disk image. Run in that folder:

```bash
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
```

The command prints `Bloodhush-macos-arm64.dmg: OK` when the file is intact.

## Troubleshooting

### The Open Anyway button is missing

macOS shows the button for about an hour after you tried to open the app. Open Bloodhush again to bring it back.

### The key or the pasting stopped after an update

System Settings still shows Bloodhush switched on, but that entry belongs to the old copy. Switching it off and on does not help. The **Dictate** page says what is missing, and **Show How** opens the steps.

1. For the key, open **Input Monitoring**. For the pasting, open **Accessibility**, or **System & App Protection Override** on macOS 27.3.
2. Select Bloodhush and press **−**.
3. Press **+** and choose Bloodhush in Applications.

Apps you added with **Choose Apps** go on working.

### The text goes to the clipboard, not to the cursor

Check the Auto-Paste permission in the [table above](#permissions). On macOS 27.3, also check that the app you write in is set to **Always**.

If you use the Menu Bar style, a "!" next to the mark in the menu bar means that a text was only copied. The Bloodhush window says why.

### A language does not download

Check the connection and the free space on the disk, then press **Retry**. About 100 MB is enough for one language.

### Something else

Run the [diagnostics](command-line.md#diagnostics) and add the output to an [issue](https://github.com/HMarzban/bloodhush/issues).
