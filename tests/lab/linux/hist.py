import json, os, sys, glob

n = int(sys.argv[1]) if len(sys.argv) > 1 else 3
d = os.path.expanduser("~/.local/share/app.bloodhush.desktop/")
for f in glob.glob(d + "hist*"):
    L = open(f).read().splitlines()
    print(f.split("/")[-1], len(L))
    for l in L[-n:]:
        try:
            j = json.loads(l)
        except Exception as e:
            print("BAD", l[:80])
            continue
        print({k: (v if not isinstance(v, (list, dict)) else "..") for k, v in j.items()})
