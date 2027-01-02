# guest: beside.sh "X,Y ..." : a dictation runs (by tap); clicks at these points; says for each whether the window below got the click and whether the recording still runs
. ~/t/lib.sh; killall clicks 2>/dev/null; (./clicks /tmp/clicks.txt >/dev/null 2>&1 &); sleep .8; [ "$(mic)" = MIC=ON ] || ./seq d 61 p 60 u 61 p 300 play f2.wav wait p 400 >/dev/null
for p in $1; do n=$(wc -l < /tmp/clicks.txt); python3 ui.py c ${p/,/ } p .15; m=$(wc -l < /tmp/clicks.txt); [ $m -gt $n ] && echo "$p below got it: $(tail -1 /tmp/clicks.txt)" || echo "$p display took it, $(mic)"; done
