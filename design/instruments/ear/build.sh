#!/bin/sh
# Builds website/ear/ear.wasm from the vendored engine. Needs: rustup target add wasm32-unknown-unknown
set -eu
cd "$(dirname "$0")"
site=../../../website/ear
mkdir -p "$site"
RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$HOME=~ --remap-path-prefix=$(cd ../../.. && pwd)=bloodhush" cargo build --release --lib --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/ear.wasm "$site/ear.wasm"
echo "ear.wasm: $(wc -c < "$site/ear.wasm") bytes, $(gzip -9c "$site/ear.wasm" | wc -c) gzipped"
