# Bloodhush

**A dictation app written in [Blood](https://blood-lang.org/). It hears with [TinyASR](https://github.com/dkaraush/tinyasr), the small open speech engine whose models Telegram publishes.**

Hold a key, speak, let go: the text appears at your cursor. The speech is turned into text on your own computer. There is no account and no telemetry, and after the language download it works without internet.

- **75 languages** and 94 scripts and dialects, from Persian and Arabic to Japanese. One download of about 29 to 38 MiB each.
- **It can tell which language you speak** and switch by itself.
- **It writes down recordings** too: MP3, M4A, FLAC, WAV and more on a Mac, as plain text, Markdown, subtitles or JSON.
- **It knows where you type:** code, terminal, chat, mail, meetings, or word for word.
- **Your own words:** a dictionary, snippets, and phrases the engine should listen for.
- **Small:** the Mac app is a 2.2 MB download, with nothing to install besides.

## Install on a Mac

You need Apple silicon and macOS 15 or later.

1. Download `Bloodhush-macos-arm64.dmg` from the [latest release](https://github.com/HMarzban/bloodhush/releases/latest) and drag Bloodhush to Applications.
2. Open it. macOS says it could not verify Bloodhush, because this build is not notarized by Apple. Press **Done**, not Move to Trash.
3. Open System Settings, Privacy & Security, scroll down to Security and press **Open Anyway**. The button is there for about an hour after you tried to open the app.
4. Bloodhush asks for three permissions and then for a language:

   | Permission | What for | Without it |
   | --- | --- | --- |
   | Microphone | to hear you | no dictation, recordings still work |
   | Input Monitoring | to notice its key in other apps | start from the menu bar or the window |
   | Accessibility | to put the text at your cursor | the text goes to the clipboard |

The key is the right Option key: hold it while you speak, or tap it to start and tap again to stop. You can change it in Settings.

If a language does not download, check the connection and the free space on the disk (about 100 MB is plenty for one language), then press Retry.

**Checking the download:** put `SHA256SUMS.txt` from the release next to it and run `shasum -a 256 -c SHA256SUMS.txt --ignore-missing`.

**Updating:** Bloodhush never looks for updates by itself. To hear about them, choose Watch, Custom, Releases on GitHub. Then quit the app and replace it in Applications. macOS treats the new copy as a new app: if the key or the pasting stops working, remove Bloodhush under Privacy & Security from Accessibility and Input Monitoring, open it again and allow it again. Your texts, settings and languages stay.

**Removing:** delete the app and the folder `~/Library/Application Support/app.bloodhush.desktop`. That folder holds everything Bloodhush keeps: settings, languages and the history of your texts. The sound is not kept.

### Linux and Windows

There is a Linux file in the release (`bloodhush-linux-x86_64.tar.gz`). It is built and tested by GitHub Actions, but nobody has tried it on a real desktop yet. Without a native window, the app opens in your browser on `127.0.0.1`. Reports are welcome.

There is no Windows file yet: the code is here, but its tests crash on Windows.

## What goes over the network

- Language and helper models come from [huggingface.co](https://huggingface.co/TelegramMessenger/TinyASR) when you ask for them. Each file is checked against a SHA-256 value in the source before it is opened.
- If you turn on Local Rewrite, the text goes to a model server on your own machine. Addresses other than `127.0.0.1`, `localhost` and `[::1]` are refused.
- Nothing else.

## Build it yourself

You need:

- **Blood 0.0.28:** `curl -fsSL https://blood-lang.org/install.sh | BLOOD_VERSION=0.0.28 sh`
- **Rust 1.85 or later**
- **Python 3**, and **Node.js** for `make test`
- **macOS:** the Xcode command line tools (`xcode-select --install`). **Linux:** `clang`, `pkg-config` and `libasound2-dev`.

Then, in this folder:

```bash
make stage           # the native part, a Rust library
make build           # the app: out/bloodhush
make self-test       # does it start?
make run             # open it
```

`make package-macos` makes `out/Bloodhush.app` and the disk image. `make check lint test test-asan` runs what CI runs. The Makefile finds Blood in `~/.blood/bin` by itself. On Windows, see the steps in [`ci.yml`](.github/workflows/ci.yml).

An app you built yourself opens without the warning.

## From the command line

```bash
./out/bloodhush --download-model all-core          # English, Russian, Ukrainian and the helper models, 38 MiB
./out/bloodhush --transcribe talk.m4a --lang auto --format srt
./out/bloodhush --transcribe talk.wav --lang en --context "TinyASR, Blood"
./out/bloodhush --doctor --plain                   # what is missing? reads only
./out/bloodhush --help
```

## How it is made

| Folder | What is in it |
| --- | --- |
| [`packages/`](packages/) | The app in Blood: shortcuts, text cleanup, model catalog, storage, control, command line. No `std.Unsafe`. |
| [`native/host/`](native/host/) | One Rust library with TinyASR and the thin layer to the system: microphone, windows, keys, pasting, downloads. |
| [`ui/`](ui/) | The window and the floating display, in plain HTML, CSS and JavaScript without a build step. |
| [`website/`](website/), [`design/instruments/`](design/instruments/) | The website and its source. |
| [`docs/`](docs/) | Research, design notes and [measurements](docs/benchmarks/results.md). |

Blood only ever polls the native library, so no foreign thread calls into Blood code. On an Apple M5 Max, a clip of 59.5 seconds takes 0.82 seconds and 125 MiB of memory, on the processor alone. The clip is a computer voice.

Inside the code the app is called `lede`, its earlier name.

## Licence

Bloodhush is under the [Apache License 2.0](LICENSE). It contains a changed copy of TinyASR (Apache 2.0); [`NOTICE`](NOTICE) lists the changes. The TinyASR models are Apache 2.0, Silero VAD is MIT, and the fonts of the website are under the [SIL Open Font License](website/OFL.txt). The other licences are in [`THIRD-PARTY-LICENSES.txt`](packaging/THIRD-PARTY-LICENSES.txt).

Bloodhush is an independent project. It is not made, endorsed or supported by Telegram, the authors of TinyASR or the makers of the Blood language.
