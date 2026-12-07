import { Action, ActionPanel, Clipboard, closeMainWindow, Detail, Icon, Keyboard, PopToRootType } from "@raycast/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { LiveState, LiveTranscriber } from "./live";

export default function Command() {
  const [state, setState] = useState<LiveState>({ text: "", status: "Starting…", lang: "", detecting: true });
  const [elapsed, setElapsed] = useState(0);
  const [run, setRun] = useState(0);
  const tr = useRef<LiveTranscriber | undefined>(undefined);

  useEffect(() => {
    const t = new LiveTranscriber(setState);
    tr.current = t;
    setState({ text: "", status: "Starting…", lang: "", detecting: true });
    const t0 = Date.now();
    const tick = setInterval(() => setElapsed((Date.now() - t0) / 1000), 100);
    t.start();
    return () => {
      clearInterval(tick);
      t.dispose();
    };
  }, [run]);

  const finish = useCallback(async (paste: boolean) => {
    const text = await tr.current!.stop();
    if (!text) {
      await closeMainWindow({ popToRootType: PopToRootType.Immediate });
      return;
    }
    // Immediate: the command does not stay suspended, so the next launch starts a fresh recording.
    await closeMainWindow({ popToRootType: PopToRootType.Immediate });
    if (paste) await Clipboard.paste(text);
    else await Clipboard.copy(text);
  }, []);

  const loading = !state.status.startsWith("Listening");
  const body = state.error ? `## ⚠️ ${state.error}` : state.text ? state.text : `_${loading ? state.status : "Listening…"}_`;
  const language = state.detecting ? "Detecting…" : state.lang ? languageName(state.lang) : "Auto";
  const clock = `${Math.floor(elapsed / 60)}:${(elapsed % 60).toFixed(1).padStart(4, "0")}`;

  return (
    <Detail
      navigationTitle="Live Dictation"
      markdown={body}
      metadata={
        <Detail.Metadata>
          <Detail.Metadata.Label title="Language" text={language} icon={Icon.Globe} />
          <Detail.Metadata.Label title="Recording" text={clock} icon={Icon.Microphone} />
        </Detail.Metadata>
      }
      actions={
        <ActionPanel>
          <Action title="Stop and Paste into Active App" icon={Icon.Text} onAction={() => finish(true)} />
          <Action title="Stop and Copy" icon={Icon.Clipboard} shortcut={Keyboard.Shortcut.Common.Copy} onAction={() => finish(false)} />
          <ActionPanel.Submenu title="Set Language" icon={Icon.Globe} shortcut={{ modifiers: ["cmd"], key: "l" }}>
            <Action title="Auto" onAction={() => tr.current?.setLanguage("")} />
            {(tr.current?.languages() ?? []).map((code) => (
              <Action key={code} title={languageName(code)} onAction={() => tr.current?.setLanguage(code)} />
            ))}
          </ActionPanel.Submenu>
          <Action title="Restart" icon={Icon.ArrowClockwise} shortcut={{ modifiers: ["cmd"], key: "r" }} onAction={() => { tr.current?.dispose(); setRun((n) => n + 1); }} />
        </ActionPanel>
      }
    />
  );
}

/** "uk" -> "Ukrainian" (also for model codes such as "uz_cyrillic"). */
function languageName(code: string): string {
  const base = code.split(/[_-]/)[0];
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(base) ?? code;
  } catch {
    return code;
  }
}
