#!/usr/bin/env bash
set -euo pipefail

# Build ONE unified Rust staticlib (native/host -> liblede_host.a) and COPY (never symlink!)
# the archive and frozen C99 header into packages/host_ffi/native/{lib,include} so Blood's
# strict package-confinement linker rules are satisfied.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HOST_DIR="${ROOT_DIR}/native/host"
DEST_LIB_DIR="${ROOT_DIR}/packages/host_ffi/native/lib"
DEST_INC_DIR="${ROOT_DIR}/packages/host_ffi/native/include"

echo "[stage-native] Building native/host (release staticlib)..."
if [[ "$(uname -s)" == "Darwin" ]]; then
  export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-15.0}"
  echo "[stage-native] macOS deployment target: ${MACOSX_DEPLOYMENT_TARGET}"
fi
# Keep the builder's home folder out of the panic messages inside the binary. The encoded form lets paths hold spaces.
SEP=$'\x1f'
FLAGS="${RUSTFLAGS:-}"
export CARGO_ENCODED_RUSTFLAGS="${FLAGS:+${FLAGS// /${SEP}}${SEP}}--remap-path-prefix=${CARGO_HOME:-${HOME}/.cargo}=/cargo${SEP}--remap-path-prefix=${ROOT_DIR}=/bloodhush"
GIT_LFS_SKIP_SMUDGE=1 cargo build --manifest-path "${HOST_DIR}/Cargo.toml" --release

ARCHIVE_SRC="${HOST_DIR}/target/release/liblede_host.a"
HEADER_SRC="${HOST_DIR}/include/lede_host.h"

if [[ ! -f "${ARCHIVE_SRC}" ]]; then
  echo "[stage-native] ERROR: expected staticlib at ${ARCHIVE_SRC}" >&2
  exit 1
fi

mkdir -p "${DEST_LIB_DIR}" "${DEST_INC_DIR}"
rm -f "${DEST_LIB_DIR}/liblede_host.a" "${DEST_INC_DIR}/lede_host.h"
cp "${ARCHIVE_SRC}" "${DEST_LIB_DIR}/liblede_host.a"
cp "${HEADER_SRC}" "${DEST_INC_DIR}/lede_host.h"

echo "[stage-native] Staged liblede_host.a ($(du -h "${DEST_LIB_DIR}/liblede_host.a" | awk '{print $1}')) -> ${DEST_LIB_DIR}/liblede_host.a"
echo "[stage-native] Staged lede_host.h -> ${DEST_INC_DIR}/lede_host.h"

if [[ -f "${ROOT_DIR}/scripts/verify-abi.py" ]]; then
  python3 "${ROOT_DIR}/scripts/verify-abi.py" --archive "${DEST_LIB_DIR}/liblede_host.a"
fi
