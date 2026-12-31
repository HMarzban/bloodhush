# Changelog

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Changes to one part are also in its own file: [`packages`](packages/CHANGELOG.md), [`native/host`](native/host/CHANGELOG.md), [`ui`](ui/CHANGELOG.md), [`website`](website/CHANGELOG.md).

## [Unreleased]

## [1.0.0] - 2026-12-31

The first public release. Bloodhush is a dictation app written in Blood 0.0.28 that hears with TinyASR.

- Hold or tap a key, speak, and the text appears at the cursor. The speech stays on the computer.
- 75 languages in 38 packs, language detection, and a second pass that corrects the text.
- Recordings to plain text, Markdown, subtitles or JSON.
- Text cleanup for code, terminal, chat, mail and meetings, with a dictionary, snippets and context phrases.
- A disk image for macOS 15 or later on Apple silicon, signed ad hoc and not notarized. The Linux build has not been tried on a real desktop. There is no Windows build yet: its tests crash.
- A website where the same engine runs in the browser.
