/**
 * Word definitions from Wiktionary's public REST API, fetched by the browser.
 * (The API allows cross-origin requests; no key needed.)
 */

export type Sense = { partOfSpeech: string; definitions: string[] };

export type Definition = {
  word: string;
  senses: Sense[];
  /** For inflected forms ("plural of cat"), the base word's definition. */
  base?: { word: string; senses: Sense[] };
};

const ENDPOINT = "https://en.wiktionary.org/api/rest_v1/page/definition/";
const MAX_SENSES = 4;
const MAX_DEFINITIONS = 3;

type ApiEntry = { partOfSpeech: string; definitions: { definition: string }[] };

/** Everyday parts of speech first; codes, symbols and abbreviations last. */
const POS_ORDER = ["noun", "verb", "adjective", "adverb", "interjection", "pronoun", "preposition", "conjunction"];
const posRank = (pos: string) => {
  const i = POS_ORDER.indexOf(pos.toLowerCase());
  return i >= 0 ? i : POS_ORDER.length;
};

const cache = new Map<string, Promise<Definition | null>>();

/** Definition of `word` (any case), or null if Wiktionary has no English entry. Results are cached. */
export function getDefinition(word: string): Promise<Definition | null> {
  const key = word.toLowerCase();
  let entry = cache.get(key);
  if (!entry) {
    entry = load(key).catch((e) => {
      cache.delete(key); // don't cache network failures
      throw e;
    });
    cache.set(key, entry);
  }
  return entry;
}

async function fetchEntries(word: string): Promise<ApiEntry[] | null> {
  const res = await fetch(ENDPOINT + encodeURIComponent(word));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Wiktionary error ${res.status}`);
  const data = (await res.json()) as Record<string, ApiEntry[]>;
  return data.en ?? null;
}

/** Turns Wiktionary's HTML snippet into plain text, and finds the base word if it's a "form of" entry. */
function parseDefinition(html: string): { text: string; formOf: string | null } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const formOf = doc.querySelector(".form-of-definition-link a")?.getAttribute("title") ?? null;
  const text = (doc.body.textContent ?? "").replace(/\s+/g, " ").trim();
  return { text, formOf };
}

function toSenses(entries: ApiEntry[]): { senses: Sense[]; formOf: string | null; allFormOf: boolean } {
  let formOf: string | null = null;
  let allFormOf = true;
  const senses: Sense[] = [];
  for (const e of entries) {
    const definitions: string[] = [];
    for (const d of e.definitions) {
      const parsed = parseDefinition(d.definition);
      if (!parsed.text) continue;
      if (parsed.formOf) formOf ??= parsed.formOf;
      else allFormOf = false;
      definitions.push(parsed.text);
    }
    if (definitions.length) senses.push({ partOfSpeech: e.partOfSpeech, definitions: definitions.slice(0, MAX_DEFINITIONS) });
  }
  senses.sort((a, b) => posRank(a.partOfSpeech) - posRank(b.partOfSpeech)); // stable: keeps Wiktionary's order within a rank
  return { senses: senses.slice(0, MAX_SENSES), formOf, allFormOf };
}

async function load(word: string): Promise<Definition | null> {
  const entries = await fetchEntries(word);
  if (!entries) return null;
  const { senses, formOf, allFormOf } = toSenses(entries);
  if (senses.length === 0) return null;
  const result: Definition = { word, senses };
  // "cats" is only "plural of cat": show cat's meaning too.
  if (formOf && allFormOf && formOf.toLowerCase() !== word) {
    const baseEntries = await fetchEntries(formOf).catch(() => null);
    const base = baseEntries ? toSenses(baseEntries).senses : [];
    if (base.length) result.base = { word: formOf, senses: base };
  }
  return result;
}
