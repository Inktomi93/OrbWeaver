// A backtracking phrase ban over a growing reply, the algorithm without the network: the reply is held back until it
// can no longer be the start of a listed phrase, and a listed phrase that appears is answered with a cut point the
// caller regenerates from. A soft entry is cut once per position and kept when the model writes it again; a hard entry
// is cut until a per-position or per-reply cap accepts it.
//
// Matching is case-insensitive, reads curly quotes as straight ones and any one whitespace unit as a space, and needs a word
// boundary at an end of the phrase that is a letter or digit, so "ban" never matches inside "banana". Every mapping
// keeps one text unit per text unit, so a match offset is an offset into the caller's own text.
//
// PURE: no I/O, no clock. The caller owns the reply text and how much of it has left for the reader (`released`); a
// match that starts in released text is kept, because what a reader saw is never taken back.

/** The characters held back beyond the longest phrase: the whitespace a cut moves back over and the one character that
 *  settles a word boundary. */
export const PHRASE_BAN_MARGIN = 16;

/** One listed phrase. `soft` = push down once per position; otherwise the phrase is banned. */
export interface PhraseBanEntry {
  readonly phrase: string;
  readonly soft: boolean;
}

/** A listed phrase found in the text: `[start, end)` in the caller's offsets. */
export interface PhraseMatch<E extends PhraseBanEntry> {
  readonly start: number;
  readonly end: number;
  readonly entry: E;
}

/** Regenerate from `at`: the match start, moved back over the whitespace before it, so the regenerated token may carry
 *  its own leading space. `at <= match.start`; the caller may cut at `match.start` instead. */
export interface PhraseCut<E extends PhraseBanEntry> {
  readonly at: number;
  readonly match: PhraseMatch<E>;
}

/** Why a match was kept: it started in released text, its position or the reply ran out of cuts, or a soft entry was
 *  already pushed down there once. */
export const PHRASE_KEEP_REASONS = ["released", "position-cap", "reply-cap", "soft-once"] as const;
export type PhraseKeepReason = (typeof PHRASE_KEEP_REASONS)[number];

export interface PhraseCheck<E extends PhraseBanEntry> {
  /** The cut to make now, or `null`. */
  readonly cut: PhraseCut<E> | null;
  /** How much of the text may leave for the reader now. */
  readonly safe: number;
  /** The matches this check kept, each with why, in text order. */
  readonly kept: readonly { readonly match: PhraseMatch<E>; readonly reason: PhraseKeepReason }[];
}

export interface PhraseBanLimits {
  /** Cuts in one reply; past it every match is kept. */
  readonly maxCuts: number;
  /** Cuts at one position; past it that position's match is kept. */
  readonly maxCutsPerPosition: number;
}

export interface PhraseBan<E extends PhraseBanEntry> {
  /** Check the whole reply so far. After a returned cut the caller truncates its text to a point at or after `cut.at`
   *  and at or before `cut.match.start`, and checks again as the reply grows. `done` = the reply is finished, so a
   *  phrase that ends the text is settled. */
  readonly check: (text: string, done: boolean, released: number) => PhraseCheck<E>;
  /** Cuts made so far. */
  readonly cuts: () => number;
}

const QUOTE_FOLDS: Readonly<Record<string, string>> = { "‘": "'", "’": "'", "“": '"', "”": '"' };
const WORD_UNIT = /[\p{L}\p{N}_]/u;
const SPACE_UNIT = /\s/u;
const SPACE = " ";

// One text unit read for matching. A lowercase form of another length (a dotted capital I) keeps the unit as written,
// so offsets never shift.
function foldUnit(unit: string): string {
  const quote = QUOTE_FOLDS[unit];
  if (quote !== undefined) {
    return quote;
  }
  if (SPACE_UNIT.test(unit)) {
    return SPACE;
  }
  const lower = unit.toLowerCase();
  return lower.length === unit.length ? lower : unit;
}

function foldText(text: string): string {
  let folded = "";
  for (let index = 0; index < text.length; index += 1) {
    folded += foldUnit(text.charAt(index));
  }
  return folded;
}

// A listed phrase as matching reads it: folded, its whitespace runs one space, trimmed.
function foldPhrase(phrase: string): string {
  return foldText(phrase.trim()).replace(/ +/gu, SPACE);
}

function isWordUnit(unit: string): boolean {
  return WORD_UNIT.test(unit);
}

interface Listed<E extends PhraseBanEntry> {
  readonly folded: string;
  readonly entry: E;
  readonly wordStart: boolean;
  readonly wordEnd: boolean;
}

// Whether a candidate at `start` is a match: its folded units agree, and each word end of the phrase meets a boundary.
// `null` = the text ends before the end boundary is settled.
function matchesAt<E extends PhraseBanEntry>(folded: string, start: number, listed: Listed<E>, done: boolean): boolean | null {
  if (!folded.startsWith(listed.folded, start)) {
    return false;
  }
  if (listed.wordStart && start > 0 && isWordUnit(folded.charAt(start - 1))) {
    return false;
  }
  const end = start + listed.folded.length;
  if (!listed.wordEnd) {
    return true;
  }
  if (end === folded.length) {
    return done ? true : null;
  }
  return !isWordUnit(folded.charAt(end));
}

// Back over the whitespace before `start`, never below `floor`.
function cutPointOf(text: string, start: number, floor: number): number {
  let at = start;
  while (at > floor && SPACE_UNIT.test(text.charAt(at - 1))) {
    at -= 1;
  }
  return at;
}

/** A ban over `entries`. A blank phrase is never listed. */
export function createPhraseBan<E extends PhraseBanEntry>(entries: readonly E[], limits: PhraseBanLimits): PhraseBan<E> {
  const listed: Listed<E>[] = entries.flatMap((entry) => {
    const folded = foldPhrase(entry.phrase);
    return folded.length === 0 ? [] : [{ folded, entry, wordStart: isWordUnit(folded.charAt(0)), wordEnd: isWordUnit(folded.at(-1) ?? "") }];
  });
  // Longest first, so of two phrases that start at one place the longer one is the match.
  listed.sort((left, right) => right.folded.length - left.folded.length);
  const byFirst = Map.groupBy(listed, (item) => item.folded.charAt(0));
  const longest = listed.reduce((max, item) => Math.max(max, item.folded.length), 0);
  const hold = longest + PHRASE_BAN_MARGIN;

  // A match starting before this offset is never acted on again.
  let acceptFrom = 0;
  let cutCount = 0;
  const attempts = new Map<number, number>();
  const softTried = new Set<string>();

  // The first settled match at or after `from`. A phrase that runs to the end of unfinished text is not settled yet.
  const firstMatch = (folded: string, from: number, done: boolean): PhraseMatch<E> | null => {
    for (let start = from; start < folded.length; start += 1) {
      for (const item of byFirst.get(folded.charAt(start)) ?? []) {
        const verdict = matchesAt(folded, start, item, done);
        if (verdict === true) {
          return { start, end: start + item.folded.length, entry: item.entry };
        }
      }
    }
    return null;
  };

  // Forget the cuts past `at`: they belonged to text that is being thrown away.
  const forgetPast = (at: number): void => {
    for (const position of [...attempts.keys()]) {
      if (position > at) {
        attempts.delete(position);
      }
    }
    for (const key of [...softTried]) {
      if (Number(key.slice(0, key.indexOf(SPACE))) > at) {
        softTried.delete(key);
      }
    }
  };

  const keepReason = (match: PhraseMatch<E>, at: number, released: number, softKey: string): PhraseKeepReason | null => {
    if (match.start < released) {
      return "released";
    }
    if (cutCount >= limits.maxCuts) {
      return "reply-cap";
    }
    if ((attempts.get(at) ?? 0) >= limits.maxCutsPerPosition) {
      return "position-cap";
    }
    return match.entry.soft && softTried.has(softKey) ? "soft-once" : null;
  };

  return {
    check: (text, done, released): PhraseCheck<E> => {
      const folded = foldText(text);
      const kept: { match: PhraseMatch<E>; reason: PhraseKeepReason }[] = [];
      for (;;) {
        const match = firstMatch(folded, acceptFrom, done);
        if (match === null) {
          break;
        }
        // Never back into released text or before a kept match.
        const at = cutPointOf(text, match.start, Math.max(acceptFrom, released));
        const softKey = `${String(at)}${SPACE}${match.entry.phrase}`;
        const reason = keepReason(match, at, released, softKey);
        if (reason !== null) {
          kept.push({ match, reason });
          acceptFrom = match.start + 1;
          continue;
        }
        cutCount += 1;
        attempts.set(at, (attempts.get(at) ?? 0) + 1);
        forgetPast(at);
        if (match.entry.soft) {
          softTried.add(softKey);
        }
        return { cut: { at, match }, safe: released, kept };
      }
      const safe = done ? text.length : Math.max(released, Math.min(acceptFrom, text.length), text.length - hold);
      return { cut: null, safe: Math.max(released, safe), kept };
    },
    cuts: (): number => cutCount,
  };
}
