#!/usr/bin/env bash
set -euo pipefail

# Package Bloodhush for Linux x86_64:
#   - out/bloodhush-linux-x86_64.tar.gz containing:
#       bloodhush-linux-x86_64/bloodhush           (native Blood executable)
#       bloodhush-linux-x86_64/ui/**          (zero-build Studio + HUD UI assets)
#       bloodhush-linux-x86_64/bloodhush.desktop   (XDG desktop launcher template)
#       bloodhush-linux-x86_64/install.sh     (user-local installer to ~/.local, zero sudo)
#       bloodhush-linux-x86_64/README.txt     (quick-start instructions)
#   - out/SHA256SUMS.txt

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/out"
BIN_PATH="${OUT_DIR}/bloodhush"
UI_SRC="${ROOT_DIR}/ui"
ARCH="${TARGET_ARCH:-x86_64}"
PKG_NAME="bloodhush-linux-${ARCH}"
TAR_NAME="${PKG_NAME}.tar.gz"
TAR_PATH="${OUT_DIR}/${TAR_NAME}"
SUMS_PATH="${OUT_DIR}/SHA256SUMS.txt"

export PATH="${HOME}/.blood/bin:${PATH}"

VERSION="${LEDE_VERSION:-$(sed -n 's/^pub const LEDE_VERSION: str = "\([^"]*\)"/\1/p' "${ROOT_DIR}/packages/lede_app/src/main.blood" | head -n 1)}"
VERSION="${VERSION:-1.0.0}"

mkdir -p "${OUT_DIR}"

if [[ ! -x "${BIN_PATH}" || "${REBUILD:-0}" == "1" ]]; then
  echo "[package-linux] Building native Blood executable (${BIN_PATH})..."
  (cd "${ROOT_DIR}" && blood build lede_app.main -o "${BIN_PATH}")
fi

if [[ ! -x "${BIN_PATH}" ]]; then
  echo "[package-linux] ERROR: executable not found at ${BIN_PATH}" >&2
  exit 1
fi

if [[ ! -f "${UI_SRC}/index.html" || ! -f "${UI_SRC}/hud.html" ]]; then
  echo "[package-linux] ERROR: UI assets missing under ${UI_SRC}" >&2
  exit 1
fi

STAGE_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/bloodhush-linux.XXXXXX")"
cleanup() {
  rm -rf "${STAGE_ROOT}"
}
trap cleanup EXIT

PKG_DIR="${STAGE_ROOT}/${PKG_NAME}"
mkdir -p "${PKG_DIR}/ui"

echo "[package-linux] Staging ${PKG_NAME} (v${VERSION})..."
install -m 0755 "${BIN_PATH}" "${PKG_DIR}/bloodhush"
cp -R "${UI_SRC}/." "${PKG_DIR}/ui/"
rm -f "${PKG_DIR}/ui/CHANGELOG.md"
find "${PKG_DIR}/ui" -name '.DS_Store' -delete
cp "${ROOT_DIR}/LICENSE" "${ROOT_DIR}/NOTICE" "${ROOT_DIR}/packaging/THIRD-PARTY-LICENSES.txt" "${PKG_DIR}/"

cat > "${PKG_DIR}/bloodhush.desktop" <<'EOF'
[Desktop Entry]
Version=1.5
Type=Application
Name=Bloodhush
GenericName=Offline Voice Dictation
Comment=Private on-device voice dictation and transcription powered by TinyASR
Exec=__LEDE_BIN__
Terminal=false
Categories=AudioVideo;Audio;Utility;Office;
Keywords=dictation;transcription;speech;voice;asr;offline;
StartupNotify=true
StartupWMClass=app.bloodhush.desktop
EOF

cat > "${PKG_DIR}/install.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail

# User-local installer for Bloodhush (no root/sudo required).
# Installs binary + UI assets into ~/.local/share/bloodhush, symlink into ~/.local/bin/bloodhush,
# and desktop entry into ~/.local/share/applications/bloodhush.desktop.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
XDG_DATA_HOME="${XDG_DATA_HOME:-${HOME}/.local/share}"
INSTALL_DIR="${XDG_DATA_HOME}/bloodhush"
BIN_DIR="${HOME}/.local/bin"
APPS_DIR="${XDG_DATA_HOME}/applications"

if [[ "${1:-}" == "--uninstall" ]]; then
  rm -rf "${INSTALL_DIR}"
  rm -f "${BIN_DIR}/bloodhush" "${APPS_DIR}/bloodhush.desktop"
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
  fi
  echo "Bloodhush uninstalled from ${INSTALL_DIR}"
  exit 0
fi

mkdir -p "${INSTALL_DIR}" "${BIN_DIR}" "${APPS_DIR}"
rm -rf "${INSTALL_DIR}/ui"
install -m 0755 "${SCRIPT_DIR}/bloodhush" "${INSTALL_DIR}/bloodhush"
cp -R "${SCRIPT_DIR}/ui" "${INSTALL_DIR}/ui"
ln -sfn "${INSTALL_DIR}/bloodhush" "${BIN_DIR}/bloodhush"

sed "s|__LEDE_BIN__|${INSTALL_DIR}/bloodhush|g" "${SCRIPT_DIR}/bloodhush.desktop" > "${APPS_DIR}/bloodhush.desktop"
chmod 0644 "${APPS_DIR}/bloodhush.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
fi

echo "Installed Bloodhush to ${INSTALL_DIR}"
echo "  Launcher: ${BIN_DIR}/bloodhush"
echo "  Desktop:  ${APPS_DIR}/bloodhush.desktop"
echo "Ensure ${BIN_DIR} is on your PATH, or launch Bloodhush from your application menu."
EOF
chmod 0755 "${PKG_DIR}/install.sh"

cat > "${PKG_DIR}/README.txt" <<EOF
Bloodhush ${VERSION} — Linux (${ARCH})
Say it out loud. It stays here. 100% offline speech-to-text powered by TinyASR v10.

What you need
-------------
glibc 2.39: Ubuntu 24.04, Debian 13 or newer. libasound2 (libasound2t64 on Ubuntu).
xclip (X11) or wl-clipboard (Wayland), so that the text is copied for you.

How it works
------------
Bloodhush opens in your browser. Press Dictate, speak, press Stop, then paste.
No key works in other apps yet. Closing the page leaves the app running:
start it again to get the page back, or press Quit in the page.

Quick Start (Zero Install)
--------------------------
Run directly from this extracted folder (UI assets in ./ui are auto-discovered):
  ./bloodhush

User-Local Install (No sudo)
----------------------------
Install to ~/.local/share/bloodhush, ~/.local/bin/bloodhush, and your desktop launcher menu:
  ./install.sh

To uninstall:
  ./install.sh --uninstall

CLI Commands
------------
  ./bloodhush --self-test
  ./bloodhush --download-model all-core
  ./bloodhush --transcribe recording.wav --lang auto --format md
  ./bloodhush --ui-server --port 0
  ./bloodhush --help
EOF

echo "[package-linux] Creating ${TAR_PATH}..."
rm -f "${TAR_PATH}"
tar -czf "${TAR_PATH}" -C "${STAGE_ROOT}" "${PKG_NAME}"

echo "[package-linux] Writing ${SUMS_PATH}..."
(
  cd "${OUT_DIR}"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "${TAR_NAME}" > "$(basename "${SUMS_PATH}")"
  else
    shasum -a 256 "${TAR_NAME}" > "$(basename "${SUMS_PATH}")"
  fi
)

echo "[package-linux] Done:"
ls -lh "${TAR_PATH}" "${SUMS_PATH}"
cat "${SUMS_PATH}"
