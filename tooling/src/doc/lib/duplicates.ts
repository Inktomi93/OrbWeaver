// The duplicate warning at mint: which live items a new title resembles. Pure; the mint prints each match as a
// warning and never refuses on one. A title resembles an item when most of the new title's significant words
// appear in the item's title.
import type { WorkItem } from "../contract/types.ts";
import { padId } from "./names.ts";

const STOP_WORDS: ReadonlySet<string> = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "that",
  "this",
  "are",
  "not",
  "but",
  "its",
  "has",
  "have",
  "when",
  "than",
  "then",
  "over",
  "per",
]);
const MIN_WORD_LENGTH = 3;
/** A trailing `s` is dropped from a longer word so `items` meets `item`. */
const PLURAL_MIN_LENGTH = 4;
/** More than this share of the new title's words must be in the other title. */
const SHARE_FLOOR = 0.5;
/** A one-word title needs only that word; a longer one needs at least this many in common. */
const MIN_SHARED = 2;

export interface SimilarItem {
  readonly id: number;
  readonly title: string;
  readonly shared: readonly string[];
}

function significantWords(title: string): ReadonlySet<string> {
  const words = title
    .toLowerCase()
    .split(/[^a-z0-9]+/u)
    .filter((word) => word.length >= MIN_WORD_LENGTH && !STOP_WORDS.has(word))
    .map((word) => (word.length >= PLURAL_MIN_LENGTH && word.endsWith("s") ? word.slice(0, -1) : word));
  return new Set(words);
}

/** The items whose title shares most of `title`'s significant words, in id order. */
export function similarItems(title: string, items: readonly WorkItem[]): readonly SimilarItem[] {
  const wanted = significantWords(title);
  if (wanted.size === 0) {
    return [];
  }
  return items
    .toSorted((left, right) => left.id - right.id)
    .flatMap((item) => {
      const have = significantWords(item.title);
      const shared = [...wanted].filter((word) => have.has(word));
      const enough = shared.length >= Math.min(MIN_SHARED, wanted.size) && shared.length / wanted.size > SHARE_FLOOR;
      return enough ? [{ id: item.id, title: item.title, shared }] : [];
    });
}

/** The warning line for one new title and the items it resembles. */
export function duplicateWarning(title: string, similar: readonly SimilarItem[]): string {
  const named = similar.map((item) => `${padId(item.id)} "${item.title}" (shares ${item.shared.join(", ")})`).join("; ");
  return `"${title}" resembles ${similar.length === 1 ? "item" : "items"} ${named} — pass --no-dup-check to skip this warning`;
}
