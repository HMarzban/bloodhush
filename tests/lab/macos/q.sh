# helpers; source in bash. VM=guest name
export VM=${VM:?the name of the guest}; source "${LAB:?the folder of the lab}/env.sh"; T=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); Q=${OUT:-$VMROOT/results/macos}; S=$Q/shots; L=$Q/logs
K=/tmp/$VM-key; mkdir -p $K; SO="-q -i $VMROOT/lab_key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=8 -o ControlMaster=auto -o ControlPath=$K/cm -o ControlPersist=300"
[ -s $K/ip ] || tart ip $VM > $K/ip; IP=$(cat $K/ip)
# gx: in the guest, in the login session (tart agent); G: by ssh
gx(){ perl -e 'alarm shift; exec @ARGV' ${GT:-25} $VMROOT/tool/tart.app/Contents/MacOS/tart exec $VM bash -c "export PATH=/opt/homebrew/bin:\$PATH:/usr/sbin:/sbin; D=\"\$HOME/Library/Application Support/app.bloodhush.desktop\"; cd ~/t 2>/dev/null; $*"; }
G(){ perl -e 'alarm shift; exec @ARGV' ${GT:-25} ssh $SO admin@$IP "$@"; }
put(){ scp $SO -r "$1" "admin@$IP:$2"; }
get(){ scp $SO -r "admin@$IP:$1" "$2"; }
# pic NAME : picture of the guest's screen, half size (points)
pic(){ gx 'screencapture -x -t png /tmp/s.png; sips -Z 1440 /tmp/s.png --out /tmp/t.png >/dev/null; base64 < /tmp/t.png' | base64 -d > $S/$1.png; echo $S/$1.png; }
ui(){ local q=""; for a in "$@"; do q="$q '$a'"; done; gx "/opt/homebrew/bin/python3 ~/t/ui.py $q"; }
v(){ local P=$(sed -n 's/.*vnc:\/\/:\(.*\)@127.0.0.1:\([0-9]*\).*/\1 \2/p' $VMROOT/log/$VM.log | tail -1); perl -e 'alarm 90; exec @ARGV' $VMROOT/vnc/bin/vncdo -t 80 -s 127.0.0.1::${P#* } -p "${P% *}" "$@"; }
vc(){ v move $(( $1*2-6 )) $(( $2*2 )) pause 0.15 move $(( $1*2 )) $(( $2*2 )) pause 0.25 mousedown 1 pause 0.08 mouseup 1 pause 0.1; }
# hold SECS CLIP : right Option held over VNC; the clip starts about 0.7 s after
hold(){ v keydown rmeta pause ${1:-7.4} keyup rmeta & local a=$!; sleep 0.8; gx "afplay ${2:-o.wav}"; wait $a; }
te(){ gx "./ax \$(pgrep -x ${1:-TextEdit}) | tail -n +2"; }
hist(){ gx "tail -n ${1:-1} \"\$D/history.ndjson\""; }
# holdk KEY SECS CLIP
holdk(){ v keydown $1 pause $2 keyup $1 & local a=$!; sleep 0.8; gx "afplay $3"; wait $a; }
# mem: short history lines
hs(){ gx "tail -n ${1:-1} \"\$D/history.ndjson\"" | python3 -c "
import sys,json
for l in sys.stdin:
    d=json.loads(l); print(d['id'],d['durationMs'],'inj',d['injected'],d['profileId'],repr(d['cleanedText']))"; }
quitapp(){ gx 'osascript -e "quit app \"Bloodhush\"" >/dev/null 2>&1; for i in $(seq 30); do pgrep -x bloodhush >/dev/null || break; sleep .1; done; pgrep -lx bloodhush'; }
# scr NAME : picture by ssh (no question of macOS), 1280 points wide
scr(){ GT=12 G "screencapture -x /tmp/s.png; sips -Z 1280 /tmp/s.png --out /tmp/t.png >/dev/null"; GT=12 perl -e 'alarm 12; exec @ARGV' scp $SO "admin@$IP:/tmp/t.png" $S/$1.png; }
