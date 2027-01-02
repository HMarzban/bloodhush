# guest: keys12a.sh : point 3 (our chords type nothing) and point 4 (Escape with right Option held)
. ~/t/lib.sh; sw_vers -productVersion; front; clr; h=$(nh)
for i in 1 2 3 4 5; do ./seq d 58 p 40 d 46 p 60 u 46 p 40 u 58 p 350 >/dev/null; done; for i in 1 2 3; do ./seq d 58 p 1 d 46 p 20 u 46 p 1 u 58 p 350 >/dev/null; done; echo "Option+M 5 times, and 3 times very fast: [$(te)] history +$(( $(nh)-h ))"; screencapture -x /tmp/prof.png
ch(){ ./seq d 58 p 30 d 56 p 30 d 2 p 60 u 2 p 30 u 56 p 30 u 58 p $1 >/dev/null; }; ch2(){ ./seq d 56 p 10 d 58 p 10 d 2 p 60 u 2 p 10 u 58 p 10 u 56 p $1 >/dev/null; }
for c in ch ch2; do clr; $c 300; ./seq play f4.wav wait p 150 >/dev/null; $c 1300; echo "Option+Shift+D on and off ($c): [$(te)]"; done
clr; h=$(nh); for i in 1 2 3 4 5; do ./seq d 61 p 300 play f4.wav p 900 d 53 p 70 u 53 p 250 u 61 p 250 >/dev/null; killall afplay 2>/dev/null; echo "held, Escape $i: [$(te)] history +$(( $(nh)-h ))"; done
./seq d 61 p 300 play f4.wav p 900 d 53 p 70 u 53 p 150 d 53 p 70 u 53 p 150 u 61 p 300 >/dev/null; killall afplay 2>/dev/null; echo "Escape twice: [$(te)] history +$(( $(nh)-h ))"
