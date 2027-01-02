"""Who lost the sound? beside.py PLAYED RECORDED: how much of what was played into the test's microphone did a second recorder beside
the app get? Says it in one line. 0: all of it, so the app is at fault. 1: not all, so it is the sound server of the test."""
import array
import sys


def loud(path):
    """Seconds with a sound in them, counted in pieces of 50 ms. 16 kHz, mono, 16 bits."""
    data = open(path, "rb").read()
    if data[:4] == b"RIFF":
        data = data[data.index(b"data") + 8:]
    pcm = array.array("h", data[: len(data) // 2 * 2])
    return sum(max(map(abs, pcm[i:i + 800])) > 650 for i in range(0, len(pcm) - 799, 800)) / 20


played, got = map(loud, sys.argv[1:3])
whole = got >= 0.9 * played
if whole:
    print("     a recorder beside the app has all of it: the app lost it")
else:
    print(f"     a recorder beside the app has {got:.1f} of the {played:.1f} s: the sound server of this test lost it, not the app")
sys.exit(not whole)
