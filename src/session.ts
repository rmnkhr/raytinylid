import { Clipboard, getPreferenceValues, showHUD, showToast, Toast } from "@raycast/api";
import { LanguageGuess, Tinylid } from "./tinylid";
import { readWav, recorderPid, startRecording, stopRecording, wavFile } from "./audio";
import { Tinyasr } from "./tinyasr";
import { loadPack, packFor } from "./models";

type Prefs = { modelPack?: string; allowedLanguages?: string };

/** Below this tinylid probability the language is left to whisper's own detection. */
const MIN_CONFIDENCE = 0.5;

async function detect(): Promise<LanguageGuess[]> {
  const { allowedLanguages } = getPreferenceValues<Prefs>();
  const tinylid = await Tinylid.load();
  const { samples, sampleRate } = readWav(wavFile);
  if (samples.length < sampleRate / 4) throw new Error("Recording too short");
  return tinylid.predict(samples, sampleRate, allowedLanguages ?? "");
}

/** Toggle: first run starts recording, second run stops it and calls `finish`. */
export async function toggle(finish: () => Promise<void>): Promise<void> {
  const pid = recorderPid();
  try {
    if (!pid) {
      await startRecording();
      await showHUD("🎙 Recording… run the command again to stop");
      return;
    }
    await showToast({ style: Toast.Style.Animated, title: "Processing…" });
    await stopRecording(pid);
    await finish();
  } catch (e) {
    await showToast({ style: Toast.Style.Failure, title: "Dictation failed", message: e instanceof Error ? e.message : String(e) });
  }
}

export async function dictate(): Promise<void> {
  const { modelPack } = getPreferenceValues<Prefs>();
  const defaultPack = modelPack || "en-ru-uk";
  const top = (await detect())[0];
  if (top.code === "nospeech") {
    await showHUD("No speech detected");
    return;
  }
  // Unsure or unsupported language: use the default pack and let it pick among its own languages.
  const confident = top.probability >= MIN_CONFIDENCE;
  const pack = (confident && packFor(top.code, defaultPack)) || defaultPack;

  const model = await loadPack(pack, () =>
    showToast({ style: Toast.Style.Animated, title: `Downloading model "${pack}" (one time, ~30 MB)…` }),
  );
  await showToast({ style: Toast.Style.Animated, title: "Transcribing…", message: `${top.code} · ${pack}` });
  const asr = await Tinyasr.load(model);
  const codes = confident ? asr.match(top.code) : [];
  const { samples } = readWav(wavFile);
  const words = asr.transcribe(samples, codes.join(","));
  asr.free();

  const text = words.map((w) => w.text).join(top.code === "zh" ? "" : " ").trim();
  if (!text) {
    await showHUD("Nothing transcribed");
    return;
  }
  await Clipboard.paste(text);
  await showHUD(`Pasted (${codes[0] ?? pack})`);
}

export async function showLanguage(): Promise<void> {
  const guesses = await detect();
  const top = guesses.slice(0, 3).map((g) => `${g.code} ${(g.probability * 100).toFixed(0)}%`);
  await showHUD(`Language: ${top.join(" · ")}`);
}
