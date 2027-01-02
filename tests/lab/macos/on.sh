# on.sh 15|27|both CMD : runs CMD (with q.sh loaded) for one guest or both at once
T=$(cd "$(dirname "$0")" && pwd); w=$1; shift; [ $w = both ] && w="15 27"
for n in $w; do (export VM=${GUEST:-mac}$n N=$n; bash -c "source $T/q.sh; cd $T; $*" 2>&1 | sed "s/^/$n: /") & done; wait
