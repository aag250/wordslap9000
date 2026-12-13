import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";

let words: Set<string> | undefined;

/** The base word list (ENABLE), loaded once per server instance. Words are uppercase. */
export function baseWords(): Set<string> {
  if (!words) {
    const text = readFileSync(path.join(process.cwd(), "data", "enable.txt"), "utf8");
    words = new Set(text.split("\n").filter(Boolean).map((w) => w.trim().toUpperCase()));
  }
  return words;
}

/**
 * Whether a word is valid, given the agreed dictionary changes (O3).
 * `added` / `removed` hold uppercase words from un-revoked overrides.
 */
export function isValidWord(word: string, added: ReadonlySet<string>, removed: ReadonlySet<string>): boolean {
  const w = word.toUpperCase();
  if (removed.has(w)) return false;
  return added.has(w) || baseWords().has(w);
}
