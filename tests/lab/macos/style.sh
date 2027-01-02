# guest: style.sh PRESET : sets the style of the display, starts a dictation by tap in TextEdit, picture of the display
cd ~/t; osascript -e 'quit app "Bloodhush"'; while pgrep -x bloodhush >/dev/null; do sleep .1; done
python3 -c 'import os,json,sys
p=os.path.expanduser("~/Library/Application Support/app.bloodhush.desktop/settings.json");d=json.load(open(p));d["activeLangSetting"]="auto";d["ui"]["preset"]=sys.argv[1];json.dump(d,open(p,"w"),ensure_ascii=False)' $1
open -a Bloodhush; sleep 1.7; open -a TextEdit; sleep .5; python3 ui.py k cmd+a k delete t "x "; ./seq d 61 p 60 u 61 p 300 play f2.wav wait p 400 >/dev/null; screencapture -x /tmp/st-$1.png
