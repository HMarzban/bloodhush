#!/usr/bin/env bash
# The .tar.gz: install for one user, update from 1.0.1, move, remove. Needs no desktop. About 10 s.
#   bash tests/linux/install.sh out/bloodhush-linux-x86_64.tar.gz [the tarball of 1.0.1]
set -u
tarball=$(realpath "$1")
old=${2:+$(realpath "$2")}
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
failed=0
export HOME="$dir/my home" XDG_RUNTIME_DIR="$dir/run"
unset XDG_DATA_HOME XDG_CACHE_HOME XDG_CONFIG_HOME DISPLAY WAYLAND_DISPLAY DBUS_SESSION_BUS_ADDRESS
mkdir -p "$HOME" "$dir/new"; mkdir -m 700 "$dir/run"
share="$HOME/.local/share"
own="$share/app.bloodhush.desktop"
launcher="$share/applications/app.bloodhush.desktop.desktop"

check() { local what=$1; shift; if "$@"; then echo "ok   $what"; else echo "FAIL $what"; failed=1; return 1; fi; }
not() { ! "$@"; }
says() { grep -q -- "$1" <<< "$2"; }

tar -xzf "$tarball" -C "$dir/new"
new=$(echo "$dir"/new/*)

# ---- 1.0.1 is there, running, with settings and a text ----
if [ -n "$old" ]; then
  mkdir "$dir/old"; tar -xzf "$old" -C "$dir/old"
  bash "$dir"/old/*/install.sh > /dev/null
else # what its installer left
  mkdir -p "$share/bloodhush/ui" "$share/applications" "$HOME/.local/bin"
  cp "$(command -v sleep)" "$share/bloodhush/bloodhush"
  touch "$share/bloodhush/ui/gone-in-the-new-one.js" "$share/applications/bloodhush.desktop"
  ln -s "$share/bloodhush/bloodhush" "$HOME/.local/bin/bloodhush"
fi
mkdir -p "$own/models"
echo '{"kept":1}' > "$own/settings.json"; echo '{"kept":2}' > "$own/history.ndjson"; echo voice > "$own/models/en.tzf"
before=$(cd "$own" && find . -type f -exec md5sum {} + | sort)
if [ -n "$old" ]; then PATH="$dir/nobrowser:$PATH" "$share/bloodhush/bloodhush" --ui-server > /dev/null 2>&1 &
else "$share/bloodhush/bloodhush" 60 & fi
running=$!
sleep 0.5

said=$(bash "$new/install.sh" 2>&1); rc=$?
check "the update installs" test "$rc" = 0 || echo "$said"
check "and ends the old app" not kill -0 "$running" 2>/dev/null; wait "$running" 2>/dev/null
check "the new app is there" "$HOME/.local/bin/bloodhush" --version
check "nothing of the old pages is left" test ! -e "$share/bloodhush/ui/gone-in-the-new-one.js"
check "the old entry in the menu is gone" test ! -e "$share/applications/bloodhush.desktop"
check "settings, texts and languages are as before" test "$(cd "$own" && find . -type f -exec md5sum {} + | sort | grep -v lock)" = "$before"
check "the entry in the menu is valid" desktop-file-validate "$launcher"
check "and names the program" grep -qx "TryExec=$share/bloodhush/bloodhush" "$launcher"
check "and quotes the space in its path" grep -qx "Exec=\"$share/bloodhush/bloodhush\" --toggle" "$launcher"
check "with its icon" test -f "$share/icons/hicolor/256x256/apps/app.bloodhush.desktop.png"

said=$(cd / && bash "$new/install.sh" 2>&1); rc=$?
check "a second time works too" test "$rc" = 0 || echo "$said"

if [ "$(id -u)" != 0 ] && sudo -n true 2>/dev/null; then
  said=$(sudo -n bash "$new/install.sh" 2>&1); rc=$?
  check "not with sudo" test "$rc" = 1
fi

# ---- remove, with the copy that the installer left ----
mkdir -p "$HOME/.config/autostart"; touch "$HOME/.config/autostart/app.bloodhush.desktop.desktop"
export GSETTINGS_BACKEND=keyfile # the settings of this HOME, without a session
keys=org.gnome.settings-daemon.plugins.media-keys; at=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings
has_gnome=$(gsettings list-keys $keys 2>/dev/null | grep -x custom-keybindings)
if [ -n "$has_gnome" ]; then
  gsettings set $keys custom-keybindings "['$at/custom0/', '$at/bloodhush/']"
  gsettings set $keys.custom-keybinding:$at/bloodhush/ command "\"'$share/bloodhush/bloodhush' --toggle\""
fi
said=$(bash "$share/bloodhush/install.sh" --uninstall 2>&1); rc=$?
check "it removes itself" test "$rc" = 0 || echo "$said"
check "and says where the texts are" says "still in $own" "$said"
check "which are untouched" test "$(cd "$own" && find . -type f -exec md5sum {} + | sort | grep -v lock)" = "$before"
left=$(find "$HOME" -path "$own" -prune -o \( -type f -o -type l \) -print | grep -i bloodhush)
if [ -n "$has_gnome" ]; then
  check "its key in GNOME is gone, the others stay" test "$(gsettings get $keys custom-keybindings)" = "['$at/custom0/']"
else echo "     no GNOME here: its key is not checked"; fi
check "nothing else is left" test -z "$left" || echo "$left"
exit "$failed"
