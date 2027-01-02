# guest: case_update.sh ROUNDS APP... : puts each app in turn over the one in Applications, as an update does, and dictates one
# sentence into TextEdit. The app before the first was allowed by hand. "right": the microphone went on with the key, words
# were heard, and the same words stand in TextEdit. Which words is not the question: a busy computer garbles the virtual sound
. ~/t/lib.sh; sw_vers -productVersion; csrutil status; n=0; ok=0; r=$1; shift; for a in "$@"; do [ -d "$a" ] || { echo "no app at $a (give the whole path)"; exit 1; }; done; (open -a TextEdit &) ; sleep 2; ./ax $(pgrep -x TextEdit) | grep -q "no focus" && python3 ui.py k cmd+n; sleep 1
for i in $(seq $r); do for a in "$@"; do
  killall bloodhush 2>/dev/null; while pgrep -x bloodhush >/dev/null; do sleep .1; done
  rm -rf /Applications/Bloodhush.app; ditto "$a" /Applications/Bloodhush.app; (open /Applications/Bloodhush.app >/dev/null 2>&1 &); sleep 4; front; clr; h=$(nh)
  printf 'nothing yet' | pbcopy; ./seq d 61 p 250 play o.wav wait p 150 >/dev/null; m=$(mic); ./seq u 61 >/dev/null; for w in $(seq 40); do [ $(nh) -gt $h ] && break; sleep .2; done; sleep 1; t=$(te); n=$((n+1)); w=""; [ $(nh) -gt $h ] && w=$(tail -n 1 "$H" | python3 -c "import json,sys; print(json.loads(sys.stdin.read())['cleanedText'])"); [ "$m" = MIC=ON ] && [ -n "$w" ] && [ "$t" = "$w|" ] && { ok=$((ok+1)); s=right; } || s=NOT
  echo "$s $(defaults read /Applications/Bloodhush.app/Contents/Info CFBundleShortVersionString) $(codesign -dvvv /Applications/Bloodhush.app 2>&1 | sed -n 's/^CDHash=\(.\{8\}\).*/\1/p') text [$t] $m history +$(( $(nh) - h )) clipboard [$(pbpaste)]"
done; done; echo "right: $ok of $n"
