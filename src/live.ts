import { getPreferenceValues } from "@raycast/api";
import { ChildProcess, spawn } from "child_process";
import { existsSync } from "fs";
import { PATH_ENV } from "./audio";
import { ensurePack, loadPack, packFor, PACKS, pathOf } from "./models";
import { Engine, NativeEngine, nativeAvailable } from "./native";
import { LiveEvent, LiveSession, Tinyasr, Word } from "./tinyasr";
import { Tinylid } from "./tinylid";

type Prefs = { modelPack?: string; allowedLanguages?: string; ffmpegPath?: string; audioDevice?: string };

const RATE = 16000;
const MIN_CONFIDENCE = 0.5;
/** Seconds of speech after which tinylid guesses the language; later checks correct an early wrong guess. */
const LID_STAGES = [0.8, 2, 4];
/** Give up waiting for speech after this long and keep all languages of the pack. */
const LID_TIMEOUT = 8;

export type LiveState = { text: string; status: string; error?: string; lang: string; detecting: boolean };

const word = (w: Word | string) => (typeof w === "string" ? w : w.text);

/** The WebAssembly fallback behind the same interface as the native helper. */
class WasmEngine implements Engine {
  private live = true;
  constructor(
    private s: LiveSession,
    private onEvents: (e: LiveEvent[]) => void,
  ) {}
  push(pcm: Float32Array) {
    if (this.live) this.onEvents(this.s.push(pcm));
  }
  async finish() {
    if (!this.live) return;
    this.onEvents(this.s.finish());
    this.dispose();
  }
  dispose() {
    if (this.live) this.s.free();
    this.live = false;
  }
}

/**
 * Records from the mic through ffmpeg and transcribes while you speak.
 * Transcription starts at once; the language is guessed after ~1 s of speech, and on a change the audio so far is replayed.
 * Uses the native helper when available (about 5x faster), else tinyasr as WebAssembly.
 */
export class LiveTranscriber {
  private ffmpeg?: ChildProcess;
  private engine?: Engine;
  private asr?: Tinyasr; // wasm fallback only
  private tinylid?: Tinylid;
  private native = nativeAvailable();
  private pack = "";
  private audio: Float32Array[] = []; // everything recorded, for replay after the language is known
  private carry = Buffer.alloc(0);
  private committed: string[] = [];
  private partial: string[] = [];
  private resetPending = false; // clear the shown text once the replacement session first answers
  private detected = ""; // language shown in the UI ("" = still detecting)
  private forced = ""; // language the user picked by hand ("" = automatic)
  private pendingLabel = "";
  private labelAt = 0; // when the label was last worked out
  private lidDone = false;
  private lidStage = 0;
  private stopped = false;
  private queue: Promise<void> = Promise.resolve();
  private seen = 0;
  private stderrTail = "";

  constructor(private onChange: (s: LiveState) => void) {}

  get text(): string {
    return [...this.committed, ...this.partial].join(this.detected === "zh" ? "" : " ").trim();
  }

  private emit(status: string, error?: string) {
    this.onChange({ text: this.text, status, error, lang: this.detected, detecting: !this.detected && !error });
  }

  private prefs() {
    const prefs = getPreferenceValues<Prefs>();
    const allowed = (prefs.allowedLanguages ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    return { allowed, defaultPack: prefs.modelPack || "en-ru-uk", prefs };
  }

  async start(): Promise<void> {
    const { defaultPack, prefs } = this.prefs();
    const bin = prefs.ffmpegPath?.trim() || "/opt/homebrew/bin/ffmpeg";
    if (!existsSync(bin)) return this.emit("", `ffmpeg not found at ${bin}. Install it with: brew install ffmpeg`);

    // Start capturing first so no speech is lost while the models load.
    this.ffmpeg = spawn(
      bin,
      ["-hide_banner", "-loglevel", "error", "-f", "avfoundation", "-i", `:${prefs.audioDevice?.trim() || "default"}`, "-ac", "1", "-ar", String(RATE), "-f", "f32le", "pipe:1"],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PATH: PATH_ENV } },
    );
    this.ffmpeg.stderr?.on("data", (d: Buffer) => (this.stderrTail = (this.stderrTail + d.toString()).slice(-300)));
    this.ffmpeg.on("exit", () => {
      if (!this.stopped && !this.seen) this.emit("", `Recording failed (microphone permission for Raycast?) ${this.stderrTail.trim()}`);
    });
    this.ffmpeg.stdout?.on("data", (d: Buffer) => this.onAudio(d));
    this.emit("Loading model…");

    this.enqueue(async () => {
      await this.loadPack(defaultPack);
      this.beginSession();
      this.tinylid = await Tinylid.load(); // ready before the first guess is due
    });
  }

  /** Makes `pack` the current model (downloads it once; the wasm fallback also loads it into memory). */
  private async loadPack(pack: string) {
    const down = () => this.emit(`Downloading model "${pack}" (one time, ~30 MB)…`);
    if (this.native) await ensurePack(pack, down);
    else {
      this.asr?.free();
      this.asr = await Tinyasr.load(await loadPack(pack, down));
    }
    this.pack = pack;
  }

  private onAudio(d: Buffer) {
    const b = Buffer.concat([this.carry, d]);
    const usable = b.length - (b.length % 4);
    this.carry = b.subarray(usable);
    const pcm = new Float32Array(usable / 4);
    for (let i = 0; i < pcm.length; i++) pcm[i] = b.readFloatLE(i * 4);
    this.seen += pcm.length;
    if (this.stopped) return;
    this.audio.push(pcm);
    this.engine?.push(pcm);
    this.enqueue(() => this.refineLanguage());
  }

  private enqueue(job: () => void | Promise<void>) {
    this.queue = this.queue.then(job).catch((e) => this.emit("", e instanceof Error ? e.message : String(e)));
  }

  /** Starts transcribing at once with the default pack, so text appears while the language is still unknown. */
  private beginSession() {
    if (this.stopped) return;
    const { allowed } = this.prefs();
    if (allowed.length === 1) this.forced = allowed[0]; // a single allowed language needs no detection
    this.detected = this.forced;
    this.lidDone = !!this.forced;
    this.openSession(this.forced ? [this.forced] : allowed);
    this.replay();
  }

  /** `codes`: ISO codes to recognize in; several (or none = every language of the pack) let tinyasr pick among them. */
  private openSession(codes: string[]) {
    this.engine?.dispose();
    this.resetPending = true;
    const handler = (events: LiveEvent[]) => this.apply(events, engine);
    let engine: Engine;
    if (this.native) {
      engine = new NativeEngine(pathOf(this.pack), codes.join(","), handler, (reason) => this.nativeFailed(reason));
    } else {
      const models = codes.flatMap((c) => this.asr!.match(c));
      engine = new WasmEngine(this.asr!.startSession(models.join(",")), handler);
    }
    this.engine = engine;
  }

  private replay() {
    for (const chunk of this.audio) this.engine?.push(chunk);
    this.emit("Listening…");
  }

  /** The native helper could not run: continue with WebAssembly. */
  private nativeFailed(reason: string) {
    if (!this.native || this.stopped) return;
    console.error("tinyasr-live failed, falling back to WebAssembly:", reason);
    this.native = false;
    this.enqueue(async () => {
      await this.loadPack(this.pack);
      this.openSession(this.forced ? [this.forced] : this.prefs().allowed);
      this.replay();
    });
  }

  private apply(events: LiveEvent[], from: Engine) {
    if (from !== this.engine || !events.length) return;
    const hasWords = events.some((e) => e.type === "commit" || (e.type === "partial" && e.open.length + e.tail.length > 0));
    if (!hasWords) return;
    if (this.resetPending) {
      this.committed = [];
      this.partial = [];
      this.resetPending = false;
    }
    for (const e of events) {
      if (e.type === "commit") {
        this.committed.push(...e.words.map(word));
        this.partial = [];
      } else if (e.type === "partial") this.partial = [...e.open, ...e.tail].map(word);
    }
    this.emit("Listening…");
  }

  /**
   * The language shown in the UI. The transcript's script narrows the candidates (Latin text cannot be Russian), and
   * tinylid, restricted to what is left, picks among them (Russian vs Ukrainian).
   */
  private updateLabel(audio: Float32Array, onset: number, heard: number) {
    const now = Date.now();
    const text = this.text;
    if (!this.tinylid || heard < LID_STAGES[0] * RATE || text.replace(/\P{L}/gu, "").length < 3 || now - this.labelAt < 1000) return;
    this.labelAt = now;
    const { allowed } = this.prefs();
    let candidates = (PACKS[this.pack] ?? []).filter((c) => !allowed.length || allowed.includes(c));
    const script = dominantScript(text);
    const bySript = candidates.filter((c) => SCRIPT[c] === script);
    if (bySript.length) candidates = bySript;
    let code = candidates[0];
    if (candidates.length > 1) {
      const window = audio.subarray(Math.max(onset, audio.length - 6 * RATE));
      code = this.tinylid.predict(window, RATE, candidates.join(","), false)[0].code;
    }
    if (!code || code === this.detected) {
      this.pendingLabel = "";
    } else if (!this.detected || this.pendingLabel === code) {
      // A change of label must be seen twice in a row (a mis-heard moment should not flip it).
      this.detected = code;
      this.pendingLabel = "";
      this.emit("Listening…");
    } else this.pendingLabel = code;
  }

  /** Languages offered in the picker. */
  languages(): string[] {
    const { allowed } = this.prefs();
    return allowed.length ? allowed : (PACKS[this.pack] ?? []);
  }

  /** Pins the language by hand ("" = automatic again); the audio so far is replayed. */
  setLanguage(code: string) {
    this.enqueue(async () => {
      if (this.stopped) return;
      const { allowed, defaultPack } = this.prefs();
      this.forced = code;
      this.detected = code;
      if (code && !PACKS[this.pack]?.includes(code)) {
        const pack = packFor(code, defaultPack);
        if (pack && pack !== this.pack) {
          this.emit(`Loading model "${pack}"…`);
          this.engine?.dispose();
          this.engine = undefined;
          await this.loadPack(pack);
        }
      }
      this.openSession(code ? [code] : allowed);
      this.replay();
    });
  }

  /**
   * tinylid only decides which model pack is needed: when it confidently hears a language the current pack lacks,
   * switch packs. Inside a pack, tinyasr picks the language itself (tinylid is less sure on accented speech).
   */
  private async refineLanguage() {
    if (this.forced || !this.engine || !this.tinylid || this.stopped) return;
    const audio = concat(this.audio);
    const onset = speechOnset(audio);
    const heard = onset < 0 ? 0 : audio.length - onset;
    this.updateLabel(audio, onset, heard);
    if (this.lidDone) return;
    if (heard < LID_STAGES[this.lidStage] * RATE) {
      if (audio.length > LID_TIMEOUT * RATE) this.lidDone = true;
      return;
    }
    const { allowed, defaultPack } = this.prefs();
    const top = this.tinylid.predict(audio.subarray(onset), RATE, allowed.join(","), heard >= 3 * RATE)[0];
    this.lidStage++;
    if (this.lidStage >= LID_STAGES.length) this.lidDone = true;
    if (top.code === "nospeech" || top.probability < 0.7 || PACKS[this.pack]?.includes(top.code)) return;
    const pack = packFor(top.code, defaultPack);
    if (!pack || pack === this.pack) return;
    this.lidDone = true;
    this.emit(`Loading model "${pack}"…`);
    this.engine.dispose();
    this.engine = undefined;
    await this.loadPack(pack);
    this.openSession(allowed);
    this.replay();
  }

  /** Stops recording, finalizes the transcript and returns it. */
  async stop(): Promise<string> {
    if (this.stopped) return this.text;
    this.stopped = true;
    const ff = this.ffmpeg;
    if (ff && ff.exitCode === null) {
      ff.kill("SIGINT");
      await new Promise((r) => {
        ff.once("exit", r);
        setTimeout(r, 2000);
      });
    }
    await this.queue;
    await this.engine?.finish();
    // Words still open after finish() count as part of the text.
    this.committed.push(...this.partial);
    this.partial = [];
    this.engine = undefined;
    this.asr?.free();
    this.asr = undefined;
    return this.text;
  }

  /** Stops everything without producing text (window closed). */
  dispose() {
    this.stopped = true;
    this.ffmpeg?.kill("SIGKILL");
    this.engine?.dispose();
  }
}

/** Writing system of each language the model packs cover. */
const SCRIPT: Record<string, string> = {
  en: "Latin", es: "Latin", it: "Latin", pt: "Latin", fr: "Latin", de: "Latin", pl: "Latin", cs: "Latin", sk: "Latin",
  tr: "Latin", az: "Latin", id: "Latin", ms: "Latin", uz: "Latin",
  ru: "Cyrillic", uk: "Cyrillic", ar: "Arabic", fa: "Arabic", ur: "Arabic", hi: "Devanagari", mr: "Devanagari", zh: "Han", km: "Khmer",
};

function dominantScript(text: string): string {
  const counts: Record<string, number> = {};
  for (const [name, re] of Object.entries({
    Latin: /\p{Script=Latin}/gu, Cyrillic: /\p{Script=Cyrillic}/gu, Arabic: /\p{Script=Arabic}/gu,
    Devanagari: /\p{Script=Devanagari}/gu, Han: /\p{Script=Han}/gu, Khmer: /\p{Script=Khmer}/gu,
  })) counts[name] = (text.match(re) ?? []).length;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

function concat(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Index of the first 20 ms window louder than background noise, or -1. */
function speechOnset(a: Float32Array): number {
  const win = RATE / 50;
  for (let i = 0; i + win <= a.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += a[j] * a[j];
    if (Math.sqrt(sum / win) > 0.01) return i;
  }
  return -1;
}
