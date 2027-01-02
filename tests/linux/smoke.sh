#!/usr/bin/env bash
# The installed app on a desktop of its own: window, tray, microphone, second start, --toggle, crash, Quit. About 10 s.
#   bash tests/linux/smoke.sh [bloodhush] [folder with the unpacked languages]
# Needs: xvfb openbox xdotool wmctrl x11-utils imagemagick dbus-daemon python3-gi pulseaudio-utils, and for the sound
#        pipewire pipewire-pulse pipewire-alsa wireplumber, or pulseaudio libasound2-plugins.
# Nothing of the person who runs it is touched: HOME, the session bus, sound and the screen are new.
set -u
if [ -z "${SMOKE_DIR:-}" ]; then
  SMOKE_DIR=$(mktemp -d); mkdir "$SMOKE_DIR/home"; mkdir -m 700 "$SMOKE_DIR/run" "$SMOKE_DIR/run/pulse" # pipewire-pulse ends when pactl makes it in the same moment
  env -u DISPLAY -u WAYLAND_DISPLAY -u XAUTHORITY -u DBUS_SESSION_BUS_ADDRESS -u XDG_SESSION_TYPE -u XDG_CURRENT_DESKTOP \
    -u XDG_DATA_HOME -u XDG_CACHE_HOME -u XDG_CONFIG_HOME \
    SMOKE_DIR="$SMOKE_DIR" HOME="$SMOKE_DIR/home" XDG_RUNTIME_DIR="$SMOKE_DIR/run" LANG=C.UTF-8 \
    dbus-run-session -- bash "$0" "$@" 2> "$SMOKE_DIR/noise"
  rc=$?
  [ "$rc" = 0 ] || { echo "---- the session"; tail -n 20 "$SMOKE_DIR/noise"; }
  rm -rf "$SMOKE_DIR"
  exit "$rc"
fi
dir=$SMOKE_DIR
app=$(realpath -s "$(command -v "${1:-bloodhush}")")
models=${2:+$(realpath "$2")}
here=$(realpath "$(dirname "$0")")
shots=${SMOKE_SHOTS:-$dir}
mkdir -p "$shots"
failed=0
helpers=()
finish() {
  pkill -9 -P $$ -x bloodhush 2>/dev/null
  for p in "${helpers[@]}"; do kill "$p" 2>/dev/null; done
  wait 2>/dev/null
}
trap finish EXIT

data="$HOME/.local/share/app.bloodhush.desktop"
mkdir -p "$dir/bin" "$data"
# Whatever opens a browser is written down
for b in xdg-open sensible-browser x-www-browser www-browser firefox google-chrome chromium gio-open; do
  printf '#!/bin/sh\necho "%s $*" >> "%s/browser"\n' "$b" "$dir" > "$dir/bin/$b"; chmod +x "$dir/bin/$b"
done
export PATH="$dir/bin:$PATH"

check() { # what, command...
  local what=$1; shift
  if "$@"; then echo "ok   $what"; else echo "FAIL $what"; failed=1; return 1; fi
}
# within SECONDS command...: waits until it is true
within() { local end=$(($(date +%s%N) + $1 * 1000000000)); shift; until "$@"; do [ "$(date +%s%N)" -lt "$end" ] || return 1; sleep 0.05; done; }
ms() { echo $((($(date +%s%N) - $1) / 1000000)); }

# ---- a screen, a window manager, a sound system with a microphone, a panel ----
exec 3> "$dir/display"
Xvfb -displayfd 3 -screen 0 1280x900x24 -nolisten tcp 2>/dev/null & helpers+=($!)
within 10 test -s "$dir/display" || { echo "no Xvfb"; exit 1; }
DISPLAY=":$(cat "$dir/display")"; export DISPLAY
openbox 2>/dev/null & helpers+=($!)
# A window that asks to be shown while openbox is still starting is never shown: wait until it answers for one
xev -name probe > /dev/null 2>&1 & probe=$!
within 10 eval 'xprop -name probe WM_STATE 2>/dev/null | grep -q Normal'; kill "$probe"
if command -v pipewire-pulse > /dev/null; then servers=(pipewire wireplumber pipewire-pulse)
else servers=("pulseaudio -n --daemonize=no --exit-idle-time=-1 -L module-native-protocol-unix"); fi # Ubuntu 22.04
for s in "${servers[@]}"; do
  $s > "$dir/${s%% *}.log" 2>&1 & helpers+=($!)
  [ "$s" != pipewire ] || within 10 test -S "$XDG_RUNTIME_DIR/pipewire-0" # wireplumber ends when it is there first
done
within 10 pactl info > /dev/null 2>&1 || { echo "no sound system"; cat "$dir"/{pipewire,pulseaudio}*.log; exit 1; }
pactl load-module module-null-sink sink_name=voice > /dev/null
# What a speaker plays is not a microphone, and the app knows the difference: this one is a microphone that hears it
within 5 pactl load-module module-remap-source master=voice.monitor source_name=mic > /dev/null 2>&1
within 5 pactl set-default-source mic 2>/dev/null
# Chosen, not just there: else the sentence moves to the sound card of the computer as soon as another program lets go of it
pactl set-default-sink voice
touch "$dir/notes"; python3 "$here/watcher.py" "$dir/notes" > "$dir/items" 2>"$dir/watcher.log" & helpers+=($!)
if [ -n "$models" ]; then mkdir -p "$data/models"; cp "$models"/* "$data/models/"; fi

# ---- the window ----
start() { "$app" >> "$dir/log" 2>&1 & pid=$!; }
window() { wid=$(xdotool search --onlyvisible --name '^Bloodhush$' 2>/dev/null | head -n 1); [ -n "$wid" ]; }
no_window() { ! window; }
# A page has many shades (text is smoothed); an empty window has a few
drawn() { import -window "$wid" "$shots/window.png" 2>/dev/null && [ "$(identify -format %k "$shots/window.png")" -gt 60 ]; }
alive() { kill -0 "$pid" 2>/dev/null; }
gone() { ! alive; }

# For a failure: the screen, and every window with its name
look() {
  import -window root "$shots/screen.png"
  for w in $(xdotool search --name . 2>/dev/null); do echo "     window $w '$(xdotool getwindowname "$w")'"; done
}

began=$(date +%s%N)
start
check "a window opens" within 20 window || { look; cat "$dir/log"; exit 1; }
opened=$(ms "$began")
check "with the page drawn in it" within 20 drawn
echo "     window after $opened ms, page seen after $(ms "$began") ms"
check "its class is the launcher's" grep -q '"app.bloodhush.desktop"' <<< "$(xprop -id "$wid" WM_CLASS)"
check "no browser is asked" test ! -e "$dir/browser"

# ---- the tray ----
check "the panel gets an item" within 5 test -s "$dir/items"
item=$(head -n 1 "$dir/items")
menu() { gdbus call --session --dest "$item" --object-path /StatusNotifierItem/Menu --method "com.canonical.dbusmenu.$@" 2>&1; }
prop() { gdbus call --session --dest "$item" --object-path /StatusNotifierItem --method org.freedesktop.DBus.Properties.Get org.kde.StatusNotifierItem "$1"; }
layout=$(menu GetLayout 0 -- -1 '[]')
check "with its menu" grep -q "Start / Stop Dictation.*Show Studio.*Floating HUD.*separator.*Quit Bloodhush" <<< "$layout"
icon() { f="$(prop IconThemePath | cut -d"'" -f2)/$(prop IconName | cut -d"'" -f2).svg"; python3 -c 'import sys, xml.dom.minidom as m; m.parse(sys.argv[1])' "$f"; }
check "and an icon that exists" icon

# ---- close, and come back ----
wmctrl -ic "$wid" # like a click on the x
check "closing the window leaves the app running" within 5 no_window && check "and its process" alive
began=$(date +%s%N)
second=$("$app" 2>&1); rc=$?
check "a second start ends well" test "$rc" = 0
check "and says so" test "$second" = "bloodhush: already running"
check "the window is back" within 5 window
echo "     after $(ms "$began") ms"
check "and drawn" within 5 drawn
check "one process, not two" test "$(pgrep -c -P $$ -x bloodhush)" = 1
xdotool windowfocus --sync "$wid" key ctrl+w
check "Ctrl+W closes the window" within 5 no_window && check "and the app goes on" alive
"$app" > /dev/null; within 5 window

# ---- another user of the computer ----
sock=$(echo "$XDG_RUNTIME_DIR"/bloodhush-*.sock)
check "the socket is for this user only" test "$(stat -c %a "$sock")" = 600

# ---- dictate ----
if [ -n "$models" ]; then
  texts() { cat "$data/history.ndjson" 2>/dev/null; }
  heard() { texts | grep -qi "fox jumps over the lazy dog near the river *bank"; }
  listening() { prop IconName | grep -q bloodhush-live; }
  # GNOME's panel only gets round to asking for a new icon when its shell is at rest, and on X11 a moving display keeps it busy
  gdbus monitor --session --dest "$item" > "$dir/told" & helpers+=($!)
  told() { grep PropertiesChanged "$dir/told" | grep -q "'IconName': <'$1'>"; }
  within 5 grep -q "is owned by" "$dir/told"
  parec -d mic --rate=16000 --channels=1 --file-format=wav > "$dir/beside.wav" & beside=$!
  began=$(date +%s%N); "$app" --toggle; echo "     --toggle took $(ms "$began") ms"
  check "--toggle starts to listen" within 5 listening
  check "the panel is given the red icon, it need not ask" within 2 told bloodhush-live-symbolic
  paplay --device=voice "$here/clip.wav"
  sleep 0.3
  "$app" --toggle
  began=$(date +%s%N)
  check "--toggle again writes down what was said" within 20 heard || {
    texts; kill "$beside"; wait "$beside"
    python3 "$here/beside.py" "$here/clip.wav" "$dir/beside.wav" && echo "     from that recording: $("$app" --transcribe "$dir/beside.wav" 2>&1 | tail -n 1)"
  }
  echo "     text after $(ms "$began") ms"
  check "and the panel is given the icon for rest" within 5 told bloodhush-idle-symbolic

  kill "$beside" 2>/dev/null

  # The lock screen: nobody can stop the microphone there, and there is nothing to paste into
  texts_now=$(texts | wc -l)
  saved() { [ "$(texts | wc -l)" -gt "$texts_now" ]; }
  sleep 1.2 # a start that comes sooner can count as the repeat of a held key
  "$app" --toggle
  check "it listens again" within 5 listening
  paplay --device=voice "$here/clip.wav"
  gdbus emit --session --object-path /org/gnome/ScreenSaver --signal org.gnome.ScreenSaver.ActiveChanged true
  check "a locked screen ends the dictation, and its text is kept" within 10 saved
  check "and the microphone is off" within 5 eval '! listening'

  # The style without a display: a text that was only copied, here because the window of the app is in front
  "$app" --quit > /dev/null; within 10 gone; wait "$pid"
  echo '{"schemaVersion":"1.0.0","onboardingCompleted":true,"ui":{"preset":"stealth"}}' > "$data/settings.json"
  items=$(wc -l < "$dir/items"); start; within 20 window; within 5 eval '[ "$(wc -l < "$dir/items")" -gt "$items" ]'; item=$(tail -n 1 "$dir/items")
  xdotool windowfocus --sync "$wid"
  "$app" --toggle; within 5 listening; paplay --device=voice "$here/clip.wav"; sleep 0.3; "$app" --toggle
  check "style Tray: a notification says that the text was only copied" within 20 grep -q "Ctrl+V" "$dir/notes" || cat "$dir/notes"
  sleep 1.2; "$app" --toggle
  check "it is there once, and goes with the next dictation" within 5 eval '[ "$(cut -c1 "$dir/notes" | tr -d "\n")" = "+-" ]' || cat "$dir/notes"
  "$app" --toggle; within 5 eval '! listening'
else
  echo "skip the dictation: no folder with languages given"
fi

# ---- a crash leaves nothing that blocks ----
kill -9 "$pid"; wait "$pid" 2>/dev/null
check "nobody runs after a crash" test "$("$app" --quit 2>&1)" = "bloodhush: not running"
items=$(wc -l < "$dir/items")
start
check "after a crash it starts again" within 20 window

# ---- Quit, from the tray and from a terminal ----
within 5 eval '[ "$(wc -l < "$dir/items")" -gt "$items" ]'; item=$(tail -n 1 "$dir/items")
menu Event 5 clicked "<0>" 0 > /dev/null
check "Quit in the tray ends it" within 10 gone || kill -9 "$pid"; wait "$pid" 2>/dev/null
start
within 20 window
at() { xdotool getwindowgeometry "$wid" | tr -d '\n' | sed 's/.*Position/Position/'; }
xdotool windowsize --sync "$wid" 900 640 windowmove --sync "$wid" 137 91; sleep 0.3; was=$(at)
xdotool windowfocus --sync "$wid" key ctrl+q
check "Ctrl+Q ends it" within 10 gone || kill -9 "$pid"; wait "$pid" 2>/dev/null
start
within 20 window
check "the window is where it was, and as large" within 5 eval '[ "$(at)" = "$was" ]' || echo "     was $was, is $(at)"
"$app" --quit > /dev/null
check "--quit ends it" within 10 gone || kill -9 "$pid"; wait "$pid"; rc=$?
check "without an error" test "$rc" = 0
check "and leaves only the icons in the runtime folder" test "$(ls -d "$XDG_RUNTIME_DIR"/bloodhush*)" = "$XDG_RUNTIME_DIR/bloodhush-tray"
check "no browser was asked at any time" test ! -e "$dir/browser" || cat "$dir/browser"

# ---- a shortcut is recorded: under X11 the app hears a key before its window does, and the window must leave it alone ----
ui=$(dirname "$(realpath "$app")"); [ -d "$ui/ui" ] && ui=$ui/ui || ui=$ui/../ui # installed, or built here
cp -r "$ui" "$dir/ui"
cat >> "$dir/ui/js/studio-boot.js" <<'JS'
import { store } from "./store.js";
setTimeout(() => store.update((s) => { s.activeRoute = "shortcuts"; }), 600);
setInterval(() => document.querySelector('[data-role="capture-btn"][aria-pressed="false"]')?.click(), 300);
JS
python3 - "$data/settings.json" <<'PY' # the guide of the first start would have the keys
import json, sys
s = json.load(open(sys.argv[1])); s["onboardingCompleted"] = True; json.dump(s, open(sys.argv[1], "w"))
PY
"$app" --ui-dir "$dir/ui" >> "$dir/log" 2>&1 & pid=$!
within 20 window; sleep 2
recorded() { grep -q "\"KeyW\"" "$data/settings.json"; }
xdotool windowfocus --sync "$wid"
for _ in $(seq 8); do xdotool keydown ctrl keydown w sleep .03 keyup w keyup ctrl; sleep .7; done # short, as real ones; without the care it went wrong every second time
check "a shortcut with Ctrl+W can be recorded" within 3 recorded
check "and does not close the window" window
"$app" --quit > /dev/null; within 10 gone; wait "$pid"

# ---- a start by the log-in, when GNOME Shell is still on its way: the window must not be drawn as for a desktop without shadows
Xvfb -displayfd 4 -screen 0 1280x900x24 -nolisten tcp 4> "$dir/display2" 2>/dev/null & helpers+=($!)
within 10 test -s "$dir/display2"
(
  DISPLAY=":$(cat "$dir/display2")"; export DISPLAY XDG_CURRENT_DESKTOP=ubuntu:GNOME
  python3 "$here/late_shell.py" 1 > "$dir/shell" & shell=$!
  "$app" >> "$dir/log" 2>&1 & pid=$!
  framed() { window && xprop -id "$wid" _GTK_FRAME_EXTENTS | grep -q "= [1-9]"; }
  check "a window made while GNOME Shell starts gets its shadow and round corners" within 10 framed || xprop -id "${wid:-0}" _GTK_FRAME_EXTENTS
  "$app" --quit > /dev/null; within 10 gone; kill "$shell"
  exit "$failed"
) || failed=1

# ---- the screen goes away as soon as the window is there: its icon is larger than what Xlib still takes ----
Xvfb -displayfd 6 -screen 0 1280x900x24 -nolisten tcp 6> "$dir/display3" 2>/dev/null & screen=$!
within 10 test -s "$dir/display3"
(
  DISPLAY=":$(cat "$dir/display3")"; export DISPLAY
  "$app" >> "$dir/log" 2>&1 & pid=$!
  until window; do sleep .01; done; kill -9 "$screen"
  check "a screen that goes at the start does not leave the app running" within 10 gone || { kill -9 "$pid"; wait "$pid"; }
  exit "$failed"
) || failed=1

# ---- a log-out on Wayland: the screen goes away before anybody tells the app ----
items=$(wc -l < "$dir/items")
start
within 20 window
within 5 eval '[ "$(wc -l < "$dir/items")" -gt "$items" ]'; item=$(tail -n 1 "$dir/items")
if [ -n "$models" ]; then
  texts_now=$(texts | wc -l)
  "$app" --toggle
  check "it listens" within 5 listening
  paplay --device=voice "$here/clip.wav"
fi
kill -9 "${helpers[0]}"
check "without a screen it ends" within 10 gone; wait "$pid"; rc=$?
check "in order" test "$rc" = 0
[ -z "$models" ] || check "and the running dictation is kept" saved

[ "$failed" = 0 ] || { echo "---- what the app said"; cat "$dir/log"; }
exit "$failed"
