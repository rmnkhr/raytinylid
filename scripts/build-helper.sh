#!/usr/bin/env bash
# Builds assets/dzyn-live (and copies the speech models to assets/models) from the Dzyn fork in ./dzyn.
# First time: (cd dzyn && ./scripts/setup_tinyasr.sh). Requires Xcode (Swift 6) and Rust.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/dzyn"
[ -f Resources/models/en-ru-uk.tzf ] || ./scripts/setup_tinyasr.sh
swift build -c release --product dzyn-live
mkdir -p "$ROOT/assets/models"
cp .build/release/dzyn-live "$ROOT/assets/dzyn-live"
cp Resources/models/en-ru-uk.tzf Resources/models/silero_vad.onnx "$ROOT/assets/models/"
chmod +x "$ROOT/assets/dzyn-live"
echo "Built $ROOT/assets/dzyn-live"
