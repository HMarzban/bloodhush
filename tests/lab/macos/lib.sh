# guest: lib.sh : helpers for the tests of 1.2; source it
cd ~/t; export PATH=/opt/homebrew/bin:$PATH:/usr/sbin; D="$HOME/Library/Application Support/app.bloodhush.desktop"; H="$D/history.ndjson"; touch "$H"
te(){ ./ax $(pgrep -x TextEdit) | tail -n +2 | tr '\n' '|'; }
clr(){ python3 ui.py k cmd+a k delete; }
front(){ open -a TextEdit; sleep .7; }
nh(){ wc -l < "$H" | tr -d ' '; }
mic(){ ./micwatch 1 | tail -1 | grep -o "MIC=[a-zA-Z]*"; }
clean(){ tail -n ${1:-1} "$H" | python3 -c "
import sys,json
print(' / '.join(repr(json.loads(l).get('cleanedText')) for l in sys.stdin if l.strip()))"; }
