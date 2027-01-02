# guest: case_idle_keys.sh : page in Safari: Enter and Escape with nobody dictating arrive; Escape by tap cancels and does not arrive, 5 times
. ~/t/lib.sh; L=~/t/send.log; pgrep -f srv.py >/dev/null || { nohup python3 srv.py >/dev/null 2>&1 </dev/null & sleep .5; }; (open -a Safari http://127.0.0.1:8123/ &); sleep 2.5
g(){ cut -d' ' -f2- $L | grep -vE '^KEY (Alt|v|Shift) ' | tr '\n' ';'; }
for i in 1 2 3; do : > $L; ./seq d 36 p 50 u 36 p 150 d 53 p 50 u 53 p 300 >/dev/null; echo "nobody dictates, Enter and Escape $i: $(g)"; done
# Was the microphone on just before Escape? Without that, "nobody was dictating" looks the same as "Escape slipped through"
for i in 1 2 3 4 5; do : > $L; (sleep .75; ./micwatch 1 | head -1 | grep -o "MIC=[a-zA-Z]*" > /tmp/before) & ./seq d 61 p 60 u 61 p 250 play f4.wav p 900 d 53 p 70 u 53 p 400 >/dev/null; killall afplay 2>/dev/null; wait $!; echo "by tap, Escape cancels $i: before it $(cat /tmp/before), page got [$(g)] $(mic)"; done
