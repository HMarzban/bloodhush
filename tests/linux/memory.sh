#!/usr/bin/env bash
# Many dictations: does the web process keep its size, and does the floating display go on? On a desktop of its own, as smoke.sh.
# 60 dictations, 3.5 minutes.
#   bash tests/linux/memory.sh bloodhush folder-with-the-unpacked-languages [dictations]
# Needs: what smoke.sh needs, with its sound. To see it fail: JSC_useGenerationalGC=1 in front.
set -u
if [ -z "${MEMORY_DIR:-}" ]; then
  MEMORY_DIR=$(mktemp -d); mkdir "$MEMORY_DIR/home"; mkdir -m 700 "$MEMORY_DIR/run" "$MEMORY_DIR/run/pulse" # pipewire-pulse ends when pactl makes it in the same moment
  env -u DISPLAY -u WAYLAND_DISPLAY -u XAUTHORITY -u DBUS_SESSION_BUS_ADDRESS -u XDG_SESSION_TYPE -u XDG_CURRENT_DESKTOP \
    -u XDG_DATA_HOME -u XDG_CACHE_HOME -u XDG_CONFIG_HOME \
    MEMORY_DIR="$MEMORY_DIR" HOME="$MEMORY_DIR/home" XDG_RUNTIME_DIR="$MEMORY_DIR/run" LANG=C.UTF-8 \
    dbus-run-session -- bash "$0" "$@" 2> "$MEMORY_DIR/noise"
  rc=$?
  rm -rf "$MEMORY_DIR" 2> /dev/null
  exit "$rc"
fi
dir=$MEMORY_DIR
app=$(realpath -s "$(command -v "$1")"); models=$(realpath "$2"); count=${3:-60}
here=$(realpath "$(dirname "$0")")
helpers=()
finish() { pkill -9 -P $$ -x bloodhush; for p in "${helpers[@]}"; do kill "$p"; done; wait; }
trap finish EXIT
# within SECONDS command...: waits until it is true
within() { local end=$((SECONDS + $1)); shift; until "$@"; do [ "$SECONDS" -lt "$end" ] || { echo "FAIL no: $*"; exit 1; }; sleep 0.1; done; }

Xvfb -displayfd 3 -screen 0 1280x900x24 -nolisten tcp 3> "$dir/display" & helpers+=($!)
within 10 test -s "$dir/display"; DISPLAY=":$(cat "$dir/display")"; export DISPLAY
openbox > /dev/null & helpers+=($!)
# A window that asks to be shown while openbox is still starting is never shown: wait until it answers for one
xev -name probe > /dev/null & probe=$!
within 10 eval 'xprop -name probe WM_STATE | grep -q Normal'; kill "$probe"
pipewire > /dev/null & helpers+=($!)
within 10 test -S "$XDG_RUNTIME_DIR/pipewire-0" # wireplumber ends when it is there first
for s in wireplumber pipewire-pulse; do "$s" > /dev/null & helpers+=($!); done
within 10 pactl info > "$dir/sound"
pactl load-module module-null-sink sink_name=voice > /dev/null
within 5 pactl load-module module-remap-source master=voice.monitor source_name=mic > "$dir/sound"
within 5 pactl set-default-source mic
data="$HOME/.local/share/app.bloodhush.desktop"; mkdir -p "$data"; ln -s "$models" "$data/models"
echo '{"schemaVersion":"1.0.0","onboardingCompleted":true,"activeLangSetting":"en","ui":{"preset":"glass-pill"}}' > "$data/settings.json"

"$app" > "$dir/log" & pid=$!
window() { wid=$(xdotool search --onlyvisible --name '^Bloodhush$' | head -n 1); [ -n "$wid" ]; }
within 20 window; sleep 2; wmctrl -ic "$wid" # closed, as most of the time
web() { for p in $(pgrep -f '[W]ebKitWebProcess'); do tr '\0' '\n' < "/proc/$p/environ" | grep -qx "MEMORY_DIR=$dir" && echo "$p"; done | head -n 1; }
# The app opens the display with 560x140, then the page measures itself. Until 1.1.0 a sound could stop the pages for good
unmeasured() { for w in $(xdotool search --onlyvisible --name HUD); do xdotool getwindowgeometry "$w"; done | grep -q "Geometry: 560x140"; }
stood=0
mb() { awk '/^Anonymous:/ { print int($2 / 1024) }' "/proc/$(web)/smaps_rollup"; }
for i in $(seq "$count"); do
  "$app" --toggle > /dev/null; sleep 0.15; paplay --device=voice "$here/clip.wav" & play=$!; sleep 1.5
  unmeasured && stood=$((stood + 1))
  "$app" --toggle > /dev/null; sleep 1.25; wait "$play"
  [ "$i" = 10 ] && first=$(mb)
  [ $((i % 10)) = 0 ] && echo "     $i dictations: $(mb) MB"
done
last=$(mb); texts=$(wc -l < "$data/history.ndjson"); rc=0
[ "$texts" = "$count" ] && echo "ok   each of them was written down" || { echo "FAIL $texts of $count were written down"; rc=1; }
[ "$stood" = 0 ] && echo "ok   the floating display measured itself each time" || { echo "FAIL the floating display stood still in $stood of $count"; rc=1; }
[ $((last - first)) -le 15 ] && echo "ok   the pages keep their size" || { echo "FAIL the pages grew by $((last - first)) MB after the 10th"; rc=1; }
"$app" --quit > /dev/null; wait "$pid"
exit "$rc"
