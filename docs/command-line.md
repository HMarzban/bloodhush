# Command line reference

Bloodhush is one program. Without a command it opens the app. With a command it does one task and ends, except for `--ui-server`, which runs until you stop it.

## Where the program is

| Installation | Program |
| --- | --- |
| macOS, in Applications | `/Applications/Bloodhush.app/Contents/MacOS/bloodhush` |
| Linux, with the `.deb` | `bloodhush` |
| Linux, unpacked | `./bloodhush` in the unpacked folder |
| Linux, after `./install.sh` | `~/.local/bin/bloodhush` |
| Windows, with the installer | `%LOCALAPPDATA%\Programs\Bloodhush\bloodhush.com` |
| Built from source | `./out/bloodhush` |

The examples below use the program built from source. On another installation, use its path from the table.

## Commands

| Command | What it does |
| --- | --- |
| No command | Opens the app |
| `--download-model <pack-id\|all-core>` | Downloads a [model](#models), checks its SHA-256 value and unpacks it |
| `--transcribe <file>` | [Transcribes a recording](#transcribe-a-recording) to standard output |
| `--doctor` | Prints [diagnostics](#diagnostics) and changes nothing |
| `--self-test` | Checks the engine, the native library and the model catalog |
| `--toggle` | Starts a dictation in the running app, or ends it. For a key of your own on Linux and Windows. |
| `--quit` | Ends the running app, on Linux and Windows. A dictation is saved first. |
| `--ui-server` | For developers: serves the interface on `127.0.0.1` and prints its address |
| `--version`, `-V` | Prints the version |
| `--help`, `-h` | Prints the usage |

`--ui-dir <dir>` loads the interface from another folder, when you open the app or run `--ui-server`. `--port <number>` sets the port of `--ui-server`. The default, `0`, takes a free port.

## Models

```bash
./out/bloodhush --download-model all-core
```

`all-core` downloads 38 MiB: the language pack `en-ru-uk` (English, Russian, Ukrainian) and three helper models.

| Helper model | Purpose |
| --- | --- |
| `silero_vad` | Detects speech. Every transcription needs it. |
| `tinylid` | Detects the language, for `--lang auto` |
| `tinypar` | Splits long texts into paragraphs |

For another language, pass the ID of its pack. All IDs and language codes are in the [model catalog](../packages/core_models/src/catalog.blood). When a pack is missing, `--transcribe` prints the command that downloads it.

Models go to the folder `models` inside the [data folder](../README.md#privacy-and-network) of the app. `--model-dir <dir>` chooses another folder, for `--download-model` and for `--transcribe`.

## Transcribe a recording

```bash
./out/bloodhush --transcribe talk.m4a --lang auto --format srt
./out/bloodhush --transcribe talk.wav --lang en --context "TinyASR, Blood"
```

On macOS the file can have any of the [supported input formats](../README.md#features). On Linux and Windows it must be WAV. The text goes to standard output. Everything else goes to standard error: errors, `LANG_DETECTED` with each language that was found, and how long the work took, such as `WRITTEN 1320.0 s of sound in 2.8 s`.

The recording is cut in its pauses, and the parts are written at the same time. With `auto`, each part is written in its own language. When a recording breaks off, you get the text up to there and a message that says how far it was read.

| Option | Default | Meaning |
| --- | --- | --- |
| `--lang <code>` | `en` | Language of the recording. `auto` finds it among the installed languages, and follows it when it changes. |
| `--format <format>` | `txt` | `txt`, `md`, `srt`, `vtt` or `json` |
| `--profile <profile>` | `raw` | Text cleanup: `raw`, `code`, `chat`, `email`, `terminal` or `meetings` |
| `--context <phrases>` | None | Names and terms the engine should expect, separated by commas |
| `--context-score <number>` | `1.3` | Weight of the context, from 0 to 10 |
| `--beam <number>` | `4` | Search width, from 1 to 4. A lower value takes less time. |
| `--threads <number>` | `0` | Parts written at the same time, up to 32. `0` leaves one core free and takes at most 12. Each needs about 10 MB of memory. |
| `--low-cpu` | Off | Uses a beam of 1, and writes one part at a time unless you set `--threads` |
| `--no-para` | Off | Does not split the text into paragraphs |

## Diagnostics

```bash
./out/bloodhush --doctor --plain
```

`--doctor` shows the version, the permissions, the microphones, the state of the stored files and the installed models. It only reads. The output leaves out your user name, your texts and the names of your microphones. It shortens your home folder to `~`.

`--plain` is the default and prints ASCII text. `--json` prints the same report as JSON. `--doctor` accepts no other option.

On macOS, a program started from a terminal sees the permissions of the terminal. To see those of Bloodhush, run:

```bash
open -n -W -a Bloodhush --stdout /tmp/doctor.txt --args --doctor
cat /tmp/doctor.txt
```

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success. For `--doctor`: no issues. |
| `1` | The command failed, for example because a model is missing. For `--doctor`: it found an issue. |
| `2` | An argument is not valid, or `--transcribe` could not load a model |
| `3` | `--transcribe` could not read the recording |
| `4` | `--transcribe` stopped during recognition |
