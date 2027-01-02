# guest: alone.sh : point 6, "New line" spoken alone, 6 times; then inside a text
. ~/t/lib.sh; sw_vers -productVersion; front; python3 - <<'P'
import json,os
d=json.load(open(os.path.expanduser("~/Library/Application Support/app.bloodhush.desktop/settings.json")));print('spoken commands', [(p.get('id'),(p.get('cleanup') or p).get('spokenCommands')) for p in d.get('profiles',[])][:8])
P
python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/Library/Application Support/app.bloodhush.desktop/settings.json')))['activeLangSetting'])"
for i in 1 2 3 4 5 6; do clr; sleep .3; clr; python3 ui.py t x; h=$(nh); ./seq d 61 p 300 play f5.wav wait p 250 u 61 p 1200 >/dev/null; python3 ui.py t y; echo "New line alone $i: [$(te)] history +$(( $(nh)-h ))"; done; screencapture -x /tmp/nl.png
