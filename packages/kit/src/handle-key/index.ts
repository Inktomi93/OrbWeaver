// The handle comparison key (D257): two handles with one key look alike, so they are one handle. Every
// `users.handle` writer compares on it and `users.handle_key` stores it; the handle a user sees is never folded.
//
// The separator lookalike predicate (`showsLookalikeOf`): whether a label shows a code point that reads as a given
// mark, so an admin provider label cannot draw the picker's ` · ` separator and pass a host off as the server.

import type { HandleKey } from "#ids";
import { castId } from "#ids";
import { CASE_FOLDING, CONFUSABLE_PROTOTYPES, DEFAULT_IGNORABLE, SCRIPT_CODES } from "./unicode-data.ts";

const HEX_RADIX = 16;
// Controls, format characters, line and paragraph separators, and every space but U+0020: each is invisible,
// breaks the line a handle is shown on, or displays as a blank a reader cannot tell from a plain space.
const UNSEEN_OR_BREAKING = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}[\p{Zs}--\x20]]/v;
// Symbols that render as nothing: the Braille blank and the musical null notehead. Refused anywhere in a handle,
// since `admin` with one appended displays as `admin` under another key.
const BRAILLE_PATTERN_BLANK = 0x28_00;
const MUSICAL_SYMBOL_NULL_NOTEHEAD = 0x1_d1_59;
const BLANK_RENDERING: ReadonlySet<string> = new Set([BRAILLE_PATTERN_BLANK, MUSICAL_SYMBOL_NULL_NOTEHEAD].map((cp) => String.fromCodePoint(cp)));
const VISIBLE = /\S/u;
const SPACE = " ";
// HTML collapses a run of spaces to one, so `ad  min` displays as `ad min`.
const SPACE_RUN = SPACE.repeat(2);

// The longest handle any writer accepts, in code points. The key normalizes, and NFKC/NFD over a long run of
// combining marks is quadratic, so every boundary refuses a longer handle before a key is computed.
const HANDLE_MAX_CODE_POINTS = 64;

/** Whether a handle is within {@link HANDLE_MAX_CODE_POINTS}, counted without normalizing it. */
export function withinHandleLength(text: string): boolean {
  let count = 0;
  for (const _ of text) {
    count += 1;
    if (count > HANDLE_MAX_CODE_POINTS) {
      return false;
    }
  }
  return true;
}

interface Tables {
  readonly fold: ReadonlyMap<string, string>;
  readonly prototype: ReadonlyMap<string, string>;
  readonly ignorable: readonly (readonly [number, number])[];
}

let tables: Tables | undefined;

function codePoints(hexes: string): string {
  return String.fromCodePoint(...hexes.split(" ").map((hex) => Number.parseInt(hex, HEX_RADIX)));
}

function mapping(lines: readonly string[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const entry of lines.join(";").split(";")) {
    const [source = "", target = ""] = entry.split(">");
    out.set(codePoints(source), codePoints(target));
  }
  return out;
}

function loaded(): Tables {
  tables ??= {
    fold: mapping(CASE_FOLDING),
    prototype: mapping(CONFUSABLE_PROTOTYPES),
    ignorable: DEFAULT_IGNORABLE.join(";")
      .split(";")
      .map((range) => {
        const [first = "", last = first] = range.split("-");
        return [Number.parseInt(first, HEX_RADIX), Number.parseInt(last, HEX_RADIX)] as const;
      }),
  };
  return tables;
}

// Unicode full case folding (CaseFolding.txt statuses C and F).
function caseFold(text: string, { fold }: Tables): string {
  let out = "";
  for (const char of text) {
    out += fold.get(char) ?? char;
  }
  return out;
}

function isDefaultIgnorable(char: string, { ignorable }: Tables): boolean {
  const cp = char.codePointAt(0) ?? 0;
  return ignorable.some(([first, last]) => cp >= first && cp <= last);
}

// UTS 39 internalSkeleton: NFD, drop default-ignorables, map each code point to its prototype, NFD again.
function skeleton(text: string, data: Tables): string {
  let out = "";
  for (const char of text.normalize("NFD")) {
    if (!isDefaultIgnorable(char, data)) {
      out += data.prototype.get(char) ?? char;
    }
  }
  return out.normalize("NFD");
}

// One pass: NFKC, the skeleton of the upper-cased form, case fold, the skeleton again, case fold.
function keyPass(text: string, data: Tables): string {
  const capitals = skeleton(text.normalize("NFKC").toUpperCase(), data);
  return caseFold(skeleton(caseFold(capitals, data), data), data);
}

/**
 * The comparison key of a handle: two passes of NFKC, the confusable skeleton of the upper-cased form, case
 * fold, the skeleton again and case fold.
 *
 * @remarks
 * Plain NFKC-fold-skeleton misses a capital look-alike: folding turns Cyrillic `Н` (prototype `H`) into `н`
 * (prototype `ʜ`), so `Нost` and `host` would differ. The first skeleton sees capitals and the second sees
 * lowercase-only look-alikes such as `ɑ`; the folds between make the key case-insensitive. One pass is not
 * idempotent (`ɪ` reaches `i`, which the next pass takes to `l`), so the key is two passes, which is. The
 * skeleton is UTS 39 `internalSkeleton`, which equals `skeleton` for text with no right-to-left letters; a
 * handle that mixes directions compares in logical order, not display order. Keys are comparable only under
 * one Unicode version (`unicode-data.ts`).
 */
export function handleKey(text: string): HandleKey {
  const data = loaded();
  return castId<HandleKey>(keyPass(keyPass(text, data), data));
}

// A code point's compatibility decomposition, each part mapped to its confusable prototype, in canonical order.
function lookalikeOf(char: string, data: Tables): string {
  let out = "";
  for (const part of char.normalize("NFKD")) {
    out += data.prototype.get(part) ?? part;
  }
  return out.normalize("NFD");
}

/**
 * Whether `text` shows `mark` or a look-alike of it: some code point of `text`, under compatibility decomposition and
 * the UTS 39 confusable prototypes, draws the prototype of `mark`.
 *
 * @remarks
 * `mark` is one code point whose prototype does not decompose. Each code point of `text` decomposes on its own, so
 * the cost stays linear in the text: normalizing a whole text is quadratic over a long run of combining marks, and a
 * request body may hold megabytes of them. Decomposing alone misses nothing, because composition only ever produces a
 * code point that decomposes, never such a prototype.
 */
export function showsLookalikeOf(text: string, mark: string): boolean {
  const data = loaded();
  const target = lookalikeOf(mark, data);
  for (const char of text) {
    if (lookalikeOf(char, data).includes(target)) {
      return true;
    }
  }
  return false;
}

// UTS 39 section 5.1: Common and Inherited characters take any script, and Han, Hiragana, Katakana, Hangul and
// Bopomofo resolve to the writing systems they combine into.
const ANY_SCRIPT: ReadonlySet<string> = new Set(["Zyyy", "Zinh"]);
const UNASSIGNED = "Zzzz";
const WRITING_SYSTEMS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Hani", ["Hanb", "Jpan", "Kore"]],
  ["Hira", ["Jpan"]],
  ["Kana", ["Jpan"]],
  ["Hang", ["Kore"]],
  ["Bopo", ["Hanb"]],
]);
// UTS 39 highly restrictive: Latin may also combine with one of these writing systems.
const LATIN = "Latn";
const LATIN_PARTNERS: readonly string[] = ["Jpan", "Kore", "Hanb"];

let scriptMatchers: readonly (readonly [string, RegExp])[] | undefined;
const scriptsByChar = new Map<string, ReadonlySet<string>>();

// A code point's Script_Extensions, augmented with the writing systems it resolves to, from the engine's
// Unicode data (the same version as `unicode-data.ts`).
function scriptsOf(char: string): ReadonlySet<string> {
  const known = scriptsByChar.get(char);
  if (known !== undefined) {
    return known;
  }
  scriptMatchers ??= SCRIPT_CODES.join(";")
    .split(";")
    .map((code) => [code, new RegExp(`^\\p{scx=${code}}$`, "u")] as const);
  const scripts = new Set<string>();
  for (const [code, matcher] of scriptMatchers) {
    if (matcher.test(char)) {
      scripts.add(code);
      for (const system of WRITING_SYSTEMS.get(code) ?? []) {
        scripts.add(system);
      }
    }
  }
  scriptsByChar.set(char, scripts);
  return scripts;
}

/**
 * Whether a handle may be written at all (D257), checked by every handle writer before its key: it is within
 * {@link HANDLE_MAX_CODE_POINTS}; it holds no default-ignorable code point, control, format character, line or
 * paragraph separator, space other than U+0020, or blank-rendering symbol; it neither starts nor ends with a
 * space and holds no two in a row; it holds a code point outside White_Space; and its NFKC form meets the
 * UTS 39 highly restrictive profile, one script, or Latin with Japanese, Korean or Chinese writing; Common and Inherited characters (digits, punctuation,
 * marks) fit any script, and an unassigned code point never fits. A mixed-script handle can spell a
 * look-alike the confusable data does not map.
 */
export function admitsHandle(text: string): boolean {
  if (!withinHandleLength(text)) {
    return false;
  }
  // The key drops a default-ignorable, so a bidi override reorders what a reader sees while the key keeps the
  // logical order: `nimda` behind a right-to-left override displays as `admin` and keys apart from it. An edge
  // space displays as nothing, so `admin ` would sit beside `admin` under another key.
  const data = loaded();
  if (UNSEEN_OR_BREAKING.test(text) || Array.from(text).some((char) => isDefaultIgnorable(char, data) || BLANK_RENDERING.has(char))) {
    return false;
  }
  if (text.startsWith(SPACE) || text.endsWith(SPACE) || text.includes(SPACE_RUN) || !VISIBLE.test(text)) {
    return false;
  }
  const scripted = Array.from(text.normalize("NFKC"))
    .map(scriptsOf)
    .filter((scripts) => ![...scripts].every((code) => ANY_SCRIPT.has(code)));
  if (scripted.some((scripts) => scripts.has(UNASSIGNED))) {
    return false;
  }
  const common = scripted.reduce<ReadonlySet<string> | null>((acc, scripts) => (acc === null ? scripts : acc.intersection(scripts)), null);
  if (common === null || common.size > 0) {
    return true;
  }
  const coveredBy = (allowed: ReadonlySet<string>): boolean => scripted.every((scripts) => [...scripts].some((code) => allowed.has(code)));
  return LATIN_PARTNERS.some((partner) => coveredBy(new Set([LATIN, partner])));
}
