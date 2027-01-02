# guest: hl.py N [all] : the last N lines of the history, short
import json, os, sys

L = open(os.path.expanduser("~/Library/Application Support/app.bloodhush.desktop/history.ndjson"), encoding="utf8").read().splitlines()
print(len(L), "lines")
for l in L[-int(sys.argv[1]) :]:
    d = json.loads(l)
    print(
        d
        if len(sys.argv) > 2
        else [
            d.get("durationMs"),
            "inj",
            d.get("injected"),
            d.get("profileId"),
            d.get("lang"),
            "RAW",
            d.get("rawText"),
            "CLEAN",
            d.get("cleanedText"),
        ]
    )
