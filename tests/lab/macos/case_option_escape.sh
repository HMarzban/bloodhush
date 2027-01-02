# guest: case_option_escape.sh [ROUNDS] : right Option held, Escape after 30 to 1200 ms (the first ones
# before the microphone is open), once and twice. TextEdit answers Option+Escape
# with a word ("I" in an empty text), so right is an empty text every time. First without the app in the way: does it write one?
# To see it fail: only macOS 15.0 and 15.1 refuse the shortcut. Elsewhere put `if (true) {` in the place of the line with
# RegisterEventHotKey(kVK_Escape in macos_ui.m. Then a build before 17e38da writes, and one after it must not
. ~/t/lib.sh; sw_vers -productVersion; front; clr; ./seq d 58 p 50 d 53 p 60 u 53 p 50 u 58 p 500 >/dev/null; echo "left Option+Escape, nobody dictates: [$(te)]"; python3 ui.py k esc
n=0; bad=0
for r in $(seq "${1:-5}"); do for ms in 30 60 100 150 250 350 450 700 1200; do for twice in "" "p 150 d 53 p 70 u 53"; do
  clr; sleep .6; ./seq d 61 p $ms d 53 p 70 u 53 $twice p 300 u 61 p 400 >/dev/null; got=$(te); n=$((n+1))
  [ -z "$(echo "$got" | tr -d '| ')" ] || { bad=$((bad+1)); echo "after $ms ms${twice:+, twice}: [$got]"; python3 ui.py k esc; }
done; done; done
echo "Option+Escape wrote something: $bad of $n"
