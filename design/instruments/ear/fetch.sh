#!/bin/sh
# Puts the model files the page needs into website/ear/, checked against the app's own catalog. They are not in git.
set -eu
cd "$(dirname "$0")/../../.."
catalog=packages/core_models/src/catalog.blood
base=$(sed -n 's/^pub const HF_MODELS_BASE_URL: str = "\(.*\)"$/\1/p' "$catalog")
mkdir -p website/ear
for file in silero_vad.onnx.gz en-ru-uk.tzf.gz; do
  want=$(grep -A 12 "\"$file\"" "$catalog" | sed -n 's/^ *"\([0-9a-f]\{64\}\)",$/\1/p' | head -n 1)
  [ ${#want} -eq 64 ] || { echo "$file: no digest in $catalog" >&2; exit 1; }
  sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1; }
  out=website/ear/$file
  if [ -f "$out" ] && [ "$(sum "$out")" = "$want" ]; then echo "$file: already here"; continue; fi
  curl -fL --retry 3 --silent --show-error -o "$out.part" "$base$file"
  got=$(sum "$out.part")
  [ "$got" = "$want" ] || { rm -f "$out.part"; echo "$file: wrong digest $got" >&2; exit 1; }
  mv "$out.part" "$out"
  echo "$file: fetched and checked"
done
