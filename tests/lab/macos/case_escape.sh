# guest: esc.sh : hold right Option, speak, Escape; what TextEdit holds after it; then the next hold dictation; then Option+Escape alone (must still complete a word)
cd ~/t; D="$HOME/Library/Application Support/app.bloodhush.desktop"; te(){ ./ax $(pgrep -x TextEdit) | tail -n +2; }
open -a TextEdit; sleep .8; python3 ui.py k cmd+a k delete
for i in 1 2 3; do ./seq d 61 p 400 play f1.wav p 1200 d 53 p 70 u 53 p 300 u 61 p 300 >/dev/null; killall afplay 2>/dev/null; echo "held, Escape $i: [$(te)]"; python3 ui.py k esc k cmd+a k delete; done
./seq d 61 p 400 play f1.wav p 1200 d 53 p 70 u 53 p 200 d 53 p 70 u 53 p 200 u 61 p 300 >/dev/null; killall afplay; echo "Escape twice: [$(te)]"; python3 ui.py k esc k cmd+a k delete
H=$(wc -l < "$D/history.ndjson" 2>/dev/null || echo 0); ./seq d 61 p 300 play f2.wav wait p 200 u 61 p 1500 >/dev/null; echo "next dictation: [$(te)] history +$(( $(wc -l < "$D/history.ndjson") - H ))"
python3 ui.py k cmd+a k delete; ./seq d 61 p 60 u 61 p 400 play f2.wav wait p 200 d 61 p 60 u 61 p 1500 >/dev/null; echo "by tap: [$(te)]"
python3 ui.py k cmd+a k delete; ./seq d 58 p 100 d 53 p 70 u 53 p 100 u 58 p 400 >/dev/null; echo "left Option+Escape with no dictation: [$(te)]"; python3 ui.py k esc k cmd+a k delete
