#!/usr/bin/env bash
# Builds assets/tinyasr-live (arm64 macOS) from https://github.com/dkaraush/tinyasr plus native/tinyasr-live.c.
# It is ~5x faster than the WebAssembly build (NEON/i8mm, several threads). Requires: Rust, Xcode command line tools.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git clone --depth 1 https://github.com/dkaraush/tinyasr "$TMP/tinyasr"
(cd "$TMP/tinyasr" && cargo build --release --features c-api)
# Some Command Line Tools installs ship a newest SDK that the linker cannot read; fall back to an older one.
link() { clang -O2 -I "$TMP/tinyasr/include" "$ROOT/native/tinyasr-live.c" "$TMP/tinyasr/target/release/libtinyasr.a" -o "$ROOT/assets/tinyasr-live"; }
link 2>/dev/null || {
  for sdk in /Library/Developer/CommandLineTools/SDKs/MacOSX2[0-9].[0-9].sdk; do
    SDKROOT="$sdk" link 2>/dev/null && break
  done
}
chmod +x "$ROOT/assets/tinyasr-live"
echo "Built $ROOT/assets/tinyasr-live"
