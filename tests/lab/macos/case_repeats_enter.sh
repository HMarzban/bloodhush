# guest: repeat.sh : Enter held 1.5 s with repeats ends a dictation (by tap, and with the dictation key held). Nothing of the repeats may reach the page
. ~/t/lib.sh; L=~/t/send.log; pgrep -f srv.py >/dev/null || { nohup python3 srv.py >/dev/null 2>&1 </dev/null & sleep .5; }; sw_vers -productVersion; codesign -dvvv /Applications/Bloodhush.app 2>&1 | grep ^CDHash= | cut -c1-15; grep -o '"dictate.send"[^]]*]' "$D/settings.json"; (open -a Safari http://127.0.0.1:8123/ &); sleep 2
g(){ cut -d' ' -f2- $L | grep -vE '^KEY (Alt|v|Shift) ' | uniq -c | sed 's/^ *//' | tr '\n' ';'; }
: > $L; ./seq h 0 900 p 200 >/dev/null; echo "control, A held 0.9 s with nobody dictating: $(g)"; python3 ui.py k cmd+a k delete
for i in 1 2 3; do : > $L; ./seq d 61 p 60 u 61 p 250 play f4.wav wait p 150 h 36 1500 p 500 >/dev/null; echo "by tap, Enter held 1.5 s, try $i: $(g)"; done
for i in 1 2 3; do : > $L; ./seq d 61 p 250 play f4.wav wait p 150 h 36 1500 p 200 u 61 p 500 >/dev/null; echo "dictation key held, Enter held 1.5 s, try $i: $(g) $(mic)"; done
