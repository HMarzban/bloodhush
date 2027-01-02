# guest: lang.sh CODE : quits, sets the language in settings.json and ends the guide of the first start, starts
. ~/t/lib.sh; osascript -e 'quit app "Bloodhush"' >/dev/null 2>&1 & sleep 1.5; killall bloodhush 2>/dev/null; python3 - $1 <<'P'
import json,os,sys
p=os.path.expanduser("~/Library/Application Support/app.bloodhush.desktop/settings.json");d=json.load(open(p)) if os.path.exists(p) else {"schemaVersion":"1.0.0"};d["activeLangSetting"]=sys.argv[1];d["onboardingCompleted"]=True;json.dump(d,open(p,"w"),ensure_ascii=False)
P
(open /Applications/Bloodhush.app >/dev/null 2>&1 &); sleep 3; grep -o '"activeLangSetting":[^,]*' "$D/settings.json"
