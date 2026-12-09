import { Clipboard, PopToRootType, closeMainWindow, getPreferenceValues, showHUD } from "@raycast/api";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { environment } from "@raycast/api";
import { appendFileSync } from "node:fs";

// Launches our dictation window (assets/LiveDictation.app), waits for Return, then inserts the text into the app that
// was in front. Escape or switching away discards it.
export default async function Command() {
  const { language } = getPreferenceValues<{ language: string }>();
  const exe = join(environment.assetsPath, "LiveDictation.app/Contents/MacOS/LiveDictation");
  await closeMainWindow({ popToRootType: PopToRootType.Immediate });

  const child = spawn(exe, ["--models", join(environment.assetsPath, "models"), "--lang", language], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let text: string | undefined;
  let error: string | undefined;
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let i: number;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      try {
        const m = JSON.parse(line);
        if (m.type === "final") text = m.text;
        if (m.type === "error") error = m.message;
      } catch {
        /* not ours */
      }
    }
  });
  await new Promise<void>((resolve) => {
    child.on("exit", () => resolve());
    child.on("error", (e) => {
      error = String(e);
      resolve();
    });
  });
  try {
    appendFileSync(join(environment.supportPath, "last-run.log"), `${new Date().toISOString()} text=${JSON.stringify(text)} error=${error}\n`);
  } catch {
    /* logging only */
  }
  if (error) return showHUD(`Live Dictation: ${error}`);
  if (text?.trim()) {
    await new Promise((r) => setTimeout(r, 300)); // let the app we came from take focus back
    await Clipboard.paste(text);
  } else if (!error) await showHUD("Nothing was dictated");
}
