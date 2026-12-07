import { environment } from "@raycast/api";
import { readFileSync } from "fs";
import { join } from "path";

type Exports = {
  memory: WebAssembly.Memory;
  tinylid_alloc(len: number): number;
  tinylid_dealloc(ptr: number, len: number): void;
  tinylid_load(ptr: number, len: number): number;
  tinylid_num_languages(h: number): number;
  tinylid_language(h: number, i: number): number;
  tinylid_predict(h: number, audio: number, n: number, rate: number, exact: number, out: number): number;
  tinylid_restrict(h: number, probs: number, langs: number, out: number): number;
};

export type LanguageGuess = { code: string; probability: number };

export class Tinylid {
  private constructor(
    private x: Exports,
    private handle: number,
    readonly languages: string[],
  ) {}

  static async load(): Promise<Tinylid> {
    const wasm = readFileSync(join(environment.assetsPath, "tinylid.wasm"));
    const { instance } = await WebAssembly.instantiate(wasm, {});
    const x = instance.exports as unknown as Exports;

    const model = readFileSync(join(environment.assetsPath, "tinylid.bin"));
    const ptr = x.tinylid_alloc(model.length);
    new Uint8Array(x.memory.buffer, ptr, model.length).set(model);
    const handle = x.tinylid_load(ptr, model.length);
    x.tinylid_dealloc(ptr, model.length);
    if (!handle) throw new Error("tinylid: invalid model file");

    const n = x.tinylid_num_languages(handle);
    const languages: string[] = [];
    for (let i = 0; i < n; i++) languages.push(readCString(x, x.tinylid_language(handle, i)));
    return new Tinylid(x, handle, languages);
  }

  /** Ranked language guesses for mono float audio in [-1, 1]. `allowed` is e.g. "en,uk". */
  predict(audio: Float32Array, sampleRate: number, allowed = "", exact = true): LanguageGuess[] {
    const x = this.x;
    const nl = this.languages.length;
    const audioPtr = x.tinylid_alloc(audio.length * 4);
    const probsPtr = x.tinylid_alloc(nl * 4);
    const allowedBytes = new TextEncoder().encode(allowed.trim() + "\0");
    const langsPtr = x.tinylid_alloc(allowedBytes.length);
    try {
      // Take views only after all allocations: the wasm memory may have grown.
      new Float32Array(x.memory.buffer, audioPtr, audio.length).set(audio);
      new Uint8Array(x.memory.buffer, langsPtr, allowedBytes.length).set(allowedBytes);
      // exact=1 pads to 30 s like training: most accurate, fixed cost. exact=0 is faster for short clips.
      if (x.tinylid_predict(this.handle, audioPtr, audio.length, sampleRate, exact ? 1 : 0, probsPtr) !== 0) {
        throw new Error("tinylid: predict failed");
      }
      if (allowed.trim()) x.tinylid_restrict(this.handle, probsPtr, langsPtr, probsPtr);
      const probs = Array.from(new Float32Array(x.memory.buffer, probsPtr, nl));
      return probs.map((probability, i) => ({ code: this.languages[i], probability })).sort((a, b) => b.probability - a.probability);
    } finally {
      x.tinylid_dealloc(audioPtr, audio.length * 4);
      x.tinylid_dealloc(probsPtr, nl * 4);
      x.tinylid_dealloc(langsPtr, allowedBytes.length);
    }
  }
}

function readCString(x: Exports, ptr: number): string {
  const mem = new Uint8Array(x.memory.buffer);
  let end = ptr;
  while (mem[end] !== 0) end++;
  return new TextDecoder().decode(mem.subarray(ptr, end));
}
