# inst12.sh APP : quits, puts the app into the guest, permissions, starts it. VM from the caller
source "$(dirname "$0")/q.sh"
GT=12 G 'osascript -e "quit app \"Bloodhush\"" >/dev/null 2>&1 & sleep 1.5; killall bloodhush 2>/dev/null; true'
tar c -C "$1" Bloodhush.app | GT=40 G 'rm -rf /Applications/Bloodhush.app; tar x -C /Applications'
[[ $VM = *27 ]] && bash $T/perm27c.sh | head -1 || bash $T/perm15.sh
gx '(open /Applications/Bloodhush.app >/dev/null 2>&1 &); sleep 3; pgrep -lx bloodhush; codesign -dvvv /Applications/Bloodhush.app 2>&1 | grep ^CDHash='
