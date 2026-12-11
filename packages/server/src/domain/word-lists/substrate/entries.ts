// The phrase rules every write runs: a phrase is trimmed, kept once per `wordPhraseKey`, and a list never grows past
// `WORD_LIST_ENTRIES_MAX`. The import formats read into the same rule.

import type { ImportWordsResult, WordImportFormat, WordImportSkip } from "@orb/contracts/word-lists";
import { WORD_LIST_ENTRIES_MAX, WORD_PHRASE_MAX, wordPhraseKey } from "@orb/contracts/word-lists";
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import { WordImportUnreadableError, WordListTooLargeError } from "../contract/errors.ts";
import type { ImportTarget } from "../contract/params.ts";

/** An antislop list entry whose text starts with this is a pattern, which a phrase list cannot hold. */
const ANTISLOP_PATTERN_PREFIX = "re:";
const TEXT_COMMENT_PREFIX = "#";

type SkipCounts = { -readonly [K in WordImportSkip]: number };

function emptySkips(): SkipCounts {
  return { duplicate: 0, blank: 0, "too-long": 0, pattern: 0, unreadable: 0 };
}

/** One candidate line of an import: a phrase, or why the format's row holds none. */
type Candidate = { readonly phrase: string } | { readonly skip: WordImportSkip };

/** `existing` with `added` after it, each phrase once; the list must stay inside the entry cap. */
export function withPhrases(name: string, existing: readonly string[], added: readonly string[]): { readonly entries: string[]; readonly fresh: number } {
  const seen = new Set(existing.map(wordPhraseKey));
  const entries = [...existing];
  let fresh = 0;
  for (const phrase of added) {
    const trimmed = phrase.trim();
    const key = wordPhraseKey(trimmed);
    if (trimmed.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    entries.push(trimmed);
    fresh += 1;
  }
  if (entries.length > WORD_LIST_ENTRIES_MAX) {
    throw new WordListTooLargeError(name, entries.length, WORD_LIST_ENTRIES_MAX);
  }
  return { entries, fresh };
}

/** `entries` without the named phrases, by `wordPhraseKey`. */
export function withoutPhrases(entries: readonly string[], phrases: readonly string[]): string[] {
  const gone = new Set(phrases.map(wordPhraseKey));
  return entries.filter((entry) => !gone.has(wordPhraseKey(entry)));
}

function phraseCandidate(raw: unknown): Candidate {
  if (typeof raw !== "string") {
    return { skip: "unreadable" };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { skip: "blank" };
  }
  return trimmed.length > WORD_PHRASE_MAX ? { skip: "too-long" } : { phrase: trimmed };
}

function jsonOf(format: WordImportFormat, text: string): unknown {
  const value = parseJsonText(text);
  if (value === undefined) {
    throw new WordImportUnreadableError(format, "it is not JSON text");
  }
  return value;
}

function arrayOf(format: WordImportFormat, value: unknown, shape: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    throw new WordImportUnreadableError(format, `expected ${shape}`);
  }
  return value;
}

// A text's lines. A line terminator ends a line, so the one that ends the file opens no blank line after it.
function linesOf(text: string): readonly string[] {
  const lines = text.split(/\r?\n/u);
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
}

// One reader per format. A total table, so a new format fails `tsc` here until it has a reader.
const READERS: { readonly [F in WordImportFormat]: (text: string) => readonly Candidate[] } = {
  text: (text) =>
    linesOf(text)
      .filter((line) => !line.trimStart().startsWith(TEXT_COMMENT_PREFIX))
      .map(phraseCandidate),
  // An array of phrases, or a list as this app writes one (`{ name, effect, entries }`).
  json: (text) => {
    const value = jsonOf("json", text);
    const rows = isPlainObject(value) && "entries" in value ? value["entries"] : value;
    return arrayOf("json", rows, "an array of phrases or an object with an entries array").map(phraseCandidate);
  },
  // Rows of `[text, weight, boundary]`; a `re:` row is a pattern.
  antislop: (text) =>
    arrayOf("antislop", jsonOf("antislop", text), "an array of [text, weight, boundary] rows").map((row): Candidate => {
      const phrase: unknown = Array.isArray(row) ? row[0] : undefined;
      if (typeof phrase === "string" && phrase.startsWith(ANTISLOP_PATTERN_PREFIX)) {
        return { skip: "pattern" };
      }
      return phraseCandidate(phrase);
    }),
  // SillyTavern's logit bias rows, `{ text, value }`; the list's own effect replaces each row's value.
  sillytavern: (text) =>
    arrayOf("sillytavern", jsonOf("sillytavern", text), "an array of logit bias rows").map((row) =>
      phraseCandidate(isPlainObject(row) ? row["text"] : undefined),
    ),
};

/** What one import adds to a list: its entries after the import, how many phrases are new, and each skip counted. */
export function importedEntries(args: ImportTarget & { readonly name: string; readonly format: WordImportFormat; readonly text: string }): {
  readonly entries: string[];
  readonly added: number;
  readonly skipped: ImportWordsResult["skipped"];
} {
  const skipped = emptySkips();
  const phrases: string[] = [];
  for (const candidate of READERS[args.format](args.text)) {
    if ("skip" in candidate) {
      skipped[candidate.skip] += 1;
    } else {
      phrases.push(candidate.phrase);
    }
  }
  const base = args.mode === "replace" ? [] : args.existing;
  const { entries, fresh } = withPhrases(args.name, base, phrases);
  skipped.duplicate += phrases.length - fresh;
  return { entries, added: fresh, skipped };
}
