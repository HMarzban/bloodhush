#!/usr/bin/env bash
set -euo pipefail

# check-requirement.sh NEW.app [OLD.app [VERSION]] : do people who replace OLD with NEW keep their permissions?
# It asks what macOS asks: does the new app meet the requirement that the old one left behind?
# VERSION is the one in which the certificate changes on purpose: that one must come with another certificate.

requirement() { codesign -d -r- "$1" 2> /dev/null | sed -nE 's/^(# )?designated => //p' || true; }

NEW="$1" OLD="${2:-}" CHANGES_IN="${3:-}"
codesign --verify --strict "${NEW}"
HAS="$(requirement "${NEW}")"
echo "New: ${HAS}"
# Only these three: this one build, our certificate, a Developer ID. With less, for example the identifier alone or the
# name of a certificate, other programs could get the microphone, the keys and the pasting that people allowed Bloodhush.
US='identifier "app\.bloodhush\.desktop" and '
BUILD='^cdhash H"[0-9a-f]{40}"$'
OWN="^${US}"'certificate leaf = H"[0-9a-f]{40}"$'
APPLE="^${US}"'anchor apple generic and certificate 1\[field\.1\.2\.840\.113635\.100\.6\.2\.6\] /\* exists \*/ and certificate leaf\[field\.1\.2\.840\.113635\.100\.6\.1\.13\] /\* exists \*/ and certificate leaf\[subject\.OU\] = "?[0-9A-Z]{10}"?$'
if [[ ! "${HAS}" =~ ${BUILD} && ! "${HAS}" =~ ${OWN} && ! "${HAS}" =~ ${APPLE} ]]; then
  echo "This requirement is none of the three we know: another program could meet it." >&2
  exit 1
fi
[[ -n "${OLD}" ]] || exit 0

WANTS="$(requirement "${OLD}")"
echo "Old: ${WANTS:?the old app has no requirement}"
codesign --verify -R="${WANTS}" "${NEW}" && MEETS=yes || MEETS=no
if [[ "${WANTS}" =~ ${BUILD} ]]; then
  echo "The old app was signed ad hoc: people allow the new one again$([[ "${HAS}" =~ ${BUILD} ]] || echo ', for the last time')."
elif [[ "${HAS}" =~ ${BUILD} ]]; then
  echo "People would lose their permissions: the old app has a certificate, the new one is signed ad hoc." >&2
  exit 1
elif [[ "$(defaults read "$(cd "${NEW}" && pwd)/Contents/Info" CFBundleShortVersionString)" == "${CHANGES_IN}" ]]; then
  [[ "${MEETS}" == no ]] || { echo "The certificate should change in ${CHANGES_IN}, and is still the old one." >&2; exit 1; }
  echo "The certificate changes, as planned: people allow the new app again."
elif [[ "${MEETS}" == yes ]]; then
  echo "People keep their permissions."
else
  echo "People would lose their permissions: the new app is not signed with the certificate of the old one." >&2
  exit 1
fi
