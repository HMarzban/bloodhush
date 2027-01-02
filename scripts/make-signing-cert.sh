#!/usr/bin/env bash
set -euo pipefail

# make-signing-cert.sh FOLDER : makes the certificate that signs the Mac releases, once, for all later versions.
#
# macOS remembers a permission for "this identifier, signed with this certificate". Releases that keep the certificate
# keep the permissions of the people who update. It is not a certificate from Apple: the warning at the first open stays.
#
# It writes two files into FOLDER, a new folder outside the repository, and touches no keychain:
#   bloodhush-signing.p12   the private key and the certificate, locked with the password
#   password.txt            the password
#
# Afterwards:
#   1. Keep both files in two places that do not burn together, for example a password manager and a disk in a drawer.
#   2. Give them to the release workflow (gh asks nobody, it only needs you signed in):
#        base64 -i FOLDER/bloodhush-signing.p12 | gh secret set APPLE_CERTIFICATE_P12_BASE64
#        gh secret set APPLE_CERTIFICATE_PASSWORD < FOLDER/password.txt
#   3. Start release.yml by hand without a tag and read the step "People keep their permissions".
#   4. Delete FOLDER from this computer.
#
# Lost key: nobody is in danger, but the next release needs a new certificate and everybody allows the app once more.
# Leaked key: whoever has it can build a program that macOS takes for Bloodhush, with the microphone, the keys and the
#   pasting people allowed. There is no way to call the certificate back, and an update alone does not help: macOS keeps the
#   permission for the old certificate. Delete both secrets, make a new certificate, release with it, and tell people to
#   update, quit Bloodhush, type this in Terminal, and allow Bloodhush again:
#     tccutil reset All app.bloodhush.desktop
#   Tried on macOS 15.7.7 and 27.3: after it a program signed with the old key has nothing. Settings is not enough, its
#   Microphone list cannot remove an app. No such program may run meanwhile: if it asks first, it gets the next permission.
# Expiry: 30 years. macOS goes on accepting what was signed, but codesign signs nothing new after that day.
# A certificate that changes on purpose: write the version into CERTIFICATE_CHANGES_IN in release.yml.

DIR="${1:?usage: make-signing-cert.sh FOLDER (a new one, outside the repository)}"
[[ ! -e "${DIR}" ]] || { echo "${DIR} is there already. A second certificate would not replace the first: nothing done." >&2; exit 1; }
if git -C "$(dirname "${DIR}")" rev-parse --git-dir > /dev/null 2>&1; then
  echo "${DIR} would be inside a git repository: choose another place." >&2
  exit 1
fi
umask 077
mkdir "${DIR}"

# The openssl of macOS: a .p12 of OpenSSL 3 cannot be read by the keychain
SSL=/usr/bin/openssl
WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
cat > "${WORK}/cert.cnf" <<'CNF'
[req]
distinguished_name = name
x509_extensions = ext
prompt = no
[name]
CN = Bloodhush releases (self-signed)
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF
"${SSL}" rand -hex 32 > "${DIR}/password.txt"
"${SSL}" req -x509 -newkey rsa:4096 -nodes -sha256 -days 10957 -config "${WORK}/cert.cnf" \
  -keyout "${WORK}/key.pem" -out "${WORK}/cert.pem" 2> /dev/null
"${SSL}" pkcs12 -export -name "Bloodhush releases" -inkey "${WORK}/key.pem" -in "${WORK}/cert.pem" \
  -out "${DIR}/bloodhush-signing.p12" -passout "file:${DIR}/password.txt"

echo "Written: ${DIR}/bloodhush-signing.p12 and ${DIR}/password.txt. What to do with them stands at the top of $0."
"${SSL}" x509 -in "${WORK}/cert.pem" -noout -enddate -fingerprint -sha1
