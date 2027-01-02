# guest: case_send.sh KEY N : Commit & Return with KEY into the page in Safari, N times held and N times by tap; then the same twice in TextEdit
# Two sentences take turns on purpose. After a paste that left the field as it was, or was sent at once, Safari 27 thinks that
# the page blocks pasting, and types the next Cmd+V letter by letter when the text is the same (Edit, Paste Without Blocking).
. ~/t/lib.sh; K=$1; L=~/t/send.log; pgrep -f srv.py >/dev/null || { nohup python3 srv.py >/dev/null 2>&1 </dev/null & sleep .5; }
sw_vers -productVersion; (open -a Safari http://127.0.0.1:8123/ &); sleep 2.5
python3 ui.py k cmd+r p 1.2; ok=0; n=0; c=2; T=
turn(){ [ $c = 4 ] && { c=2; T="Please send the letter tomorrow morning."; } || { c=4; T="The train was late again."; }; }
one(){ turn; : > $L; if [ $1 = held ]; then ./seq d 61 p 250 play f$c.wav wait p 150 d $K p 70 u $K p 250 u 61 p 1200 >/dev/null; else ./seq d 61 p 60 u 61 p 250 play f$c.wav wait p 150 d $K p 70 u $K p 1300 >/dev/null; fi; r=$(cut -d' ' -f2- $L | grep -vE '^KEY (Alt|v) ' | tr '\n' ';'); n=$((n+1)); [ "$r" = "PASTE [$T];ENTER [$T];" ] && { ok=$((ok+1)); s=ok; } || s=NOT; echo "$s $1 key $K: $r  ($(cut -d' ' -f1 $L | tr '\n' ' '))"; }
for i in $(seq $2); do one held; one tap; done; echo "Safari key $K right: $ok of $n"
front; clr; for m in held tap; do turn; if [ $m = held ]; then ./seq d 61 p 250 play f$c.wav wait p 150 d $K p 70 u $K p 250 u 61 p 1200 >/dev/null; else ./seq d 61 p 60 u 61 p 250 play f$c.wav wait p 150 d $K p 70 u $K p 1300 >/dev/null; fi; done; echo "TextEdit, held then tap: [$(te)]"
