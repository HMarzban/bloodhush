# Changelog: native/host

## [1.2.0] - in work

### Added

- `lede_lid_hear`: voiced samples, the likeliest of the chosen languages, the likeliest of all and the probability of one language, from one pass of the speech detector and one of the model. 8 ms for 2 s of sound on an M5 Max, on one thread: two threads finish in 5 ms and cost a third more processor time. In the engine: `Model::pick` and `tinylid_pick`.
- `lede_recording_*` (`src/recording.rs`): threads that read, listen and write parts of a recording at the same time, and give the texts out in order, with paragraphs across the parts. They keep the sound as 16-bit values and only as far as it is needed. A pause takes effect inside a pass of the model: 200 ms later the process uses no processor time. Closing one returns at once; the models are free 0.1 s later.
- `lede_asr_all_cores`, `lede_asr_busy`.
- `src/measure.rs`: memory, processor time, the name of the processor and the size of the app, asked from macOS, Linux or Windows. The memory is the number that the system's own tools show. `lede_shim_measure`, `lede_shim_processor_name`, `lede_shim_app_bytes`, `lede_shim_now_ms`.
- `lede_shim_download_servers`: every server that a download asked, also those it was passed on to.
- `src/wav.rs`: WAV piece by piece, with the same values as before.

### Changed

- `tinyasr`: `par::alone` makes a thread run its passes by itself, with a small pool of buffers of its own; `Paragraphs` is taken out of `Transcription`, so that texts from several passes get their paragraphs together.
- The last part of a recording takes all threads (`par::spread`), because the others have nothing left to do. Without this, a recording short enough to be one part was written by one thread: 60 s of sound in 1.75 s instead of 0.83 s on an M5 Max, and on an emulated processor two to three times slower than 1.1.1. A pause never falls within a step that several threads share.
- A part of a recording that cannot be written no longer ends the recording: `lede_recording_info` has `lost`, `lost_from` and `lost_to`.
- Local Rewrite: `LEDE_ERR_NETWORK` when nobody listens at the address, so the app knows that the text was not given away.
- `lede_asr_free` and `lede_lid_free` wait for a pass that is running, 5 s at most.
- macOS: blocks from 64 KiB up have their own pages (before: 256 KiB). A dictation has 16 MB less and costs 2 % more processor time.

### Removed

- `lede_asr_file_*`.

### Fixed

- `lede_shim_keys_keep`: keys that the app in front does not get while somebody speaks. macOS: a second event tap, switched on only then, and only with permission for every app. Windows: in the keyboard hook. X11: grabs, given back at the end.
- macOS: the window of the display asks the page what is under the pointer and lets clicks through where nothing is drawn.
- Windows: Enter or a shortcut of Bloodhush held for longer than half a second no longer reaches the app in front with its repeats, and Alt+Shift+D held no longer switches Hands-Free on and off.
- `LEDE_INJECT_FLAG_RETURN`: Return after the paste, 120 ms later on macOS, 150 on Windows, 60 on X11.
- Linux: the icon sends `PropertiesChanged` with its new values. GNOME's extension asks for them only when its shell is at rest, and a moving display on X11 keeps it busy.
- Linux, GNOME on Wayland: one repeat of the shortcut followed by silence is a press of its own (`HeldKey::silence`). GNOME repeats a held shortcut and never says when it is let go.
- Linux, X11: `LEDE_INJECT_LATER` also while a key of ours is down. The paste used to give up after 1.5 s and only copied the text.

## [1.1.1] - 2027-01-02

### Changed

- TinyASR at `82df8aaa`, before `c2e03f26`. From upstream: the decoder starts as in training (#165), greedy search stands in when the beam lost most of the text, unfinished frames of the live model are left out (#162), a long open region is cut at the last sure sentence end, and the first word after a cut is kept.
- `hear.rs` stays. It also tries the audio without the quiet before it, last: upstream now always puts 0.3 s there, and in 1 of 313 clips cut inside speech that silenced a whole sentence.
- The engine no longer runs the live stream to its end when the key goes up. Its words were thrown away at once.
- `threads = 0` means the fast cores, but four at most. More gained nothing, neither for a file nor for the last step of a dictation.

### Fixed

- One word said alone came back empty. `tests/lost_span.rs` checks it with the real model.
- The engine writes nothing on a recording with less than 0.2 s of sound above -80 dBFS (`hear::sounds`). On the app's own start sound in digital silence, `82df8aaa` wrote sentences: 86 of 1,200 made-up cases, now none. The shortest word measured has nearly twice as much sound.
- macOS: the panel of the floating display takes the keyboard while its search is open, and the app in front stays in front.
- macOS: every page of the window accepts a dropped file.
- macOS: Option+Escape is reserved while Option is held and the microphone is on. The listener itself still only listens.
- macOS: no paste into Finder unless a name is being edited there.
- Linux: `lede_shim_play_earcon` plays the sounds of the app, on a thread of its own through PulseAudio's library, or ALSA without a sound server (`src/audio/cue.rs`). WebKit woke its sound device on the thread that draws, and waited there for ever when the server did not answer.
- Linux: WebKit starts with `JSC_useGenerationalGC=0`, so that its collector looks at old elements too. It is a setting for developers of WebKit; `tests/linux/memory.sh` shows if a later version drops it.
- Linux: the window waits for GNOME Shell before it is first drawn, keeps its place and size, and knows Ctrl+W and Ctrl+Q.
- Linux: a notification for a text that was only copied, when there is no floating display.
- Linux: no endless loop when the display server goes away during the start.

## [1.1.0] - 2027-01-02

### Added

- Linux: windows, floating display and file dialogs with GTK 3 and WebKitGTK 4.1 (`csrc/linux_ui.c`), loaded with `dlopen` when a window is wanted, so that the command line needs neither.
- Linux: the key through XInput2 on X11, the GlobalShortcuts portal, or a shortcut of GNOME. Pasting with XTest or the RemoteDesktop portal, and a clipboard without other tools (`csrc/linux_input.c`).
- Linux: an icon for the top bar over D-Bus (`csrc/linux_tray.c`), one running copy over a Unix socket, launch at login.
- Linux: the real microphones through PulseAudio's library when it is there, also with PipeWire, otherwise one entry for each card of ALSA.
- Windows: windows with WebView2, the key with a keyboard hook, pasting with `SendInput`, tray, launch at login, one running copy over a named pipe.
- C ABI: `lede_shim_key_mode`, `lede_shim_key_setup`, `lede_shim_key_label`, `lede_shim_control_send`, `lede_shim_tell`.
- `lede_shim_hotkey_hold_back` works on X11 too, and returns a bit for each chord that another program has already.

### Fixed

- Windows: no crash (`0xc0000005`) when the thread that asked first for sound devices has ended. On a computer without any, COM unloaded the library that the next question jumped into.
- Linux: opening the microphone takes 7 to 9 ms instead of 19 to 34, measured in a virtual machine.
- Linux: a copied password keeps the mark that tells clipboard managers not to store it, when it comes back after a dictation.
- Windows: keys that write something leave the key thread without their name, as on Linux, unless Ctrl, Alt or Win is held.
- Windows: the app's own shortcuts with Ctrl, Alt or Win do not reach the app in front. "System default" is in the list of microphones. A window remembered from a larger screen opens inside the one that is there.
- Windows: the keys do nothing on the lock screen. Linux on X11: the same.
- Linux on X11: the letter of a chord no longer lands in the text. The chord is grabbed on the screen, and with Super also on the window in front, because GNOME passes the key on past every grab on the screen.
- Dropped files and folders reach the page also when they are no recordings, so that it can say so.
- Linux: a log-out saves the running dictation also when the display server goes away first.
- Linux: WebKit cleaned up the memory of the window only near 1 GB. The limit is lower now.
- macOS: a lock of the screen (`com.apple.screenIsLocked`) sends `LEDE_TRAY_CMD_LOCKED` and forgets the held keys. The state is asked once more right before a paste. A display that only sleeps changes nothing.
- macOS: "System default" is in the list of microphones. The window comes back to the front after a file dialog.

## [1.0.1] - 2027-01-01

### Fixed

- macOS 27.3 can allow Accessibility for single apps. `src/paste_policy.rs` decides from three answers of the system (everywhere, somewhere, in the app in front). Where the app in front is allowed, the text is pasted and the old clipboard comes back. Where it is not, but some app is, Cmd+V is sent so that macOS can ask, the text stays on the clipboard, and the answer is `LEDE_INJECT_TRIED`: "Ask First" and "not on the list" look the same to an app. macOS 15 to 27.2 know only everywhere or nowhere. macOS 15 remains the oldest supported version.
- With its own window in front the app does not paste (`LEDE_INJECT_OWN_WINDOW`).
- `lede_shim_perm_status` answers `LEDE_PERM_CHOSEN_APPS` for pasting in chosen apps.
- A space goes before the text when the character before the cursor is known and is a letter, a digit or the mark that ends a sentence. Scripts without spaces get none.
- Input Monitoring: `CGPreflightListenEventAccess` keeps its first "no" until the app is started again, and a tap for modifier keys is created even without the permission. A listen-only tap for `KeyDown` is refused without it, so that is the check now. A listener that started without the permission is replaced as soon as it is given.
- The microphone counts as allowed once a sample that is not zero has arrived. macOS does not always tell a running app.
- Quit from the system (Quit & Reopen, logging out, AppleScript) is answered only after the dictation is saved: the event is suspended, and the reply is sent at the end of the process or with the refusal. Before, the answer was always "cancelled".
- A menu bar: About, Hide and Quit; Edit; Window.
- `lede_internal_push_ipc` wakes the main loop, so a request of the page no longer waits for the next event. An idle app still uses no measurable processor time (0 ms in 25 seconds).
- A click on the floating display works the first time, also while another app is in front.
- Only `AXIsProcessTrusted` decides about pasting. `CGPreflightPostEventAccess` keeps its first yes on macOS 15 to 27.2, also after the permission is taken away.
- macOS: Cmd+Q is reported once, so that the app can stay open when the last dictation could not be saved.
- Linux: the text is copied and stays on the clipboard. Before, with `xdotool` installed, the app pressed Ctrl+V in its own browser page and then put the old clipboard back.
- Linux: the local server answers only programs of the user who started the app. It asks the kernel whose connection it is, and a connection that its owner has already closed counts as nobody's, also when root runs the app. On the Mac this check is missing, but only `--ui-server` opens a local address there.
- The local server gives the place of a closed event stream to the next one, also while the app is idle.
- The floating display is shown once the page has drawn its new state at its new size (`__HUD_SETTLED__`), or after 250 ms. Before, the last picture of the hidden panel was seen for a few frames.
- A write to a program that has ended fails and no longer ends the app (`ignore_sigpipe`): `main` belongs to Blood, so Rust does not do it for us.
- A read that a signal interrupts is tried again, in downloads, in the answer of the rewriting model and after a refused request.
- A refused request gets its answer. Before, the connection could be reset while the sender was still writing, which also made a test fail now and then on Linux.
- The window of the resting notch is as small as the shape that is seen, so clicks beside it reach what is below. The page inside keeps 560 by 180 points (`LedeHudContainer`), and hears the size of its window through `__HUD_SIZED__` and the place of the pointer through `__HUD_POINTER__`: WebKit follows the pointer only in the key window, which a floating display never is.

## [1.0.0] - 2026-12-31

The first public release. See the [main changelog](../../CHANGELOG.md). What this part contains:

- One Rust library with a changed copy of TinyASR (API v10) and the layer to the system. Blood polls it, and no foreign thread calls into Blood.
- TinyASR: the decoder could fall silent in the middle of speech and lose up to 20 seconds of words, in files and live. This is now noticed, and the piece is decoded again. With `--beam 1`, the words wrong in the 59.5 second test clip went from 26.85% to 0.67%. Peak memory for that clip went from about 248 to about 121 MiB in the engine's own before and after test. Four buffers that could grow without limit now have one.
- macOS: the microphone runs through `AudioQueue`, so the orange dot goes out as soon as recording stops. MP3, M4A, FLAC and more are read by the system.
- macOS start: permissions, sound and the window title are asked for in the background. The first answer of `--ui-server` came after 10 ms instead of 116 ms in a before and after test.
- Downloads over HTTPS from Hugging Face only, with checked redirects. New error codes `LEDE_ERR_NETWORK` and `LEDE_ERR_NO_SPACE`.
- The local server takes requests from its own page only.
