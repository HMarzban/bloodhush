# guest: mem12.sh NAME N : N held dictations into TextEdit; growth of the web process of the floating display, and of its WebKit heap
. ~/t/lib.sh; front; P=$(pgrep -f WebKit.WebContent | tail -1); m(){ footprint -p $P 2>/dev/null | awk '/Footprint:/{for(i=1;i<=NF;i++)if($i=="Footprint:"){f=$(i+1)" "$(i+2)}} /WebKit malloc/{w=$1" "$2} /\(graphics\)/{g=$1" "$2} END{print f", WebKit malloc "w", graphics "g}'; }
for i in 1 2; do ./seq d 61 p 200 play f3.wav wait p 150 u 61 p 400 >/dev/null; done; echo "$1 at 2: $(m)"
for i in $(seq $2); do ./seq d 61 p 200 play f$((i%4+1)).wav wait p 150 u 61 p 400 >/dev/null; [ $((i%5)) = 0 ] && clr; done; sleep 1; echo "$1 after $2 more: $(m)"
