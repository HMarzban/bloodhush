# Bloodhush ink instruments

The visual language for Bloodhush, a dictation app that runs entirely on the user's machine. It belongs to the same family as blood-lang.org, bloodparse.dev, blouncher.vlad.wf, heves.si/mri and gambit-docs.vercel.app, without copying any of them.

## The idea

Every picture is an **instrument**: a working drawing that explains one true thing about the app, printed in dots, that answers the pointer and the keyboard. No stock art, no decoration that carries no fact, no cards, no gradients, no glow, no microphones.

One sentence to test any piece against: *sound comes in rough, and leaves as one clean line.*

## Rules

1. **Dots.** Pictures are drawn on a low-resolution canvas at 2 CSS px per dot, with 8x8 ordered dither between three tones of an ink. Never anti-aliased, never blurred. Halftone (round dots that change size) is allowed when it is the whole idea of a piece.
2. **Two inks.** Paper white (`w`) for matter and for whatever is chosen. Blood red (`r`) only for what is live: sound, the line it becomes, the word being spoken of. In the app, also for what failed. Links, tabs, focus rings and important buttons are never red. If more than about a fifth of a picture is red, something is wrong. One exception: the block on the first screen of the website, a solid made of sound, with the name in red beside it. There is one of it, so nothing else may borrow the red. `--sand` is for literals in code only.
3. **Light comes from the top left.** Solids have a lit side, a dithered falloff and a thin pool of shadow under them. Specks of dust sit in the empty air.
4. **Rough means live, exact means finished.** Roughness is never decoration. It is sound or blood: the torn capitals of the name and of a big heading, a `.stamp`, the live word and the live button. The tear comes from three filters that `kit/ink.js` puts in the page (`#torn-1`, `#torn-2`, `#torn-big`); in the drawn wordmark it is part of the outline. Text you read, lines and buttons at rest are cut straight.
5. **Type.** OpenMono Kinky, the typeface of the Blood community, for all text: 400 to read, 500 for buttons, 700 in a stamp, light for a first guess. Four sizes: `--t1` 14 note, `--t2` 16 text, `--t3` 20 lead, `--t4` 28 heading. Anton in torn capitals for the headings of the website, and plain for one large number per piece (`.big`). The wordmark is drawn, never typed. Vazirmatn for Persian and Arabic script. Space comes in seven steps, `--s1` to `--s7`: 4 8 12 20 32 52 84.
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
- `kit/hearing.js`: pins, needle and drum over a recorded run of the engine (`kit/take.js`). `kit/holes.js`: the Blood packages, their cords and the plug that finds no hole.
- `kit/tongue.js`: the visitor's language. `Tongue.now` follows the browser, `Tongue.set(id)` is a choice that is remembered, `Tongue.picker(select)` fills a list, `Tongue.on(fn)` hears a change, `Tongue.pack(tag)` finds the pack. **No sample sentence is ever hard-coded in one language: take it from here.** The 33 sentences were written for this page and still want a native reader.
- `kit/speech.js`: `window.SPEECH` with real output of the engine for a 9.6 s synthetic clip: `env` (level per 20 ms), `spec` (40 bands per 20 ms, one base-36 digit each, 0 to z, low band first), `words` with `startMs` and `endMs`, `segments`, `text`.
- Classic scripts only, no build, no network, works from `file://`.

## The pieces

`bloodhush.html` is the whole thing in one file: open or send that one. It is made by `python tools/bundle.py`; run it after any change. `index.html` is the source page and needs its neighbours: `hero`, `reading`, `closer`, `keys`, `huds`, `listener`, `anatomy`, `city`, `parts`, `brand`. Each also opens alone. A new control goes into `kit/parts.css` first and into the table in `parts.html` with every state it has.

### The landing page

`landing.html` and `landing.js`. The bundler packs them into `website/index.html`, which is the whole site and is what gets deployed. Never edit that file: change the sources and run `python tools/bundle.py`. CI fails when the two differ.

- The page tells two facts: the app is written in Blood, and it hears with TinyASR, the speech model Telegram published. It has no rivals and compares itself with nobody. No Telegram logo, plane or blue, no Blood logo, and the footer says that neither made or endorses it.
- Six parts, one picture each, one sentence of explanation each: the block, how it hears, languages, what it is built of, where it types, the download. If something is added, something else goes.
- The first screen is the red block (`kit/block.js`). A voice falls on its 1,024 pins, goes down through the stack and comes out below as exact lines, one mark per word. The pale plate is TinyASR, the red body is the program with a course for each of its 8 Blood packages. Pointing at a layer, or at its name in the sentence, lifts it. At rest the pins stand up as the mark. Over them the pointer raises them, a click or a drop of rain is a wave, a drag or the arrow keys turn it, Enter sends a wave. There is no text inside it.
- "it hears with tinyasr" (`kit/hearing.js`) replays `kit/take.js`, what the engine really wrote while it heard the clip. The needle is the time, the drum stands where the last final sentence ends. The six corrections are in the recording, and the check looks each of them up. Never write a mistake by hand. To record again, push the clip through `tinyasr_session_push` and keep every change of `commit` and `partial`.
- "it is written in blood" (`kit/holes.js`) shows the 8 packages at their true size, 100 lines to a course, and a cord for everything their `caps` line declares. The check reads both from `packages/`. Write "declares", never "cannot": `host_ffi` calls foreign code, and `lede_app` has no `caps` line, so the page says "not stated".
- "say it yourself" brings the real TinyASR into the page (`kit/ear.js`, WebAssembly, one worker). The size stands on the button and nothing is fetched before the click; the pins rise as it arrives. From then on the key opens the visitor's microphone, the words are the engine's, and the last line gives the time their own browser needed. Nothing is sent. The microphone is free the moment the key is up, and when the tab is hidden. It knows English, Russian and Ukrainian, and takes the visitor's. The models come from `website/ear/`: run `ear/fetch.sh` once, the Pages workflow does the same. More in `ear/README.md`.
- A browser that cannot do it, or a page opened as a file, says "use my own voice" instead: the microphone moves the pins and writes nothing. Refused or missing, the clip plays and the page says so.
- The sentence under the name is the engine's transcript of the clip. Holding the key dictates it again at the real word times. Rain lands on the lines of text and never crosses a letter.
- The five results under "it knows where it is typing" are real output of `post_process` in `packages/core_context`. If that code changes, run it again on the sentence and update `PLACES`.
- The one speed on the page comes from the 59.53 s row of `docs/benchmarks/results.json`, and the check compares them. The page says that the recording is a computer voice, and its last question names the weak side: rare names.
- Framed pieces come without their side notes there (`html.lite`).
- After a change to the first screen, make the share card again: `node tools/view.mjs landing.html ../../website/og-card.png 1200 630 dark en-US "document.querySelectorAll('.mast,.desk,.words .cap,.lead').forEach(n=>n.style.display='none')" 2600`.
- Before release: `scripts/set-repo.sh OWNER/NAME` types the public address into `landing.js` (`SITE.repo`), `landing.html`, `website/robots.txt`, `website/sitemap.xml` and the root `README.md`, and builds the site again. Check `SITE.files` at the top of `landing.js` by hand. Until then the download buttons say "not out yet", and `scripts/set-repo.sh --check` stops the Pages and release workflows.

### The night machines

`kit/things.js` holds twelve small solids that stand where another app would put an icon: a tower between two brackets, a street terminal, a hanging sign, a table under a lamp, a recorder, a lifter, an archive, somebody in the rain, a laptop, a slab, a wall of panes, a tower far away. `Things.mount(canvas, name)` puts one on a page. Each has a solid (`cut`), what shines by itself (`glow`), a red bar where the cursor stands (`neon`) and a light shaft. They turn toward the pointer and it rains on the one you point at. Same rule as for the night pieces: mood, never props, names or lettering from a film. They all stand in `parts.html` under things.

### The night pieces

`closer`, `listener` and `city` borrow a mood from the Blade Runner films: machines that look at things, rain, light in the dark. They borrow no names, props, lettering or pictures, and must not. Each still has to pass the one-sentence test and rule 7.

- `closer` enlarges the clip down to one measured number and refuses to go further.
- `listener` opens for the clip's real speech. The red fibre is the language of the clip, not a measured detection.
- `city` is 1 MiB to a floor for every tower.

## Checks

`PLAYWRIGHT=<playwright-core> node tools/check.mjs` tries what the pieces do. Name groups to run them side by side: `fits`, `tongue closer`, `listener city machines`, `motion landing`, `alone`. `tools/look.mjs` takes a picture of one whole page in any width, theme and language, `tools/view.mjs` of one screen.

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
- v1.0.0 as Bloodhush, macOS arm64: binary 4.83 MB, disk image 2.21 MB (2,207,320 bytes, 2.11 MiB, built by GitHub Actions).
- 73× real time and 125.4 MiB peak memory on an Apple M5 Max, CPU only, 59.53 s synthetic clip, 819.6 ms, 0.67% of words wrong.
- Technical names, 7.33 s clip: 41.18% of words wrong, 5.88% with the names in the vocabulary.
- Shortcut: right Option by default on macOS. Under 220 ms is a tap and latches recording on until the next tap. 220 ms or longer is a hold and records until release. Two taps within 320 ms count as a double tap. Escape cancels.
- Six HUDs: Dynamic Notch, Floating Pill, Kinetic Orb, Caption Bar, Mini-Studio Dock, Menu Bar (stealth).
- Two passes: a fast pass writes a tentative tail, a second pass settles it into final text.
- Exports: txt, md, srt, vtt, json.
