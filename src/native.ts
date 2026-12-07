import { environment } from "@raycast/api";
import { ChildProcess, execFileSync, spawn } from "child_process";
import { chmodSync, existsSync } from "fs";
import { join } from "path";
import { LiveEvent } from "./tinyasr";

const binary = join(environment.assetsPath, "tinyasr-live");

/** The native helper (native/tinyasr-live.c) exists for Apple Silicon only; everything else uses WebAssembly. */
export const nativeAvailable = (): boolean => process.arch === "arm64" && existsSync(binary);

/** Performance cores, capped at 4 (more threads stop helping). */
function threads(): number {
  try {
    const n = Number(execFileSync("/usr/sbin/sysctl", ["-n", "hw.perflevel0.physicalcpu"], { encoding: "utf8" }).trim());
    return Math.max(1, Math.min(4, n || 1));
  } catch {
    return 2;
  }
}

export interface Engine {
  push(pcm: Float32Array): void;
  /** Ends the stream; resolves once every event has been delivered. */
  finish(): Promise<void>;
  dispose(): void;
}

/** A streaming tinyasr session in the native helper process: PCM goes to its stdin, events come back as JSON lines. */
export class NativeEngine implements Engine {
  private proc: ChildProcess;
  private buf = "";
  private closed: Promise<void>;
  private failed = false;

  constructor(
    modelPath: string,
    langs: string,
    private onEvents: (e: LiveEvent[]) => void,
    private onFail: (reason: string) => void,
  ) {
    try {
      chmodSync(binary, 0o755);
    } catch {
      /* already executable */
    }
    this.proc = spawn(binary, [modelPath, join(environment.assetsPath, "silero_vad.onnx"), langs, String(threads()), "1", "0"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    this.proc.stderr?.on("data", (d: Buffer) => (stderr += d.toString()));
    this.proc.stdin?.on("error", () => undefined); // EPIPE after the helper died: reported through exit/error
    this.proc.stdout?.on("data", (d: Buffer) => {
      this.buf += d.toString();
      let i: number;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        const line = this.buf.slice(0, i);
        this.buf = this.buf.slice(i + 1);
        if (line) this.onEvents(JSON.parse(line) as LiveEvent[]);
      }
    });
    this.closed = new Promise((resolve) => {
      this.proc.on("error", (e) => {
        this.fail(`cannot start helper: ${e.message}`);
        resolve();
      });
      this.proc.on("close", (code, signal) => {
        if (code && !signal) this.fail(stderr.trim() || `helper exited with code ${code}`);
        resolve();
      });
    });
  }

  private fail(reason: string) {
    if (this.failed) return;
    this.failed = true;
    this.onFail(reason);
  }

  push(pcm: Float32Array): void {
    if (this.failed || !this.proc.stdin?.writable) return;
    this.proc.stdin.write(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
  }

  async finish(): Promise<void> {
    this.proc.stdin?.end();
    await this.closed;
  }

  dispose(): void {
    this.failed = true; // a killed helper is not a failure
    this.proc.kill("SIGKILL");
  }
}
