// A backtracking phrase ban over a growing reply, the algorithm without the network: the reply is held back until it
// can no longer be the start of a listed phrase, and a listed phrase that appears is answered with a cut point the
// caller regenerates from. A soft entry is cut once per position and kept when the model writes it again; a hard entry
// is cut until a per-position or per-reply cap accepts it.
//
// Matching reads text in its normal form ({@link normalizePhrase}): case folded, every quote variant straight, every
// whitespace run one space. A phrase needs a word boundary at an end that is a letter or digit, so "ban" never matches
// inside "banana". Each folded unit keeps the offset of the caller's unit it came from, so a match offset is an offset
// into the caller's own text.
//
// A kept match never ends the scan of the text before it: a longer phrase that started earlier may still be growing
// around it, and is cut once it is whole. Only a position every listed phrase has settled at is passed for good.
//
// PURE: no I/O, no clock. The caller owns the reply text and how much of it has left for the reader (`released`); a
// match that starts in released text is kept, because what a reader saw is never taken back.

/** The folded units held back beyond the longest phrase: the whitespace a cut moves back over and the one unit that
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
  readonly kept: readonly Kept<E>[];
}

export interface PhraseBanLimits {
  /** Cuts in one reply; past it every match is kept. */
  readonly maxCuts: number;
  /** Cuts at one position; past it that position's match is kept. */
  readonly maxCutsPerPosition: number;
}

export interface PhraseBan<E extends PhraseBanEntry> {
  /** Check the whole reply so far. Successive calls are one reply growing: after a returned cut the caller truncates
   *  its text to a point at or after `cut.at` and at or before `cut.match.start`, and checks again as the reply grows.
   *  `done` = the reply is finished, so a phrase that ends the text is settled. */
  readonly check: (text: string, done: boolean, released: number) => PhraseCheck<E>;
  /** Cuts made so far. */
  readonly cuts: () => number;
}

// Every single and double quote variant, read straight.
const QUOTE_FOLDS: ReadonlyMap<string, string> = new Map([
  ["\u2018", "'"],
  ["\u2019", "'"],
  ["\u201B", "'"],
  ["\u02BC", "'"],
  ["\u201C", '"'],
  ["\u201D", '"'],
  ["\u201E", '"'],
  ["\u201F", '"'],
]);
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const SPACE_UNIT = /\s/u;
const SPACE = " ";

// One code point in normal form. Upper then lower case is the full case fold ("ß" folds to "ss"), which lower case
// alone misses.
function foldCodePoint(char: string): string {
  if (SPACE_UNIT.test(char)) {
    return SPACE;
  }
  return QUOTE_FOLDS.get(char) ?? char.toUpperCase().toLowerCase();
}

// A text in normal form, each folded unit beside the offset of the caller's code point it came from and the offset
// after that code point.
interface Folded {
  readonly text: string;
  readonly from: readonly number[];
  readonly to: readonly number[];
}

function foldText(text: string): Folded {
  let folded = "";
  const from: number[] = [];
  const to: number[] = [];
  let offset = 0;
  for (const char of text) {
    const next = offset + char.length;
    for (const unit of foldCodePoint(char)) {
      // A whitespace run is one space.
      if (unit !== SPACE || !folded.endsWith(SPACE)) {
        folded += unit;
        from.push(offset);
        to.push(next);
      }
    }
    offset = next;
  }
  return { text: folded, from, to };
}

/** A phrase as matching reads it: case folded, every quote straight, each whitespace run one space, trimmed. Two phrases
 *  with one normal form are one phrase. */
export function normalizePhrase(phrase: string): string {
  return foldText(phrase).text.trim();
}

function isWordUnit(unit: string): boolean {
  return LETTER_OR_DIGIT.test(unit);
}

// One phrase at one offset, as a set key.
function positionKey(at: number, phrase: string): string {
  return `${String(at)}${SPACE}${phrase}`;
}

function positionOf(key: string): number {
  return Number(key.slice(0, key.indexOf(SPACE)));
}

// One kept match with why it was kept.
interface Kept<E extends PhraseBanEntry> {
  readonly match: PhraseMatch<E>;
  readonly reason: PhraseKeepReason;
}

// One check's reading of the text: the text, its normal form, where the scan starts in it, and the caller's facts.
interface Scan {
  readonly text: string;
  readonly folded: Folded;
  readonly from: number;
  readonly done: boolean;
  readonly released: number;
}

interface Listed<E extends PhraseBanEntry> {
  readonly folded: string;
  readonly entry: E;
  readonly wordStart: boolean;
  readonly wordEnd: boolean;
}

// Whether a candidate at folded offset `start` is a match: its folded units agree, and each word end of the phrase meets
// a boundary. `null` = the text ends before the end boundary is settled.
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
    const folded = normalizePhrase(entry.phrase);
    return folded.length === 0 ? [] : [{ folded, entry, wordStart: isWordUnit(folded.charAt(0)), wordEnd: isWordUnit(folded.at(-1) ?? "") }];
  });
  // Longest first, so of two phrases that start at one place the longer one is the match.
  listed.sort((left, right) => right.folded.length - left.folded.length);
  const byFirst = Map.groupBy(listed, (item) => item.folded.charAt(0));
  const longest = listed.reduce((max, item) => Math.max(max, item.folded.length), 0);
  const hold = longest + PHRASE_BAN_MARGIN;

  // Every position before this offset is settled: each phrase that could start there is whole, and was cut or kept.
  // A kept match never moves it, because a longer phrase that started earlier may still be growing around the kept one.
  let scanFrom = 0;
  let cutCount = 0;
  const attempts = new Map<number, number>();
  const softTried = new Set<string>();
  // The matches already kept, by start and phrase, so a rescan of held text never reports one twice.
  const keptAt = new Set<string>();
  // The ends of the kept matches still in the text, so a later cut moving back over whitespace stops at one.
  const keptEnds: number[] = [];

  // The first settled match at or after folded offset `from` that was not kept. A phrase that runs to the end of
  // unfinished text is not settled yet.
  const firstMatch = (folded: Folded, from: number, done: boolean): PhraseMatch<E> | null => {
    for (let start = from; start < folded.text.length; start += 1) {
      const origin = folded.from[start] ?? 0;
      for (const item of byFirst.get(folded.text.charAt(start)) ?? []) {
        if (matchesAt(folded.text, start, item, done) === true && !keptAt.has(positionKey(origin, item.entry.phrase))) {
          return { start: origin, end: folded.to[start + item.folded.length - 1] ?? origin, entry: item.entry };
        }
      }
    }
    return null;
  };

  // Forget the cuts and keeps past `at`: they belonged to text that is being thrown away.
  const forgetPast = (at: number): void => {
    for (const position of [...attempts.keys()]) {
      if (position > at) {
        attempts.delete(position);
      }
    }
    for (const keys of [softTried, keptAt]) {
      for (const key of [...keys]) {
        if (positionOf(key) > at) {
          keys.delete(key);
        }
      }
    }
    keptEnds.splice(0, keptEnds.length, ...keptEnds.filter((end) => end <= at));
    scanFrom = Math.min(scanFrom, at);
  };

  const keptEndBefore = (start: number): number => keptEnds.reduce((floor, end) => (end <= start ? Math.max(floor, end) : floor), 0);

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

  // The first match from folded offset `from` to cut now, each match before it that is kept pushed onto `kept`.
  const nextCut = ({ text, folded, from, done, released }: Scan, kept: Kept<E>[]): PhraseCut<E> | null => {
    for (;;) {
      const match = firstMatch(folded, from, done);
      if (match === null) {
        return null;
      }
      // Never back into released text, nor over the end of a match kept before this one.
      const at = cutPointOf(text, match.start, Math.max(released, keptEndBefore(match.start)));
      const softKey = positionKey(at, match.entry.phrase);
      const reason = keepReason(match, at, released, softKey);
      if (reason === null) {
        cutCount += 1;
        attempts.set(at, (attempts.get(at) ?? 0) + 1);
        forgetPast(at);
        if (match.entry.soft) {
          softTried.add(softKey);
        }
        return { at, match };
      }
      kept.push({ match, reason });
      keptAt.add(positionKey(match.start, match.entry.phrase));
      keptEnds.push(match.end);
    }
  };

  return {
    check: (text, done, released): PhraseCheck<E> => {
      const folded = foldText(text);
      // The caller's offset of the folded unit `units` back from the end of the folded text.
      const offsetBack = (units: number): number => folded.from[folded.text.length - units] ?? 0;
      const unscanned = folded.from.findIndex((offset) => offset >= scanFrom);
      const kept: Kept<E>[] = [];
      const cut = nextCut({ text, folded, from: unscanned === -1 ? folded.text.length : unscanned, done, released }, kept);
      if (cut !== null) {
        return { cut, safe: released, kept };
      }
      // A position settles once every listed phrase starting there is whole and its end boundary is known.
      if (folded.text.length > longest) {
        scanFrom = Math.max(scanFrom, offsetBack(longest));
      }
      const held = folded.text.length > hold ? offsetBack(hold) : 0;
      return { cut: null, safe: Math.max(released, done ? text.length : held), kept };
    },
    cuts: (): number => cutCount,
  };
}
