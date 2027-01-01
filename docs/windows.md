# Bloodhush on Windows

Bloodhush for Windows is an app with its own window, an icon beside the clock and a key that works in every app. It was tested on Windows 11 in a virtual machine, not on a physical computer. Reports are welcome in the [issues](https://github.com/HMarzban/bloodhush/issues).

## Requirements

- Windows 11 on an x86_64 computer. On an ARM computer it runs through the translation that Windows 11 has built in. Windows 10 was not tried.
- The Microsoft Edge WebView2 Runtime. Windows 11 has it. If it is missing, Bloodhush says so and names the [page to get it](https://go.microsoft.com/fwlink/p/?LinkId=2124703).
- A microphone.

## Install

1. Download `bloodhush-windows-x86_64-setup.exe` from the [latest release](https://github.com/HMarzban/bloodhush/releases/latest).
2. To be sure that the file is the one from the release, compare its checksum with `SHA256SUMS.txt`. In PowerShell:

   ```powershell
   cd ~\Downloads
   Get-FileHash .\bloodhush-windows-x86_64-setup.exe
   ```

3. Open the file. It installs for your user only and asks for no administrator password.
4. Windows shows **Windows protected your PC**. The app is not signed: a certificate costs money every year, and this project has none. To go on, choose **More info**, then **Run anyway**.

Without an installer: download `bloodhush-windows-x86_64.zip`, right-click it, choose **Properties**, tick **Unblock** and press **OK**. Unpack it and open the folder inside the folder. Windows hides the endings of file names, so you see two files named **bloodhush**: open the one with the Bloodhush icon. The other one is for the terminal. Keep the files together.

## Dictate

1. At the first start, a setup in three steps opens. Download a language there, or later under **Languages**.
2. Click into the app where the text should go.
3. Hold the right **Ctrl** key, speak, and let go. Bloodhush types the text there.

Another key: **Settings**, **Shortcuts**. Right Alt is not a good choice on many keyboards, because it types characters such as @ and €.

The **Close** button of the window only hides it. The icon beside the clock opens it again and has **Quit**. Windows may keep the icon behind the arrow **^**. Drag it out to always see it.

## When something does not work

- **No sound arrives.** Open Windows **Settings**, **Privacy & security**, **Microphone**. Switch on **Microphone access** and **Let desktop apps access your microphone**.
- **Nothing happens in an app that runs as administrator.** While its window is in front, Windows hides your key presses from other apps and lets them type nothing there. Start and stop from the tray icon instead: Bloodhush then puts the text on the clipboard, and you press Ctrl+V.

## In a terminal

The app can also work without a window, for example turn a recording into text. In PowerShell:

```powershell
cd $env:LOCALAPPDATA\Programs\Bloodhush
.\bloodhush --help
.\bloodhush --transcribe C:\path\to\recording.wav
```

All commands are on the page [Command line](command-line.md).

## Data

Settings, languages and the history of your texts are in `%LOCALAPPDATA%\app.bloodhush.desktop`. None of it is sent anywhere.

## Remove

Windows **Settings**, **Apps**, **Installed apps**, the **…** button beside **Bloodhush**, **Uninstall**. After you confirm, it asks whether your texts, settings and languages should go too. If you used the zip, switch off **Launch at Login** in **Settings**, press **Quit** in the menu of the icon, and delete the folder, then the folder named under [Data](#data).
