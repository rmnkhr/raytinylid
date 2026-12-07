import { environment, getPreferenceValues } from "@raycast/api";
import { spawn } from "child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";

export const PATH_ENV = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? "/usr/bin:/bin"}`;

type Prefs = { ffmpegPath?: string; audioDevice?: string };

const dir = environment.supportPath;
export const wavFile = join(dir, "recording.wav");
const pidFile = join(dir, "recorder.pid");
const logFile = join(dir, "recorder.log");

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** PID of a live recorder, or undefined (stale pid files are removed). */
export function recorderPid(): number | undefined {
  if (!existsSync(pidFile)) return undefined;
  const pid = Number(readFileSync(pidFile, "utf8"));
  if (pid > 0 && alive(pid)) return pid;
  rmSync(pidFile, { force: true });
  return undefined;
}

/** Starts ffmpeg recording 16 kHz mono PCM in the background and returns once it is capturing. */
export async function startRecording(): Promise<void> {
  const { ffmpegPath, audioDevice } = getPreferenceValues<Prefs>();
  const bin = ffmpegPath?.trim() || "/opt/homebrew/bin/ffmpeg";
  if (!existsSync(bin)) throw new Error(`ffmpeg not found at ${bin}. Install it with: brew install ffmpeg`);
  rmSync(wavFile, { force: true });

  const log = openSync(logFile, "w");
  const child = spawn(
    bin,
    ["-hide_banner", "-y", "-f", "avfoundation", "-i", `:${audioDevice?.trim() || "default"}`, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wavFile],
    { detached: true, stdio: ["ignore", "ignore", log], env: { ...process.env, PATH: PATH_ENV } },
  );
  child.unref();
  closeSync(log);
  if (!child.pid) throw new Error("Could not start ffmpeg");
  writeFileSync(pidFile, String(child.pid));

  await sleep(700);
  if (!alive(child.pid)) {
    rmSync(pidFile, { force: true });
    const tail = readFileSync(logFile, "utf8").trim().split("\n").slice(-3).join(" ");
    throw new Error(`Recording failed to start (microphone permission for Raycast?): ${tail}`);
  }
}

/** Stops the recorder (SIGINT lets ffmpeg finalize the WAV header) and waits for it to exit. */
export async function stopRecording(pid: number): Promise<void> {
  process.kill(pid, "SIGINT");
  for (let i = 0; i < 50 && alive(pid); i++) await sleep(100);
  if (alive(pid)) process.kill(pid, "SIGKILL");
  rmSync(pidFile, { force: true });
  if (!existsSync(wavFile)) throw new Error("No recording was produced");
}

/** Decodes the 16-bit mono PCM WAV written by ffmpeg into floats in [-1, 1]. */
export function readWav(path: string): { samples: Float32Array; sampleRate: number } {
  const b = readFileSync(path);
  let sampleRate = 16000;
  let off = 12;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === "fmt ") sampleRate = b.readUInt32LE(off + 12);
    if (id === "data") {
      const start = off + 8;
      const end = Math.min(b.length, start + size);
      const n = Math.floor((end - start) / 2);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = b.readInt16LE(start + i * 2) / 32768;
      return { samples, sampleRate };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error("Invalid WAV file");
}
