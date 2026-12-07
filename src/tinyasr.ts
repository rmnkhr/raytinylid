import { environment } from "@raycast/api";
import { readFileSync } from "fs";
import { join } from "path";

type Exports = {
  memory: WebAssembly.Memory;
  tinyasr_alloc(n: number): number;
  tinyasr_dealloc(p: number, n: number): void;
  tinyasr_load(asr: number, asrLen: number, vad: number, vadLen: number, err: number, errLen: number): number;
  tinyasr_free(m: number): void;
  tinyasr_lang_count(m: number): number;
  tinyasr_lang(m: number, i: number): number;
  tinyasr_file_new(m: number, pcm: number, n: number, langs: number, beam: number): number;
  tinyasr_file_next(f: number): number;
  tinyasr_file_free(f: number): void;
  tinyasr_clock(): number;
  tinyasr_session_new(m: number, langs: number, startLang: number, clock: number, beam: number, lowCpu: number): number;
  tinyasr_session_push(s: number, pcm: number, n: number): number;
  tinyasr_session_finish(s: number): number;
  tinyasr_session_free(s: number): void;
  tinyasr_session_lang(s: number): number;
};

/** One event of a live session (tinyasr.h): words that became final, or the not-yet-final tail. */
export type LiveEvent =
  | { type: "commit"; words: Word[] }
  | { type: "partial"; open: (Word | string)[]; tail: (Word | string)[] }
  | { type: "language"; lang: string }
  | { type: "eou"; at: number; p: number };

export class LiveSession {
  private lastLang = "";
  constructor(
    private x: Exports,
    private handle: number,
  ) {}

  private events(p: number): LiveEvent[] {
    const events = p ? (JSON.parse(cstr(this.x, p)) as LiveEvent[]) : [];
    // Also report the recognizer's current language (as the native helper does).
    const lp = this.x.tinyasr_session_lang(this.handle);
    const lang = lp ? cstr(this.x, lp) : "";
    if (lang && lang !== this.lastLang) {
      this.lastLang = lang;
      events.push({ type: "language", lang });
    }
    return events;
  }

  /** Feeds 16 kHz mono audio; returns the events it produced. */
  push(pcm: Float32Array): LiveEvent[] {
    const x = this.x;
    const p = x.tinyasr_alloc(pcm.length * 4);
    new Float32Array(x.memory.buffer, p, pcm.length).set(pcm);
    try {
      return this.events(x.tinyasr_session_push(this.handle, p, pcm.length));
    } finally {
      x.tinyasr_dealloc(p, pcm.length * 4);
    }
  }

  finish(): LiveEvent[] {
    return this.events(this.x.tinyasr_session_finish(this.handle));
  }

  free(): void {
    this.x.tinyasr_session_free(this.handle);
  }
}

export type Word = { text: string; start: number; end: number };

/** tinyasr (https://github.com/dkaraush/tinyasr, GPL-3.0-or-later) compiled to WebAssembly. */
export class Tinyasr {
  private constructor(
    private x: Exports,
    private handle: number,
    readonly languages: string[],
  ) {}

  /** `model` is an uncompressed .tzf file, `vad` is silero_vad.onnx. */
  static async load(model: Buffer): Promise<Tinyasr> {
    const wasm = readFileSync(join(environment.assetsPath, "tinyasr.wasm"));
    const { instance } = await WebAssembly.instantiate(wasm, { env: { now: () => Date.now() / 1000 } });
    const x = instance.exports as unknown as Exports;
    const vad = readFileSync(join(environment.assetsPath, "silero_vad.onnx"));

    const put = (b: Uint8Array) => {
      const p = x.tinyasr_alloc(b.length);
      new Uint8Array(x.memory.buffer, p, b.length).set(b);
      return p;
    };
    const mp = put(model);
    const vp = put(vad);
    const ERR = 512;
    const ep = x.tinyasr_alloc(ERR);
    const handle = x.tinyasr_load(mp, model.length, vp, vad.length, ep, ERR);
    const reason = handle ? "" : cstr(x, ep);
    x.tinyasr_dealloc(mp, model.length);
    x.tinyasr_dealloc(vp, vad.length);
    x.tinyasr_dealloc(ep, ERR);
    if (!handle) throw new Error(`tinyasr: cannot load model: ${reason}`);

    const languages: string[] = [];
    for (let i = 0, n = x.tinyasr_lang_count(handle); i < n; i++) languages.push(cstr(x, x.tinyasr_lang(handle, i)));
    return new Tinyasr(x, handle, languages);
  }

  /** Language codes of this model that match an ISO code ("zh" also matches "zh_hans"). */
  match(code: string): string[] {
    const c = code.toLowerCase();
    return this.languages.filter((l) => l.toLowerCase() === c || /^[a-z]+[_-]/.test(l.toLowerCase()) && l.toLowerCase().split(/[_-]/)[0] === c);
  }

  /** Full-context transcription of 16 kHz mono audio. `langs`: comma-separated model language codes, "" = all. */
  transcribe(pcm: Float32Array, langs: string, beam = 0): Word[] {
    const x = this.x;
    const pp = x.tinyasr_alloc(pcm.length * 4);
    new Float32Array(x.memory.buffer, pp, pcm.length).set(pcm);
    const lb = new TextEncoder().encode(langs + "\0");
    const lp = x.tinyasr_alloc(lb.length);
    new Uint8Array(x.memory.buffer, lp, lb.length).set(lb);
    const f = x.tinyasr_file_new(this.handle, pp, pcm.length, lp, beam);
    x.tinyasr_dealloc(pp, pcm.length * 4);
    x.tinyasr_dealloc(lp, lb.length);
    if (!f) throw new Error("tinyasr: could not start transcription");
    const words: Word[] = [];
    try {
      for (;;) {
        const p = x.tinyasr_file_next(f);
        if (!p) break;
        words.push(...(JSON.parse(cstr(x, p)) as Word[]));
      }
    } finally {
      x.tinyasr_file_free(f);
    }
    return words;
  }

  /** Streaming recognition. `langs`: comma-separated model language codes, "" = all (slower with several). */
  startSession(langs: string, beam = 0, lowCpu = false): LiveSession {
    const x = this.x;
    const lb = new TextEncoder().encode(langs + "\0");
    const lp = x.tinyasr_alloc(lb.length);
    new Uint8Array(x.memory.buffer, lp, lb.length).set(lb);
    const s = x.tinyasr_session_new(this.handle, lp, 0, x.tinyasr_clock(), beam, lowCpu ? 1 : 0);
    x.tinyasr_dealloc(lp, lb.length);
    if (!s) throw new Error("tinyasr: could not start session");
    return new LiveSession(x, s);
  }

  free(): void {
    this.x.tinyasr_free(this.handle);
  }
}

function cstr(x: Exports, ptr: number): string {
  const mem = new Uint8Array(x.memory.buffer);
  let end = ptr;
  while (mem[end] !== 0) end++;
  return new TextDecoder().decode(mem.subarray(ptr, end));
}
