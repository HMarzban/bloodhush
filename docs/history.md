# What has been done so far

For people and AI agents who continue the work. What each version contains is in the [changelog](../CHANGELOG.md). Here is why it became so, and what was tried and given up. Rules and open problems are in [`AGENTS.md`](../AGENTS.md).

## Timeline

| When | What | What it taught |
| --- | --- | --- |
| 30 December 2026 | First version, then called Lede: core in Blood, one Rust library for the system and TinyASR, pages in HTML | Two Rust libraries in one program clash, so there is one. Blood polls, the system never calls into it |
| 31 December 2026 | New name, new website. Public, with 1.0.0 for Mac and Linux | |
| 1 January 2027 | 1.0.1: about 30 repairs after tests in virtual Macs | Permissions and updates can only be judged on a clean system, not on the computer that built the app |
| 1 January 2027 | Linux users report that they can do nothing: the app opens in the browser. On processors without AVX2 it ends at once | CI had tested that browser mode and passed. Nobody had looked at a Linux desktop as a person does |
| 2 January 2027 | 1.1.0: Linux and Windows are apps of their own. The browser mode is gone | See below |
| 2 January 2027 | Also in 1.1.1: the speech engine is the TinyASR of 1 January | A word said alone, such as "stop", often gave nothing, and no test of ours had ever said one word alone. Now one does |
| 2 January 2027 | 1.1.1: about 30 repairs from the tests of 1.1.0, less work for the processor, and a build whose tools are fixed | Faults that need many dictations, or a real log-in, do not show in a short test. The display stood still from the second dictation on, and memory grew for hundreds |
| 2 January 2027 | 1.2.0, **in work, not released**: the text follows the language of the speaker | A word error rate of 34.5 % in mixed speech fell to 11.4 %. TinyDictate had shown that the same engine can do it |
| 2 January 2027 | 1.2.0, **in work, not released**: recordings are written in parts, several at once, each in its own language | 22 minutes took 16.8 s and take 2.8 s, with less work for the processor: one pass spread over several cores had lost much of it to waiting |
| 2 January 2027 | 1.2.0, **in work, not released**: a receipt for every text and for the app | The app package had never said what it may use, so the compiler would have let it open a connection. Nobody noticed until a page was to say that none of the parts can |
| 2 January 2027 | 1.2.0, **in work, not released**: the known faults of 1.1.1 repaired, then tried in guests. Commit & Return now presses Return, and two quick dictations both arrive | The app in front reads the clipboard later than the keys reach it. Two testers had passed Commit & Return: they took a new line for "sent" |
| 2 January 2027 | 1.2.0, **in work, not released**: the floating display on the Mac no longer grows, 34 MB after 60 dictations instead of 101 | An inherited CSS value, set 20 times a second, made WebKit keep a style for every element below. Our first guess, the messages to the page, was wrong, and a measurement showed it |
| 2 January 2027 | CI in parallel jobs: 4 to 5 minutes instead of 12.7. Rules for tests, and the testers' drivers, are in the repository | A strange time is a finding. Speech took 170 s on an emulated processor: short recordings had lost all threads but one, and all our measurements had been long ones |

## Decisions that still hold

- **Never a browser.** Without a window the app says why and ends. `--ui-server` is for developers.
- **Linux runs on X11, also in a Wayland session.** Only there can the floating display be placed, stay on top and leave the keyboard to the app in front. GTK and WebKitGTK are loaded when a window is wanted, so the command line works on a server.
- **Linux is built on Ubuntu 22.04** for the sake of older systems, and Linux and Windows for processors without AVX2.
- **What ships is what was tested.** The release takes the very files that passed CI. Every step of a release also runs in the trial, because a step that only a real release runs is untested.
- **A locked screen ends a dictation** and the key does nothing behind it. A meeting goes on. Up to 1.0.1 the microphone stayed on.
- **Following the language replaces only the newest words.** What was written before a change never changes again, and nothing is corrected in the other app after it was pasted. A language is never downloaded by itself.
- **Two language models in memory, no more**, apart from the pinned ones.
- **A recording is cut in its pauses, about every 30 s, and each thread writes a part alone.** One core stays free, a dictation stops all of them at once, and the page shows one bar and one percentage: nobody can do anything with the parts. Text is only added at its end.
- **A receipt holds only what was measured.** No zero and no dash for what is not known, no number worked out from a table, no totals about the person, no mark of good or bad. What is copied has no words, file names or addresses in it. Memory and processor time are read at the steps of the work, never by a clock.
- **Text that cannot be pasted is not lost.** It is in History or on the clipboard, and the app says so.
- **Our changes to TinyASR stay when it is upgraded.** [`NOTICE`](../NOTICE) names the files. An upgrade counts only after the same recordings went through the old and the new engine: short phrases, sentences cut in the middle, ordinary speech in several languages, processor time and memory.
- **The app plays its sounds itself** on the Mac and on Linux, on a thread of its own. Only Windows lets the page do it.
- **Cancel and Commit & Return** take only Esc, Enter and function keys. While somebody speaks they are kept from the app in front on Windows, on X11, and on a Mac with Accessibility for all apps. Everywhere else that app gets them too, so they must not write anything there.
- **The compiler is checked** against `scripts/blood.sha256`, and build steps are fixed to a commit.
- **At most four threads for a dictation** by default. More gain nothing and cost processor time.

## Tried and given up

- **`cpal` on the Mac:** it kept the microphone open after a stop.
- **Link time optimisation in the Rust library:** Apple's linker cannot read the result.
- **Recording Fn as a shortcut:** macOS hides it from the page, and hearing it there would put everybody's key at risk.
- **Skipping the engine's last pass** when nobody spoke since the one before: faster, but 10 of 200 texts changed.
- **Only TinyASR's own cure for short phrases**, which puts 0.3 s of quiet before the speech: in 1 of 313 recordings it silenced a whole sentence. So the engine also tries without it, last.
- **Sounds from the page on Linux:** WebKit wakes its sound device on the thread that draws. When the sound server did not answer, the window and the floating display stood still for good: 10 of 10 starts in a closed X11 session, never seen in GNOME.
- **Changing the page so that its memory does not grow:** it looked right for 100 dictations and failed at 300. The cause is WebKit's collector, which skips old elements; a setting of WebKit repairs it.
- **Listening for the language more rarely** once it is sure: 3 % fewer questions and more wrong words in two of five pairs.
- **Threads for recordings in the "utility" class of macOS,** so that they step back by themselves: it took 15.5 s instead of 3.6 s. They hold still during a dictation instead.
- **Parts of 60 or 90 s:** not more accurate than 30 s, and the last threads work alone for longer.
- **Asking the system for freed memory** (`malloc_zone_pressure_relief`): it gives back nothing. Blocks from 64 KiB up have their own pages instead.
- **Staying with the language spoken before** when a short phrase is unsure: fewer mistakes while nothing changes (29 to 6 %), far more after a change (33 to 85 %). Weighting it 2 to 20 times only moved the mistakes as well.
- **Telling the second key listener on the Mac about a key beforehand,** against an Escape that reached the app in front twice: in 1,600 keys that listener always had the key first, so there was nothing to repair.
- **One beam instead of four:** 5 to 20 % faster, with more wrong words.

## How it is tested

- **On every push, on every branch:** tests in Blood and Rust, and the packages are installed, opened and used on Linux and Windows by CI.
- **On `main`, on pull requests and for a release, also:** 30 dictations in a row on Linux, for memory and the floating display, and speech on emulated old processors.
- **Not by CI:** whether a pasted text arrives in another app. Only the guests show that, with the drivers in [`tests/lab`](../tests/lab/README.md). The rules for a check are in [`tests/README.md`](../tests/README.md).
- **Before a release:** people's paths by hand in virtual machines: macOS 15.7 and 27.3, Ubuntu 24.04 with Wayland and X11, Windows 11. KDE Plasma 5.27 and Xfce 4.18 for 1.1.0.
- **Never yet:** a physical Linux or Windows computer, Windows 10, Plasma 6, several monitors, real or Bluetooth microphones in a planned test. [Reports](https://github.com/HMarzban/bloodhush/issues) help.
