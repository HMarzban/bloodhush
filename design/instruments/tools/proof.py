"""Puts every test of the version people download, and what nobody has tried, into kit/proof.js.

    python3 tools/proof.py            # writes the data again
    python3 tools/proof.py --check    # fails when it is out of date, a test has no plain words, or a source no longer says so

The tests are read from the tag of that version, not from the folder: the page speaks about the file visitors get.
What fails and what is unknown stands below, with its source and the words of it. A new test needs one line in WORDS.
If you are not sure that something was tried, it belongs in UNKNOWN. When a ring has been tried, take it out and say so in the changelog.

Counted is what runs on a Mac: `blood test`, and `cargo test` in native/host. Tests of native/host that run only on Linux or only
on Windows are left out, and so are those of the TinyASR copy (native/host/vendor): they are the engine's own.
"""
import json, re, subprocess, sys
from pathlib import Path

VERSION, COUNT = "1.1.1", {"Blood": 195, "Rust": 64}   # what the test runs on a Mac say: 195 passed, 64 passed
ROOT = Path(__file__).resolve().parents[3]
# before the release there is no tag yet: then the last commit is read. the links on the page work once the tag is pushed
TAG = "v" + VERSION if subprocess.run(["git", "rev-parse", "-q", "--verify", f"refs/tags/v{VERSION}"], cwd=ROOT, capture_output=True).returncode == 0 else "HEAD"
OUT = ROOT / "design/instruments/kit/proof.js"
PARTS = {"key": "key", "other": "not a Mac", "lock": "locks", "type": "typing", "win": "window", "file": "files", "hear": "hearing", "lang": "languages"}
IDS = list(PARTS)

# ---- one line for each test: part | how its name begins | what it proves
WORDS = """
key | Hybrid Smart: short tap | a short tap starts listening, and the next tap ends it.
key | Hybrid Smart: hold >= 220ms | hold the key and talk. it stops the moment you let go.
key | Hold-to-Talk debounces | a touch shorter than 120 milliseconds is ignored.
key | Double-Tap Modifier | two taps within 320 milliseconds start it, unless another key comes between.
key | Chord action firing | several keys at once work, escape cancels, enter sends.
key | Cancel and Commit & Return listen | another key for cancel or send: the new one works, the old one stops working.
key | Cancel and Commit & Return take no | cancel and send refuse a key that would write something into your text.
key | a key for Cancel that would write | such a key from an older version goes back to escape.
key | The key for Switch Profile | one key goes through your profiles, and the display says which one is on.
key | The keys of each system | it warns you when the system already owns the key you picked.
other | Right Alt is AltGr | right Alt writes @ and € on many keyboards. outside the Mac it is never the key from the start.
key | Every platform starts | all 11 actions have a key from the start, on every system, and no key has two.
other | Right Ctrl held | press right Ctrl and C to copy, and the dictation it began is dropped.
other | The desktop's key: hold to talk | where the Linux desktop hands over the key, you can hold it or tap it, as on a Mac.
other | An up of the desktop's key | the desktop forgets to say that you let go? the next press ends the recording.
other | The desktop's key keeps | the desktop takes the key away in the middle of a sentence, and the sentence is kept.
other | The desktop's key records | the same with the whole app behind it: the key is gone, the text is there.
other | The host says who | the page knows who hears the key, and hears it when that changes.
other | Who hears the key | no clear answer about the key counts as no.
other | Linux: a question the desktop | the Linux desktop asks late? the page shows it at once.
other | No key of a full keyboard | every key of a full keyboard has a name, on Linux and Windows.
key | macOS hardware keycode and | a Mac says "61". the app knows that this is the right option key.
key | macOS keycodes and single-bit | pressing a modifier on a Mac counts once, not twice.
key | FLAGS event with several | several modifiers pressed at once are told apart, always in the same order.
other | Win32 virtual-key codes | the key numbers of Windows get the right names.
other | Linux evdev and X11 | the key numbers of Linux get the right names.
key | KeyBinding, ConflictReport | your key, your profiles and your texts survive being saved and read again.
key | UI/tray dictation.start enters | started with the mouse, it can still be stopped with one key.
key | Live permission auto-detection | allow the key in system settings, and it works without a restart.
key | A permission that comes while | a permission that arrives while you talk does not make it miss your finger leaving the key.
key | Choose Apps counts | on macOS 27.3 you may allow it in some apps only. it understands that, and stops asking.
key | dictate.command hotkey | the command key asks for a rewrite once, then forgets about it.
key | Smart shortcut -> active-app Code | the whole way: key, sound, words, cleaning, pasting, history.
win | Full RPC command coverage | settings, files, microphone: every request gets an answer, and nonsense gets an error.

hear | Live preset switching mid-dictation | change the display while you talk, and the microphone never stops.
hear | Two-pass partials, eou | the first guess, the correction and the paragraph all arrive in order.
hear | segments_from_words | the same words always give the same subtitles.
hear | dictation.start with 0 installed | with no language installed it says so, and leaves the microphone off.
hear | Missing Silero VAD | without the part that notices speech, it fetches it instead of guessing.
hear | audio.spectrum carries | the clock on the display runs while you talk.
hear | Empty sub-chunk TinyASR | a moment without news does not wipe the words you already see.
hear | A dictation without a word | you say nothing, it writes nothing down.
hear | Quitting saves a running | quit in the middle of a sentence, and the words are kept.
hear | W2-B1.2 | the last syllable counts too: sound still waiting is heard before it finishes.
hear | W4-B1 | when you fall silent, the meter falls silent.
hear | models load after | the window draws first, the heavy speech files load after it.
hear | dictation opens the microphone before | it opens the microphone first and asks its other questions later.
hear | AsrConfig | speed, processor and vocabulary settings really reach the engine.
hear | A term is spelled as the person | your words are spelled the way you typed them.
hear | The time in which macOS asks | while macOS asks for the microphone, nobody says that it is silent.
hear | automatic_threads_are | it takes four processor cores at most, and leaves you the others.
hear | W2-B1.4 | with nothing to do, it looks up only every 30 seconds.
hear | Real liblede_host.a link smoke | Blood and Rust are in one program, and each can call the other.
hear | Corrupt model buffer | give it a broken speech file: it says no, and does not crash.
hear | TinyASR JSON event and word | words, corrections and full stops from the engine are read correctly.
hear | TinyASR v10 parser yields | every word comes with the time it was said.
hear | Real liblede_host.a: P-core | junk instead of a speech file is refused with a reason.
hear | AsrEngine.Live | asked to listen without a speech file, it explains what is missing.
hear | TinyASR session parser | silence from the engine is understood as silence.
hear | asr_issue_118 | a language detector of the wrong build is refused.
hear | asr_active_session_guard | the engine cannot be changed while it is listening.
hear | asr_vad_prob_json | a long answer from the engine is kept until somebody has room for it.
hear | select_mic_device | it prefers a wired or built-in microphone to a Bluetooth one.
hear | capture_health_stall | a microphone that goes dead is noticed after two seconds.
hear | capture_processor_pushes | a tone goes in, and the same tone comes out, as loud as it was.
hear | audio_capture_stop | stopping twice is as good as stopping once.
hear | devices_can_be_asked | it can ask for the microphones again and again. on Windows that once crashed.
hear | oncelock_earcon | the four small sounds are quiet and do not click.
hear | contents_survive | big blocks of sound keep every sample while they grow.
hear | freed_big_buffers | memory it no longer needs goes back to the system at once.
hear | big_alignments_hold | big blocks of memory start where the processor wants them.
hear | tinyasr_version_is_10 | it is the engine we think it is, and it refuses junk.
hear | new_lid_and_last_json | nothing at all, handed to the language detector, is handled.
hear | spsc_audio_ring | sound comes out in the order it went in.

type | Clipboard-only fallback | if it may not paste, it copies, and says so.
type | A failed copy | it never says "copied" when nothing was copied.
type | Paste Last says | the button for the last text says so when it could only copy.
type | In the Menu Bar style | no display on the screen? then the menu bar gets a sign when a text was only copied.
type | Notices after dictating | when the text waits on the clipboard, it tells you which keys to press.
type | granted_means | it says "granted" only when it may paste everywhere.
type | the_four_states | everywhere, here, elsewhere, nowhere: it knows the four answers a Mac can give.
type | nobody_asks_the_post_event | take the permission away, and it notices. macOS has a second question whose answer is stale. it does not ask that one.
type | a_space_only | two dictations in a row get a space between them. Japanese gets none.
type | clipboardRestoreMs (default 300) | your old clipboard comes back after the paste.
type | Local Rewrite enabled | if the rewriter does not answer, you get your own words.
type | rewrite.test RPC | the test button tells you whether the rewriter answers.
type | W2-B1.3 | change to another app while it rewrites, and nothing is typed into the wrong one.
type | Default 6 profiles | code, chat, mail, terminal: it knows which one is in front.
type | no_key_is_pressed_in_finder | with Finder in front nothing is pasted, unless a name is being written there.
type | Post-processor removes fillers | "um" goes. the umbrella stays.
type | Post-processor handles self-correction | "on Friday, no, on Thursday" ends on Thursday.
type | Code/Terminal ASCII | in code the quotes stay straight and no full stop is added.
type | Dictionary replaces a Persian | your own words are replaced in right-to-left text too, but not inside other words.
type | Whole-word matching treats CJK | in Chinese and Japanese it knows where a word ends.
type | Whole-word matching accepts curly | curly quotes do not hide a word from your dictionary.
type | replace_phrase and word | a letter is never cut in half.
type | Spoken punctuation is gated | say "question mark", and it writes one only if you asked for that.
type | auto_paragraph splits | a long text gets paragraphs. those it already has are kept.
type | Persian/Arabic spacing | right-to-left text keeps its own spaces and commas.
type | build_tinyasr_context | the engine gets the right names for the app you are in.
type | Dictionary and Voice Snippet | your dictionary is still there tomorrow.
file | supported_media_extensions | it knows which sound files each system can read.
type | inject_text_keep | asked to type nothing, it types nothing and says why.
type | active_app_gen | it asks again which app is in front instead of remembering.
type | rewrite_worker_async | the rewriter works in the background and can be cancelled.
type | rewrite_text_succeeds | other scripts, emoji and quotes come back from the rewriter unharmed.

lang | Live Auto-LID | it waits until it is 70% sure which language you speak.
lang | Importing TinyLID | add the language detector, and it works at once. delete it, and it is gone.
lang | Concurrent model.download | press download twice, and it downloads once.
lang | model.download for any ASR | a language brings along the part it cannot work without.
lang | Uninstalled explicit language | choose a language you do not have, and it tells you.
lang | W2-B1.1: | one key jumps between your two languages, and both are ready.
lang | preload leaves TinyLID | with a fixed language, the detector stays on the disk.
lang | Corrupt model download fails | a damaged download is thrown away, not opened.
lang | FIPS 180-4 | the checksum maths matches the official examples.
lang | Catalog has all 41 | all 41 speech files are listed, each with its checksum.
lang | Language lookup and RTL | it knows which languages run from right to left.
lang | canonical_tinyasr_lang | 94 variants, 75 languages, no name left over.
lang | verify_and_unpack | a file with the wrong checksum is not even unpacked.
lang | A failed download says what | a failed download gives a reason, not a number.
lang | A model that cannot be written | a full disk ends a download with a reason and a second chance.
lang | Download temp file names | two downloads never write into the same file.

file | Streaming file job | a long recording shows how far it is, and which language it hears.
file | file.pickAndEnqueue | pick a file and it is written down. cancel, and nothing happens.
file | Reopened store seeds | after a restart, new texts do not overwrite old ones.
file | W2-B1.5 | an export goes where you said, and nowhere else.
file | W2-B1.7 | the copy of a recording you dropped in is deleted when it has been written down.
file | Multi-format exporters | text, markdown, two kinds of subtitles and json all come out valid.
file | MemFs round-trip | settings survive closing the app.
file | Corrupt settings recovery | a broken settings file does not take your history with it.
file | Damaged settings never | one damaged letter in the settings costs that letter.
file | old settings that cannot | settings it cannot write back do not stop it, and it says so.
file | A damaged history never | a damaged history still opens, with every text that can be read.
file | A history that cannot be read | a history it cannot read is never written over.
file | A record cut off | the disk was full in the middle of a text: the next one is safe.
file | A dictation that could not be saved | a text that could not be saved says so, and stays on the page.
file | Deleting a term | delete a word, and it is gone from the safety copy too.
file | Quitting saves a text that waits | a text still waiting for the rewriter is saved when you quit.
file | Multi-token scored | you find old texts by a few words from them.
file | StoreService.FsLayer | the history works with whatever disk it is given.
file | History search over Persian | search works in other scripts too.
file | Legacy settings.json | settings from an older version open.
file | LocalStore.open_readonly | looking does not write.
file | O(1) append_transcript | two thousand texts open in the right order.
other | Linux and Windows settings | old settings get a key that works on Linux and Windows. one you chose yourself stays.
other | Files and folders by the rules | it understands the folders of Windows, whichever way the slash leans.
other | Files and folders on macOS | on Linux and on a Mac, a backslash in a name is just a letter.
file | migrate_settings | an old settings file is brought up to date once, and your keys stay.
file | 0.1.0 legacy JSON | a file from version 0.1 still reads.
file | CLI argument parser | the command line understands what you ask.
file | CLI --transcribe parses | it refuses impossible settings on the command line.
file | CLI record carries | subtitles made on the command line have the real times.
file | split_cli_context | names with commas between them are separate names.
file | parse_dialog_paths | several files picked at once all arrive.
file | streaming_media_read | m4a and wav are read in small bites, and nothing is lost between them.
file | fault_injection | empty, broken or cut off files, and films without sound, are refused.
file | mid_read_close | stop in the middle of a file, and the file is let go.
file | detect_supported_media | it looks at the first bytes, not at the name of the file.
file | wav_loader_decodes | a wav recorded at another rate is converted.
file | wav_loader_rejects | a wav with impossible numbers in it is refused.
file | macos_decodes_real_m4a | a real m4a, made by the Mac itself, is opened.
file | save_dialog_default | a file name cannot break out of its folder.

win | permissions.openSettings forwards | the buttons lead to the right page of system settings.
win | ui.showHud toggles | the display comes when you talk and leaves when you are done.
win | window.action | drag, zoom, minimise and close reach the window.
win | ui.setPreferences persists blood | the theme you chose is still there tomorrow.
win | Rapid random preset | click wildly through all six displays, and the last one wins.
win | ui.showHud while in Stealth | a hidden display comes back as the one you had.
win | ui.setCustomHud and rewrite | a display you made yourself is saved.
win | open answers without | the window opens before the system has answered all questions.
win | The page hears how long | the window shows how long you talked, not a guess.
win | permissions.openSettings/request | come back from system settings, and it looks at once.
win | Quit from the menu bar | quit from the menu bar or with cmd+Q: your words are saved first.
win | app.quit answers | the quit button really quits.
win | The app stays open when | when the last text cannot be saved, it stays open and shows it. once.
win | A double click on Quit | a double click on quit counts as one.
win | Quit says once | a recording is still being written down? it says so before it quits.
win | The commands of the tray | the icon, the key of the desktop and a second start all reach the same dictation.
win | A frozen app | a frozen app is not taken for a closed one.
win | A second start waits | open it twice in a hurry, and the second one waits for the first.
win | a_tray_command | a command that is read late still counts from the moment you gave it.
win | nothing_to_tell | with nothing to say, it opens no window to say it.
other | --toggle and --quit | you can start, stop and quit it with a command.
other | Without a window | no window possible? it says what to do, and does not send you to a browser.
other | On Windows the pages | on Windows it finds its own window, also on another drive.
win | UiPreferences round-trips | all six displays keep their names.
win | AppStateSnapshot initial | the first picture of the app is complete.
win | JSON-RPC 2.0 request | window and core speak the same language.
win | platform_from_id | it knows which system it is on.
win | webview_target | a message for the display does not go to the window.
lock | The pages come from | it shows only its own pages, not those of the folder it was started in.
win | Single-instance | open it twice, and only one of them may stay.
win | First start under the new name | your texts moved along when the app changed its name. once.
win | json_id_token | every answer finds its question.
win | poll_only_ipc | ask the core something, and the answer comes on the same line.
win | http_bridge_unique | a late answer is not given to the wrong question.
win | closed_event_streams | twenty old tabs do not lock out the new one.
win | headless_pump | it sleeps until there is something to do, then wakes at once.

lock | is_loopback_http_url | 24 disguised addresses, and only those of your own machine pass.
lock | W2-B1.6 | text for the rewriter cannot be sent to another computer.
lock | url_validation_matches | 34 more, checked by the other half of the program.
lock | CLI --doctor parser | the check-up reports "fine", "hm" or "broken" in a way a script can read.
lock | CLI --doctor is strictly | the check-up writes nothing and does not print your name.
lock | doctor_host_snapshot | the check-up works without starting the app.
lock | ctx_null_doctor | the check-up can see permissions and microphones before the app has started.
lock | download_url_rejects | an address with invisible characters in it is refused.
lock | a_failed_download | no network and a full disk are told apart.
lock | the_owner_of_a_connection | on Linux it asks who is calling. somebody else on the same computer gets nothing.
lock | a_refusal_arrives | a stranger is refused, and gets to hear it.
lock | http_bridge_enforces | a web page that pretends to be the app is turned away.
lock | http_bridge_upload_rejects | another website cannot hand it a file.
lock | http_bridge_upload_enforces | too big, too many, or not sound: refused. file names in other scripts are fine too.
lock | http_bridge_upload_partial | a transfer that breaks off leaves nothing behind.
lock | http_bridge_stop | when it stops, it cleans up its own files and no others.
lock | http_bridge_rpc_oversize | a message that is far too long is refused.
lock | verify_private_dir | the folder for your recordings is closed to other users.
lock | macos_codesign | it asks macOS whether you are typing into a password field.
lock | sha256_file | the checksum of a file on disk comes out right.
lock | download_rejects_evil | a download may not be sent on to an address that is not encrypted.
lock | open_url_validates | it hands your browser addresses of your own computer, and no others.
lock | open_url_rejects | an address cannot smuggle in a command.
lock | http_bridge_rejects_cross | a stranger's request is refused.
lock | When the screen is locked | lock the screen, and the microphone goes off. your words wait in the history.
lock | a_display_that_only_sleeps | a display that only sleeps is not a locked one.
key | A key for writing is no shortcut | a letter you need for writing cannot become the key.
key | One key belongs to one action | one key, one job. it says which job has it.
key | A key that writes, or that | the same with the whole app behind it: a wrong key is not saved.
key | Keys that were held when | unlock the screen, and the first press works.
key | The key pressed again right | let go and press again at once: both texts arrive, in order.
key | A start by key that fails | the key did not start it? you are told why.
other | Who comes from 1.0.1 | coming from 1.0.1 on Linux, you are told once that there is a key now.
other | chords with Ctrl, Alt or Win | the letter of a shortcut does not land in your text.
other | a chord that another program has | another program has the shortcut already? it says so.
other | X11: while a shortcut is recorded | on Linux with X11 the app hears the Super key that the page never gets.
other | The page is told whose key | news about the key stays until you have read it.
hear | System default is no microphone | "system default" follows the system, and is not taken for a microphone.
hear | the_list_begins_with_the_default | two microphones with the same name can be told apart.
hear | A computer without a microphone | no microphone? it says that, and does not blame a permission.
hear | Linux without a microphone | the same on Linux, where the system lists one anyway.
hear | A recording of pure silence | when no sound arrives it says so while you are still talking.
type | A text that had to wait | a text that had to wait does not land in the wrong app.
type | a_press_that_nobody_has_read | it does not paste while you are pressing a key.
type | A new recording while the text | talk on while the last text is being rewritten, and neither is lost.
win | A log-out saves | log out in the middle of a sentence, and the words are kept.
win | When the system ends the app | the computer shuts down: what was said so far is in the history.
win | Esc closes an open list | escape closes the open list first. only the next one cancels.
win | a_file_can_be_dropped | drop a recording on any page of the window.
win | the_display_takes_the_keys | the floating display takes the keyboard only while you search in it.
win | Outside the Mac, Quit saves | quit during a recording, and the dictation is kept.
win | --help on the Mac names | help lists only what works on your system.
win | the login switch shows | "launch at login" shows what the system says, not what we wish.
win | Both pages hear that a file dialog | while a file dialog is open, the window waits for it.
win | What goes wrong is said | errors come in plain words.
win | settings that were lost | settings that were lost are told, until you have read it.
win | the display that came with the notch | choose another display, and the notch goes.
lang | A language that is not installed | a language that is missing is called by its name.
lang | the window and the display hear of a language | choose a language in one window, and the other knows.
file | A recording without a word | a recording without a word leaves nothing in the history.
file | A deleted text that is taken back | take back a deleted text, and it stands where it stood.
"""
# a note for one test, by its name, when "it passes on macOS and Linux" would not be the whole truth
MORE = {}

READ, AGENTS, LINUX, WIN, BENCH, RAW = "README.md", "AGENTS.md", "docs/linux.md", "docs/windows.md", "docs/benchmarks/results.md", "docs/benchmarks/results.json"
LOG, TRIAL = "CHANGELOG.md", "trials in virtual machines with a virtual microphone and a computer voice: 1.0.1 on macOS 15.7.7 and 27.3, 1.1.0 on Ubuntu 24.04 and 26.04 (GNOME, Wayland and X11), on Plasma 5.27 and Xfce 4.18, and on Windows 11, until 2027-01-01"
CODE = "read in the tests of the tag"

# ---- known to fail in this version: part, what, how it shows, source, words that must stand in the source. a star: also in the list under the picture
FAILS = [
    ("win", "* after an update, macOS takes the permissions back.", "to macOS every new version is a stranger, because Apple has not checked it. take Bloodhush off the list and add it again.", READ, "After every update, macOS blocks the first start and drops the permissions"),
    ("win", "* the first double click.", "macOS blocks the app, for the same reason. the steps are below.", READ, "The macOS build is not notarized"),
    ("other", "* Windows warns you, once.", "the file is not signed. the steps are below.", READ, "The Windows files are not signed"),
    ("other", "* Linux and Windows: recordings.", "wav only.", READ, "On Linux and Windows, recordings must be WAV"),
    ("other", "Linux with Wayland: some terminals.", "foot does not tell anybody that it is in front. the text waits on the clipboard, and Ctrl+Shift+V brings it.", TRIAL, None),
    ("other", "Linux with i3lock or swaylock.", "they tell nobody that the screen is locked, so a dictation goes on behind it.", LINUX, "i3lock and swaylock do not report it"),
    ("other", "Linux: after you remove it.", "GNOME keeps the key, and the key does nothing. the guide says where to delete it.", LINUX, "GNOME keeps the key"),
    ("other", "Linux: the icon.", "GNOME on Debian and Fedora shows none without an extension. open the app again, and its window comes back.", LINUX, "GNOME on Debian and Fedora shows no such icons"),
    ("other", "Linux with Wayland, enlarged to 125%.", "the letters are a little soft.", AGENTS, "At 1.25x on Wayland the app is a little soft"),
    ("other", "Windows: apps that run as administrator.", "Windows lets nobody type there. the text waits on the clipboard.", WIN, None),
    ("hear", "two languages in one dictation.", "it listens for the language once, at the start. what comes in another one turns into nonsense.", AGENTS, "Speech that changes language in the middle comes out wrong"),
    ("hear", "rare names.", "of 17 words full of technical names, 7 came out wrong. with the names in your list first, 1.", BENCH, "(7/17 edits)"),
    ("file", "a damaged history.", "it opens and keeps what it can read. but it does not tell you that something was damaged.", READ, "the app keeps what it can read but does not tell you"),
    ("file", "deleting a text on a full disk.", "it needs a little room to write the shorter list. without it the text stays.", "packages/CHANGELOG.md", "A text that cannot be deleted stays in th"),
]

# ---- nobody tried it, or nobody wrote it down. the same order
UNKNOWN = [
    ("other", "* Linux or Windows on a real computer", "both ran in virtual ones, with a microphone made of software.", READ, "Nobody has tried the Linux and Windows apps on a physical computer yet"),
    ("key", "* a keyboard that is not American", "on Linux we switched the layout of a virtual one. nobody has typed on a real one.", TRIAL, None),
    ("hear", "* an accent", "we measured the accent of one computer voice.", RAW, "macOS say"),
    ("hear", "a room with other people in it.", "our clips were made in perfect silence.", RAW, "macOS say"),
    ("hear", "a whisper.", "with this name, we really should know.", RAW, "macOS say"),
    ("hear", "two people at once.", "our clips have one voice each.", RAW, "macOS say"),
    ("hear", "a Bluetooth headset.", "the tests choose between microphones that do not exist.", TRIAL, None),
    ("hear", "any other Mac.", "every speed on this page comes from one M5 Max, which is not a modest computer.", BENCH, "`Apple M5 Max`"),
    ("hear", "whether the paragraphs are in the right place.", "two tests of the engine would tell. they cannot find their file, and pass anyway.", "native/host/vendor/tinyasr/src/tinypar.rs", "let Ok(bytes) = std::fs::read(p) else { return };"),
    ("type", "a real language model as the rewriter.", "in the tests a few lines of code answer in its place.", CODE, None),
    ("file", "an hour of speech.", "the longest clip we measured lasts one minute.", BENCH, "`59.53s`"),
    ("file", "mp3 and flac.", "the app knows them by their first bytes. no test has listened to one.", CODE, None),
    ("file", "our subtitles in a real player.", "the format is right on paper.", CODE, None),
    ("win", "every button.", "a browser presses them in a test. no person has pressed them all.", "tests/ui/native.mjs", "a click on every control"),
    ("win", "a screen reader.", "a dictation app should be good at this. we have no record of a try.", CODE, None),
    ("win", "macOS 26.", "it was tried on 15 and on 27.", TRIAL, None),
    ("lock", "somebody from outside.", "the locks were tested by the people who built them.", CODE, None),
    ("lock", "a day on the wire.", "the code sends nothing. nobody has watched the cable to see it not happen.", CODE, None),
    ("other", "Linux with Plasma 6, Cinnamon or Sway.", "tried with GNOME, Plasma 5 and Xfce.", TRIAL, None),
    ("other", "the desktops of Ubuntu 22.04 and Debian 12.", "a test starts the app there, without a desktop.", ".github/workflows/ci.yml", "They start on Ubuntu 22.04 and Debian 12 too"),
    ("other", "Windows 10.", "tried on Windows 11.", READ, "Windows 10 is not tested"),
    ("other", "two screens on Linux.", "on Windows two virtual ones worked.", AGENTS, "graphics card or several monitors"),
]


def git(*args):
    run = subprocess.run(["git", *args], cwd=ROOT, capture_output=True)
    if run.returncode:
        sys.exit(f"cannot read {args[-1]}. a shallow copy has no tags: git fetch --depth 1 origin tag v{VERSION}")
    return run.stdout.decode("utf8")


def files(folder, ending):
    for path in git("ls-tree", "-r", "--name-only", TAG, folder).splitlines():
        if path.endswith(ending):
            yield path, git("show", f"{TAG}:{path}")


def tests():
    """name, language, where it stands, and s for a stand-in or m for Mac only"""
    for path, text in files("packages", ".blood"):
        for m in re.finditer(r'^test "((?:[^"\\]|\\.)*)"', text, re.M):
            body = text[m.end():].split("\n}", 1)[0]
            yield m[1], "Blood", f"{path}#L{text.count(chr(10), 0, m.start()) + 1}", "s" if "DesktopHost.Fake" in body else ""
    for path, text in files("native/host/src", ".rs"):
        if re.search(r"platform/(linux|windows)/|audio/pulse\.rs$", path):   # these run elsewhere, and the page counts what passes on a Mac
            continue
        alone = path.endswith("platform/macos.rs") or re.search(r'#\[cfg\(target_os = "macos"\)\]\s*mod ' + Path(path).stem + ";", git("show", f"{TAG}:native/host/src/lib.rs"))
        for m in re.finditer(r"#\[test\]\s*fn (\w+)", text):
            if re.search(r'#\[cfg\(target_os = "(linux|windows)"\)\]$', text[:m.start()].rstrip()):
                continue
            mac = alone or text[:m.start()].rstrip().endswith('#[cfg(target_os = "macos")]')
            yield m[1], "Rust", f"{path}#L{text.count(chr(10), 0, m.start(1)) + 1}", "m" if mac else ""


def packs():
    """every language pack but the one that was measured"""
    text = git("show", f"{TAG}:design/instruments/kit/languages.js")
    names = json.loads(re.search(r"names: (\{.*?\}),\n", text, re.S)[1])
    for id, codes in re.findall(r'^    \["([\w-]+)", \d+, (\[[^\]]*\])', text, re.M):
        plain = list(dict.fromkeys(re.sub(r" \(.*", "", names[c][0]).capitalize() for c in json.loads(codes)))
        if id == "en-ru-uk":
            yield "Russian and Ukrainian.", "they share a pack with English, and only English was measured."
            continue
        if len(plain) > 1 and id != "en-fa":
            plain = [p for p in plain if p != "English"]
        yield (", ".join(plain[:-1]) + " and " + plain[-1] if plain[1:] else plain[0]) + ".", "the pack is there and its checksum is known. nobody here has measured how well it hears."


def make():
    bad, rows, used, count = [], [], {}, dict.fromkeys(COUNT, 0)
    words = [line.split(" | ", 2) for line in WORDS.strip().splitlines() if line]
    for name, language, where, mark in tests():
        count[language] += 1
        hits = [w for w in words if name.startswith(w[1])]
        if len(hits) != 1 or hits[0][1] in used:
            bad.append(f"{name}: {'its words fit two tests' if hits else 'no plain words for it'}")
            continue
        used[hits[0][1]] = name
        rows.append([IDS.index(hits[0][0]), 1, hits[0][2], MORE.get(name, ""), language[0] + mark, name, where])
    bad += [f"no such test: {w[1]}" for w in words if w[1] not in used]
    if count != COUNT:
        bad.append(f"the log says {COUNT}, the tag has {count}")
    for state, lines in ((2, FAILS), (0, UNKNOWN)):
        place = 0
        for part, what, more, source, quote in lines:
            place += what[0] == "*"
            rows.append([IDS.index(part), state, what.removeprefix("* "), more, str(place) if what[0] == "*" else ""])
            if quote and re.sub(r"\s+", " ", quote) not in re.sub(r"\s+", " ", (ROOT / source).read_text(encoding="utf8")):
                bad.append(f"{source} no longer says: {quote}")
    rows += [[IDS.index("lang"), 0, what, more, ""] for what, more in packs()]
    spoken = {f["command"].split("--lang ")[1].split()[0] for f in json.loads((ROOT / RAW).read_text(encoding="utf8"))["transcription_lede"]}
    if spoken != {"en", "auto"}:
        bad.append(f"now measured in {sorted(spoken)}: take those packs out of packs()")
    newest = re.search(r"^## \[(\d[^\]]*)\]", (ROOT / LOG).read_text(encoding="utf8"), re.M)[1]
    if newest != VERSION and TAG != "HEAD":   # before the tag, this version is still called Unreleased there
        bad.append(f"the newest version is {newest}, this speaks about {VERSION}. go through FAILS and UNKNOWN, then change VERSION and COUNT")
    rows.sort(key=lambda r: (r[0], {1: 0, 2: 1, 0: 2}[r[1]]))   # what passes lies at the bottom, what is unknown on top
    lines = ",\n".join("    " + json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rows)
    return f'  const VERSION = "{VERSION}", PARTS = {json.dumps(list(PARTS.values()))};\n  const ROWS = [\n{lines}\n  ];\n', rows, bad


if __name__ == "__main__":
    data, rows, bad = make()
    if bad:
        sys.exit("\n".join(bad))
    old = OUT.read_text(encoding="utf8")
    if old.count("  /* data */\n") != 1 or old.count("  /* end of data */\n") != 1:
        sys.exit("kit/proof.js has lost its two marks: /* data */ and /* end of data */")
    first, rest = old.split("  /* data */\n")
    new = first + "  /* data */\n" + data + "  /* end of data */\n" + rest.split("  /* end of data */\n")[1]
    if "--check" in sys.argv:
        if new != old:
            sys.exit("the data in kit/proof.js is out of date: run python3 design/instruments/tools/proof.py")
    else:
        OUT.write_text(new, encoding="utf8")
    n = {s: sum(r[1] == s for r in rows) for s in (0, 1, 2)}
    print(f"{TAG}: {n[1]} tests pass, {n[0]} things nobody has tried, {n[2]} known to fail")
    print("  " + ", ".join(f"{p} {sum(r[0] == i for r in rows)}" for i, p in enumerate(PARTS.values())))
