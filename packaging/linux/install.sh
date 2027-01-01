#!/usr/bin/env bash
# Installs Bloodhush for this user only, without sudo:  ./install.sh   or   ./install.sh --uninstall
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
data="${XDG_DATA_HOME:-${HOME}/.local/share}"
config="${XDG_CONFIG_HOME:-${HOME}/.config}"
app="${data}/bloodhush"            # the program, replaced by every update
own="${data}/app.bloodhush.desktop" # settings, languages, history: never touched here
id="app.bloodhush.desktop"
cache="${XDG_CACHE_HOME:-${HOME}/.cache}/${id}"
launcher="${data}/applications/${id}.desktop"
command_link="${HOME}/.local/bin/bloodhush"

say() { printf '%s\n' "$*"; }

# The processes that run the installed program, also when its file was replaced meanwhile
running() {
  local p exe
  for p in /proc/[0-9]*; do
    exe="$(readlink "${p}/exe" 2>/dev/null)" || continue
    if [[ "${exe% (deleted)}" == "${app}/bloodhush" ]]; then say "${p#/proc/}"; fi
  done
}

wait_for_end() { for _ in $(seq 30); do [[ -z "$(running)" ]] && return 0; sleep 0.1; done; return 1; }

end_running() {
  [[ -n "$(running)" ]] || return 0
  say "Ending the running Bloodhush..."
  # Versions up to 1.0.1 do not know --quit. They saved each text when it was done.
  if "${app}/bloodhush" --quit >/dev/null 2>&1; then
    wait_for_end && return 0
    say "Bloodhush is busy. Quit it, then run this again." >&2
    exit 1
  fi
  running | xargs -r kill 2>/dev/null || true
  wait_for_end || { say "Bloodhush does not end. Quit it, then run this again." >&2; exit 1; }
}

refresh_menus() {
  command -v update-desktop-database >/dev/null && update-desktop-database -q "${data}/applications" 2>/dev/null || true
  command -v gtk-update-icon-cache >/dev/null && gtk-update-icon-cache -q -t -f "${data}/icons/hicolor" 2>/dev/null || true
}

remove_files() {
  rm -rf "${app}"
  rm -f "${launcher}" "${data}/applications/bloodhush.desktop" "${data}/icons/hicolor/"*"/apps/${id}.png"
  if [[ "$(readlink "${command_link}" 2>/dev/null)" == "${app}/bloodhush" ]]; then rm -f "${command_link}"; fi
}

# The key that Bloodhush set up in GNOME would call a program that is gone. Other keys stay.
forget_key() {
  local keys="org.gnome.settings-daemon.plugins.media-keys" path list
  command -v gsettings >/dev/null || return 0
  path="/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/bloodhush/"
  list="$(gsettings get "${keys}" custom-keybindings 2>/dev/null)" || return 0
  [[ "${list}" == *"'${path}'"* && "$(gsettings get "${keys}.custom-keybinding:${path}" command)" == *"${app}/bloodhush"* ]] || return 0
  list="${list//"'${path}', "/}"; list="${list//", '${path}'"/}"; list="${list//"'${path}'"/}"
  gsettings set "${keys}" custom-keybindings "${list}" && gsettings reset-recursively "${keys}.custom-keybinding:${path}" || true
}

if [[ "$(id -u)" == 0 ]]; then
  say "Run this as yourself, without sudo: it installs for one user." >&2
  exit 1
fi

case "${1:-}" in
  --uninstall)
    end_running
    forget_key
    remove_files
    rm -f "${config}/autostart/${id}.desktop"
    # Everything there can be made again, but not the copies of recordings that a killed app left
    if [[ -n "$(find "${cache}/uploads" -type f -print -quit 2>/dev/null)" ]]; then
      find "${cache}" -mindepth 1 -maxdepth 1 ! -name uploads -exec rm -rf {} +
    else
      rm -rf "${cache}"
    fi
    refresh_menus
    say "Bloodhush is removed."
    if [[ -d "${own}" ]]; then
      say "Your settings, languages and texts are still in ${own}"
      say "Delete that folder if you do not want them any more."
    fi
    if [[ -d "${cache}" ]]; then
      say "Copies of recordings you transcribed are still in ${cache}/uploads"
      say "Delete that folder if you do not want them any more."
    fi
    exit 0
    ;;
  "") ;;
  *) say "Usage: install.sh [--uninstall]" >&2; exit 2 ;;
esac

if [[ "${here}" == "${app}" ]]; then
  say "Bloodhush is installed already. To remove it: ${app}/install.sh --uninstall"
  exit 0
fi

# A program for another kind of computer, or a libc that is too old, is found out before anything is replaced
if ! why="$("${here}/bloodhush" --version 2>&1)"; then
  say "Bloodhush cannot run on this computer:" >&2
  say "  ${why}" >&2
  exit 1
fi

end_running
mkdir -p "${data}/applications" "${HOME}/.local/bin"
fresh="${app}.new"
rm -rf "${fresh}"
mkdir "${fresh}"
cp -R "${here}/bloodhush" "${here}/ui" "${here}/install.sh" "${here}/LICENSE" "${here}/NOTICE" "${here}/THIRD-PARTY-LICENSES.txt" "${fresh}/"
remove_files
mv "${fresh}" "${app}"
ln -sfn "${app}/bloodhush" "${command_link}"
for icon in "${here}"/icons/*.png; do
  size="$(basename "${icon}" .png)"
  install -Dm644 "${icon}" "${data}/icons/hicolor/${size}x${size}/apps/${id}.png"
done
# Exec: in quotes, with \ " ` $ and % escaped; then every \ once more, as in any value of such a file
exec_path="$(printf '%s' "${app}/bloodhush" | sed -e 's/[\\"`$]/\\&/g' -e 's/%/%%/g' -e 's/\\/\\\\/g')"
try_path="$(printf '%s' "${app}/bloodhush" | sed -e 's/\\/\\\\/g')"
while IFS= read -r line; do
  line="${line//@EXEC@/"\"${exec_path}\""}"
  say "${line//@TRYEXEC@/"${try_path}"}"
done < "${here}/${id}.desktop" > "${launcher}"
refresh_menus

say "Bloodhush is installed. Open it from your app menu."
# The whole list is read first: a grep that stops at the first hit ends ldconfig, and pipefail takes that for "not found".
# Debian keeps ldconfig where only root looks.
libraries="$(PATH="${PATH}:/usr/sbin:/sbin" ldconfig -p 2>/dev/null || true)"
if [[ "${libraries}" != *"libwebkit2gtk-4.1.so.0 "* ]]; then
  say ""
  say "One part is missing for its window, WebKitGTK 4.1. Install it with:"
  if command -v apt >/dev/null; then say "  sudo apt install libwebkit2gtk-4.1-0"
  elif command -v dnf >/dev/null; then say "  sudo dnf install webkit2gtk4.1"
  elif command -v pacman >/dev/null; then say "  sudo pacman -S webkit2gtk-4.1"
  elif command -v zypper >/dev/null; then say "  sudo zypper install libwebkit2gtk-4_1-0"
  else say "  the package manager of your system"; fi
fi
case ":${PATH}:" in
  *":${HOME}/.local/bin:"*) ;;
  *) say "For the command 'bloodhush' in a terminal, log out and in once, or add ~/.local/bin to your PATH." ;;
esac
