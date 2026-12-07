# Offline Dictation (Raycast)

Fully offline voice dictation for Raycast, built on two small open-source models by dkaraush:

1. **[tinylid](https://github.com/dkaraush/tinylid)** detects the spoken language (58 languages, 4 MB).
2. **[tinyasr](https://github.com/dkaraush/tinyasr)** transcribes it with the matching model pack (~30 MB each).

Both run in-process as WebAssembly (SIMD128), so there is no server, no API and no native build step.

## Commands

- **Live Dictation**: opens a window and shows the text while you speak. The language is picked after ~2 s of speech. **Enter** stops and pastes into the active app, **Cmd+C** copies instead, **Cmd+R** restarts.
- **Dictate**: first run starts recording, second run stops, transcribes and pastes the text into the frontmost app (bind a hotkey to it).
- **Detect Spoken Language**: same toggle, but only shows the detected language.

## Setup

```bash
brew install ffmpeg      # microphone capture
npm install
npm run dev              # loads the extension into Raycast
```

Grant Raycast microphone access when macOS asks. Model packs download once on first use into the extension's support folder.
Preferences: default model pack, allowed languages (e.g. `en,uk,ru`), ffmpeg path, microphone.

## Speed

Live Dictation uses a small native helper (`assets/tinyasr-live`, Apple Silicon, multi-threaded, about 5x faster than WebAssembly). Other machines, or a helper that fails to start, fall back to the WebAssembly build automatically. Rebuild the helper with `scripts/build-native.sh`.

## Rebuilding the WebAssembly assets

`assets/tinylid.wasm`, `assets/tinyasr.wasm`, `tinylid.bin` and `silero_vad.onnx` are prebuilt from the upstream repos
(`rustup target add wasm32-unknown-unknown`, then `RUSTFLAGS="-C target-feature=+simd128" cargo build --release --target wasm32-unknown-unknown`;
see `scripts/build-wasm.sh` for tinylid and `web/build.sh` upstream for tinyasr).

## License

tinyasr and its models are GPL-3.0-or-later, so this extension is too. tinylid has no license file upstream yet; confirm with the author before redistributing it.
