import { environment } from "@raycast/api";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync } from "fs";
import { join } from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { createGunzip } from "zlib";

/** Languages covered by each tinyasr model pack (README of dkaraush/tinyasr). */
export const PACKS: Record<string, string[]> = {
  "en-ru-uk": ["en", "ru", "uk"],
  "en-es-it-pt": ["en", "es", "it", "pt"],
  "fr-de": ["fr", "de"],
  "pl-cs-sk": ["pl", "cs", "sk"],
  "tr-az": ["tr", "az"],
  zh: ["zh"],
  ar: ["ar"],
  "hi-mr-ur": ["hi", "mr", "ur"],
  "id-ms": ["id", "ms"],
  "en-fa": ["en", "fa"],
  "en-km": ["en", "km"],
  uz: ["uz"],
};

const dir = join(environment.supportPath, "models");
export const pathOf = (pack: string) => join(dir, `${pack}.tzf`);
export const isDownloaded = (pack: string) => existsSync(pathOf(pack));

/** Picks the pack for a language: an installed one first, then the default pack, then any that covers it. */
export function packFor(lang: string, defaultPack: string): string | undefined {
  const covering = Object.keys(PACKS).filter((p) => PACKS[p].includes(lang));
  return covering.find(isDownloaded) ?? covering.find((p) => p === defaultPack) ?? covering[0];
}

/** Makes sure the uncompressed model is on disk (downloading it once from the tinyasr repository); returns its path. */
export async function ensurePack(pack: string, onDownload?: () => void): Promise<string> {
  if (!isDownloaded(pack)) {
    onDownload?.();
    mkdirSync(dir, { recursive: true });
    const res = await fetch(`https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/${pack}.tzf.gz`);
    if (!res.ok || !res.body) throw new Error(`Model download failed: HTTP ${res.status}`);
    const tmp = pathOf(pack) + ".part";
    await pipeline(Readable.fromWeb(res.body as never), createGunzip(), createWriteStream(tmp));
    renameSync(tmp, pathOf(pack));
  }
  return pathOf(pack);
}

/** Returns the uncompressed model bytes. */
export async function loadPack(pack: string, onDownload?: () => void): Promise<Buffer> {
  return readFileSync(await ensurePack(pack, onDownload));
}
