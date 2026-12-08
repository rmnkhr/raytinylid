# Live Dictation (Raycast)

Offline live dictation for Raycast. Your words appear in the Raycast window as you speak; press **Return** and the whole
text is inserted into the app you were in and the view closes (**Esc** discards it).

It runs Dzyn's engine: a small command-line tool, `dzyn-live`, built from a fork of
[Dzyn](https://github.com/polodarb/Dzyn) (microphone capture, word assembly and punctuation) on top of
[tinyasr](https://github.com/dkaraush/tinyasr). Nothing leaves your Mac. English, Ukrainian and Russian.

## Use

- **Live Dictation** command: speak, watch the text appear (final words plain, words that may still change in italics),
  then **Return** to insert, **Cmd+C** to copy and close, **Cmd+R** to start over. Bind a hotkey to the command.
- Preference **Language**: automatic, or restrict to Ukrainian/Russian/English pairs.

## Build

Apple Silicon, macOS 15+, Xcode (Swift 6) and [Rust](https://rustup.rs):

```bash
git clone https://github.com/polodarb/Dzyn dzyn      # or your fork
(cd dzyn && ./scripts/setup_tinyasr.sh)               # fetches and builds tinyasr, unpacks the models
npm install
npm run build:helper                                  # builds assets/dzyn-live and copies the models
npm run dev
```

Raycast needs the Microphone permission (it already has it if you use Raycast's own dictation).
`dzyn/Sources/dzyn-live/main.swift` documents the helper's JSON-lines protocol.

## License

GPL-3.0-or-later, because it includes code from Dzyn and tinyasr.
