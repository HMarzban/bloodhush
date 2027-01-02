# guest: pairs12.sh ROUNDS : two held dictations GAP ms apart (key up to next key down), into TextEdit. Each round: 300, 500, 800
. ~/t/lib.sh; front; sw_vers -productVersion; ok=0; n=0
for r in $(seq $1); do for g in 300 500 800; do clr; h=$(nh); ./seq d 61 p 250 play f3.wav wait p 150 u 61 p $g d 61 p 250 play f4.wav wait p 150 u 61 p 1700 >/dev/null; t=$(te); n=$((n+1)); [ "$t" = "We will meet at the station. The train was late again.|" ] && { ok=$((ok+1)); s=ok; } || s=NOT; echo "$s gap $g: [$t] history +$(( $(nh) - h ))"; done; done; echo "right: $ok of $n"
