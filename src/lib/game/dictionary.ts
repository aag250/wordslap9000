import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { and, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { dictionaryOverrides } from "@/lib/db/schema";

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

/** A word checker that includes the agreed, un-revoked dictionary changes (O3). */
export async function loadWordChecker(database: Db): Promise<(word: string) => boolean> {
  const rows = await database
    .select({ word: dictionaryOverrides.word, action: dictionaryOverrides.action })
    .from(dictionaryOverrides)
    .where(and(isNotNull(dictionaryOverrides.approvedAt), isNull(dictionaryOverrides.revokedAt)))
    .orderBy(dictionaryOverrides.approvedAt);
  const added = new Set<string>();
  const removed = new Set<string>();
  for (const { word, action } of rows) {
    const w = word.toUpperCase();
    // Later changes win over earlier ones for the same word.
    if (action === "add") (added.add(w), removed.delete(w));
    else (removed.add(w), added.delete(w));
  }
  return (word) => isValidWord(word, added, removed);
}
