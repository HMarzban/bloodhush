#!/usr/bin/env bash
set -euo pipefail

# Package Bloodhush for macOS arm64:
#   - out/Bloodhush.app                  (double-clickable macOS application bundle)
#   - out/Bloodhush-macos-arm64.dmg      (ULMO compressed disk image with Applications symlink)
#   - out/Bloodhush-macos-arm64.tar.gz   (portable tarball of Bloodhush.app)
#   - out/SHA256SUMS.txt            (SHA-256 checksums for DMG + tarball)
#
# Strict macOS hygiene: never strips quarantine attributes, weakens Gatekeeper,
# or probes macOS TCC user folders.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${ROOT_DIR}/out"
BIN_PATH="${OUT_DIR}/bloodhush"
UI_SRC="${ROOT_DIR}/ui"
ENTITLEMENTS_PATH="${ROOT_DIR}/packaging/macos/entitlements.plist"
APP_NAME="Bloodhush"
APP_DIR="${OUT_DIR}/${APP_NAME}.app"
DMG_NAME="Bloodhush-macos-arm64.dmg"
TAR_NAME="Bloodhush-macos-arm64.tar.gz"
DMG_PATH="${OUT_DIR}/${DMG_NAME}"
TAR_PATH="${OUT_DIR}/${TAR_NAME}"
SUMS_PATH="${OUT_DIR}/SHA256SUMS.txt"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "[package-macos] ERROR: scripts/package-macos.sh must run on macOS (Darwin)." >&2
  exit 1
fi

export PATH="${HOME}/.blood/bin:${PATH}"
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-15.0}"

# Extract version from packages/core_protocol/src/protocol.blood unless overridden
VERSION="${LEDE_VERSION:-$(sed -n 's/^pub const APP_VERSION: str = "\([^"]*\)"/\1/p' "${ROOT_DIR}/packages/core_protocol/src/protocol.blood" | head -n 1)}"
VERSION="${VERSION:-1.0.0}"

mkdir -p "${OUT_DIR}"

NEED_BUILD=0
if [[ ! -x "${BIN_PATH}" || "${REBUILD:-0}" == "1" ]]; then
  NEED_BUILD=1
elif [[ -n "$(find "${ROOT_DIR}/packages" -type f \( -name '*.blood' -o -name 'liblede_host.a' \) -newer "${BIN_PATH}" -print -quit 2>/dev/null)" ]]; then
  NEED_BUILD=1
fi
if [[ "${NEED_BUILD}" == "1" ]]; then
  echo "[package-macos] Building native Blood executable (${BIN_PATH})..."
  (cd "${ROOT_DIR}" && blood build lede_app.main -o "${BIN_PATH}")
fi

if [[ ! -x "${BIN_PATH}" ]]; then
  echo "[package-macos] ERROR: executable not found at ${BIN_PATH}" >&2
  exit 1
fi

if [[ ! -f "${UI_SRC}/index.html" || ! -f "${UI_SRC}/hud.html" ]]; then
  echo "[package-macos] ERROR: UI assets missing under ${UI_SRC}" >&2
  exit 1
fi

if [[ ! -f "${ENTITLEMENTS_PATH}" ]]; then
  echo "[package-macos] ERROR: entitlements plist missing at ${ENTITLEMENTS_PATH}" >&2
  exit 1
fi
plutil -lint "${ENTITLEMENTS_PATH}"

echo "[package-macos] Assembling ${APP_DIR} (v${VERSION})..."
rm -rf "${APP_DIR}"
mkdir -p "${APP_DIR}/Contents/MacOS" "${APP_DIR}/Contents/Resources/ui"

# AppIcon.icns from the sizes drawn in packaging/icons (small ones are redrawn, not scaled)
ICON_SRC="${ROOT_DIR}/packaging/icons"
ICON_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/bloodhush-icon.XXXXXX")"
DMG_STAGE=""
NOTARY_STAGE=""
cleanup() {
  if [[ -n "${ICON_STAGE:-}" ]]; then rm -rf "${ICON_STAGE}"; fi
  if [[ -n "${DMG_STAGE:-}" ]]; then rm -rf "${DMG_STAGE}"; fi
  if [[ -n "${NOTARY_STAGE:-}" ]]; then rm -rf "${NOTARY_STAGE}"; fi
}
trap cleanup EXIT

generate_app_icon() {
  local set_dir="${ICON_STAGE}/AppIcon.iconset" s
  mkdir -p "${set_dir}"
  for s in 16 32 128 256 512; do
    cp "${ICON_SRC}/icon-${s}.png" "${set_dir}/icon_${s}x${s}.png"
    cp "${ICON_SRC}/icon-$((s * 2)).png" "${set_dir}/icon_${s}x${s}@2x.png"
  done
  iconutil -c icns "${set_dir}" -o "$1"
}

echo "[package-macos] Generating ${APP_DIR}/Contents/Resources/AppIcon.icns..."
generate_app_icon "${APP_DIR}/Contents/Resources/AppIcon.icns"

# Copy native binary preserving executable mode
install -m 0755 "${BIN_PATH}" "${APP_DIR}/Contents/MacOS/bloodhush"

# Copy UI assets cleanly without macOS metadata junk
rsync -a --exclude='.DS_Store' --exclude='CHANGELOG.md' "${UI_SRC}/" "${APP_DIR}/Contents/Resources/ui/"

# The licences ask for their text to travel with the binary
cp "${ROOT_DIR}/LICENSE" "${ROOT_DIR}/NOTICE" "${ROOT_DIR}/packaging/THIRD-PARTY-LICENSES.txt" "${APP_DIR}/Contents/Resources/"

# Standard macOS bundle PkgInfo marker (8 bytes, no newline)
printf 'APPL????' > "${APP_DIR}/Contents/PkgInfo"

# Write clean Info.plist
cat > "${APP_DIR}/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>en</string>
	<key>CFBundleDisplayName</key>
	<string>Bloodhush</string>
	<key>CFBundleExecutable</key>
	<string>bloodhush</string>
	<key>CFBundleIconFile</key>
	<string>AppIcon</string>
	<key>CFBundleIdentifier</key>
	<string>app.bloodhush.desktop</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>Bloodhush</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>${VERSION}</string>
	<key>CFBundleVersion</key>
	<string>${VERSION}</string>
	<key>LSApplicationCategoryType</key>
	<string>public.app-category.productivity</string>
	<key>LSMinimumSystemVersion</key>
	<string>15.0</string>
	<key>NSHighResolutionCapable</key>
	<true/>
	<key>NSPrincipalClass</key>
	<string>NSApplication</string>
	<key>NSSupportsAutomaticGraphicsSwitching</key>
	<true/>
	<key>NSMicrophoneUsageDescription</key>
	<string>Bloodhush records microphone audio locally on your Mac for 100% offline voice dictation and transcription via TinyASR. Audio never leaves your device.</string>
	<key>NSAudioCaptureUsageDescription</key>
	<string>Bloodhush optionally captures system audio locally on your Mac for offline meeting transcription. Audio never leaves your device.</string>
</dict>
</plist>
EOF

plutil -lint "${APP_DIR}/Contents/Info.plist"

# Inside-out code signing: inner executable first, then outer .app bundle.
# CODESIGN_IDENTITY is a Developer ID or a certificate of our own (scripts/make-signing-cert.sh): with either, macOS keeps
# the permissions after an update. Ad hoc it does not. Never give an ad hoc signature a requirement with the identifier
# alone (codesign -r): that keeps them too, for every program that calls itself app.bloodhush.desktop.
SIGN_IDENTITY="${CODESIGN_IDENTITY:--}"
if [[ "${SIGN_IDENTITY}" != "-" ]]; then
  echo "[package-macos] Signing ${APP_DIR} inside-out with '${SIGN_IDENTITY}' (Hardened Runtime)..."
  codesign --force --options runtime --timestamp \
    --entitlements "${ENTITLEMENTS_PATH}" \
    --sign "${SIGN_IDENTITY}" \
    "${APP_DIR}/Contents/MacOS/bloodhush"
  codesign --force --options runtime --timestamp \
    --entitlements "${ENTITLEMENTS_PATH}" \
    --sign "${SIGN_IDENTITY}" \
    "${APP_DIR}"
else
  echo "[package-macos] Ad-hoc signing ${APP_DIR} inside-out..."
  codesign --force --sign "-" --identifier "app.bloodhush.desktop" "${APP_DIR}/Contents/MacOS/bloodhush"
  codesign --force --sign "-" --identifier "app.bloodhush.desktop" "${APP_DIR}"
fi

echo "[package-macos] Verifying code signature (30s timeout)..."
perl -e 'alarm shift; exec @ARGV' 30 codesign --verify --strict --verbose=2 "${APP_DIR}/Contents/MacOS/bloodhush"
perl -e 'alarm shift; exec @ARGV' 30 codesign --verify --strict --verbose=2 "${APP_DIR}"

# Detect Apple notarization credentials (only active when signing with a Developer ID)
DO_NOTARIZE=0
NOTARY_ARGS=()
if [[ "${SIGN_IDENTITY}" != "-" ]]; then
  API_KEY_FILE="${APPLE_API_KEY_PATH:-${APPLE_API_KEY:-}}"
  API_KEY_ID="${APPLE_API_KEY_ID:-}"
  API_ISSUER="${APPLE_API_KEY_ISSUER:-${APPLE_API_ISSUER_ID:-${APPLE_API_KEY_ISSUER_ID:-}}}"
  NOTARY_PROFILE="${NOTARY_PROFILE:-${APPLE_NOTARY_KEYCHAIN_PROFILE:-}}"
  if [[ -n "${NOTARY_PROFILE}" ]]; then
    NOTARY_ARGS=(--keychain-profile "${NOTARY_PROFILE}")
    if [[ -n "${NOTARY_KEYCHAIN:-}" ]]; then
      NOTARY_ARGS+=(--keychain "${NOTARY_KEYCHAIN}")
    fi
    DO_NOTARIZE=1
  elif [[ -n "${API_KEY_FILE}" && -n "${API_KEY_ID}" && -n "${API_ISSUER}" ]]; then
    NOTARY_ARGS=(--key "${API_KEY_FILE}" --key-id "${API_KEY_ID}" --issuer "${API_ISSUER}")
    DO_NOTARIZE=1
  elif [[ -n "${APPLE_ID:-}" && -n "${APPLE_TEAM_ID:-}" && -n "${APPLE_APP_SPECIFIC_PASSWORD:-}" ]]; then
    NOTARY_ARGS=(--apple-id "${APPLE_ID}" --team-id "${APPLE_TEAM_ID}" --password "${APPLE_APP_SPECIFIC_PASSWORD}")
    DO_NOTARIZE=1
  fi
fi

# When Developer ID + notary credentials exist, notarize & staple Bloodhush.app before DMG/tar.gz
if [[ "${DO_NOTARIZE}" == "1" ]]; then
  NOTARY_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/bloodhush-notary.XXXXXX")"
  APP_ZIP="${NOTARY_STAGE}/${APP_NAME}.zip"
  echo "[package-macos] Zipping ${APP_DIR} for Apple notarization..."
  ditto -c -k --keepParent "${APP_DIR}" "${APP_ZIP}"

  echo "[package-macos] Submitting ${APP_ZIP} to Apple notarytool..."
  xcrun notarytool submit "${APP_ZIP}" "${NOTARY_ARGS[@]}" --wait

  echo "[package-macos] Stapling and validating ${APP_DIR}..."
  xcrun stapler staple "${APP_DIR}"
  xcrun stapler validate "${APP_DIR}"
fi

# Build compressed ULMO DMG (lzma, readable since macOS 10.15, 30% smaller than UDZO) with Applications symlink (using ditto to preserve signatures & stapled ticket)
DMG_STAGE="$(mktemp -d "${TMPDIR:-/tmp}/bloodhush-dmg.XXXXXX")"

echo "[package-macos] Staging DMG layout (Bloodhush.app via ditto + /Applications symlink)..."
ditto "${APP_DIR}" "${DMG_STAGE}/${APP_NAME}.app"
ln -s /Applications "${DMG_STAGE}/Applications"
if [[ "${DO_NOTARIZE}" != "1" ]]; then
  cp "${ROOT_DIR}/packaging/macos/first-time.txt" "${DMG_STAGE}/Opening it the first time.txt"
fi

echo "[package-macos] Creating ${DMG_PATH} (ULMO)..."
rm -f "${DMG_PATH}"
# hdiutil sometimes answers "Resource busy" on hosted runners, so it gets three tries
for try in 1 2 3; do
  hdiutil create -volname "${APP_NAME}" -srcfolder "${DMG_STAGE}" -ov -format ULMO "${DMG_PATH}" && break
  if [[ "${try}" == "3" ]]; then exit 1; fi
  sleep 5
done

# Only a disk image that Apple notarizes gets a signature. With a certificate of our own macOS refuses to open the image
# itself, one more warning than without any (seen on macOS 15.7.7 and 27.3).
if [[ "${DO_NOTARIZE}" == "1" ]]; then
  echo "[package-macos] Signing ${DMG_PATH} with '${SIGN_IDENTITY}'..."
  codesign --force --timestamp --sign "${SIGN_IDENTITY}" "${DMG_PATH}"
  perl -e 'alarm shift; exec @ARGV' 30 codesign --verify --strict --verbose=2 "${DMG_PATH}"
fi

if [[ "${DO_NOTARIZE}" == "1" ]]; then
  echo "[package-macos] Submitting ${DMG_PATH} to Apple notarytool..."
  xcrun notarytool submit "${DMG_PATH}" "${NOTARY_ARGS[@]}" --wait

  echo "[package-macos] Stapling and validating ${DMG_PATH}..."
  xcrun stapler staple "${DMG_PATH}"
  xcrun stapler validate "${DMG_PATH}"

  echo "[package-macos] Assessing ${APP_DIR} with Gatekeeper..."
  spctl --assess --type execute --verbose=4 "${APP_DIR}"
fi

echo "[package-macos] Creating ${TAR_PATH}..."
rm -f "${TAR_PATH}"
COPYFILE_DISABLE=1 tar -czf "${TAR_PATH}" -C "${OUT_DIR}" "${APP_NAME}.app"

echo "[package-macos] Writing ${SUMS_PATH}..."
(
  cd "${OUT_DIR}"
  shasum -a 256 "${DMG_NAME}" "${TAR_NAME}" > "$(basename "${SUMS_PATH}")"
)

echo "[package-macos] Done:"
du -sh "${APP_DIR}"
ls -lh "${DMG_PATH}" "${TAR_PATH}" "${SUMS_PATH}"
cat "${SUMS_PATH}"
