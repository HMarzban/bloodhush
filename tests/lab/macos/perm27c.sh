# perm27c.sh : all three permissions for the installed build, into the databases of 27.3 (own clone only)
source "$(dirname "$0")/q.sh"
cat > /tmp/perm-in-$VM.sh <<'Y'
H=$(codesign -dvvv /Applications/Bloodhush.app 2>&1 | sed -n "s/^CDHash=//p" | tr a-f A-F); R=FADE0C0000000028000000010000000800000014$H
U=$(sudo lsof -c tccd 2>/dev/null | grep -o "/private/var/containers.*TCC.db" | head -1); [ -n "$U" ] || U="$HOME/Library/Application Support/com.apple.TCC/TCC.db"; S="/Library/Application Support/com.apple.TCC/TCC.db"
ins(){ sudo sqlite3 "$1" "delete from access where client='app.bloodhush.desktop' and service='$2'; insert into access(service,client,client_type,auth_value,auth_reason,auth_version,csreq,indirect_object_identifier,flags) values('$2','app.bloodhush.desktop',0,2,4,1,x'$R','UNUSED',0);"; }
ins "$S" kTCCServiceListenEvent; ins "$S" kTCCServiceAccessibility; ins "$U" kTCCServiceMicrophone
sudo killall tccd; sleep .6; echo "perm $H"; sudo sqlite3 "$S" "select service,client,auth_value from access" | head
Y
scp $SO /tmp/perm-in-$VM.sh admin@$IP:t/perm-in.sh; G 'bash ~/t/perm-in.sh'
