import { environment } from "@raycast/api";
import { ChildProcess, spawn } from "child_process";
import { existsSync } from "fs";
import { join } from "path";

export type LiveState = {
  committed: string;
  partial: string;
  lang: string;
  level: number;
  ready: boolean;
  error?: string;
};

/**
 * Runs dzyn-live (Dzyn's microphone + tinyasr engine, built from the fork in ./dzyn) and reports what it hears.
 * Protocol: one JSON object per line on stdout, "stop" on stdin finishes (see dzyn/Sources/dzyn-live/main.swift).
 */
export class Live {
  private proc?: ChildProcess;
  private buf = "";
  private state: LiveState = { committed: "", partial: "", lang: "", level: 0, ready: false };
  private finalText?: (text: string) => void;
  private gone = false;

  constructor(
    private language: string,
    private onChange: (s: LiveState) => void,
  ) {}

  start() {
    const bin = join(environment.assetsPath, "dzyn-live");
    const models = join(environment.assetsPath, "models");
    if (!existsSync(bin) || !existsSync(join(models, "en-ru-uk.tzf"))) {
      return this.set({ error: "dzyn-live is missing. Run scripts/build-helper.sh to build it." });
    }
    this.proc = spawn(bin, ["--models", models, "--lang", this.language], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stdin?.on("error", () => undefined);
    this.proc.stdout?.on("data", (d: Buffer) => this.read(d.toString()));
    this.proc.on("error", (e) => this.set({ error: `Cannot start dzyn-live: ${e.message}` }));
    this.proc.on("close", (code) => {
      this.gone = true;
      if (code && this.finalText) this.finalText(this.state.committed.trim());
      else if (code && !this.state.error) this.set({ error: "dzyn-live stopped unexpectedly" });
    });
  }

  private read(chunk: string) {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (!line) continue;
      const o = JSON.parse(line);
      if (o.type === "ready") this.set({ ready: true });
      else if (o.type === "update") this.set({ committed: o.committed, partial: o.partial, lang: o.lang });
      else if (o.type === "level") this.set({ level: o.level });
      else if (o.type === "error") this.set({ error: o.message });
      else if (o.type === "final") this.finalText?.(o.text);
    }
  }

  private set(patch: Partial<LiveState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** Finishes the dictation and resolves with its whole text. */
  stop(): Promise<string> {
    if (this.gone || !this.proc) return Promise.resolve(this.state.committed.trim());
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(this.state.committed.trim()), 4000);
      this.finalText = (text) => {
        clearTimeout(timer);
        resolve(text);
      };
      this.proc?.stdin?.write("stop\n");
    });
  }

  /** Throws everything away (view closed). */
  dispose() {
    this.gone = true;
    this.proc?.kill("SIGKILL");
  }
}
