# Changelog

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Changes to one part are also in its own file: [`packages`](packages/CHANGELOG.md), [`native/host`](native/host/CHANGELOG.md), [`ui`](ui/CHANGELOG.md), [`website`](website/CHANGELOG.md).

## [1.2.0] - in work

### Added

- The text follows the language. Go on in another of your languages and the newest words are written again in it; what was written before stays. Before, a dictation kept the language it began with. In our measurement with 40 recordings that change language twice, in five pairs of languages, the word error rate fell from 34.5 to 11.4 %. Recordings in one language came out as before, or better where the first guess had been wrong. The change is heard after about 2 seconds of speech. **Follow Language Changes** in Languages turns it off.
- **Long recordings are written in parts, several at once.** 22 minutes in two languages took 16.8 s with 1.1.0 and take 2.8 s, 20 minutes of an English audiobook 13.3 s and now 3.3 s (Apple M5 Max with 18 cores, loading the model included). The processor has 13 to 30 % less to do for them, and the audiobook has as many wrong words as before. For those seconds the app needs more memory: 295 MB at the peak instead of 148. A computer with fewer cores gains less: with four parts at once it is 6.8 s and 196 MB. A recording under a minute or so is a single part, which takes all cores as before.
- Each part of a recording is written in its own language. In those 22 minutes, half of them English and half Spanish, the word error rate fell from 55.7 to 7.5 %: 1.1.0 kept the language of the first sentence. In short recordings with one sentence in another language it is 9 %.
- Recordings: the beginning of the text appears as soon as it is written. Every recording can be cancelled. Done, it says how long it is and how long it took. A recording that failed, was cancelled or has words in a language that is not installed can be transcribed again.
- A dictation stops the work on a recording at once, and it goes on by itself afterwards.
- **Receipt.** Below each text in History: how long you waited after the key, or how long a recording took and how many times faster than playing it that is, the processor time, the highest memory reading and the models. **Settings, Receipt** has the same for the whole app: what was downloaded and from which servers, memory now and the space on the disk. Every number is measured on your computer, and what could not be measured is not shown. **Copy Receipt** copies them without your words and without names of files or apps.
- A text in several languages shows each part in its own direction, and a screen reader reads it in the right voice. History names and finds all of its languages.
- The app says when a language is spoken that is not installed, and offers it afterwards. Nothing is downloaded by itself.

### Changed

- Linux and Windows: a WAV recording is read piece by piece, so its length no longer needs memory, and files of more than 512 MiB are accepted.
- `--transcribe --threads` is the number of parts written at the same time. Standard error says how long the work took.
- After a recording the app gives its memory back: 156 MB stay instead of 224 (macOS, two language models loaded).
- No more than two language models stay in memory, apart from the pinned ones. Before, every language used once stayed, each about 50 MB.
- `package.blood` of the app says what it may use, as the other seven parts do. The network is in none of them, so the compiler refuses code in Blood that opens a connection.
- With Auto-Detect the display says **Auto** until a language was heard. It used to name the one of last time. A language that you chose is named from the start.

### Fixed

- macOS: the floating display no longer takes 2 MB more with every dictation. After 60 dictations it holds 34 MB instead of 101 (macOS 27, virtual Mac).
- A recording in the list no longer loses your selection, the focus and an open menu with every percent.
- A recording that breaks off keeps the text up to there, and says how far it could be read. When one part of it cannot be transcribed, the rest is written, and the row names the place.
- A deleted text takes its row in Dictate, Files with it, and Undo brings both back.
- Keyboard: after Cancel, Transcribe Again or Install the focus stays at that recording. It went to a button of another one.
- Languages says how much room the files take on the disk. It gave the size of the downloads, which are packed.
- Captions show the newest two lines while you speak. In a long dictation they kept showing the first two.
- **Two dictations right after each other both arrive.** The app in front fetches the text from the clipboard a moment after the paste, and could find the second one there for the first. Now the second waits for half a second, and texts that wait for the same app go there together.
- **Commit & Return presses Return**, after the text has arrived, so a message in a chat is sent. It used to add a new line only. It also works while you still hold the dictation key. On Windows, on Linux with X11, and on a Mac with Accessibility for all apps, the app in front no longer gets the key before the text.
- Another key no longer throws a recording away. In the first half second it still does, because then it is a shortcut of the app in front, such as Right Ctrl + C.
- Windows: a shortcut that is held for long works once. Alt+Shift+D switched Hands-Free on and off and lost the text.
- "New line" said alone, at the beginning or at the end is a line break. It used to write a full stop.
- macOS: the shortcuts for Switch Profile and Hands-Free no longer write "µ" or "Î" into the text.
- Auto-Detect says when Language Detection is not installed, and has a button for it. Fetched on the command line, it works without a restart.
- A language download goes on while you dictate. It stood at "Starting… 0%".
- The list of languages in the floating display closes when the dictation ends. On Wayland it also closes when the pointer has left the display for 3 seconds, or did nothing on it for 6.
- Linux with GNOME on X11: the icon in the top bar is red while you dictate. It could stay plain, or stay red afterwards.
- Linux with GNOME on Wayland: a tap half a second after the last one starts a dictation. It was taken for a key that is held, and the dictation was lost.
- Linux with X11: Enter held for long after Commit & Return no longer keeps the text on the clipboard. The text goes in when you let go, and Return follows.
- macOS: the first timer no longer counts the time in which macOS asks for the microphone.
- Shortcuts offers ways of pressing, such as Double-Tap, for Dictate only. For other actions they had no effect.
- Live text no longer moves the floating display sideways for a moment. On Linux and Windows the display takes its full size with the first words.
- macOS: clicks beside the floating display reach the app below, also around Dynamic Notch.
- The message that a language is ready no longer covers the buttons of the guide.

### Known issues

- Auto-Detect often takes about a second of English for Russian or Ukrainian: 40 % of 40 short phrases in our measurement, "New line" among them. 1.1.1 does the same. With the language chosen, "New line" was right 6 of 6 times.
- Safari on macOS 27 may type a text letter by letter when the same text went in just before and the page emptied its field at once. Return does not arrive then. Safari takes that for a page that blocks pasting. It does the same when you press Cmd+V yourself.

### For developers

- CI answers a push to any branch in about 4 minutes, and runs everything in about 5. Before, every run took 12.7. Thirty dictations and speech on emulated old processors run on `main`, on pull requests and for a release. The speech there is now also read, not only waited for.
- Rules for tests, and how each was seen failing: `tests/README.md`. `tests/lab/` has drivers for clean guests. Those for macOS and Windows have been run from there, those for Linux not yet.

## [1.1.1] - 2027-01-02

### Added

- History shows the date, the time and the name of the file, written the way your system writes them. Exports are named after them.
- A deleted text can be brought back for ten seconds. Deleting a language asks first.
- Linux with Wayland: Dictate says when there is no key yet, and sets it up with one button.

### Changed

- The speech engine is the TinyASR of 1 January 2027, with our own changes kept. Ordinary speech is recognized as well as before. It uses 2 to 5 % more processor time in our measurements.
- The text comes sooner after you let go of the key. The engine's last step is 15 to 20 ms shorter, in our measurements on two machines. The words stay the same.
- While you speak, Bloodhush uses about 30 % less processor time on computers with more than four fast cores.
- The Style page no longer uses the processor while nothing moves.
- Plainer words in Settings. Errors from Import and from the test of Local Rewrite are shown in full.
- The downloads are built with a compiler whose checksum is part of this repository, and with build steps fixed to one version.
- For builders: `scripts/package-linux.sh` always builds, so it cannot pack an old program.
- [What has been done so far](docs/history.md), and why: a page for people and AI agents who continue the work.

### Fixed

- **A word said alone is written.** "Stop" and "save" often gave nothing. Of 45 short English phrases, spoken by three computer voices, 24 came back empty from a file and 9 from a dictation. Now none does.
- **"Remove fillers" leaves other languages alone.** It took out "um" and "er" everywhere, and they are ordinary words in German, Portuguese, Dutch and other languages. Now it works on English only.
- No invented sentence after a press with nothing said. When the microphone gave complete silence but still heard the start sound of the app, the new engine could write "What do you want?".
- Fewer words are lost when a recording begins in the middle of a sentence.
- **Linux: the floating display no longer stands still.** When the sound server did not answer, it kept the old text until the app was started again. Bloodhush now plays its sounds outside the pages, as on the Mac.
- Linux: Bloodhush no longer takes more memory with each dictation. After 300 of them its pages hold about 130 MB instead of 240.
- Linux: started at log-in, the window has its shadow and round corners.
- Linux: the window comes back where it was and as large as it was. Ctrl+W closes it, Ctrl+Q quits.
- Linux: with the display style Tray, a notification says when a text was only copied.
- Linux: when the screen goes away right after the start, the app ends instead of running on with a full processor core.
- The icon in the menu bar or tray says in words what went wrong, also with the style Tray.
- Switch Profile switches. Each press goes to the next profile, then back to Automatic, and the display names it.
- Shortcuts made only of keys such as Ctrl and Win can be recorded.
- Cancel and Commit & Return obey the key you choose: Esc, Enter or a function key.
- A key that is refused no longer stays in the field as if it were saved.
- Vocabulary: a term is spelled as you typed it, also when it was recognized without help.
- The arrow keys work in the list of languages, and Ctrl+A stays in its text.
- macOS: no wrong note about a silent microphone after you press Allow.
- macOS: the search in the language list of the floating display takes what you type. Before, the letters went into the document behind it.
- macOS: a file can be dropped on every page, not only on Files.
- macOS: Escape while you hold right Option no longer writes an "I" into some apps.
- macOS: dictating with Finder in front no longer makes a "Pasted ….textClipping" file. The text waits on the clipboard.

### Known issues

None of them is new in 1.1.1.

- Two dictations less than a second apart: one of the two texts can be missing in your document. Both are in History. Seen on Windows, in a virtual machine.
- Another key pressed while you hold the dictation key throws that recording away, also the key for Commit & Return. Let go first, or start with a tap.
- Commit & Return ends the text with a new line, but it does not press Return. A message in a chat is not sent by it. On Linux with X11 and the key Enter, the app in front also gets that key, before the text arrives.
- "New line" said alone writes a full stop. In the middle of a dictation it starts a new line.
- Auto-Detect needs Language Detection, a download of 3.7 MiB on the Languages page. Without it, a second language comes out as wrong words, and the app does not say why.
- macOS: the first shortcuts for Switch Profile and Hands-Free also write "µ" or "Î" into the text. Other keys can be chosen under Shortcuts.
- macOS: the floating display takes about 2 MB more memory with each dictation. macOS takes it back when memory gets short.

## [1.1.0] - 2027-01-02

### Added

- **Linux: an app of its own.** Bloodhush opens in its own window and no longer in the browser. It has the floating display, an icon in the top bar, a key that works in every app, and it puts the text at the cursor, with Wayland and with X11. The [Linux guide](docs/linux.md) says what each desktop needs.
- **Windows: the first release.** The same app for Windows 11, with an installer and as a zip. Nobody has tried it on Windows 10. It is not signed, so Windows asks once. The [Windows guide](docs/windows.md) has the steps.
- A package for Ubuntu and Debian, `bloodhush-linux-x86_64.deb`. The archive stays for other systems, and its installer now updates and removes too.
- Linux: the microphones appear with their names, and each can be chosen.
- `bloodhush --toggle` starts and stops a dictation, for a key of your own in the settings of a desktop. `bloodhush --quit` ends the running app. Both are for Linux and Windows.
- Linux: who comes from 1.0.1 is told once that there is a key now, and Auto-Paste, with a button for each. Nothing is set up without a click.
- A film of 49 seconds, at the top of the README.
- Guides for [macOS](docs/install-macos.md), [Linux](docs/linux.md) and the [command line](docs/command-line.md).

### Changed

- The README is written anew: the state of each platform, measured speed, what connects where, the architecture and the known limits. The long steps moved to the guides.
- To build Bloodhush you need Rust 1.88. The README said 1.85, which does not compile it.
- The website works better on a phone. Its [changelog](website/CHANGELOG.md) has the details.

### Fixed

- **Linux: the app starts on every x86_64 processor.** 1.0.1 and 1.0.0 ended at once on processors without AVX2, such as Intel's before 2013 and some cheap newer ones.
- Linux: the app runs on Ubuntu 22.04 and Debian 12. Before, it needed Ubuntu 24.04 or Debian 13.
- **Security: the app takes its pages only from its own place.** Before, a folder `ui` in the folder it was started in won, and a stranger's page there could control the app. This was so on every system. An app opened by a double click on the Mac was not affected.
- The first click on Stop counts, also while the live text changes.
- **No lost words when the key is pressed again at once.** Both texts arrive, in their order.
- Linux and Windows: logging out or shutting down saves a running dictation. A recording that was cut off stays in History as "Not finished", with its text so far.
- **Privacy: locking the screen ends a running dictation,** on the Mac, on Windows and on GNOME. Its text is in History only. Before, a dictation started with a tap went on behind the lock, on the Mac too, and the key could start one there. Now the key does nothing while the screen is locked. A meeting goes on recording.
- Mac: "System default" can be chosen again in the list of microphones. The window is active again after a file dialog. The Notch display leaves the screen when you choose another style.
- "Launch at Login" shows what the system really does, also when somebody changed it in the system settings.
- Words you teach in Vocabulary are taken as typed. The system no longer corrects them.
- Snippets work when the recognizer writes the trigger with a capital letter or a full stop.
- The search in History looks at every entry, not only at the newest 50.
- Errors are in plain words and say what to do. A missing language is called by its name.
- "Test Shortcut" no longer starts a dictation.
- **Settings, Shortcuts refuses a key that you need for writing,** such as A or Shift + D, and a key that another action has already, and says which one. Before, both counted as "Clean", on the Mac too.
- A file that Bloodhush cannot read is named when you drop it, with the formats it can read. Before, nothing happened.
- When another app comes to the front before the text is ready, the notice says so in plain words, and how to paste it.
- When the settings file was damaged and had to be made anew, the app says so.
- "Bloodhush did not answer in time" no longer appears while a file dialog is open.
- The website on paper, its light theme: after a reload the drawings were too pale to see.

## [1.0.1] - 2027-01-01

### Fixed

- **No made-up text.** When the app had quit or died, a page left open in the browser wrote invented dictations. Now it says "Bloodhush does not answer" and offers Retry. The guide for the first start has no pretend dictation any more.
- A full disk: a finished download stayed at "Verifying..." for ever, on the Mac too. Now it says that the disk is full, and Retry works.
- **Quit during a dictation keeps the words.** The Quit button, the menu bar item and Cmd+Q end the dictation first and save it to History. If it cannot be saved, the app stays open and shows the text; a double click or a held Cmd+Q does not end it all the same. While a recording is being transcribed, the first Quit says so and the second ends it.
- A recording whose text cannot be saved says why in its row, not only "Failed".
- A dictation that cannot be saved, for example on a full disk, says so and keeps its text on the page. Before, it looked saved until the next start. The warning stays in the main window until you close it or copy the text, and no floating display calls such a dictation done.
- **A damaged history or settings file no longer stops the app.** With 1.0.0 a full disk could cut `history.ndjson` inside a letter that takes more than one byte, and then the app did not start; or inside a line, and then the next dictation was lost. Now every readable dictation is kept, and before the file is written anew the damaged one is copied to `history.ndjson.corrupt`.
- "Copied" appears only when the text was copied. On Linux the notice names the missing tool, `xclip` or `wl-clipboard`.
- Linux: a clipboard tool that ends at once no longer ends the app, and with it the text.
- The text of a recording is in History as soon as it is done. Before, the list showed it only after the next change.
- Linux: opening Bloodhush again opens its page again, and the page has a Quit button. Old tabs left open do not block the new one.
- Linux: the text stays on the clipboard. Before, the app could press Ctrl+V in its own page and then put the old clipboard back.
- Linux: the app no longer promises a key, a shortcut portal or floating displays that do not exist there, and no longer asks for macOS permissions.
- Linux: other users of the same computer can no longer read the history or control the app through its local address.
- The × closes a floating display that is idle, and a click on it works the first time.
- **macOS 27.3, "Choose Apps": the text is never lost.** In an app set to Always the text is pasted. With Ask First, which is what macOS sets for every app you add, macOS asks, and that one time the text waits on the clipboard; after Allow Until Tomorrow the pasting works by itself. In an app that is not on the list the text stays on the clipboard, and a note says so. The old clipboard comes back only when macOS allows the pasting.
- Settings says "Granted" for pasting only when it works everywhere, and "Chosen Apps" when it depends on the app.
- **When the key or the pasting has lost its permission, for example after an update, the Dictate page says so**, and Show How opens the steps. The steps are the ones that work: remove Bloodhush with −, add it again with +.
- The guide for the first start says "Almost Ready" when the key cannot work yet, and it stays away after you close it.
- **"Quit & Reopen" in System Settings opens Bloodhush again.** Quit, logging out and Quit & Reopen save a running dictation first.
- **Cmd+Q, Cmd+C, Cmd+V, Cmd+W and the others work in the window.** Bloodhush now has a menu bar: Bloodhush, Edit and Window.
- After you allow Input Monitoring the key works without a restart.
- **The recording ends when you let go of the key**, also when a permission arrives in that moment. Before, a permission given seconds earlier could make the app miss it, and the recording went on.
- With the Menu Bar style there is no floating display to say that a text was only copied. Now a "!" stands next to the mark in the menu bar until the next dictation, and the window says why for as long.
- The floating display no longer shows the text of the dictation before for a moment when you press the key, and it does not hop into place, also when you press the key again at once.
- **Dynamic Notch: clicks beside the resting notch reach what is below it.** Before, an unseen area of 560 by 180 points at the top of the screen took them, for as long as this style was chosen.
- Dynamic Notch: it opens under the pointer, also while another app is in front, and closes when the pointer leaves.
- Dynamic Notch: a finished text folds away after a moment. Before, the last sentence stayed at the top of the screen until the next dictation.
- When a text cannot be deleted from History, the app says why in a sentence.
- macOS 15: the six previews on the Style page are drawn whole, and the list in History has no second scroll bar at its foot.
- A click in the window or on a floating display acts at once. Before, for example the × on the Kinetic Orb waited until the pointer moved again.
- Two dictations one after the other are separated by a space, where the app you write in tells what stands before the cursor.
- A dictation without words leaves no empty line in History, and History shows the right length at once.
- **Deleting a text deletes it from the safety copy of a damaged history too:** the first deletion removes `history.ndjson.corrupt`. Words and snippets you delete leave `settings.json.corrupt` in the same way.
- A note under a floating display stays for six seconds. Before, it was gone after about one.
- `--doctor` started from a terminal says that the permissions it shows are those of the terminal, and how to see those of Bloodhush.

### Known issues

- macOS stops the app the first time, and again after every update, because it is not notarized. After an update macOS also takes the permissions back: remove Bloodhush with − and add it again with +. The README has the steps.
- Windows: no file yet. The tests of the native library crash there.
- When a history or settings file was damaged, the app starts and keeps what it can read, but does not say so.
- Linux: the file needs glibc 2.39, so Ubuntu 24.04, Debian 13 or newer. It does not start on Ubuntu 22.04 or Debian 12. This is true for 1.0.0 too.
- Linux: no key in other apps, no pasting at the cursor, and WAV recordings only.

### Changed

- The website is new. It shows what is tested and what is not, and compares sizes and prices with other apps ([`website`](website/CHANGELOG.md)).
- The README and the note on the disk image say what macOS really asks: Open Anyway twice and your password, the name of the page on macOS 27.3, and how to give the permissions again after an update.
- Documentation: `AGENTS.md` describes how a release is made and what is open, `docs/README.md` says which papers are current, and the changelogs say what 1.0.0 contains.

## [1.0.0] - 2026-12-31

The first public release. Bloodhush is a dictation app written in Blood 0.0.28 that hears with TinyASR.

- Hold or tap a key, speak, and the text appears at the cursor. The speech stays on the computer.
- 75 languages in 38 packs, language detection, and a second pass that corrects the text.
- Recordings to plain text, Markdown, subtitles or JSON.
- Text cleanup for code, terminal, chat, mail and meetings, with a dictionary, snippets and context phrases.
- Six floating displays, among them one for the notch of a MacBook, and six colour themes.
- An optional rewrite by a language model on your own machine. Addresses outside it are refused.
- A download that stops says why: no connection or a damaged file. On a full disk it stays at "Verifying", see the known issues.
- A command line: transcribe a file, download models, `--doctor` for a check that only reads.
- Measured on an Apple M5 Max with a computer voice: 59.5 seconds of speech in 0.82 seconds, 125 MiB of memory, 0.67% of the words wrong ([how](docs/benchmarks/results.md)).
- A disk image for macOS 15 or later on Apple silicon, signed ad hoc and not notarized. The Linux build has not been tried on a real desktop. There is no Windows build yet: its tests crash.
- A website where the same engine runs in the browser.

### Known issues

- Windows: no file yet. The tests of the native library crash there.
- Linux: built and tested by GitHub Actions, never tried on a real computer. In a virtual machine it half works: there is no key, only a button in the browser. When the app stops, its page writes made-up text. It says "Copied" when nothing was copied. It needs glibc 2.39.
- A download on a full disk stays at "Verifying, 100%".
- The × on a floating display that is idle does not hide it. Choose Menu Bar in Style, or quit the app.
- macOS 27.3 can allow Accessibility for single apps ("Choose Apps"). Bloodhush does not know this choice yet.
- macOS stops the app the first time, because it is not notarized. The README says how to open it.
