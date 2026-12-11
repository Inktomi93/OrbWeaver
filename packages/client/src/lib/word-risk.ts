// Which Word lists entries can wreck replies when banned or pushed down hard, and how each risk is said. A warning, never
// a block: the user may mean it. The editor's rows, the list's context pane and the preset's own phrases all read here.
//
// - Only a ban or a strong push-down is at risk; a mild push-down only nudges.
// - An entry carries at most one risk, the most telling: punctuation, then a very common word, then a very short one.
// - The common-word set is the 100 most frequent lemmas of the Oxford English Corpus, as tabled in Wikipedia's "Most
//   common words in English" (read 2026-12-11). It holds lemmas, so "be" is in it and "was" is not.
// - A name in the room is judged at turn time (`packages/inference/src/plan/words.ts`): a list knows no room.

import { isBanEffect, wordPhraseKey } from "@orb/contracts/word-lists";

const WORD_RISKS = ["punctuation", "common", "short"] as const;
export type WordRisk = (typeof WORD_RISKS)[number];

// At or below this a push-down is strong: the phrase's chance falls by a factor of about e^10, near a ban.
const STRONG_PUSH_EFFECT = -10;

// An entry this short or shorter, in letters and digits, matches inside too much text to cut safely.
const SHORT_ENTRY_MAX = 2;

// The Oxford English Corpus top 100 (see the header).
const COMMON_ENGLISH_WORDS: ReadonlySet<string> = new Set([
  "the",
  "be",
  "to",
  "of",
  "and",
  "a",
  "in",
  "that",
  "have",
  "i",
  "it",
  "for",
  "not",
  "on",
  "with",
  "he",
  "as",
  "you",
  "do",
  "at",
  "this",
  "but",
  "his",
  "by",
  "from",
  "they",
  "we",
  "say",
  "her",
  "she",
  "or",
  "an",
  "will",
  "my",
  "one",
  "all",
  "would",
  "there",
  "their",
  "what",
  "so",
  "up",
  "out",
  "if",
  "about",
  "who",
  "get",
  "which",
  "go",
  "me",
  "when",
  "make",
  "can",
  "like",
  "time",
  "no",
  "just",
  "him",
  "know",
  "take",
  "people",
  "into",
  "year",
  "your",
  "good",
  "some",
  "could",
  "them",
  "see",
  "other",
  "than",
  "then",
  "now",
  "look",
  "only",
  "come",
  "its",
  "over",
  "think",
  "also",
  "back",
  "after",
  "use",
  "two",
  "how",
  "our",
  "work",
  "first",
  "well",
  "way",
  "even",
  "new",
  "want",
  "because",
  "any",
  "these",
  "give",
  "day",
  "most",
  "us",
]);

const NOTHING_BUT_MARKS = /^[\p{P}\p{S}\s]+$/u;
const LETTERS_AND_DIGITS = /[\p{L}\p{N}]/gu;

/** Whether an entry at `effect` is strong enough that a risky phrase can wreck replies. */
export function isRiskyEffect(effect: number): boolean {
  return isBanEffect(effect) || effect <= STRONG_PUSH_EFFECT;
}

/** The risk `phrase` carries as a ban or a strong push-down, or `null` for an ordinary phrase. */
export function wordRiskOf(phrase: string): WordRisk | null {
  const key = wordPhraseKey(phrase);
  if (key === "") {
    return null;
  }
  if (NOTHING_BUT_MARKS.test(key)) {
    return "punctuation";
  }
  if (COMMON_ENGLISH_WORDS.has(key)) {
    return "common";
  }
  return (key.match(LETTERS_AND_DIGITS)?.length ?? 0) <= SHORT_ENTRY_MAX ? "short" : null;
}

/** Each risk as the reason a phrase can wreck replies. Total over the risks, so a new one fails `tsc` until it has words. */
const WORD_RISK_WORDS = {
  punctuation: "it is only punctuation, so it can cut text a reply needs",
  common: "it is one of the most common English words, so nearly every reply holds it",
  short: "it is so short that it can match far more than you mean",
} as const satisfies Record<WordRisk, string>;

/** The warning a risky entry shows, naming why: "Risky as a ban: it is only punctuation, so it can cut text a reply needs." */
export function wordRiskLine(risk: WordRisk, effect: number): string {
  return `Risky as ${isBanEffect(effect) ? "a ban" : "a strong push-down"}: ${WORD_RISK_WORDS[risk]}.`;
}

/** A list's risky entries at its one effect, in list order, each with its risk; empty when its effect is mild. */
export function riskyEntriesOf(entries: readonly string[], effect: number): readonly { readonly phrase: string; readonly risk: WordRisk }[] {
  if (!isRiskyEffect(effect)) {
    return [];
  }
  return entries.flatMap((phrase) => {
    const risk = wordRiskOf(phrase);
    return risk === null ? [] : [{ phrase, risk }];
  });
}

/** The context pane's heading over a list's risky entries, with how many there are. */
export function wordRiskHeading(count: number): string {
  return `${String(count)} ${count === 1 ? "phrase" : "phrases"} can wreck replies`;
}
