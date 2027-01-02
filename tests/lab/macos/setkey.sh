# guest: setkey.sh ACTION KEY : quits the app, binds the action (dictate.send ...) to one key (Enter, F9 ...) in settings.json, starts it
. ~/t/lib.sh; killall bloodhush; sleep 1; python3 - $1 $2 <<'P'
import json,os,sys
p=os.path.expanduser("~/Library/Application Support/app.bloodhush.desktop/settings.json");d=json.load(open(p))
for k in d["shortcuts"]:
    if k["actionId"]==sys.argv[1]: k["keys"]=[sys.argv[2]];k["displayLabel"]=sys.argv[2];print(k["actionId"],k["keys"])
json.dump(d,open(p,"w"),ensure_ascii=False)
P
(open /Applications/Bloodhush.app >/dev/null 2>&1 &); sleep 3
