# Dzyn Dictation (Raycast)

A Raycast launcher for [Dzyn](https://github.com/polodarb/Dzyn): local, streaming dictation for macOS. Your words appear
under the notch as you speak, finished sentences are typed into the field you are in, and nothing leaves your Mac.
Dzyn runs [tinyasr](https://github.com/dkaraush/tinyasr) on-device (English, Ukrainian, Russian).

This extension contains no speech code. It starts Dzyn and presses its dictation key for you.

## Commands

- **Dictate**: presses Dzyn's dictation key. The first run starts dictation, the next run finishes it. If Dzyn is not
  running it is launched first (it takes the focus on launch, so run the command once more to dictate).
- **Open Dzyn**: opens or focuses the app.

## Setup

1. Install Dzyn from its [latest release](https://github.com/polodarb/Dzyn/releases/latest) (Apple Silicon, macOS 15+),
   and grant it the Microphone and Accessibility permissions.
2. Leave Dzyn's dictation key set to **Microphone** (the default). The command sends that key's code (F18, which Dzyn
   remaps the mic key to). The Fn, Right Option and Right Command keys are modifiers and cannot be sent this way.
3. Raycast needs the **Accessibility** permission (System Settings › Privacy & Security) to send the key.
4. `npm install && npm run dev` to load the extension, then bind a hotkey to **Dictate**.

## License

MIT. Dzyn and tinyasr are GPL-3.0-or-later and are not part of this repository.
