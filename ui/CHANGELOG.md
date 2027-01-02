# Changelog: ui

## [1.2.0] - in work

### Added

- `language-parts.js`: a text in several languages, for the window and the display. A new line only where the direction changes, and only on the screen: what is copied or pasted has a space there.
- The language chip: **Auto**, then the language that is written, then all of them, such as `EN, ES +2`. A screen reader hears "Now Spanish" once.
- Notices for a language that is not installed, not chosen or cannot be opened. They replace "Detected French · Switch", which ended in an error.
- The switch **Follow Language Changes**.
- `recordings.js`: the rows of Dictate > Files. Waiting, starting, a percentage that only grows, time left when it can be true, paused, done with its length and time, and what went wrong, with a button for it. A row stays the same element from its first second to its last, so selection, focus and bar stay. A screen reader hears the end of a recording, not its percentages.
- `receipt.js`: the receipt below a text in History, the tab Receipt in Settings, and what Copy Receipt copies. The tab asks the app once when it opens, never by a clock. Buttons in Dictate and Files lead there.
- Recordings: Remove, a part that is missing, text that was kept when the work broke off, and what to do once a language is installed. Places are written as a player shows them, `12:40`.
- `announce.js`: news for a screen reader, each a node of its own, so two that come together are both read.
- `tests/ui/languages.mjs`, `tests/ui/recordings.mjs`, `tests/ui/receipt.mjs`. The last one also reads the package files and fails when the sentences under How It Is Built are no longer true.

### Changed

- The rows of Dictate, Files outlive a new drawing of the page. The focus goes to the row, never to a button of another one.
- Lengths in History are written like `22 min 4 s`.
- With recordings in the list, the area to drop them is one line.
- The live text in the window changes only where its words do, so a screen reader does not read finished words again and a selection in them stays.
- The Glass Pill and the Orb do not become narrower during a dictation.

### Fixed

- The strength of the voice (`--hud-energy`) and the kept width (`--hud-kept`) are registered as not inherited, and the first is set only on the shape that draws from it. WebKit kept a new style for every element below, 20 times a second.
- Captions show the newest two lines while someone speaks.
- Menus of the display close with the dictation, and, where the desktop hears the keys, 3 seconds after the pointer has left the display, or after 6 seconds in which it did nothing there. XWayland never says that it left.
- The language chip names a chosen language from the first dictation on, not **Auto**.
- Live text no longer moves the display: on the Mac its window has room for the longest text, on Linux and Windows the display takes its full size with the first words.
- "New line" said alone is named in the display.
- Shortcuts: ways of pressing and the bar for holding are there for Dictate only.
- The guide tells a screen reader that a language is ready, without a message over its buttons.

## [1.1.1] - 2027-01-02

### Added

- History: date, time and file name in the person's own way of writing, Undo for a deleted text, a question before a language is deleted.
- Dictate: a notice with a button when the desktop has no key for the app yet.
- "Automatic" among the profiles in Dictate and in the menu of the display.

### Changed

- The sample display on the Style page moves for four seconds after a change or when the pointer comes, then it rests: 0.2 instead of 18.5 % of a processor on Ubuntu.
- Plainer words in Settings, answers in full from Import and from the test of Local Rewrite.

### Fixed

- Keys made only of modifiers are saved when all of them are up.
- A refused key does not stay in the field.
- The arrow keys work in the lists of languages. Ctrl+A marks only the text it is in.

## [1.1.0] - 2027-01-02

### Added

- Linux and Windows: the pages for the app's own window, with the guide, the permissions and the words of each system.
- `tests/ui/native.mjs` clicks through the pages as they are on Linux and Windows.
- A bar that tells somebody from 1.0.1 of the key and of Auto-Paste, until it is closed.
- Files: the box names the formats this system reads, and what cannot be read is refused in words.

### Fixed

- Calls that wait for a person, such as a file dialog, have no time limit.
- A click is no longer lost when the page is drawn anew between pressing and letting go.
- With the theme System or Light, no dark picture flashes at the start.
- After the page was loaded again, the floating display does not show the last result once more.
- The label of the Kinetic Orb is centred in right-to-left layout.
- Files: a finished recording shows its text.
- Shortcuts: on X11 the app tells the recorder which keys are down, because the desktop keeps Super from the page. Super + Shift + D was saved as Shift + D.
- Shortcuts: "Not saved" says why. A recording goes on, and the reason stays, when the page is drawn again.
- With Repeat Keys off on GNOME, Settings says what holding the key needs.
- Shortcuts: a test or a recording ends when you go to another app or close the window. Before, no key worked until somebody pressed Stop Test.
- The guide keeps the keyboard inside and closes with Esc. It is ready only with a language.
- The window and the floating display share the chosen language.
- Style: the preview and the colour slider show what will be.
- Vocabulary: the system no longer corrects the word you teach, and one click on Add is enough.
- A long History scrolls in its list only, not the page as well.

## [1.0.1] - 2027-01-01

### Fixed

- The text of a finished recording is in History at once (`file.job_progress` with `done` loads the list again).
- When the app has quit or died, a page left open in the browser says "Bloodhush does not answer" and offers Retry. Before, it switched to a demo and wrote made-up dictations.
- One lost request no longer makes the page believe that the app is gone. After Retry the page takes the state from the app: it shows Stop while a dictation runs, and the text of one that ended meanwhile.
- Many open tabs no longer block each other. Only the tab used last gets the events of the app; the others say so. When you come back to one, it shows a running dictation with Stop and the end of one it was showing; a dictation made elsewhere from start to end is in History. The click that brings a window back counts, also on Stop. Before, the seventh tab did not load and Stop did not reach the app.
- When the app refuses the event stream once, the page asks again after three seconds. Before, it got no events until it was loaded again.
- Nothing made up is shown before the app answers either. The guide has no pretend dictation any more: its Test button appears once a language is installed.
- Working on the page without the app: serve `ui/` with a plain file server and add `?sample` to the address. The page then says that its texts are made up. A page served by the app cannot get there.
- In the browser there is a Quit button. Closing the page leaves the app running. After Quit the page still shows the text of a dictation that was running.
- A recording that failed shows the reason in its row. Error messages at the edge stay for 8 seconds instead of 3, and a Quit refused from the menu bar says why.
- A notice also appears when the text was pasted, for example "Not saved to History". That one has no 15-second timer, closing it on a floating display leaves it in the main window, and the displays show "Not saved" instead of "In History", "Done" or a check mark.
- "Copied" appears only when something was copied. That goes for the Copy buttons too.
- A download that fails says why, in the list and in the guide, next to Retry.
- Linux: the page no longer promises a key, a shortcut portal or floating displays, and says to press Dictate. The guide starts with the language and asks for no macOS permission. Settings hides what does nothing there: permissions, restoring the clipboard, Launch at Login.
- `tests/ui/check.mjs` tries this in a real browser.
- Dynamic Notch: a finished text folds away after 1.2 seconds, one that waits on the clipboard after 6. "Not saved" stays.
- The × hides a floating display that is idle. The Kinetic Orb and the closed Dynamic Notch have a × too.
- Notices no longer cover the Kinetic Orb. They go away by themselves after 15 seconds. With a language written from the right, the Orb stays in its corner.
- The permissions page updates when you come back from System Settings. "Chosen Apps" stands for "Choose Apps" of macOS 27.3, with a sentence on what it means.
- The Dictate page has one line when the key or the pasting cannot work, with the button Show How. The key is shown only when it works.
- The steps for a permission say where the page is, what it is called on macOS 27.3, and what to do after an update.
- The guide ends with "Almost Ready" when Input Monitoring is missing, and closing it with × counts: it does not come back at the next start.
- History shows the length the app measured, not one the page guessed.
- "Bloodhush did not answer in time. Try again." replaces a raw "JSON-RPC timeout".
- macOS 15: the six previews on the Style page fill their cards. Its WebKit does not stretch a grid inside a button.
- `hud.html` tells the overlay when its new state is drawn (`window.__HUD_SETTLED__`).
- macOS 15: a long line in History ends in dots.
- The list in History never scrolls sideways when scroll bars are always shown.

## [1.0.0] - 2026-12-31

The first public release. See the [main changelog](../CHANGELOG.md). What this part contains:

- Plain HTML, CSS and JavaScript without a build step. Nothing is loaded from the internet.
- Five sections: Dictate, History, Languages, Style, Settings. A guide through permissions and the first language.
- Six floating displays: Dynamic Notch, Floating Pill, Kinetic Orb, Caption Bar, Mini-Studio Dock, Menu Bar. You can also make your own and share it as JSON.
- Six themes: System, Light, Dark, OLED, Blood, Cyberpunk.
- Live text changes in place, without flicker. Right-to-left languages are laid out from the right.
- The name in the sidebar is drawn in torn capitals.
