# guest: send12.sh KEY N : Commit & Return with KEY into the page in Safari, N times held and N times by tap; then the same twice in TextEdit
. ~/t/lib.sh; K=$1; L=~/t/send.log; pgrep -f srv.py >/dev/null || { nohup python3 srv.py >/dev/null 2>&1 </dev/null & sleep .5; }
sw_vers -productVersion; pgrep -x Safari >/dev/null && (open -a Safari &) || (open -a Safari http://127.0.0.1:8123/ &); sleep 2.5
python3 ui.py k cmd+r p 1.2; ok=0; n=0; T="The train was late again."
one(){ : > $L; if [ $1 = held ]; then ./seq d 61 p 250 play f4.wav wait p 150 d $K p 70 u $K p 250 u 61 p 1200 >/dev/null; else ./seq d 61 p 60 u 61 p 250 play f4.wav wait p 150 d $K p 70 u $K p 1300 >/dev/null; fi; r=$(cut -d' ' -f2- $L | grep -vE '^KEY (Alt|v) ' | tr '\n' ';'); n=$((n+1)); [ "$r" = "PASTE [$T];ENTER [$T];" ] && { ok=$((ok+1)); s=ok; } || s=NOT; echo "$s $1 key $K: $r  ($(cut -d' ' -f1 $L | tr '\n' ' '))"; }
for i in $(seq $2); do one held; one tap; done; echo "Safari key $K right: $ok of $n"
front; clr; for m in held tap; do if [ $m = held ]; then ./seq d 61 p 250 play f4.wav wait p 150 d $K p 70 u $K p 250 u 61 p 1200 >/dev/null; else ./seq d 61 p 60 u 61 p 250 play f4.wav wait p 150 d $K p 70 u $K p 1300 >/dev/null; fi; done; echo "TextEdit, held then tap: [$(te)]"
