# k.sh NAME seq-args... : empty TextEdit, run a sequence, print text + new history lines + state of the clipboard
source "$(dirname "$0")/q.sh"
n=$1; shift; A="$*"
GT=${GT:-50} gx 'open -a TextEdit; sleep .4; B=$(wc -l < "$D/history.ndjson"); printf OLDCLIP | pbcopy; '"${NOCLR:-python3 ui.py k cmd+a k delete}"'; ./seq '"$A"'; sleep '${AFTER:-1.2}'; echo "TEXT: $(./ax $(pgrep -x TextEdit) | tail -n +2)"; echo "CLIP: $(pbpaste)"; tail -n +$((B+1)) "$D/history.ndjson"' | python3 -c "
import sys,json
for l in sys.stdin:
    l=l.rstrip('\n')
    if l.startswith('{'):
        d=json.loads(l); print('   HIST',d['durationMs'],'inj',d['injected'],repr(d['cleanedText']),{k:d[k] for k in d if 'unfin' in k})
    else: print('$n |',l)"
