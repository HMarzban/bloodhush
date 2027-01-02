#!/usr/bin/env bash
# The .tar.gz: install for one user, update from 1.0.1, start on its data, remove. Needs no desktop. About 10 s.
#   bash tests/linux/install.sh out/bloodhush-linux-x86_64.tar.gz [the tarball of 1.0.1]
# Needs: desktop-file-utils python3 python3-gi dbus-daemon
set -u
for c in desktop-file-validate python3 dbus-run-session; do
  command -v $c > /dev/null || { echo "no $c: this test needs desktop-file-utils, python3 and dbus-daemon"; exit 2; }
done
python3 -c 'from gi.repository import Gio' || { echo "this test needs python3-gi"; exit 2; }
tarball=$(realpath "$1")
old=${2:+$(realpath "$2")}
dir=$(mktemp -d)
running=
trap '[ -z "$running" ] || kill "$running" 2>/dev/null; rm -rf "$dir"' EXIT
failed=0
export HOME="$dir/my home" XDG_RUNTIME_DIR="$dir/run"
unset XDG_DATA_HOME XDG_CACHE_HOME XDG_CONFIG_HOME XDG_CURRENT_DESKTOP KDE_SESSION_VERSION DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
mkdir -p "$HOME" "$dir/new"; mkdir -m 700 "$dir/run"
share="$HOME/.local/share"
own="$share/app.bloodhush.desktop"
app="$share/bloodhush/bloodhush"
launcher="$share/applications/app.bloodhush.desktop.desktop"

check() { local what=$1; shift; if "$@"; then echo "ok   $what"; else echo "FAIL $what"; failed=1; return 1; fi; }
not() { ! "$@"; }
says() { grep -q -- "$1" <<< "$2"; }
# The data as it is now, and later: is it still the same? If not, the difference is in the log.
keep() { rm -rf "$dir/kept"; cp -a "$own" "$dir/kept"; }
untouched() { diff -r -x '*lock*' "$dir/kept" "$own" | cut -c 1-600; return "${PIPESTATUS[0]}"; }
# Starts the installed app without a window and waits until it serves its page
serve() {
  "$app" --ui-server > "$dir/served" 2>&1 & running=$!
  for _ in $(seq 150); do grep -q LEDE_UI_URL "$dir/served" && return 0; sleep 0.1; done
  cat "$dir/served"; return 1
}
stop() { kill "$running" 2>/dev/null; wait "$running" 2>/dev/null; running=; }

tar -xzf "$tarball" -C "$dir/new"
new=$(echo "$dir"/new/*)

# ---- 1.0.1 is there, running, with settings, a text and a language ----
mkdir -p "$own/models"; echo voice > "$own/models/en.tzf"
cat > "$own/settings.json" <<'JSON'
{"schemaVersion":"1.0.0","onboardingCompleted":true,"ui":{"preset":"glass-pill","theme":"dark","keepOnClipboard":true},
"shortcuts":[{"actionId":"dictate.primary","mode":"hybrid","keys":["F9"],"displayLabel":"F9"}],
"dictionary":[{"id":"d1","spoken":"blood hush","replacement":"Bloodhush"}],
"snippets":[{"id":"s1","trigger":"my sign","template":"Best regards"}]}
JSON
cat > "$own/history.ndjson" <<'JSON'
{"id":"tr-1","createdAtMs":1798819272512,"durationMs":900,"source":"mic","lang":"en","rtl":false,"profileId":"chat","rawText":"Kept.","cleanedText":"Kept.","wordCount":1,"starred":true,"injected":true,"segments":[],"words":[]}
JSON
if [ -n "$old" ]; then
  mkdir "$dir/old"; tar -xzf "$old" -C "$dir/old"
  bash "$dir"/old/*/install.sh > /dev/null
  # Once before the copy is made: when 1.0.1 starts, it adds the settings that a file does not have yet
  check "1.0.1 starts" serve; stop
  keep
  check "1.0.1 runs" serve
  check "and leaves the data as it is" untouched
else # what its installer left
  mkdir -p "$share/bloodhush/ui" "$share/applications" "$HOME/.local/bin"
  cp "$(command -v sleep)" "$app"
  touch "$share/bloodhush/ui/gone-in-the-new-one.js" "$share/applications/bloodhush.desktop"
  ln -s "$app" "$HOME/.local/bin/bloodhush"
  keep
  "$app" 60 & running=$!
  sleep 0.2
fi

# ---- the update ----
said=$(bash "$new/install.sh" 2>&1); rc=$?
check "the update installs" test "$rc" = 0 || echo "$said"
check "and ends the old app" not kill -0 "$running" 2>/dev/null; stop
check "the new app is there" "$HOME/.local/bin/bloodhush" --version
check "nothing of the old pages is left" test -z "$(diff -rq "$new/ui" "$share/bloodhush/ui")"
check "the old entry in the menu is gone" test ! -e "$share/applications/bloodhush.desktop"
check "settings, texts and languages are as before" untouched
check "the entry in the menu is valid" desktop-file-validate "$launcher"
check "and names the program" grep -qx "TryExec=$app" "$launcher"
check "and quotes the space in its path" grep -qx "Exec=\"$app\" --toggle" "$launcher"
check "with its icon" test -f "$share/icons/hicolor/256x256/apps/app.bloodhush.desktop.png"

said=$(cd / && bash "$new/install.sh" 2>&1); rc=$?
check "a second time works too" test "$rc" = 0 || echo "$said"

if [ "$(id -u)" != 0 ] && sudo -n true 2>/dev/null; then
  said=$(sudo -n bash "$new/install.sh" 2>&1); rc=$?
  check "not with sudo" test "$rc" = 1
fi

# A system with many libraries, where WebKit stands at the top of a long list
mkdir "$dir/fake"
fake_list() { printf '#!/bin/sh\n%s\nseq 60000\n' "$1" > "$dir/fake/ldconfig"; chmod +x "$dir/fake/ldconfig"; }
fake_list "echo 'libwebkit2gtk-4.1.so.0 (libc6,x86-64) => /lib/libwebkit2gtk-4.1.so.0'"
said=$(PATH="$dir/fake:$PATH" bash "$new/install.sh" 2>&1)
check "it sees the WebKit that is there" not says "missing" "$said"
fake_list ":"
said=$(PATH="$dir/fake:$PATH" bash "$new/install.sh" 2>&1)
check "and says when there is none" says "missing" "$said"

# ---- the new app on the data of the old one ----
check "the new app starts on this data" serve || true; stop
check "every text is there" cmp "$dir/kept/history.ndjson" "$own/history.ndjson"
check "every language is there" cmp "$dir/kept/models/en.tzf" "$own/models/en.tzf"
# Keys that never worked on Linux are replaced once; the one a person chose stays
cat > "$dir/compare.py" <<'PY'
import json, sys
old, new = (json.load(open(p)) for p in sys.argv[1:])
key = lambda s: [b["keys"] for b in s["shortcuts"] if b["actionId"] == "dictate.primary"]
bad = []
def same(what, was, now): # a setting that is new may come along, none may go or change
    if isinstance(was, dict) and isinstance(now, dict):
        for k in was: same(f"{what}.{k}", was[k], now.get(k))
    elif isinstance(was, list) and isinstance(now, list) and len(was) == len(now):
        for i, v in enumerate(was): same(f"{what}[{i}]", v, now[i])
    elif was != now: bad.append((what, was, now))
for k in old:
    if k != "shortcuts": same(k, old[k], new.get(k))
if key(new) != [["F9"]]: bad.append(("the key for dictation", key(old), key(new)))
if old["ui"]["theme"] != "dark" or not old["dictionary"] or not old["snippets"]: bad.append(("the copy itself", "", old))
for what, was, now in bad: print(f"     {what}: was {was}, is {now}")
sys.exit(bool(bad))
PY
check "every setting is as it was" python3 "$dir/compare.py" "$dir/kept/settings.json" "$own/settings.json"
check "no file was set aside as damaged" test -z "$(find "$own" -name '*.corrupt*')"
keep

# ---- remove, with the copy that the installer left ----
mkdir -p "$HOME/.config/autostart"; touch "$HOME/.config/autostart/app.bloodhush.desktop.desktop"
cache="$HOME/.cache/app.bloodhush.desktop"
mkdir -p "$cache/downloads" "$cache/uploads/run-1"; echo 1 > "$cache/downloads/half.tzf"; echo sound > "$cache/uploads/run-1/a.wav"
export GSETTINGS_BACKEND=keyfile GIO_USE_VFS=local # the settings of this HOME, without a session, and no gvfsd that outlives the test
keys=org.gnome.settings-daemon.plugins.media-keys; at=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
has_gnome=$(gsettings list-keys $keys 2>/dev/null | grep -x custom-keybindings)
if [ -n "$has_gnome" ]; then
  set_key() {
    gsettings set $keys custom-keybindings "['$at/custom0/', '$at/bloodhush/']"
    gsettings set $keys.custom-keybinding:$at/bloodhush/ command "\"'$app' --toggle\""
  }
  ours() { gsettings get $keys custom-keybindings | grep -q bloodhush; }
  remove_key() { said=$("$@" "$app" --remove-key 2>&1); rc=$?; } # "$@": where it runs
  set_key
  remove_key env XDG_CURRENT_DESKTOP=GNOME dbus-run-session --
  check "--remove-key takes the key out of GNOME" says "taken out" "$said"
  check "and no other" test "$(gsettings get $keys custom-keybindings)" = "['$at/custom0/']"
  remove_key env XDG_CURRENT_DESKTOP=GNOME dbus-run-session --
  check "a second time there is none" eval 'says "found no key" "$said" && [ "$rc" = 0 ]'
  set_key
  gsettings set $keys custom-keybindings "['$at/custom0/', '$at/custom1/', '$at/bloodhush/']"
  gsettings set $keys.custom-keybinding:$at/custom1/ command "bloodhush --toggle" # by hand, as the guide says
  remove_key env XDG_CURRENT_DESKTOP=GNOME dbus-run-session --
  check "a key made by hand goes too" test "$(gsettings get $keys custom-keybindings)" = "['$at/custom0/']"
  # Who could not look must not say that there is none: the person removes the app, and the dead key stays
  set_key
  remove_key env
  check "without the bus of the desktop it says that it could not look" eval 'says "could not look" "$said" && [ "$rc" = 1 ] && ours' || echo "$said"
  if [ "$(id -u)" != 0 ] && sudo -n true 2>/dev/null; then
    remove_key sudo -n XDG_CURRENT_DESKTOP=GNOME dbus-run-session --
    check "nor does it look at the settings of root" eval 'says "without sudo" "$said" && [ "$rc" = 1 ]' || echo "$said"
  fi
  remove_key dbus-run-session --
  check "from ssh, where nothing names the desktop, it finds the key" eval 'says "taken out" "$said" && ! ours' || echo "$said"
  remove_key dbus-run-session --
  check "and when it finds none there, it does not promise" eval 'says "could not look" "$said" && [ "$rc" = 1 ]' || echo "$said"
  # GNOME 48, Plasma 6: the desktop has the key, and the app knows it only from this note
  echo portal > "$own/desktop-key"
  remove_key env XDG_CURRENT_DESKTOP=GNOME dbus-run-session --
  check "a key that the desktop keeps is not forgotten" eval 'says "Delete it" "$said" && [ "$rc" = 1 ] && [ -s "$own/desktop-key" ]' || echo "$said"
  rm -f "$own/desktop-key"
  # Plasma 5, a stand-in of its two services: the key goes, and KWin goes on telling the running app which window is in front
  cat > "$dir/plasma.py" <<'PY'
import subprocess, sys
from gi.repository import Gio, GLib
bus, loop, xml = Gio.bus_get_sync(Gio.BusType.SESSION), GLib.MainLoop(), "<node><interface name='%s'>%s</interface></node>"
def called(c, who, path, face, method, args, call):
    print(method, *args.unpack(), flush=True)
    call.return_value({"unregister": GLib.Variant("(b)", (True,)), "allMainComponents": GLib.Variant("(aas)", ([],)),
                       "loadScript": GLib.Variant("(i)", (1,)), "unloadScript": GLib.Variant("(b)", (True,))}.get(method))
def offer(name, path, face, methods):
    bus.register_object(path, Gio.DBusNodeInfo.new_for_xml(xml % (face, methods)).interfaces[0], called, None, None)
    bus.call_sync("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus", "RequestName", GLib.Variant("(su)", (name, 0)), None, 0, -1, None)
way = lambda name, takes, gives: f"<method name='{name}'>" + "".join(f"<arg type='{t}' direction='in'/>" for t in takes) + f"<arg type='{gives}' direction='out'/></method>"
offer("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel", way("unregister", "ss", "b") + way("allMainComponents", "", "aas"))
offer("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting", way("loadScript", "ss", "i") + way("unloadScript", "s", "b") + "<method name='start'/>")
app = Gio.Subprocess.new(sys.argv[1:], 0)
app.wait_async(None, lambda *a: loop.quit())
loop.run(); sys.exit(app.get_exit_status())
PY
  echo kde > "$own/desktop-key"
  remove_key env XDG_CURRENT_DESKTOP=KDE KDE_SESSION_VERSION=5 dbus-run-session -- python3 "$dir/plasma.py"
  check "it takes the key out of Plasma 5" eval 'says "taken out" "$said" && says "unregister bloodhush dictate" "$said" && [ ! -e "$own/desktop-key" ]' || echo "$said"
  check "and leaves KWin alone" not says "Script" "$said" || echo "$said"
  set_key
fi
said=$(bash "$share/bloodhush/install.sh" --uninstall 2>&1); rc=$?
check "it removes itself" test "$rc" = 0 || echo "$said"
check "and says where the texts are" says "still in $own" "$said"
check "which are untouched" untouched
if [ -n "$has_gnome" ]; then
  check "its key in GNOME is gone, the others stay" test "$(gsettings get $keys custom-keybindings)" = "['$at/custom0/']"
else echo "     no GNOME here: its key is not checked"; fi
check "a recording in the cache stays" test "$(cat "$cache/uploads/run-1/a.wav")" = sound
check "and it says where" says "still in $cache/uploads" "$said"
check "the rest of the cache is gone" test "$(ls "$cache")" = uploads
# Once more, with no recording there
rm "$cache/uploads/run-1/a.wav"
bash "$new/install.sh" > /dev/null 2>&1
said=$(bash "$share/bloodhush/install.sh" --uninstall 2>&1)
check "without a recording the whole cache goes" test ! -e "$cache"
check "and nothing is said about it" not says "recordings" "$said"
left=$(find "$HOME" -path "$own" -prune -o \( -type f -o -type l \) -print | grep -i bloodhush)
check "nothing else is left" test -z "$left" || echo "$left"
exit "$failed"
