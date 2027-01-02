#!/usr/bin/env bash
# One number for everything that the native library is made of: the content of its sources and of the scripts that build it,
# the toolchain, the flags, the system. CI keeps the finished library under it (.github/actions/native-library).
#   scripts/native-key.sh          prints the number
#   scripts/native-key.sh --check  the staged library says that it was built from this, and cargo read no file besides these
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"

# GitHub's name for its image stands for Xcode and MSVC
if [[ -n "${GITHUB_ACTIONS:-}" && -z "${ImageVersion:-}" ]] && ! command -v dpkg-query > /dev/null; then
  echo "native-key: nobody says which C compiler this is" >&2; exit 1
fi
files="$(git ls-files -co --exclude-standard -- native/host packaging/icons scripts/native-key.sh 'scripts/stage-native.*' .cargo 'Cargo.*' 'rust-toolchain*')"
number="$(set -e; { # $( ) forgets -e: without it a file or a compiler that cannot be read only makes another number
  echo "$files"
  git hash-object --stdin-paths <<< "$files"
  rustc -vV
  env | { grep -E '^(CARGO|RUST|MACOSX_|SDKROOT|DEVELOPER_DIR|PKG_CONFIG|ImageVersion|(CC|CXX|AR|CFLAGS|CPPFLAGS|CL)[_=])' || true; } | sort
  if command -v dpkg-query > /dev/null; then dpkg-query -W; fi # the C compiler and the headers of GTK
} | git hash-object --stdin)"
key="bloodhush-native-$number"
[[ "${1:-}" == --check ]] || { echo "$key"; exit 0; }

lib="$(ls packages/host_ffi/native/lib/*lede_host.*)"
grep -aqF "$key" "$lib" || {
  echo "native-key: $lib was not built from what is here. It says: $(grep -aoE 'bloodhush-native-[0-9a-f]{40}' "$lib" | sort -u | tr '\n' ' ')" >&2
  echo "native-key: here is $key" >&2
  exit 1
}
# Only after a build: cargo wrote down which files it read
list="$(ls native/host/target/release/*lede_host.d 2> /dev/null || true)"
if [[ -n "$list" ]]; then
  root="$(sed -e 'y|\\|/|' -e 's|native/host/target/release/.*||' -e q "$list")" # as cargo writes it, also through a link
  sed -E 's/^.*\.(a|lib): //' "$list" | tr ' \134' '\n/' | sed -E -e "s|^$root||" -e ':a' -e 's|[^/]+/\.\./||' -e 'ta' | sort -u | while read -r f; do
    grep -qE "^$f(/|\$)" <<< "$files" || { echo "native-key: the library is also made of $f, and the number does not know it" >&2; exit 1; }
  done
fi
echo "native-key: $lib is $key"
