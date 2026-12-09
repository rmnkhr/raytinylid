#!/usr/bin/env bash
# Builds assets/LiveDictation.app (our dictation window) and copies the speech models to assets/models,
# from the Dzyn fork in ./dzyn. First time: (cd dzyn && ./scripts/setup_tinyasr.sh). Requires Xcode (Swift 6) and Rust.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/dzyn"
[ -f Resources/models/en-ru-uk.tzf ] || ./scripts/setup_tinyasr.sh
swift build -c release --product LiveDictation
APP="$ROOT/assets/LiveDictation.app"
rm -rf "$APP" "$ROOT/assets/dzyn-live"
mkdir -p "$APP/Contents/MacOS" "$ROOT/assets/models"
cp .build/release/LiveDictation "$APP/Contents/MacOS/"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.raytinylid.LiveDictation</string>
<key>CFBundleName</key><string>Live Dictation</string>
<key>CFBundleExecutable</key><string>LiveDictation</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>LSUIElement</key><true/>
<key>NSMicrophoneUsageDescription</key><string>Live Dictation turns your speech into text on this Mac. Audio never leaves it.</string>
</dict></plist>
PLIST
codesign --force --sign - "$APP"
cp Resources/models/en-ru-uk.tzf Resources/models/silero_vad.onnx "$ROOT/assets/models/"
echo "Built $APP"
