#!/usr/bin/env bash
set -euo pipefail

# Packages out/bloodhush for the computer it was built on (x86_64 or aarch64):
#   out/bloodhush-linux-<arch>.deb       for Ubuntu and Debian, brings what the app needs
#   out/bloodhush-linux-<arch>.tar.gz    for the rest: install.sh, for one user, without sudo
#   out/SHA256SUMS.txt
# Needs only what Ubuntu always has: bash, sed, tar, gzip, dpkg-deb, and readelf (binutils).

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${ROOT}/out"
BIN="${OUT}/bloodhush"
SRC="${ROOT}/packaging/linux"
ID="app.bloodhush.desktop"
MAINTAINER="HMarzban <20157508+HMarzban@users.noreply.github.com>"
export PATH="${HOME}/.blood/bin:${PATH}"

fail() { echo "[package-linux] ERROR: $*" >&2; exit 1; }

# Always built, never taken as it lies there: an old out/bloodhush would be packed beside new pages. Costs a second when
# nothing has changed
"${ROOT}/scripts/stage-native.sh"
mkdir -p "${OUT}"
(cd "${ROOT}" && BLOOD_CPU=generic blood build lede_app.main -o "${BIN}")
[[ -f "${ROOT}/ui/index.html" && -f "${ROOT}/ui/hud.html" ]] || fail "the pages are missing in ${ROOT}/ui"

# The program knows best what it was built for
case "$(readelf -h "${BIN}" | sed -n 's/^ *Machine: *//p')" in
  *X86-64*) ARCH=x86_64 DEB_ARCH=amd64 ;;
  *AArch64*) ARCH=aarch64 DEB_ARCH=arm64 ;;
  *) fail "${BIN} is for an unknown kind of computer" ;;
esac
VERSION="$(sed -n 's/^pub const APP_VERSION: str = "\([^"]*\)".*/\1/p' "${ROOT}/packages/core_protocol/src/protocol.blood" | head -n 1)"
[[ -n "${VERSION}" ]] || fail "no APP_VERSION in protocol.blood"
DEB_VERSION="${VERSION/-/\~}" # 1.1.0~rc1 comes before 1.1.0
GLIBC="$(readelf -W --dyn-syms "${BIN}" | grep -o 'GLIBC_[0-9.]*' | sort -uV | tail -n 1 | cut -d_ -f2)"
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git -C "${ROOT}" log -1 --format=%ct 2>/dev/null || date +%s)}"
DATE="$(date -u -d "@${SOURCE_DATE_EPOCH}" +%F)"
NAME="bloodhush-linux-${ARCH}"
echo "[package-linux] ${NAME}, version ${VERSION}, needs glibc ${GLIBC}"

STAGE="$(mktemp -d)"
trap 'rm -rf "${STAGE}"' EXIT
umask 022

fill() { # template target
  sed -e "s|@VERSION@|${VERSION}|g" -e "s|@DATE@|${DATE}|g" -e "s|@ARCH@|${ARCH}|g" -e "s|@GLIBC@|${GLIBC}|g" "$1" > "$2"
}
copy_ui() {
  cp -R "${ROOT}/ui" "$1"
  rm -f "$1/CHANGELOG.md"
  find "$1" -name '.*' -type f -delete
  find "$1" -type d -exec chmod 755 {} +
  find "$1" -type f -exec chmod 644 {} +
}
icons() { # prints "size file"
  local f
  for f in "${ROOT}"/packaging/icons/icon-*.png "${SRC}"/icons/icon-*.png; do
    local size="${f##*icon-}"; size="${size%.png}"
    if (( size <= 512 )); then echo "${size} ${f}"; fi
  done
}

# ---- .tar.gz ----
TAR="${STAGE}/${NAME}"
mkdir -p "${TAR}/icons"
install -m755 "${BIN}" "${TAR}/bloodhush"
install -m755 "${SRC}/install.sh" "${TAR}/install.sh"
install -m644 "${SRC}/${ID}.desktop" "${ROOT}/LICENSE" "${ROOT}/NOTICE" "${ROOT}/packaging/THIRD-PARTY-LICENSES.txt" "${TAR}/"
fill "${SRC}/README.txt" "${TAR}/README.txt"
copy_ui "${TAR}/ui"
icons | while read -r size file; do install -m644 "${file}" "${TAR}/icons/${size}.png"; done
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@${SOURCE_DATE_EPOCH}" -C "${STAGE}" -cf - "${NAME}" | gzip -9n > "${OUT}/${NAME}.tar.gz"

# ---- .deb ----
DEB="${STAGE}/deb"
LIB="${DEB}/usr/lib/bloodhush"
DOC="${DEB}/usr/share/doc/bloodhush"
mkdir -p "${DEB}/DEBIAN" "${LIB}" "${DEB}/usr/bin" "${DOC}" "${DEB}/usr/share/applications" "${DEB}/usr/share/metainfo" "${DEB}/usr/share/man/man1"
install -m755 "${BIN}" "${LIB}/bloodhush"
copy_ui "${LIB}/ui"
ln -s ../lib/bloodhush/bloodhush "${DEB}/usr/bin/bloodhush" # the program finds its pages beside the real file
sed -e "s|@EXEC@|/usr/bin/bloodhush|g" -e "s|@TRYEXEC@|/usr/bin/bloodhush|g" "${SRC}/${ID}.desktop" > "${DEB}/usr/share/applications/${ID}.desktop"
fill "${SRC}/${ID}.metainfo.xml" "${DEB}/usr/share/metainfo/${ID}.metainfo.xml"
fill "${SRC}/bloodhush.1" "${STAGE}/bloodhush.1"
gzip -9nc "${STAGE}/bloodhush.1" > "${DEB}/usr/share/man/man1/bloodhush.1.gz"
icons | while read -r size file; do install -Dm644 "${file}" "${DEB}/usr/share/icons/hicolor/${size}x${size}/apps/${ID}.png"; done
{
  cat "${ROOT}/NOTICE"
  echo
  echo "On Debian systems, the Apache License 2.0 is in /usr/share/common-licenses/Apache-2.0"
  echo "What the program is built from, with its licences: THIRD-PARTY.gz in this folder"
} > "${DOC}/copyright"
gzip -9nc "${ROOT}/packaging/THIRD-PARTY-LICENSES.txt" > "${DOC}/THIRD-PARTY.gz"
{
  echo "bloodhush (${DEB_VERSION}) stable; urgency=medium"
  echo
  echo "  * What is new: https://github.com/HMarzban/bloodhush/blob/main/CHANGELOG.md"
  echo
  echo " -- ${MAINTAINER}  $(LC_ALL=C date -u -R -d "@${SOURCE_DATE_EPOCH}")"
} | gzip -9n > "${DOC}/changelog.gz"

cat > "${DEB}/DEBIAN/control" <<EOF
Package: bloodhush
Version: ${DEB_VERSION}
Architecture: ${DEB_ARCH}
Maintainer: ${MAINTAINER}
Installed-Size: $(du -sk --exclude=DEBIAN "${DEB}" | cut -f1)
Depends: libc6 (>= ${GLIBC}), libgcc-s1, libasound2t64 | libasound2, libgtk-3-0t64 | libgtk-3-0, libwebkit2gtk-4.1-0
Recommends: libpulse0, pipewire-alsa | libasound2-plugins, xdg-desktop-portal
Section: utils
Priority: optional
Homepage: https://hmarzban.github.io/bloodhush/
Description: Voice dictation that stays on this computer
 Bloodhush turns speech into text without a network. Speak, and the text goes
 to the app you were writing in, or to the clipboard. It also turns recordings
 into text. Languages are downloaded one by one, and no account is needed.
EOF
(cd "${DEB}" && find usr -type f -print0 | sort -z | xargs -0 md5sum > DEBIAN/md5sums)
# xz: dpkg of Debian 11 and older tools cannot read the zstd that Ubuntu would take
dpkg-deb --root-owner-group -Zxz --build "${DEB}" "${OUT}/${NAME}.deb" >/dev/null

(cd "${OUT}" && sha256sum "${NAME}.deb" "${NAME}.tar.gz" > SHA256SUMS.txt && cat SHA256SUMS.txt && ls -l "${NAME}".*)
