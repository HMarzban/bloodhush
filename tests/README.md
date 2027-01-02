# Tests

## Three sizes

| When | What runs | Aim |
|---|---|---|
| Each push to a branch | `ci.yml`, small: all unit tests, the packages, the installed app on a desktop (Linux, Windows), the start on old processors and older Linux versions | 5 minutes |
| `main`, a pull request, a release, or `gh workflow run ci.yml --ref <branch> -f full=true` | the same, and thirty dictations with their memory, and speech on emulated processors without AVX and AVX2 | 8 minutes |
| Before a release | the full run, and the lab: real keys and a microphone in clean guests of the three systems (`tests/lab/`) | 45 minutes |

A push that changes only `.md` files starts nothing. The job "All of it is green" is red when any job failed or was left out without a reason: look at that one.

On this computer: `make lint test-rust test-blood`, and the page suites in `tests/ui/`, which are not in CI.

## Rules for a check

1. **Seen failing once.** Run it against the last release, or with the repair taken out, before you trust its green. Write down below how.
2. **Read the result where a person would see it:** the text in the other app, the form that was sent, the file that was saved. Two of three testers once passed "Commit & Return" although Return was never pressed: they took a line break for "sent".
3. **No silent second try.** A repeat may tell a shaky check from a broken app; the first failure is reported all the same, with its evidence.
4. **No checks is red.** A run that counted nothing has shown nothing.
5. **Wait for a state, not for a time.** A fixed sleep only where the time itself is what is tested.
6. **How often is often enough.** Without a failure, 8 passes still allow a fault in 31 % of cases, 30 in 9.5 %, 300 in 1 % (95 % confidence). A new check of the whole app needs 30 passes before anyone relies on it.
7. **A strange time is a finding.** The speech on an emulated processor once took 170 s instead of 70. It was not the runner: recordings under a minute had lost all threads but one.
8. **Check the state before, not only after.** "Escape reached the page, microphone off" also fits a dictation that had never begun.
9. An agent may change how a script finds a button, never what the script expects.

## Seen failing

| Check | How it was seen red |
|---|---|
| `linux/memory.sh`, the pages keep their size | `JSC_useGenerationalGC=1` in front of it |
| `linux/smoke.sh`, a shortcut with Ctrl+W | without the care for recorded keys it failed every second time |
| `recording.rs`, the only part has all threads | before the repair: 1.0 threads at work of 4 |
| "All of it is green" in `ci.yml` | made-up results: one failed, one skipped, memory skipped in a full run |
| `ui/native.mjs`, the strength of the voice is not inherited | on the UI before the repair, in all four styles |
| `linux/` tests of the crate with a screen and a sound server | in CI without these packages: red, not skipped |
| `lab/macos/case_send.sh` | letters instead of a paste, rare: Safari 27 does it when the same text comes twice and the page emptied its field at once. Two sentences now take turns |
| `ui/native.mjs`, two modifiers saved; the sample moves | red without a fault in the app, three suites at once on a busy computer: one waited 300 ms, one wanted 10 pictures. Now they wait for the state |
| `ui/languages.mjs`, Languages to Detect | against the page that hid the row and did not say what it means: 11 checks red |
| `lab/macos/case_update.sh` | an ad hoc update over an ad hoc version: the key and the microphone are gone, 3 of 3 on macOS 15.7.7 and on 27.3 |
| `scripts/check-requirement.sh` | ad hoc over a certificate (also in the release where the certificate changes), another certificate, a requirement with the name only or with the name of a certificate only, a changed file in the app: each ends with 1 |
| All others | not written down yet. Add a line when you touch one |

Known gap: no check in CI reads a pasted text in another app. Only the lab does.
