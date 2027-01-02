# Changelog: website

## [1.1.1] - 2027-01-02

### Changed
- The speech engine in the page is the one of the app again: a word said alone is written.
- "Tested, and not yet" speaks about 1.1.1: 259 tests that pass on a Mac, and a new known fault, two languages in one dictation.
- The size of the download and the lines of code are those of 1.1.1.

## [1.1.0] - 2027-01-02

### Added
- `film.mp4`: the film that the README links to, 49 seconds with sound. The page itself does not load it.
- Downloads for Linux (`.deb`, with the archive as the second choice) and Windows (installer, with the zip as the second choice), each with its steps. The visitor's own system stands first, and what is chosen at the top is also open at "get it".
- `llms.txt`: how to install on Linux and Windows, and links to both guides.

### Changed
- The page is about Mac, Linux and Windows. Gone is everything that said that Linux half works in the browser and that Windows has no file.
- "Tested, and not yet" speaks about 1.1.0: 247 tests that pass on a Mac, what fails on Linux and Windows, and what nobody has tried there, first of all a real computer.
- "Beside the others": instead of Windows, it names the phone apps that the others have and Bloodhush does not.
- The shared picture says "a dictation app" and no longer "for Mac".
- "At work" is a drawn press instead of a film of a Mac window. Its key can be held by hand, with a pointer, a finger or the space bar: let go, and what was heard until then is printed.
- One picture for every shared link and for GitHub: the same press, with the name on the paper.
- "This page on a phone" is no longer among the things nobody has tried.

### Fixed
- On paper, the drawings keep their ink after a reload. Before, a page that remembered the paper drew them with the tones of the black sheet, too pale to see.
- On paper, the tests that a tab does not ask for are dark. Before, they were lighter than the ones it asks for.
- On paper, the areas in "beside the others" and the things in "written in blood" that are not connected have more ink.
- A page that remembers the paper no longer starts with a black flash, and the browser's own bar turns with the sheet.
- On a phone, what a tapped dot or ring says stands above the towers. Before, it stood below them, often off the screen.
- On a phone, the press is less tall, so that Safari's bar hides less of its key.
- An arrow no longer stands alone on the next line, and no line begins with a comma.

## [1.0.1] - 2027-01-01

The page is built again, on the grid and in the manner of blood-lang.org.

### Added
- "At work": the app filmed in one take at real speed, dark and light, with a ruler that shows how long the key is held and when the text is there.
- "Tested, and not yet": every test of 1.0.1, everything nobody has tried and everything known to fail, one mark each. The first screen says "days old" and leads there.
- A comparison of size, price and account with other dictation apps, from their own pages, with sources and what they do better.
- Your words turned as a solid while you speak, with the six corrections the engine really made.
- Four packages of Blood code with cords to what they declare. A tower for every language pack. One sentence in five places.
- For search engines and language models: all words in plain HTML, structured data, `llms.txt`, `robots.txt`, a sitemap and a share card.
- "hold still" stops all motion. A phone sends the page to your Mac instead of loading a file it cannot open.

### Changed
- The first line says what the app is.
- Text appears after 25 KB instead of 335 KB: the fonts are files of their own.
- What leaves the Mac is a table, and the steps to open the app name the buttons of macOS.

### Fixed
- Safari 18 on macOS 15: the tabs of "measured" and "places" are there on every load, and a page loaded again at one of its sections is drawn at once.
- What "your voice" heard can be scrolled, and shows that there is more above.

## [1.0.0] - 2026-12-31

The first public release. See the [main changelog](../CHANGELOG.md). What this part contains:

- One page, generated from [`design/instruments/`](../design/instruments/README.md).
- It is about two facts: the app is written in Blood, and it hears with TinyASR.
- "Say it yourself": TinyASR as WebAssembly writes down your own words in the page. The sound does not leave it. The model (33.7 MiB) is loaded only after a click.
- Pictures you can touch: the red block, a recorded run of the engine, and the eight packages at their true size.
- Sample sentences follow the language of your browser, and you can choose another.
- Download links for Mac and Linux. The page says that Windows is not ready.
