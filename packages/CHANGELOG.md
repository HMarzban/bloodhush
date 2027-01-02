# Changelog: packages

## [1.2.0] - in work

### Added

- `core_models`: `LanguageFollower`, the rule that says when to listen for the language and where it turned. It opens nothing and asks nobody. After TinyDictate (MIT), see `NOTICE`.
- `lede_core`: `following.blood` puts its questions to the model, and on a turn opens a second recognizer and plays the last seconds to it again. `dictation.language_detected` has `turned`, `first` and `unopened`; `dictation.partial`, `dictation.final`, the snapshot and the records of History have `parts`. Each part is cleaned by itself. `asr.setConfig` takes `followLanguage`.
- `core_models`: `RecordingPlan` (`split.blood`) cuts a recording in its pauses and gives each part its language: the likeliest way through all stretches, where a change must be worth its cost. An unsure stretch is cut once more and asked again. Pauses after TinyDictate (MIT), see `NOTICE`.
- `lede_core`: `RecordingRun` (`recording.blood`) puts the plan's questions to the engine; `file_jobs.blood` has the queue, taken out of `controller.blood`. `file.again` puts a recording into the queue once more. `file.job_progress` has `paused`, `cancelled`, `langs`, `text`, `minutesLeft`, `lengthMs`, `workedMs`, `wasPaused`, `missing` and `readToMs`.
- `lede_core`: `receipt.blood` measures a text from its start to its end (`Meter`) and writes `receipt` into its record: `waitMs` and `put`, `writtenMs` and `pausedMs`, `processorMs`, `memoryBytes`, `models`, `givenTo`, `lostMs`, `readToMs`. A value that was not measured, or that holds other work too, is left out. `dictation.final` has it as well. `receipt.read` gives the numbers of the app.
- `core_store`: `downloads.ndjson`, one line for every file that was asked for, with every server and how it ended.
- `file.job_progress`: `parts`, `lost` and `keptToMs`. Work that breaks off goes to History as an unfinished text.
- `DesktopHost`: `measure`, `processor_name`, `app_bytes`, `HostError.NotReached`. `RawKeyEvent.waited_ms`: how long ago the key moved.
- `ui.openStudio` takes `settings/receipt`.
- `core_store`: History is searched by every language of a text.
- `tools/speak`: the real dictation and the real models on a recording, without window and microphone, for measurements.

### Changed

- `lede_core`: at most two unpinned language packs stay loaded; the one used longest ago goes first.
- `lede_app` has `caps`. Without them a package may use everything.
- `totalDiskBytes` is the size of the files that are there, not of the packed downloads.
- `AsrEngine.recording_*` replaces `file_*`, `detect_wav_language` and `transcribe_wav_file`. The command line uses the same `RecordingRun` as the app.
- `DesktopHost.inject_text` takes `press_return`, `https_download_poll` takes `take`, and `keep_keys` names the keys that are ours while somebody speaks.
- `AsrEngine.hear_language` replaces `detect_language`, `detect_language_detailed` and `lid_speech_samples`: one pass of the model instead of up to three.

### Fixed

- `lede_core`: `paste_waiting` pastes at most every 500 ms and puts waiting texts for the same app into one paste. Commit & Return no longer adds "\n", it presses Return.
- `core_shortcuts`: another key ends a hold only within `SHORTCUT_WITHIN_MS` (500 ms). Commit & Return and Cancel are heard with the dictation key held. `keys_to_keep` lists what the host keeps from the app in front.
- `host_ffi`: our chords are held back on macOS too (`chord_to_hold_back`), and repeats of a held key are ignored.
- `core_context`: spoken breaks at both ends of a text stay, and no full stop is written after one. A line break alone is no entry of History.
- `lede_core`: downloads are asked while somebody speaks, and unpacked afterwards. The timer starts when macOS has its answer about the microphone. `shortcut.save` stores `chord` for every action but Dictate. A cancelled download no longer reads its whole file.
- `lede_app`: `--help` says that `--transcribe` takes more than WAV on macOS.

## [1.1.1] - 2027-01-02

### Added

- `core_store`: a text made from a file keeps the name of the file. Exports are named after date and source.
- `lede_core`: the last four deleted texts stay in memory for Undo.

### Fixed

- `lede_core`: `profile.switcher` goes through the profiles and back to the automatic choice, which lasts until the app closes.
- `core_shortcuts`: Cancel and Commit & Return take Esc, Enter and function keys, and end a recording with the key that was chosen. A stored key that does not fit goes back to the default.
- `lede_core`: a term of the vocabulary is spelled as typed, also when the recognizer wrote it by itself.
- `core_context`: `profile_for_language` keeps the English fillers away from texts in other languages.
- `lede_core`: the host plays the sounds on Linux too (`nativeEarcons`). Switching Sound Effects on plays one. The tray says the text of an error.

## [1.1.0] - 2027-01-02

### Added

- `lede_app`: on Linux and Windows the app is a window or it ends with a reason. It never opens a browser. `--ui-server` stays for developers.
- `lede_app`: `--toggle` and `--quit` reach the running app. A running app that does not answer is told from none, and a second start says so after two seconds.
- `lede_core`: the key of the desktop (a portal or `--toggle`) works as hold or as tap, with the time of the press and not of its arrival. The snapshot carries `keyMode` and `keyLabel`.
- `host_ffi`: names for all keys of a keyboard on Linux and Windows, and the right Ctrl as the first key there.
- `core_shortcuts`: `check_binding` refuses keys for writing and the key of another action. `shortcut.save` asks it too, so nothing else can store such a key.
- `core_store`: `tellOfKey`, set once when the settings of 1.0.1 are taken over on Linux or Windows. The snapshot has it as `keyNews`, and `shortcut.newsRead` ends it.
- `lede_core`: the snapshot carries `shortcutsTaken`, the actions whose chord another program has as well (X11).
- `lede_app`: the program has its icon on Windows.

### Fixed

- `lede_app`: the pages come from the place of the program. `./ui` counts only in a developer's folder, and without pages the app says so and ends with 1.
- All packages: paths follow the rules of the system they run on. On Windows the pages were not found, and a recording would have been listed with its whole path.
- `lede_core`: the live line of the floating display shows its newest words, also on the Mac.
- `lede_core`: the first notice speaks of the language and not of a helper model.
- `lede_core`: a chosen microphone counts at once, unless a dictation still uses another.
- `lede_core`: the key pressed again right after letting go puts the first paste off, and both texts arrive in order.
- `lede_core`: quitting saves a running dictation before anything can refuse. An end that the system demands is never refused.
- `core_store`: a recording that did not finish is kept with its text so far (`unfinishedFile`, optional; older entries stay valid).
- `core_store`, `lede_core`: the search goes through the whole history; snippets match without regard to capitals and end marks; settings that had to be made anew are told once.
- `lede_core`: no internal error type reaches the screen.
- `lede_core`: a locked screen ends a dictation as a log-out does, with its text in History only. A meeting goes on.
- `lede_core`: `ui.launchAtLogin` is what the system says. It is read after the start and when the window comes to the front, never during a dictation.

## [1.0.1] - 2027-01-01

### Fixed

- `core_store`: a history that could not be read at the start is not written over in that session, so deleting one text can no longer take the others with it. A text that cannot be deleted stays in the list.
- `core_store`: `delete_term` and `delete_snippet` remove `settings.json.corrupt*`, which still held them.
- `core_store`: `delete_transcript` also removes the safety copies `history.ndjson.corrupt*`. Before, a deleted text stayed readable there.
- `lede_core`: a dictation without words is not stored and says "No words were heard". `dictation.final` carries `durationMs`, so that the page need not guess the length.
- `lede_core`: a note keeps the floating display open for 6 seconds instead of 1.2.
- `lede_core`: when a dictation starts while the finished card is still up, that card is hidden first, so that the new one does not jump sideways.
- `lede_core`: in the Menu Bar style a notice puts the error sign into the menu bar, because no display can show it.
- `lede_core`, `host_ffi`: a permission that arrives while the key is held no longer starts the key listener anew before the dictation ends, and starting it again keeps the held modifiers. Before, letting go was missed and the recording went on.
- `core_protocol`: `PermissionState.ChosenApps`; the snapshot says whether a text was ever pasted (`hasPasted`), so that the page can tell "lost" from "never given".
- `host_ffi`: notices for a text that waits on the clipboard say what to press and where to change it.
- `lede_app`: `--doctor` says whose permissions it shows.
- `lede_core`: `permissions.refresh` looks at the permissions right away, and opening System Settings starts the quick checks again.
- `lede_core`: Paste Last says when the text could only be copied.
- `lede_app`: opening Bloodhush while it runs in the browser opens its page again. Before, nothing happened, and after closing the page the app could not be reached. The page keeps its address over a restart when the port is free (`ui.port` in the data folder).
- `lede_core`: `app.quit` ends the app. Every way to quit ends a running dictation first and saves it, without waiting for the rewriting model and without pasting. When it cannot be saved, the app stays open, and a Quit that comes two seconds or more after the last one ends it. The first Quit during the transcription of a recording is refused too. `app.quit` answers with the reason; for Quit from the menu bar or the keyboard the page gets `app.quit_refused`.
- `lede_core`: with a full disk, a finished download stayed at "Verifying..." for ever. Now it ends with "The disk is full" and can be tried again. This was wrong on the Mac too.
- `lede_core`: a dictation or a recording that could not be written to History says "Not saved to History". Before, the page listed it, and it was gone after a restart.
- `core_store`: `history.ndjson` and `settings.json` with a cut letter, zero bytes or a cut line no longer stop the start. Of the history only the unreadable part is skipped, also when 1.0.0 wrote a good record behind a cut one, and a new record always gets its own line. The damaged file stays beside the new one as `.corrupt`, once.
- `core_store`: a record cut off by a full disk is taken out of `history.ndjson` again. Before, the next record was lost with it.
- `core_protocol`: the snapshot says whether keys work in other apps (`globalShortcuts`; true on the Mac only). `--doctor` no longer calls the Wayland shortcut portal available.
- `host_ffi`: when the text could not be copied, the notice says so and names the missing tool (`xclip` or `wl-clipboard`). Before, it said "Copied to clipboard". Notices on Linux no longer ask for a macOS permission.

## [1.0.0] - 2026-12-31

The first public release. See the [main changelog](../CHANGELOG.md). What this part contains:

- Eight packages in Blood 0.0.28, without `std.Unsafe`: protocol, shortcuts, text cleanup, model catalog, storage, control, native bindings, and the app itself. 114 tests, also run with ASan.
- `core_shortcuts`: hold, tap, double tap and chords, with a check for keys the system already uses.
- `core_context`: six profiles, dictionary, snippets, and export to text, Markdown, SRT, VTT and JSON.
- `core_models`: 41 model files with their SHA-256 values. A file is checked before it is unpacked.
- `lede_core`: one JSON-RPC controller for the window, the floating display and the tests.
- `lede_app`: only one copy of the app runs at a time. `--doctor` reads and never writes. Data of the former name, Lede, moves along on the first real start.
- A failed download names its cause instead of an error number.
