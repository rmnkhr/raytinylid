import { Action, ActionPanel, Clipboard, closeMainWindow, Detail, getPreferenceValues, Icon, Keyboard, PopToRootType } from "@raycast/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { Live, LiveState } from "./live";

const NAMES: Record<string, string> = { en: "English", ru: "Russian", uk: "Ukrainian" };

export default function Command() {
  const { language } = getPreferenceValues<{ language: string }>();
  const [state, setState] = useState<LiveState>({ committed: "", partial: "", lang: "", level: 0, ready: false });
  const [elapsed, setElapsed] = useState(0);
  const [run, setRun] = useState(0);
  const live = useRef<Live | undefined>(undefined);

  useEffect(() => {
    const l = new Live(language || "auto", setState);
    live.current = l;
    setState({ committed: "", partial: "", lang: "", level: 0, ready: false });
    const t0 = Date.now();
    const tick = setInterval(() => setElapsed((Date.now() - t0) / 1000), 100);
    l.start();
    return () => {
      clearInterval(tick);
      l.dispose();
    };
  }, [run, language]);

  /** Return: stop, close this view, and put the whole text into the app you were in. */
  const insert = useCallback(async () => {
    const text = await live.current!.stop();
    await closeMainWindow({ popToRootType: PopToRootType.Immediate });
    if (text) await Clipboard.paste(text);
  }, []);

  const copy = useCallback(async () => {
    const text = await live.current!.stop();
    await closeMainWindow({ popToRootType: PopToRootType.Immediate });
    if (text) await Clipboard.copy(text);
  }, []);

  const heard = state.committed || state.partial;
  const body = state.error
    ? `## ⚠️ ${state.error}`
    : heard
      ? `${state.committed}${state.partial ? `*${state.partial}*` : ""}` // final words plain, words that may still change in italics
      : `_${state.ready ? "Listening…" : "Starting…"}_`;
  const clock = `${Math.floor(elapsed / 60)}:${(elapsed % 60).toFixed(1).padStart(4, "0")}`;
  const lang = state.lang ? (NAMES[state.lang] ?? state.lang) : "Detecting…";

  return (
    <Detail
      navigationTitle="Live Dictation"
      markdown={body}
      metadata={
        <Detail.Metadata>
          <Detail.Metadata.Label title="Language" text={lang} icon={Icon.Globe} />
          <Detail.Metadata.Label title="Recording" text={clock} icon={Icon.Microphone} />
        </Detail.Metadata>
      }
      actions={
        <ActionPanel>
          <Action title="Insert into Active App" icon={Icon.Text} onAction={insert} />
          <Action title="Copy and Close" icon={Icon.Clipboard} shortcut={Keyboard.Shortcut.Common.Copy} onAction={copy} />
          <Action
            title="Start Over"
            icon={Icon.ArrowClockwise}
            shortcut={{ modifiers: ["cmd"], key: "r" }}
            onAction={() => {
              live.current?.dispose();
              setRun((n) => n + 1);
            }}
          />
        </ActionPanel>
      }
    />
  );
}
