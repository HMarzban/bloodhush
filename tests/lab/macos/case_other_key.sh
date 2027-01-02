# guest: keys12b.sh : point 5: another key during a held dictation, and keys when nobody dictates
. ~/t/lib.sh; sw_vers -productVersion; front; python3 ui.py k esc; L=~/t/send.log
for kc in 0 109 124 0 109 124; do clr; h=$(nh); ./seq d 61 p 250 play f4.wav p 900 d $kc p 60 u $kc wait p 150 u 61 p 1100 >/dev/null; echo "key $kc after 1.1 s: [$(te)] history +$(( $(nh)-h ))"; done
for ms in 100 250 400; do for kc in 109 0; do clr; h=$(nh); ./seq d 61 p $ms d $kc p 60 u $kc p 300 u 61 p 900 >/dev/null; echo "key $kc after $ms ms: [$(te)] history +$(( $(nh)-h )) $(mic)"; done; done; screencapture -x /tmp/note.png
clr; python3 ui.py t x k enter t y; ./seq d 58 p 30 d 35 p 50 u 35 p 30 u 58 p 200 d 61 p 30 d 0 p 50 u 0 p 30 u 61 p 400 >/dev/null; echo "nobody dictates: x Return y, left Option+P, right Option+A: [$(te)]"
(open -a Safari &); sleep 1; python3 ui.py c 300 200; : > $L; ./seq d 36 p 50 u 36 p 150 d 53 p 50 u 53 p 200 >/dev/null; echo "nobody dictates, page got: $(cut -d' ' -f2- $L | tr '\n' ';')"
: > $L; ./seq d 61 p 60 u 61 p 250 play f4.wav p 900 d 53 p 70 u 53 p 400 >/dev/null; killall afplay 2>/dev/null; echo "by tap, Escape cancels, page got: $(cut -d' ' -f2- $L | tr '\n' ';') $(mic)"
