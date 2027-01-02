#!/usr/bin/env bash
# Installs the Blood compiler of BLOOD_VERSION for a build on GitHub, in ~/.blood (or BLOOD_ROOT).
# The archive must have the checksum in scripts/blood.sha256, which is part of this repository:
# whoever changes the download cannot change what we build with.
# A new version: put its four lines from the SHA256SUMS.txt of the release into that file.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERSION="${BLOOD_VERSION:?set BLOOD_VERSION, for example 0.0.28}"
ROOT="${BLOOD_ROOT:-$HOME/.blood}"

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) HOST=macos-arm64 ;;
  Linux-x86_64) HOST=linux-x86_64 ;;
  Linux-aarch64 | Linux-arm64) HOST=linux-arm64 ;;
  *) echo "install-blood: no Blood for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

NAME="blood-${VERSION}-${HOST}.tar.gz"
WANT="$(awk -v n="${NAME}" '$2 == n { print $1 }' "${HERE}/blood.sha256")"
[[ ${#WANT} -eq 64 ]] || { echo "install-blood: no checksum for ${NAME} in scripts/blood.sha256" >&2; exit 1; }

TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT
curl -fsSL --proto '=https' --retry 3 --connect-timeout 30 --max-time 600 -o "${TMP}/${NAME}" \
  "https://github.com/anomalyco/blood/releases/download/v${VERSION}/${NAME}"
if command -v sha256sum >/dev/null; then GOT="$(sha256sum "${TMP}/${NAME}")"; else GOT="$(shasum -a 256 "${TMP}/${NAME}")"; fi
GOT="${GOT%% *}"
[[ "${GOT}" == "${WANT}" ]] || { echo "install-blood: ${NAME} has the checksum ${GOT}, expected ${WANT}" >&2; exit 1; }

DIR="${ROOT}/toolchains/v${VERSION}"
[[ ! -e "${DIR}" ]] || { echo "install-blood: ${DIR} is already there" >&2; exit 1; }
mkdir -p "${DIR}" "${ROOT}/bin"
tar -xzf "${TMP}/${NAME}" -C "${DIR}"
ln -sfn "toolchains/v${VERSION}" "${ROOT}/default"
ln -sf ../default/blood "${ROOT}/bin/blood"
ln -sf ../default/blood-dev "${ROOT}/bin/blood-dev"
if [[ -n "${GITHUB_PATH:-}" ]]; then echo "${ROOT}/bin" >> "${GITHUB_PATH}"; fi
"${ROOT}/bin/blood" --version
