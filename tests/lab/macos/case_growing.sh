# guest: grow.sh : Glass Pill on a grey window, a long sentence; 24 pictures of it in /tmp/g/
. ~/t/lib.sh; killall clicks 2>/dev/null; bash style.sh glass-pill; ./seq d 53 p 50 u 53 p 900 >/dev/null; (./clicks /tmp/clicks.txt >/dev/null 2>&1 &); sleep .6; python3 ui.py m 200 400; rm -rf /tmp/g; mkdir /tmp/g
(./seq d 61 p 60 u 61 p 100 play o.wav wait p 300 d 61 p 60 u 61 p 300 >/dev/null &); for i in $(seq 10 33); do screencapture -x -R 340,740,600,130 /tmp/g/$i.png; sleep .12; done; sleep 1; killall clicks; ls /tmp/g | wc -l
