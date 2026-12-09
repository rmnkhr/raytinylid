# Live Dictation (Raycast)

Offline live dictation for Raycast. The **Live Dictation** command opens our own small window (no Dzyn app needed):
your words appear as you speak, with the detected language. Press **Return** and the text is inserted into the app you
were in; **Esc** discards it.

The window is `LiveDictation.app`, built from a fork of [Dzyn](https://github.com/polodarb/Dzyn) (microphone capture,
word assembly, punctuation) on top of [tinyasr](https://github.com/dkaraush/tinyasr). Nothing leaves your Mac.
English, Ukrainian and Russian. Preference **Language**: automatic, or restrict to a pair. Bind a hotkey to the command.

## Build

Apple Silicon, macOS 15+, Xcode (Swift 6) and [Rust](https://rustup.rs):

```bash
git clone https://github.com/polodarb/Dzyn dzyn
(cd dzyn && git checkout 1148380 && git apply ../patches/dzyn-live.patch)   # Return-to-insert + the LiveDictation app
(cd dzyn && ./scripts/setup_tinyasr.sh)               # fetches and builds tinyasr, unpacks the models
npm install
npm run build:helper                                  # builds assets/LiveDictation.app and copies the models
npm run dev
```

Allow the Microphone for Raycast (it has it if you use Raycast's own dictation). Source: `dzyn/Sources/LiveDictation/main.swift`.

## License

GPL-3.0-or-later, because it includes code from Dzyn and tinyasr.
