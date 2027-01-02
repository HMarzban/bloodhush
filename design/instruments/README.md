# Bloodhush ink instruments

The visual language for Bloodhush, a dictation app that runs entirely on the user's machine. It belongs to the same family as blood-lang.org, bloodparse.dev, blouncher.vlad.wf, heves.si/mri and gambit-docs.vercel.app, without copying any of them.

## The idea

Every picture is an **instrument**: a working drawing that explains one true thing about the app, printed in dots, that answers the pointer and the keyboard. No stock art, no decoration that carries no fact, no cards, no gradients, no glow, no microphones.

One sentence to test any piece against: *sound comes in rough, and leaves as one clean line.*

## Rules

1. **Dots.** Pictures are drawn on a low-resolution canvas at 2 CSS px per dot, with 8x8 ordered dither between three tones of an ink. Never anti-aliased, never blurred. Halftone (round dots that change size) is allowed when it is the whole idea of a piece.
2. **Two inks.** Paper white (`w`) for matter and for whatever is chosen. Blood red (`r`) only for what is live: sound, the line it becomes, the word being spoken of. In the app, also for what failed. In the pieces, links, tabs, focus rings and important buttons are never red (the website has its own rule, below). If more than about a fifth of a picture is red, something is wrong. One exception: the block on the first screen of the website, a solid made of sound, with the name in red beside it. There is one of it, so nothing else may borrow the red. `--sand` is for literals in code only.
3. **Light comes from the top left.** Solids have a lit side, a dithered falloff and a thin pool of shadow under them. Specks of dust sit in the empty air.
4. **Rough means live, exact means finished.** Roughness is never decoration. It is sound or blood: the torn capitals of the name and of a big heading, a `.stamp`, the live word and the live button. The tear comes from three filters that `kit/ink.js` puts in the page (`#torn-1`, `#torn-2`, `#torn-big`); in the drawn wordmark it is part of the outline. Text you read, lines and buttons at rest are cut straight.
5. **Type.** OpenMono Kinky, the typeface of the Blood community, for all text: 400 to read, 500 for buttons, 700 in a stamp, light for a first guess. Four sizes: `--t1` 14 note, `--t2` 16 text, `--t3` 20 lead, `--t4` 28 heading. Anton for one large number per piece (`.big`). The wordmark is drawn, never typed. Vazirmatn for Persian and Arabic script. Space comes in seven steps, `--s1` to `--s7`: 4 8 12 20 32 52 84.
6. **Voice.** Lower case, short, plain. A caption is one grey sentence that says what this is, then a white one that says what to do: `the last sentence you said. ▸ point at a word.` No slogans, no exclamation marks, no em dashes, no numbered eyebrows. Capitals only in the name, in the headings of the website and in a `.stamp`, and no more than two or three stamps in one place: a stamp marks the word the sentence is about.
7. **True numbers only.** Every figure comes from the fact sheet below or from `kit/speech.js`. If something is an illustration, the caption says so.
8. **Motion explains.** Three lengths: an answer 90 ms, a move 180, an arrival 250 (`--answer --move --arrive`, `Ink.move.T`). Always in hard steps, never a soft glide: things arrive in rough rows and settle exact. Pictures run at about 25 frames a second, only on screen. With reduced motion there is a complete still picture, and every interaction still works.
9. **Everyone can use it.** Everything the pointer does, the keyboard does. Canvas pictures have a text equivalent. Text is 4.5:1 or better. Targets are 44 px. Works at 360 px wide and in both themes.

## Shape of a piece

```
tabs ............................................ actions
grey caption. ▸ white instruction.

[ the picture, on the bare ground, no frame ]

[stamp] one line that reads the picture out loud.
```

## Kit

- `kit/ink.css`: tokens and the parts `.ink .top .tabs .acts .act .cap .stamp .big .poster .read .cmd .fa .sr` (bundled subsetted fonts in `kit/fonts/` carry their copyright notices and SIL OFL 1.1 license in `kit/fonts/OFL.txt`)
- `kit/parts.css`: the controls: `.btn` (`main`, `bare`, `live`), `.seg`, `.switch`, `.range`, `.bar`, `.pick`, `.field`, `.keycap`, `.set`, `.note`, `.oops`. What is still to come is dots, what has arrived is solid.
- `kit/word.js`: `Word(host, {height, tail})` draws the wordmark, `.shake(level, loud)` lets sound into it, `Word.small(height)` is the plain cut. Needs `brand/shapes.js`.
- `kit/ink.js`: `Ink.screen` (dithered canvas with `put lit dotAt cut box ball line shadow dust`), `Ink.tabs`, `Ink.calm`, `Ink.hash`, `Ink.clamp`, `Ink.lerp`, `Ink.ease`, `Ink.css`. On paper, `p.paper` is true; use `lit` for solid surfaces and `put` for energy such as sound.
- `kit/gear.js`: the moving parts. `Gear.dial`, `Gear.flap` (split flaps), `Gear.iris` (shut, open, work, done, failed), `Gear.tape` (scrubber), and `Gear.blades`, `Gear.digits` to draw with. `.aim` in `parts.css` is four corners around a picture that can be chosen. All of them are in `parts.html` under machines.
- `Ink.move` in `kit/ink.js`: the small motions. `slide` lets the mark of a choice travel, `land` brings a stamp down, `typed` wipes a new word in. Stamps, `.act` and `.btn` do the last two by themselves when their text changes. All of them can be replayed and slowed down in `parts.html` under motion, where each ruler reads its length off the running animation.
- `kit/key.js`: the keycap, `Keycap.bake` and `Keycap.draw`.
- `kit/frames.js`: puts pieces into a page (`<div data-piece="city" data-title="…">`) and keeps height, sheet and language together.
- `kit/languages.js`: `window.LANGS`: `packs` (the app's 38), `names`, and `heard` (the 78 languages of TinyLID and which of them sound close, read from the head of the model file).
- `kit/block.js`: the red block. `Block()` gives `step(t, dt, {row, touch, mark, open, sheet})`, `draw(p, {cx, cy, size, floor, lines, loud})`, `push(i, j, power, wide)`, `pick(x, y)`, `head(i, j)`, and `yaw` and `tilt` to set. Draw it on a `smooth` screen.
- For the website: `kit/sheet.css` (its system), `kit/voice.js`, `kit/skyline.js`, `kit/place.js`, `kit/cords.js`, `kit/beside.js` with `kit/peers.js`, `kit/proof.js`. Each is one function that takes a host and gives back `state` for the checks. `brand/sign.js` is the name written with a brush, made by `tools/sign.py`.
- `kit/tongue.js`: the visitor's language. `Tongue.now` follows the browser, `Tongue.set(id)` is a choice that is remembered, `Tongue.picker(select)` fills a list, `Tongue.on(fn)` hears a change, `Tongue.pack(tag)` finds the pack. **No sample sentence is ever hard-coded in one language: take it from here.** The 33 sentences were written for this page and still want a native reader.
- `kit/speech.js`: `window.SPEECH` with real output of the engine for a 9.6 s synthetic clip: `env` (level per 20 ms), `spec` (40 bands per 20 ms, one base-36 digit each, 0 to z, low band first), `words` with `startMs` and `endMs`, `segments`, `text`.
- Classic scripts only, no build, no network, works from `file://`.

## The pieces

`bloodhush.html` is the whole thing in one file: open or send that one. It is made by `python tools/bundle.py`; run it after any change. `index.html` is the source page and needs its neighbours: `hero`, `reading`, `closer`, `keys`, `huds`, `listener`, `anatomy`, `city`, `parts`, `brand`. Each also opens alone. A new control goes into `kit/parts.css` first and into the table in `parts.html` with every state it has.

### The landing page

`landing.html` and `landing.js`. The bundler packs them into `website/index.html` and puts the fonts beside it. That folder is the whole site and is what gets deployed. Never edit `index.html` there: change the sources and run `python tools/bundle.py`. CI fails when the two differ.

**Its system is that of blood-lang.org**, measured there on 2026-12-31 and written down in `kit/sheet.css`. Where it differs from the rules above, it wins on this page:

- One grid: a rail of 260 px that says what, a gap of 57.6, a stage of 882 that shows it. Every band is a rail and a stage. Between two bands there is empty space (`--band`) and nothing else: no lines, no cards, no accordions.
- One text size, 15 to 16 px on a line of 1.65. 13 px only for labels inside pictures, 20 px only for something said or written (`.show`). Headings are 20 px in the condensed cut, in capitals. No Anton, no large numbers.
- Red is for the name, stamps, links, the tab you are on (a torn stroke) and what is ours or live in a picture. White is what to read first, grey the rest. One button is a stamp: download.
- Tabs on the left of the stage, one red action on the right, then the caption: grey says what it is, white says what to do.

What it says, in this order: the first screen, `work`, `tinyasr`, `languages`, `quick` (measured), `places`, `blood`, `private`, `beside`, `proof`, `get`. If something is added, something else goes.

- The first line says what it is: a free dictation app for Mac, Linux and Windows, hold a key and speak. Then two facts lead: it is written in Blood, and it hears with TinyASR, the model Telegram published. Write "published by", never "made by". No Telegram logo, plane or blue, no Blood logo, and the footer says who did not make or endorse it.
- **Not finished, and it says so.** The first screen says "days old" and leads to `proof`, where a grey dot is a test that passes, a ring is something nobody has tried and a crossed ring is known to fail (`kit/proof.js`, data written by `tools/proof.py` from the tests of the released tag). The number counts what runs on a Mac: `blood test`, and `cargo test` in `native/host`. Tests that run only on Linux or only on Windows are not in it. When somebody has tried a ring, change `tools/proof.py` and the line on the first screen.
- **The download box** offers the visitor's own system first, by the user agent, and what is chosen at the top also opens its steps in `get`. Names, needs and sizes stand in `SITE` in `landing.js`. An empty size is not shown. Linux and Windows say that they were tried in virtual machines only, until somebody has tried them on a real computer.
- `work` (`kit/film.js`, drawn by `kit/press.js`) is one real take: a key, and a press that sets the words and prints them when the key is let go. The key can be held by hand; let go early and it prints what the app writes for the sentence cut at that moment. Nothing is invented: the guesses and the loudness are read off a film of the app (`SET`, `LOUD`), the early texts come from `bloodhush --transcribe` on the same voice, cut every tenth of a second (`HEARD`). With a new take, read all three again. The key is red only while it is held. `tools/preview.html` is the same machine as a still: `website/press.png`, for GitHub and for readers without scripts.
- `beside` compares sizes, prices and accounts with other dictation apps (`kit/beside.js`, facts in `kit/peers.js`, sources in `docs/benchmarks/peers.md`). Only what a maker's own page or file says, with the day. True areas at one scale, in dots of 1 KB on a wide screen. What they do better is always visible. Never speed, memory or mistakes of their apps, never "best", "only" or "faster than", no logos of theirs. Check the facts again before the day on the page gets old.
- The block (`kit/block.js`): pointing at a layer, or at its name in the sentence, lifts it. The pointer raises pins, a click is a wave, a drag or the arrow keys turn it. There is no text inside it.
- `tinyasr` (`kit/voice.js`) turns `kit/take.js`, what the engine really wrote while it heard the clip, or the visitor's own voice, as if on a lathe. The six corrections are in the recording, and the check looks each of them up. Never write a mistake by hand.
- "your voice" brings the real TinyASR into the page (`kit/ear.js`, WebAssembly, one worker). The size stands on the button and nothing is fetched before the click. Nothing is sent. The microphone is free the moment the key is up, and when the tab is hidden. It knows English, Russian and Ukrainian. The models come from `website/ear/`: run `ear/fetch.sh` once, the Pages workflow does the same. More in `ear/README.md`. GitHub Pages carries about 2,760 first tries a month.
- `languages` (`kit/skyline.js`): a tower is a pack, a floor is about 1 MB.
- `places` (`kit/place.js`): the five results are real output of `post_process` in `packages/core_context`. If that code changes, run it again on the sentence and update `PLACES`.
- `blood` (`kit/cords.js`) quotes four packages word for word, with file and line. Cords go from the `caps` line to what it declares. Write "declares" or "names", never "cannot": `host_ffi` calls foreign code, and `lede_app` has no `caps` line.
- Red in a picture is ours, live, or failing. It never means "fine". A stamp in a sentence is always a link.
- A tab never moves what stands below its band (from 641 px up). On a touch screen the captions say "tap".
- For everybody: "hold still" stops all motion, the sheet of paper is remembered, what leaves the Mac is a real table, every tab names what it changes, a finger gets 40 px. A phone offers to send the page to the computer instead of the file, and shows the head of a Blood function without its body. The `landing-manners` checks hold all of it. `landing-paper` holds the sheet of paper: the same ink after a reload, and every word at 4.5 to 1 or more.
- `--name` is the red of the name. The stamp has its own (`--stamp`), light enough to read black letters on.
- Figures come from `docs/benchmarks/results.json`. MB are decimal everywhere.

**Readers without scripts**, which is most fetchers of search engines and language models, get the words from `tools/still/`: plain HTML that `landing.js` removes when it starts, the head with its data for machines, and the comparison in `website/llms.txt`. After any change to the words of the page:

```bash
node tools/still/make.mjs && python3 tools/still/apply.py && python3 tools/bundle.py   # PLAYWRIGHT=<playwright-core>
```

The one card for every shared link is `website/press.png` (`node tools/card.mjs`, from `tools/preview.html`): the press of `work`, with the name on the paper. The site and GitHub show the same picture. The README shows the film instead: `docs/film/preview.webp`, linked to `website/film.mp4`.

Another address: `scripts/set-repo.sh OWNER/NAME` types it into every file that needs it and builds the site again. `--check` stops the Pages and release workflows when it is missing.

### The night machines

`kit/things.js` holds twelve small solids that stand where another app would put an icon: a tower between two brackets, a street terminal, a hanging sign, a table under a lamp, a recorder, a lifter, an archive, somebody in the rain, a laptop, a slab, a wall of panes, a tower far away. `Things.mount(canvas, name)` puts one on a page. Each has a solid (`cut`), what shines by itself (`glow`), a red bar where the cursor stands (`neon`) and a light shaft. They turn toward the pointer and it rains on the one you point at. Same rule as for the night pieces: mood, never props, names or lettering from a film. They all stand in `parts.html` under things.

### The night pieces

`closer`, `listener` and `city` borrow a mood from the Blade Runner films: machines that look at things, rain, light in the dark. They borrow no names, props, lettering or pictures, and must not. Each still has to pass the one-sentence test and rule 7.

- `closer` enlarges the clip down to one measured number and refuses to go further.
- `listener` opens for the clip's real speech. The red fibre is the language of the clip, not a measured detection.
- `city` is 1 MiB to a floor for every tower.

## Checks

`PLAYWRIGHT=<playwright-core> node tools/check.mjs` tries what the pieces do. Name groups to run them side by side: `fits`, `tongue closer`, `listener city machines`, `motion landing`, `words`, `alone`, `own` (a real voice through the real engine). One part of the website alone: `landing-block landing-facts landing-voice landing-beside landing-skyline landing-cords landing-proof landing-manners landing-site`. `tools/look.mjs` takes a picture of one whole page in any width, theme and language, `tools/view.mjs` of one screen.

## The wordmark

A voice goes quiet inside the word. Sound shakes `blood` in rows, most at the b and least at the d; `hush` never moves; the last leg turns the corner of the mark and leaves as the red line. The line may run to the edge of the sheet, always straight, always to the right.

- 72 px high and up: `brand/wordmark-*.svg`, with the voice. Below that, down to 20 px: `brand/wordmark-small-*.svg`, plain.
- In running text: Bloodhush. In commands, file names and the interface voice: bloodhush.
- To cut it again: `python tools/word.py` (needs fonttools, brotli and shapely).

## The name in the app

Since 2026-12-31 the app is Bloodhush: name, bundle (`app.bloodhush.desktop`), command, release files, icon and site. Name, mark and tagline live in `ui/js/brand.js`, icon sizes in `packaging/icons/`. Code symbols keep the `lede_` prefix. On the first start the old data folder is moved to the new name.

## Fact sheet

- Runs on the machine only: no cloud, no account, no telemetry. Written in Blood 0.0.28, with speech recognition by TinyASR.
- 75 languages, 94 script and dialect variants, in 38 packs. A pack is 28.73 to 37.89 MiB compressed.
- Packs: English, Russian and Ukrainian 31.85 MiB; Persian 34.16 MiB; Arabic 29.84 MiB; French and German 30.78 MiB.
- Core: Silero VAD 1.85 MiB (hears whether someone is speaking), TinyLID 3.70 MiB (hears which of 78 languages), TinyPAR 0.68 MiB (splits paragraphs). Together 6.23 MiB.
- v1.1.1, downloads built by GitHub Actions: disk image for macOS arm64 2.3 MB (2,273,800 bytes), `.deb` for Linux 2.4 MB, installer for Windows 4.7 MB.
- 73× real time and 125.4 MiB peak memory on an Apple M5 Max, CPU only, 59.53 s synthetic clip, 819.6 ms, 0.67% of words wrong.
- Technical names, 7.33 s clip: 41.18% of words wrong, 5.88% with the names in the vocabulary.
- Shortcut: right Option by default on macOS. Under 220 ms is a tap and latches recording on until the next tap. 220 ms or longer is a hold and records until release. Two taps within 320 ms count as a double tap. Escape cancels.
- Six HUDs: Dynamic Notch, Floating Pill, Kinetic Orb, Caption Bar, Mini-Studio Dock, Menu Bar (stealth).
- Two passes: a fast pass writes a tentative tail, a second pass settles it into final text.
- Exports: txt, md, srt, vtt, json.
