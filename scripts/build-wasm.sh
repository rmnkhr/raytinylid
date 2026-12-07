#!/usr/bin/env bash
# Rebuilds assets/tinylid.wasm and assets/tinylid.bin from https://github.com/dkaraush/tinylid
# Requires: rustup target add wasm32-unknown-unknown
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone --depth 1 https://github.com/dkaraush/tinylid "$TMP/tinylid"
cd "$TMP/tinylid"
RUSTFLAGS="-C target-feature=+simd128" cargo rustc --release --features wasm --lib \
  --crate-type cdylib --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/tinylid.wasm "$ROOT/assets/tinylid.wasm"
gunzip -c tinylid.bin.gz > "$ROOT/assets/tinylid.bin"
echo "Updated assets in $ROOT/assets"
