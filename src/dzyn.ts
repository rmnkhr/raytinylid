import { getApplications, open, Toast, showHUD, showToast } from "@raycast/api";
import { execFile } from "child_process";

export const BUNDLE_ID = "dev.dzyn.Dzyn";
export const RELEASES_URL = "https://github.com/polodarb/Dzyn/releases/latest";
/** Dzyn's default dictation key is the microphone key, which it remaps to F18 (key code 79). */
const DICTATION_KEY_CODE = 79;

function osascript(script: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", ["-e", script], (err, stdout, stderr) => {
      if (err) reject(new Error(stderr.trim() || err.message));
      else resolve(stdout.trim());
    });
  });
}

export async function findDzyn() {
  return (await getApplications()).find((a) => a.bundleId === BUNDLE_ID);
}

async function isRunning(): Promise<boolean> {
  const out = await osascript(`tell application "System Events" to (bundle identifier of every process) contains "${BUNDLE_ID}"`);
  return out === "true";
}

async function notInstalled() {
  await showToast({
    style: Toast.Style.Failure,
    title: "Dzyn is not installed",
    message: "Download it from GitHub, drag it to Applications, then run this again.",
    primaryAction: { title: "Open Download Page", onAction: () => open(RELEASES_URL) },
  });
}

/** Opens Dzyn (or brings it to the front). */
export async function openDzyn(): Promise<void> {
  const app = await findDzyn();
  if (!app) return notInstalled();
  await open(app.path);
}

/**
 * Presses Dzyn's dictation key. One press starts dictation and the next one finishes it, so running the command
 * twice is a start/stop toggle. If Dzyn is not running it is launched instead: it takes the focus when it opens, so
 * dictating right away would type into its own window.
 */
export async function toggleDictation(): Promise<void> {
  const app = await findDzyn();
  if (!app) return notInstalled();
  try {
    if (!(await isRunning())) {
      await open(app.path);
      await showHUD("Dzyn started. Run the command again to dictate");
      return;
    }
    await osascript(`tell application "System Events" to key code ${DICTATION_KEY_CODE}`);
    await showHUD("🎙 Dzyn: dictation key sent");
  } catch (e) {
    await showToast({
      style: Toast.Style.Failure,
      title: "Could not press Dzyn's key",
      message: `${e instanceof Error ? e.message : e}. Raycast needs the Accessibility permission, and Dzyn's key must be "Microphone".`,
    });
  }
}
