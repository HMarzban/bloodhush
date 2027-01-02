#!/usr/bin/env bash
set -euo pipefail

# check-requirement.sh NEW.app [OLD.app] : do people who replace OLD with NEW keep their permissions?
# It asks what macOS asks: does the new app meet the requirement that the old one left behind?

requirement() { codesign -d -r- "$1" 2> /dev/null | sed -nE 's/^(# )?designated => //p'; }

NEW="$1" OLD="${2:-}"
HAS="$(requirement "${NEW}")"
echo "New: ${HAS}"
# With the identifier alone, every program that calls itself app.bloodhush.desktop would get the microphone, the keys
# and the pasting that people allowed Bloodhush.
case "${HAS}" in
  *certificate*|*cdhash*) ;;
  *) echo "The requirement names neither a certificate nor this one build: any program could meet it." >&2; exit 1;;
esac
[[ -n "${OLD}" ]] || exit 0

WANTS="$(requirement "${OLD}")"
echo "Old: ${WANTS:?the old app has no requirement}"
if codesign --verify -R="${WANTS}" "${NEW}"; then
  echo "People keep their permissions."
elif [[ "${WANTS}" == *cdhash* ]]; then
  echo "The old app was signed ad hoc: people allow the new one again$([[ "${HAS}" == *cdhash* ]] || echo ', for the last time')."
else
  echo "People would lose their permissions: the new app is not signed with the certificate of the old one." >&2
  exit 1
fi
