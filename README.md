# Bloodhush

Bloodhush is an open source desktop app that turns speech into text at your cursor.

Hold a key, speak, and let go. Bloodhush transcribes the speech on your own computer and puts the text into the app you are writing in. It is for people who want to dictate without an account or a cloud service. It also transcribes recordings. The app is written in [Blood](https://blood-lang.org/) and recognises speech with [TinyASR](https://github.com/dkaraush/tinyasr), an open speech engine whose models Telegram publishes.

<a href="https://hmarzban.github.io/bloodhush/film.mp4">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/film/still.jpg">
    <img src="docs/film/preview.webp" width="100%" alt="Scenes from the Bloodhush film, without sound. A printing press stamps the words: Stop typing. Hold a key. Say it. Let go. It hears a sentence, guesses, and prints it: Dear keyboard, it's not you, it's me. I found someone who listens. At the end a small round red figure says shh and puts the cursor into the name Bloodhush.">
  </picture>
</a>

[Film with sound, 49 seconds](https://hmarzban.github.io/bloodhush/film.mp4) · [Website](https://hmarzban.github.io/bloodhush/) · [Download](https://github.com/HMarzban/bloodhush/releases/latest) · [Changelog](CHANGELOG.md)

## Status

The current version is 1.1.1, from 2 January 2027. Bloodhush has been public since 31 December 2026, so expect rough edges.

| Platform | Support | What works | Start here |
| --- | --- | --- | --- |
| macOS 15 or later, Apple silicon (not Intel) | Supported | Everything on this page | [Install on macOS](#install-on-macos) |
| Linux x86_64: Ubuntu 22.04, Debian 12 or newer | New in 1.1.0, tested in virtual machines only | Dictation in every app, WAV recordings | [Linux guide](docs/linux.md) |
| Windows 11, x86_64 | New in 1.1.0, tested in virtual machines only. Windows 10 is not tested | Dictation in every app, WAV recordings | [Windows guide](docs/windows.md) |

## Features

**Dictation**

- Hold the key while you speak, or tap it to start and tap again to stop.
- The text appears while you speak and is corrected as the sentence goes on.
- If Bloodhush may not paste into an app, the text goes to the clipboard.

**Languages**

- 75 languages in 94 script and dialect variants.
- Each language pack is one download of about 29 to 38 MiB. Some packs hold several languages.
- Bloodhush can detect which of your installed languages you speak. This needs a helper model of 3.7 MiB.
- Go on in another of these languages, and the text follows. What was written before stays. The app needs about two seconds of speech to hear the change, so single foreign words stay in the language around them.

**Text**

- Six profiles set the cleanup: code, terminal, chat, mail, meetings, and word for word. Bloodhush picks one from the app in front. With the meetings profile, the text stays in Bloodhush and is not pasted.
- Cleanup removes English filler words and applies spoken corrections such as "scratch that".
- A dictionary replaces words, snippets insert saved text, and context terms tell the engine which names to expect.
- Local Rewrite, off by default, sends the text to a language model on your own machine.

**Recordings**

- Input on macOS: WAV, MP3, M4A, AAC, FLAC, ALAC, AIFF, CAF, MP4 and MOV. On Linux and Windows: WAV.
- Long recordings are written in parts, several at once. Each part gets its own language. A dictation in between stops the work until you are done.
- Output: plain text, Markdown, SRT or VTT subtitles, or JSON.

**App**

- Every text has a receipt: how long you waited, or how fast a recording was written, and what that took of your computer. All of it is measured on your machine, and **Copy Receipt** leaves your words out.
- The macOS download is 2.3 MB and needs no other software. On Linux and Windows the app uses the web view of the system.
- Six display styles show the dictation. One is built for the MacBook notch, and one uses only the icon in the bar of the system.
- There are six colour themes.

## Install on macOS

You need a Mac with Apple silicon and macOS 15 or later.

1. Download `Bloodhush-macos-arm64.dmg` from the [latest release](https://github.com/HMarzban/bloodhush/releases/latest) and drag Bloodhush to Applications.
2. Open Bloodhush. macOS blocks it, because Apple has not notarized this build. Press **Done**, not **Move to Trash**.
3. In System Settings, open **Privacy & Security**, scroll down to **Security** and press **Open Anyway**. Confirm with **Open Anyway** and your password.
4. Allow the microphone, Input Monitoring for the key, and Accessibility for pasting. Then download a language.

The [macOS guide](docs/install-macos.md) explains each permission, the choices on macOS 27.3, updates, removal and [troubleshooting](docs/install-macos.md#troubleshooting). macOS repeats steps 2 and 3 after every update.

## Install on Linux and Windows

- **Ubuntu and Debian:** download `bloodhush-linux-x86_64.deb` and open it. The [Linux guide](docs/linux.md) has the archive for other systems and says what each desktop needs.
- **Windows:** download `bloodhush-windows-x86_64-setup.exe` and open it. Windows warns once, because the file is not signed: choose **More info**, then **Run anyway**. The [Windows guide](docs/windows.md) has the details.

Both are in the [latest release](https://github.com/HMarzban/bloodhush/releases/latest).

## Usage

Put the cursor where the text should go, hold the key and speak. Let go, and the text appears. The key is the right Option on macOS, the right Ctrl on Windows and on Linux with X11, and Ctrl+Alt+Space on Ubuntu with Wayland. You can choose another key in **Settings**, under **Shortcuts**.

To transcribe recordings, open **Dictate**, choose **Files** and drop them there. Finished texts are in **History**, where you can copy or export them:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/history-dark.webp">
  <img src="docs/images/history-light.webp" width="100%" alt="The History page of Bloodhush with three transcribed recordings. The open one shows its text, the word timestamps, and buttons to copy it or export it as txt, md, srt, vtt or json.">
</picture>

<sub>Bloodhush 1.0.1 with three recordings of computer voices.</sub>

The app is also a command line program:

```bash
cd /Applications/Bloodhush.app/Contents/MacOS
./bloodhush --download-model all-core    # one language pack and the helper models, 38 MiB
./bloodhush --transcribe ~/talk.m4a --lang auto --format srt
```

The [command line reference](docs/command-line.md) lists every command, option and exit code.

## Performance

Measured with Bloodhush 1.0.0 on an Apple M5 Max, on the processor only, with a computer voice. Each time is the median of three runs and includes loading the model.

| Speech | Time | Speed | Peak memory | Word error rate |
| ---: | ---: | ---: | ---: | ---: |
| 5.38 s | 158.8 ms | 33.9 times real time | 93.0 MiB | 0.00% |
| 28.24 s | 402.6 ms | 70.1 times real time | 117.5 MiB | 2.78% |
| 59.53 s | 819.6 ms | 72.6 times real time | 125.4 MiB | 0.67% |

In a sentence full of technical names the word error rate was 41.18%, and 5.88% with the names given as context. All clips are in one language. We have not measured accents or noisy rooms. The [results page](docs/benchmarks/results.md) has every run and the commands to repeat them.

## Privacy and network

Bloodhush has no account and no telemetry, and it works without internet after the language download. It does not keep the sound.

On macOS, your settings, languages and the history of your texts are in `~/Library/Application Support/app.bloodhush.desktop`. On Linux and Windows they are in the folder named in the guide for [Linux](docs/linux.md#data) or [Windows](docs/windows.md#data). Settings and history are plain files, without encryption. Bloodhush also reads the name of the app in front and the title of its window, to choose the profile and to help recognition. Both stay on your computer.

**Settings**, **Receipt** lists every download with the servers it came from, and what the app uses on your computer.

Bloodhush makes two kinds of connection:

| Connection | When | Protection |
| --- | --- | --- |
| [huggingface.co](https://huggingface.co/TelegramMessenger/TinyASR) and the file servers it redirects to | You download a language or helper model. The voice detector comes with your first language. | Each file is checked against a SHA-256 value in the source before it is opened |
| A model server on your own machine | You turned on Local Rewrite, or you pressed its shortcut, Option+Shift+Space | Only `127.0.0.1`, `localhost` and `[::1]` are accepted |

## Architecture

```mermaid
sequenceDiagram
    actor You
    participant Host as Native library (Rust)
    participant App as App logic (Blood)
    participant UI as Window and display (JavaScript)
    You->>Host: Hold the key
    App->>Host: Poll key events
    App->>Host: Start the microphone
    loop While you speak
        App->>Host: Read sound and pass it to TinyASR
        Host-->>App: Text so far
        App->>UI: Show the live text
    end
    You->>Host: Let go of the key
    App->>Host: Poll key events and finish the session
    Host-->>App: Final text
    App->>App: Clean up the text
    App->>Host: Paste
    Host->>You: Text at the cursor
```

Blood code makes the decisions: shortcuts, text cleanup, storage and model checks. One Rust library holds TinyASR and talks to the system, and the interface is plain HTML, CSS and JavaScript. Blood only ever polls the Rust library, so no foreign thread calls into Blood code.

| Folder | Contents |
| --- | --- |
| [`packages/`](packages/) | The app in Blood: shortcuts, text cleanup, model catalog, storage, control, command line. No `std.Unsafe`. |
| [`native/host/`](native/host/) | The Rust library: TinyASR, microphone, windows, keys, pasting, downloads. |
| [`ui/`](ui/) | The window and the floating display. No build step. |
| [`website/`](website/), [`design/instruments/`](design/instruments/) | The website and its source. |
| [`docs/`](docs/README.md) | Guides, measurements, research and design notes. |

Code symbols use `lede`, the earlier name of the app.

## Build from source

You need:

- **Blood 0.0.28:** `curl -fsSL https://blood-lang.org/install.sh | BLOOD_VERSION=0.0.28 sh`
- **Rust 1.88 or later**
- **Python 3**, and **Node.js** for `make test`
- **On macOS:** the Xcode command line tools (`xcode-select --install`)
- **On Linux:** `clang` 16 or later, `pkg-config`, `libasound2-dev` and `libwebkit2gtk-4.1-dev`

Run in the repository folder:

```bash
make stage        # build the Rust library and copy it into the Blood package
make build        # build the app: out/bloodhush
make self-test    # check the engine, the native library and the model catalog
make run          # open the app
```

`make package-macos` builds `out/Bloodhush.app` and the disk image. An app you built yourself opens without the macOS warning. The Makefile finds Blood in `~/.blood/bin`. For Windows, follow the steps in [`ci.yml`](.github/workflows/ci.yml).

## Known limitations

- The macOS build is not notarized. After every update, macOS blocks the first start and drops the permissions.
- Nobody has tried the Linux and Windows apps on a physical computer yet. Please [report](https://github.com/HMarzban/bloodhush/issues) what you see.
- On Linux and Windows, recordings must be WAV.
- Bloodhush finds the language once, at the start of a dictation or a file. What is said in another language after that comes out wrong.
- The Windows files are not signed.
- When a history or settings file is damaged, the app keeps what it can read but does not tell you.

The [changelog](CHANGELOG.md#known-issues) lists the known issues of each version.

## Contributing and support

Report bugs and ask questions in the [issues](https://github.com/HMarzban/bloodhush/issues). The output of [`--doctor`](docs/command-line.md#diagnostics) helps with a bug report and contains no personal data.

To change the code, start with [`AGENTS.md`](AGENTS.md): it has the rules, the commands and the map of the code. To test a change, run `make stage`, then `make check lint test test-asan`. These targets cover the Rust and Blood tests that CI runs on macOS. The rules for a new test are in [`tests/README.md`](tests/README.md).

## Licence and credits

Bloodhush is under the [Apache License 2.0](LICENSE).

- **TinyASR:** Bloodhush contains a changed copy, under Apache 2.0. [`NOTICE`](NOTICE) lists the changes.
- **Models:** the TinyASR models are under Apache 2.0 and Silero VAD is under MIT.
- **Website fonts:** [SIL Open Font License](website/OFL.txt).
- **Other components:** [`THIRD-PARTY-LICENSES.txt`](packaging/THIRD-PARTY-LICENSES.txt).
- **Film:** written in Blood with [Bloodshot](https://github.com/anomalyco/bloodshot). The voice is a computer voice, [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M). Bloodhush 1.0.1 wrote the guesses in the window of the press for that voice, cut off at each moment. The press is a drawing, not a screen recording.

Bloodhush is an independent project. It is not made, endorsed or supported by Telegram, the authors of TinyASR or the makers of the Blood language. The small red figure in the film is our own model, a nod to the character in the film of the Blood language.
