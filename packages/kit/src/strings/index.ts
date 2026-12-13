// String primitives shared across layers.
//
// Regex escaping is the platform's `RegExp.escape` (browser-baseline, so kit stays isomorphic). It
// escapes a strict SUPERSET of the classic set (`$()*+.?[\]^{|}`; the platform adds control/whitespace,
// `/`, the other punctuators, and a leading alnum as `\xHH`), so a regex built from it is match-identical
// to a classic escape and byte-different. Never mint an `escapeRegExp`; no check refuses one.
import { readOwnKey } from "#objects";

// ── the Unicode word-character class ─────────────────────────────────
// THE ONE ANSWER TO "IS THIS CHARACTER PART OF A WORD". Homed here, not in any of its consumers, because
// it is a pure text primitive with three of them across two unrelated modules (`#speaker-label`'s label
// stripper and name matchers, `#world-info`'s literal key compile) — the same reason `escapeRegExp` lived
// here before the platform took it over. Every spelling it replaced was wrong in its own direction:
//   · `\b` is defined over ASCII `\w` REGARDLESS of the `u` flag, so a name ending in a CJK character, an
//     accented letter or an emoji has no boundary to assert at an ordinary name/space transition and the
//     match simply FAILS (`@Аня` resolved to nothing on every human turn);
//   · an ASCII-only test (`[a-z0-9]`) has the opposite failure — every non-ASCII neighbour reads as a
//     SEPARATOR, so a short Unicode name matches inside a longer Unicode word (`Аня` inside `Анятолия`);
//   · and omitting `\p{M}` makes a DECOMPOSED letter end a word: `café` written as `cafe`+U+0301 puts a
//     combining mark at the boundary, so `caféann` matched the key `ann` and `caféAnn:` had `Ann: ` cut
//     out of the middle of the word. In many scripts a mark IS part of the letter.
// CLASS BYTES, not a compiled RegExp: every consumer interpolates it into a per-name/per-key pattern, and
// the pattern must be compiled with `u` for the property escapes to mean anything. A consumer that needs
// MORE than a word character at its boundary (markdown emphasis, `_`) adds those bytes at its own site.
export const UNICODE_WORD_CHARS = "\\p{L}\\p{N}\\p{M}";

// ── a NUL is not text ────────────────────────────────────────────────────────────────────────────────
// THE ONE HOME of the rule that a NUL is not text in this app. SQLite's text functions stop at a NUL (`length()` counts
// only what precedes it, `LIKE` cannot match past it), so the db's text column removes every NUL on its way to the driver, written or compared,
// and every text identity (`stableStringify`'s hashes) removes it too, so a hash describes the text that is stored.
const NUL = "\u0000";

/** The text with every NUL removed. */
export function withoutNul(text: string): string {
  return text.replaceAll(NUL, "");
}

// ── the empty value ──────────────────────────────────────────────────────────────────────────────────
// THE ONE GLYPH for a value that is missing: an unrecorded amount, an unset datum, an absent rank. A figure that
// was measured and came out zero is `0`, never this. A screen reader reads the bare dash as nothing or as a
// punctuation name, so a surface that renders it as an element names it `NO_VALUE_NAME` (`NoValue` in `@orb/ui/text`).

/** The glyph a missing value prints. */
export const NO_VALUE = "—";
/** What assistive technology says for {@link NO_VALUE}. */
export const NO_VALUE_NAME = "No value";

/** `text` for a sink that is read aloud rather than seen (an `aria-label`, a chart's text table): each {@link NO_VALUE} in it says its name. */
export function spokenText(text: string): string {
  return text.replaceAll(NO_VALUE, NO_VALUE_NAME);
}

// ── byte sizes ───────────────────────────────────────────────────────────────────────────────────────
// The ONE human byte-size formatter. It had two byte-identical spellings (`@orb/ui/file-dropzone`'s cap
// hint and `features/databank`'s row subtitle) before the per-chat document rack needed a third; a pure,
// zero-I/O, zero-domain function with three consumers is a kit primitive by the placement rule, and one
// home is what keeps "24.5 KB" from becoming "24.5 KB" in one pane and "25.1 KB" in the next.

const BYTES_PER_UNIT = 1024;
const SIZE_UNITS = ["B", "KB", "MB", "GB"] as const;
const ONE_DECIMAL = 10;

// ── the numeric boundary both formatters share ───────────────────────────────────────────────
// Every caller of both functions below hands over a SERVER-SUPPLIED count — a stored `byteSize`, a chunk
// or token tally. A non-finite value there is a bug upstream, and the un-guarded versions laundered it
// into a string that reads exactly like a real measurement ("NaN B", "Infinity GB", "-1024 B" for a
// negative that never entered the unit loop). REFUSAL, not laundering: the failure mode is `RangeError`,
// matching `@orb/kit/bounded-ring`'s existing capacity guard so the whole family fails one way.

function assertDisplayableCount(fn: string, value: number, allowNegative: boolean): void {
  if (!Number.isFinite(value) || (!allowNegative && value < 0)) {
    throw new RangeError(`${fn}: expected a finite ${allowNegative ? "" : "non-negative "}number, got ${value}`);
  }
}

/** Human byte size (binary-scale steps, one decimal, locale-agnostic): 0 B · 512 B · 24.5 KB · 3.1 MB.
 *  Sub-KB sizes stay whole (a "0.5 KB" reads worse than "512 B"); GB is the ceiling — nothing this app
 *  stores is measured in TB. Throws `RangeError` on a non-finite or negative size (no stored byte count
 *  can be either, so the value is a defect and belongs loud rather than rendered). */
export function formatBytes(bytes: number): string {
  assertDisplayableCount("formatBytes", bytes, false);
  if (bytes < BYTES_PER_UNIT) {
    return `${bytes} B`;
  }
  let value = bytes;
  let unitIndex = 0;
  while (value >= BYTES_PER_UNIT && unitIndex < SIZE_UNITS.length - 1) {
    value /= BYTES_PER_UNIT;
    unitIndex += 1;
  }
  const rounded = Math.round(value * ONE_DECIMAL) / ONE_DECIMAL;
  return `${rounded} ${SIZE_UNITS[unitIndex] ?? "GB"}`;
}

// ── grouped digits ───────────────────────────────────────────────────────────────────────────────────
// THE ONE THOUSANDS GROUPER, by the same placement rule `formatBytes` above states, and lifted for the
// same reason on the same evidence.
//
// IT WAS DELIBERATELY NOT LIFTED, AND THAT RULING'S OWN CRITERION IS WHAT CHANGED. `databank-model.ts`
// recorded it verbatim — *"Same spelling as the assembly panel's own `formatCount`, deliberately not
// lifted into a shared home for two call sites in different features"* — and
// `character-facet-list.tsx` tracked the count in prose: *"so the three hand-rolled thousands-groupers on
// the tree stay at three."* Both are COUNT arguments, and a fourth and a fifth in a THIRD
// feature (the character context band's token chip and the editor's save-bar census, which the review
// caught printing `1257 tokens` and `1257 total · 1017 permanent` — four-digit runs with no separator read
// as ids). Three call sites is `formatBytes`'s own stated threshold. The ruling survives; its input moved.
//
// `.toLocaleString()` stays out of display code (un-memoized Intl by the back door), so
// this is the hand-rolled spelling all three sites already shared, verbatim.
//
// THE REGEX GROUPS AN INTEGER RUN, NOT A NUMBER. `\B(?=(\d{3})+(?!\d))` is anchored on digit runs alone,
// so applied to the whole `String(value)` it grouped the FRACTIONAL digits too and `1234.5678` read
// `1,234.5,678` (the one wrong-output defect in that row, and the function had no direct test at
// all). The fix is positional, not a new engine: split the sign and the fraction off, group only the
// integer run, reassemble. `.toLocaleString()`/`Intl.NumberFormat` stay out of display code
// (un-memoized Intl by the back door), so the hand-rolled spelling stays.

/** Group a count for display, locale-agnostically: `1170` → `1,170`, `999` → `999`, `-1234` → `-1,234`,
 *  `1234.5678` → `1,234.5678` (the fraction is never grouped). The house separator is the comma — one
 *  convention, so a token count reads the same in the band, the save bar and the bank. Throws
 *  `RangeError` on a non-finite count, for the reason stated above {@link formatBytes}. */
export function groupThousands(value: number): string {
  assertDisplayableCount("groupThousands", value, true);
  const text = String(value);
  const negative = text.startsWith("-");
  const unsigned = negative ? text.slice(1) : text;
  const dot = unsigned.indexOf(".");
  const whole = dot === -1 ? unsigned : unsigned.slice(0, dot);
  const fraction = dot === -1 ? "" : unsigned.slice(dot);
  return `${negative ? "-" : ""}${groupDigitRuns(whole)}${fraction}`;
}

// A count read back as people type it off a model page: grouped by comma, space or underscore ("1,000,000",
// "128 000"), or shortened with k or m ("128k", "1.5m"). The shortened form may carry a fraction as long as the
// whole count it names is an integer.
const THOUSAND = 1000;
const MILLION = 1_000_000;
const COUNT_SCALES: ReadonlyMap<string, number> = new Map([
  ["k", THOUSAND],
  ["m", MILLION],
]);
const TYPED_COUNT = /^(\d+(?:\.\d+)?)([km]?)$/u;
const COUNT_GROUPING = /[,_\s]/gu;
// Scaling a decimal lands a hair off the integer it names (1.1 × 1000 is 1100.0000000000002).
const SCALE_SLACK = 1e-6;

/** The whole count above zero that `raw` names, the inverse of {@link groupThousands} plus the `k`/`m` short forms;
 *  `undefined` for anything else (empty, zero, negative, a fraction of one, words). */
export function parseCount(raw: string): number | undefined {
  const match = TYPED_COUNT.exec(raw.toLowerCase().replace(COUNT_GROUPING, ""));
  if (match === null) {
    return;
  }
  const [, digits = "", unit = ""] = match;
  const value = Number(digits) * (COUNT_SCALES.get(unit) ?? 1);
  const whole = Math.round(value);
  return Math.abs(value - whole) < SCALE_SLACK && Number.isSafeInteger(whole) && whole > 0 ? whole : undefined;
}

// ── dollar amounts ───────────────────────────────────────────────────────────────────────────────────
// The ONE USD formatter, lifted from the stats view-model when the connection editor's account balance
// became its second feature (AGENTS.md: a second copy of a helper is a defect). `null` is an amount nobody
// recorded, never zero, so it renders the em dash rather than `$0.00`.

const USD_PRECISION = 2;
/** Below this the two-decimal form is all zeros, so the sub-cent arm keeps four and real charges differ. */
const SUB_CENT = 0.01;
const SUB_CENT_PRECISION = 4;

/** A USD figure: `—` unrecorded · `$1.23` · `$0.0037` below a cent · `-$1.20` overspent. Throws
 *  `RangeError` on a non-finite amount, for the reason stated above {@link formatBytes}. */
export function formatUsd(amount: number | null): string {
  if (amount === null) {
    return NO_VALUE;
  }
  assertDisplayableCount("formatUsd", amount, true);
  const sign = amount < 0 ? "-" : "";
  const size = Math.abs(amount);
  return `${sign}$${size > 0 && size < SUB_CENT ? size.toFixed(SUB_CENT_PRECISION) : size.toFixed(USD_PRECISION)}`;
}

// ── free labels ──────────────────────────────────────────────────────────────────────────────────────
// A user-visible name that must not collide with a sibling's: a connection label, a stored key's label.
// The suffix counts from 2 so the first copy reads as the second of its name.

/** `base` when it is free, else `base (2)`, `base (3)`… — the first spelling not in `taken`. */
export function nextFreeLabel(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) {
    return base;
  }
  let n = 2;
  while (taken.includes(`${base} (${String(n)})`)) {
    n += 1;
  }
  return `${base} (${String(n)})`;
}

// The ` (N)` nextFreeLabel appends; its count starts at 2, and only a trailing count matches.
const FREE_LABEL_SUFFIX = /\s\(\d+\)$/u;

/** The base a {@link nextFreeLabel} result was minted from: the label with its trailing ` (N)` count removed. */
export function stripLabelSuffix(label: string): string {
  return label.replace(FREE_LABEL_SUFFIX, "");
}

// ── free names ───────────────────────────────────────────────────────────────────────────────────────
// The file-manager convention for a row minted under a name the user did not type (a copy, a promotion, an
// import landing beside a different row of the same name): the first row keeps the bare name, every later
// collision gets " 2", " 3", … The scan is over the owner's own names only.

/** The first ordinal a colliding mint takes — the original row is the un-numbered one. */
const FIRST_FREE_ORDINAL = 2;

/** `base` when it is free, else the lowest `"<base> <n>"` (n ≥ 2) not in `taken`. A gap is reused: the
 *  scan wants the lowest FREE ordinal, not the count plus one. */
export function nextFreeName(base: string, taken: Iterable<string>): string {
  const used = taken instanceof Set ? taken : new Set(taken);
  if (!used.has(base)) {
    return base;
  }
  let ordinal = FIRST_FREE_ORDINAL;
  while (used.has(`${base} ${String(ordinal)}`)) {
    ordinal += 1;
  }
  return `${base} ${String(ordinal)}`;
}

// The ` N` nextFreeName appends; only a trailing count matches.
const FREE_NAME_SUFFIX = /\s\d+$/u;

/** The base a {@link nextFreeName} result was minted from: the name with its trailing ` N` count removed. */
export function stripNameSuffix(name: string): string {
  return name.replace(FREE_NAME_SUFFIX, "");
}

// ── file names ───────────────────────────────────────────────────────────────────────────────────────
const PATH_SEPARATOR = /[/\\]/u;
const FILE_EXTENSION = /\.[^.]+$/u;

/** The last path segment of `filename` without its final extension, trimmed; `""` when nothing remains. */
export function fileStem(filename: string): string {
  const base = filename.split(PATH_SEPARATOR).pop() ?? filename;
  return base.replace(FILE_EXTENSION, "").trim();
}

// ── XML character references ─────────────────────────────────────────────────────────────────────────
// ONE decoder for the XML text the extraction loaders and the caption scraper read (docx runs, EPUB OPF
// titles and hrefs, YouTube timedtext cues).
const XML_NAMED_ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as const satisfies Readonly<Record<string, string>>;
const XML_REFERENCE = /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;

const MAX_CODE_POINT = 1_114_111;
/** The XML 1.0 `Char` production — NUL, lone surrogates and most C0 controls are not in it, so a reference to
 *  one is left as written rather than minted into the text. */
const XML_CHAR = /^[\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]$/u;

function isXmlChar(codePoint: number): boolean {
  return codePoint <= MAX_CODE_POINT && XML_CHAR.test(String.fromCodePoint(codePoint));
}

/** Decode the five predefined XML entities plus decimal (`&#39;`) and hex (`&#x27;`) character references in
 *  ONE pass, so `&amp;lt;` yields `&lt;`, never `<`. Anything else — an unknown entity, an unterminated
 *  reference, a reference to a non-`Char` — stays literal. */
export function decodeXmlText(raw: string): string {
  return raw.replace(XML_REFERENCE, (match, named: string | undefined, decimal: string | undefined, hex: string | undefined) => {
    if (named !== undefined) {
      return readOwnKey(XML_NAMED_ENTITIES, named) ?? match;
    }
    const codePoint = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number.parseInt(decimal, 10);
    return isXmlChar(codePoint) ? String.fromCodePoint(codePoint) : match;
  });
}

// ── length-preserving blanks ─────────────────────────────────────────────────────────────────────────
// Masking text so a scanner skips it while every offset and line still names the authored position. One
// space per UTF-16 unit: a `u`-flag match is a whole code point, and an astral one (an emoji) is two units.
const BLANK = " ";

/** `text` with every character but a newline replaced by spaces, keeping its UTF-16 length. */
export function blankText(text: string): string {
  return text.replace(/[^\n]/gu, (char) => BLANK.repeat(char.length));
}

// ── linear edge trims and tag spans ──────────────────────────────────────────────────────────────────
// `/x+$/` and `/<[^>]*>/` go quadratic on a long run of `x` or of `<` with no terminator: the engine retries the
// match from every start inside the run. These scan once, so a run in model or card text costs its length.

/** What a trim drops: a string lists the characters (single UTF-16 units), a function judges one character. */
export type TrimSet = string | ((char: string) => boolean);

/** One whitespace character, exactly `\s` (and what `String.prototype.trim` strips). */
export function isSpaceChar(char: string): boolean {
  return char.trim() === "";
}

function drops(set: TrimSet, char: string): boolean {
  return typeof set === "string" ? set.includes(char) : set(char);
}

/** `text` without its trailing characters that `set` drops: `replace(/[set]+$/u, "")`, in linear time. */
export function trimEndWhile(text: string, set: TrimSet): string {
  let end = text.length;
  while (end > 0 && drops(set, text.charAt(end - 1))) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** `text` without its leading characters that `set` drops: `replace(/^[set]+/u, "")`. */
export function trimStartWhile(text: string, set: TrimSet): string {
  let start = 0;
  while (start < text.length && drops(set, text.charAt(start))) {
    start += 1;
  }
  return text.slice(start);
}

/** `text` without leading and trailing characters that `set` drops: `replace(/^[set]+|[set]+$/g, "")`. */
export function trimEdgesWhile(text: string, set: TrimSet): string {
  return trimEndWhile(trimStartWhile(text, set), set);
}

/** Replaces every `<…>` span with `replacement`: `replace(/<[^>]*>/g, r)` when `allowEmpty`, else `replace(/<[^>]+>/g, r)`
 *  (a `<>` is left alone). An opener with no `>` after it ends the scan, since no later opener has one either. */
export function replaceAngleSpans(text: string, replacement: string, allowEmpty: boolean): string {
  let out = "";
  let copied = 0;
  let search = 0;
  while (true) {
    const open = text.indexOf("<", search);
    const close = open === -1 ? -1 : text.indexOf(">", open + 1);
    if (close === -1) {
      return out + text.slice(copied);
    }
    if (close === open + 1 && !allowEmpty) {
      search = open + 1;
      continue;
    }
    out += text.slice(copied, open) + replacement;
    copied = close + 1;
    search = copied;
  }
}

const ASCII_WORD = /\w/u;
const GROUP_WIDTH = 3;

/** `text.replace(/\B(?=(\d{3})+(?!\d))/g, ",")` in linear time, on any string: a comma goes before a digit that has a
 *  word character ahead of it and a multiple of three digits left in its run. */
export function groupDigitRuns(text: string): string {
  let out = "";
  let index = 0;
  while (index < text.length) {
    const char = text.charAt(index);
    if (char < "0" || char > "9") {
      out += char;
      index += 1;
      continue;
    }
    let end = index;
    while (end < text.length && text.charAt(end) >= "0" && text.charAt(end) <= "9") {
      end += 1;
    }
    for (let at = index; at < end; at += 1) {
      const open = at > 0 && (end - at) % GROUP_WIDTH === 0 && (at > index || ASCII_WORD.test(text.charAt(at - 1)));
      out += open ? `,${text.charAt(at)}` : text.charAt(at);
    }
    index = end;
  }
  return out;
}

/** A signed integer delta for a momentum bar-end label: `+5` · `-3` · `0`. The sign lives only in this label. */
export function formatSignedDelta(n: number): string {
  return n > 0 ? `+${n}` : String(n);
}

/** A lower-case machine token or message with its first letter raised, for a value the reader reads as prose. */
export function sentenceCase(value: string): string {
  return value === "" ? value : `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

// ── text a backend can always embed ─────────────────────────────────────────────────────────────────
// A backend skips blank text (it has no vector), so only text that is not blank is promised a vector back. The brand is
// minted only for a literal `tsc` has read as not blank.
declare const nonBlankBrand: unique symbol;
/** Text with a character that is not whitespace, minted by {@link nonBlankLiteral}. */
export type NonBlankText = string & { readonly [nonBlankBrand]: true };

// What `String.prototype.trim` removes: the whitespace and the line terminators.
const TRIMMED = [
  " ",
  "\t",
  "\n",
  "\v",
  "\f",
  "\r",
  "\u00A0",
  "\u1680",
  "\u2000",
  "\u2001",
  "\u2002",
  "\u2003",
  "\u2004",
  "\u2005",
  "\u2006",
  "\u2007",
  "\u2008",
  "\u2009",
  "\u200A",
  "\u2028",
  "\u2029",
  "\u202F",
  "\u205F",
  "\u3000",
  "\uFEFF",
] as const;
type Trimmed = (typeof TRIMMED)[number];
type IsBlank<Text extends string> = Text extends "" ? true : Text extends `${Trimmed}${infer Rest}` ? IsBlank<Rest> : false;
/** Whether `Text` names its every value: a literal or a union of literals. A widened `string` or a template with a
 *  `string` hole names no one text, so it is no literal. */
export type IsLiteral<Text extends string> = Record<never, never> extends Record<Text, true> ? false : true;
// A union is refused when any member is blank: the check asks whether `true` is among the answers.
type NonBlankLiteral<Text extends string> = IsLiteral<Text> extends true ? (true extends IsBlank<Text> ? never : Text) : never;

/** A literal `text` as {@link NonBlankText}. `tsc` refuses a blank literal, a union with a blank member, and a `string`
 *  that is no literal, so the brand never stands on a text it did not read. */
export function nonBlankLiteral<const Text extends string>(text: NonBlankLiteral<Text>): NonBlankText {
  const plain: string = text;
  return plain as NonBlankText;
}

// ── a closed vocabulary's named members ──────────────────────────────────────────────────────────────
/** The camel-case name of a kebab or snake member: `openai-compat` is `openaiCompat`, `max_tokens` is `maxTokens`. */
type MemberName<Member extends string> = Member extends `${infer Head}-${infer Tail}`
  ? `${MemberName<Head>}${Capitalize<MemberName<Tail>>}`
  : Member extends `${infer Head}_${infer Tail}`
    ? `${Head}${Capitalize<MemberName<Tail>>}`
    : Member;

/** The member map of a closed union: one property per member, named by {@link MemberName}, holding the member. A map
 *  written `as const satisfies MemberMap<U>` fails `tsc` when it misses, adds or misspells a member, so a site can
 *  import one member by name while the tuple stays the vocabulary's source. */
export type MemberMap<Union extends string> = { readonly [Member in Union as MemberName<Member>]: Member };
