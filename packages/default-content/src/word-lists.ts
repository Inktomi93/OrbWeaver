// The shipped Word lists: Sam Paech's Apache-2.0 slop phrase lists (`word-lists/antislop-sampler/`, its LICENSE and
// NOTICE beside the files), turned into Word lists the way the antislop proxy's list builder turns them into its `rp`
// list, without the sources that state no licence.
//
// - A weighted source row carries Paech's own probability multiplier. A ranked source row carries a corpus count, so its
//   multiplier comes from its rank: log-linear from 1/32 for the first row to 1/2 for the last.
// - Rows merge by the phrase ban's normal form, keeping the strongest multiplier.
// - A multiplier `w` becomes the effect `round(ln w)`: the proxy biases a cut phrase's first token by `ln w`, and an
//   effect is that logit bias. One list holds one effect (D358), so the phrases split into one list per effect.
// - The proxy builder also drops an entry that holds a literal ban; these sources hold no ban, so nothing is dropped.

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isMissingFile } from "@orb/kit/guards";
import { normalizePhrase } from "@orb/kit/phrase-ban";
import type { SeedManifestItem, SeedWordList, SeedWordListSource } from "./contract/index.ts";

const SOURCE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "word-lists", "antislop-sampler");

/** The work the shipped lists come from, as each list shows it. */
const ANTISLOP_SAMPLER: SeedWordListSource = {
  name: "antislop-sampler",
  author: "Sam Paech",
  url: "https://github.com/sam-paech/antislop-sampler",
  licence: "Apache-2.0",
};

const WEIGHTED_FILE = "slop_phrase_prob_adjustments.json";
const RANKED_FILE = "slop_phrases_2025-04-07.json";

// The multipliers a ranked source spans, first row to last: 1/32 and 1/2.
const STRONGEST = 0.031_25;
const WEAKEST = 0.5;

type WordListItem = Extract<SeedManifestItem, { readonly kind: "wordList" }>;

interface Weighted {
  readonly phrase: string;
  readonly weight: number;
}

/** A source file's rows: `[phrase, number]` pairs. A row of another shape is a broken install and fails the seed. */
function rowsOf(text: string, file: string): readonly (readonly [string, number])[] {
  const parsed: unknown = JSON.parse(text);
  if (!Array.isArray(parsed)) {
    throw new Error(`default word list source ${file} is not an array`);
  }
  return parsed.map((row: unknown) => {
    if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "number") {
      throw new Error(`default word list source ${file} holds a row that is not [phrase, number]`);
    }
    return [row[0], row[1]] as const;
  });
}

function weighted(rows: readonly (readonly [string, number])[]): readonly Weighted[] {
  return rows.map(([phrase, weight]) => ({ phrase, weight }));
}

function ranked(rows: readonly (readonly [string, number])[]): readonly Weighted[] {
  const low = Math.log(STRONGEST);
  const high = Math.log(WEAKEST);
  const span = Math.max(1, rows.length - 1);
  return rows.map(([phrase], index) => ({ phrase, weight: Math.exp(low + ((high - low) * index) / span) }));
}

// One entry per normal form with the strongest multiplier, weakest last, as the proxy builder orders its list.
function merged(groups: readonly (readonly Weighted[])[]): readonly Weighted[] {
  const best = new Map<string, Weighted>();
  for (const entry of groups.flat()) {
    const key = normalizePhrase(entry.phrase);
    // A multiplier of 1 or more pushes nothing down, and 0 is a ban, which these sources never hold.
    if (key.length === 0 || !(entry.weight > 0 && entry.weight < 1)) {
      continue;
    }
    const held = best.get(key);
    if (held === undefined || entry.weight < held.weight) {
      best.set(key, { phrase: entry.phrase.trim(), weight: entry.weight });
    }
  }
  return [...best.values()].toSorted((a, b) => a.weight - b.weight || compareKeys(a.phrase, b.phrase));
}

// Code-unit order of the normal forms, as the proxy builder sorts its texts.
function compareKeys(a: string, b: string): number {
  const left = normalizePhrase(a);
  const right = normalizePhrase(b);
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** The effect a probability multiplier `weight` becomes on the Word lists scale. */
function effectOf(weight: number): number {
  return Math.round(Math.log(weight));
}

async function readSource(file: string): Promise<string | null> {
  try {
    return await readFile(join(SOURCE_DIR, file), "utf8");
  } catch (error) {
    // A file the pack does not ship; any other read fault is a broken install and fails the seed.
    if (isMissingFile(error)) {
      return null;
    }
    throw error;
  }
}

/** The shipped list a manifest item names, or `null` when this package ships no source for it, so a missing file skips
 *  that list and never fails the seed. */
export async function readSeedWordList(item: WordListItem): Promise<SeedWordList | null> {
  const [weightedText, rankedText] = await Promise.all([readSource(WEIGHTED_FILE), readSource(RANKED_FILE)]);
  if (weightedText === null || rankedText === null) {
    return null;
  }
  const entries = merged([weighted(rowsOf(weightedText, WEIGHTED_FILE)), ranked(rowsOf(rankedText, RANKED_FILE))])
    .filter(({ weight }) => effectOf(weight) === item.effect)
    .map(({ phrase }) => phrase);
  return { name: item.name, description: item.description, effect: item.effect, entries, source: ANTISLOP_SAMPLER };
}
