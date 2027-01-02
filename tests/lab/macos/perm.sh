# perm.sh : gives the installed Bloodhush the three permissions that were once given by clicks: writes its CDHash into TCC.db (SIP is off in this guest)
source "$(dirname "$0")/q.sh"
gx 'H=$(codesign -dvvv /Applications/Bloodhush.app 2>&1 | sed -n "s/^CDHash=//p" | tr a-f A-F); R=FADE0C0000000028000000010000000800000014$H
U=$(sudo lsof -c tccd 2>/dev/null | grep -o "/private/var/containers.*TCC.db" | head -1)
for d in "/Library/Application Support/com.apple.TCC/TCC.db" "$U"; do sudo sqlite3 "$d" "update access set auth_value=2, csreq=x'"'"'$R'"'"' where client like '"'"'%bloodhush%'"'"'; select service,auth_value,substr(hex(csreq),41,8) from access where client like '"'"'%bloodhush%'"'"'"; done; sudo killall tccd; sleep 1'
