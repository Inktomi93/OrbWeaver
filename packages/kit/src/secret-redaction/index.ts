// Exact-value credential scrubbing for every diagnostic boundary. The replacement itself must be safe:
// a fixed word can contain a short credential and recreate the value it was meant to remove.
//
// SPELLINGS — several callers SERIALIZE before they scrub (the custom-byo wire capture, the "Test
// endpoint" inspector's surfaced request, the bug-report bundle) and others scrub bytes an upstream
// serialized for them (an echoing endpoint's body, a provider's JSON error). `JSON.stringify` ESCAPES `"`
// and `\`, so a credential holding either is present in those bytes ONLY as `a\"b` — a spelling a search for
// the RAW literal never sees, and which the fail-closed containment check below then certified as clean. So
// every literal enters the scrub set in BOTH spellings, expanded HERE: the rule has one home, and no call
// site can hold half of it.
// DELIBERATELY NOT ADDED: URL-encoded and base64 spellings. No caller encodes a credential either way before
// scrubbing (audited across the providers tier, `infra/network`, and `foundation/observability` —
// the only base64 there is image payloads, and no credential reaches a query string), and a belt for a shape
// nothing produces is pure over-redaction. A caller that starts emitting one widens this function, not itself.
// ESCAPED SPELLINGS — an upstream that echoes a key may also escape any character of it (`\u0061` for `a`), and a relay
// that wraps an upstream body as a JSON string escapes it again (`\\u0061`). No finite set of literals lists those, so
// the scrub decodes JSON string escapes up to {@link ESCAPE_DEPTH} levels, finds a literal in the decoded text, and
// replaces the run of source text that spells it. Only the bytes of the key change. A deeper nesting is past the
// stated limit; the answer to it is to scrub each layer as it is produced. A reader that cuts a text before the scrub
// over-reads by {@link secretScrubReach}, the longest run one literal can occupy at that depth.
//
// SHAPES — `redactSecretShapes` is the other half: text that holds a credential this box was never told, such as a key a
// user pastes into a buddy session, scrubbed by the shapes credentials take before it is stored. It is a best effort
// against a shape list, never a containment proof, so it does not replace the exact-value scrub at a boundary that
// knows its secrets. Every pattern is linear: each run of token characters starts a match only at its own first
// character (a lookbehind), and each class is disjoint from the character that follows it, so no input backtracks
// more than once over a run. RULINGS: a lowercase or uppercase hex run (a commit, a content hash) and a UUID (its
// hyphens cut it into runs too short to match) are identifiers a code session is full of, not credentials, and stay;
// a hex-only or UUID-shaped key is caught only when a `password`/`secret`/`token`/`api_key` label or `Bearer` names it.

const MARKER_CANDIDATES = ["█", "■", "◆", "●", "¤", "§", "¶", "※"] as const;

/** A literal's JSON-STRING spelling (`a"b` → `a\"b`) — the form a serialized document holds it in. */
function jsonEscaped(literal: string): string {
  return JSON.stringify(literal).slice(1, -1);
}

/**
 * The literals a text is actually searched for: every non-empty secret in BOTH its raw and its JSON-escaped
 * spelling, deduped and LONGEST-FIRST (a longer spelling is replaced before a shorter one it contains; for a
 * metacharacter-free secret the two spellings coincide and the set is unchanged).
 *
 * Exported because a boundary that runs its OWN post-condition on a scrubbed string — "is a literal still
 * present?", the last gate before bytes reach disk in `foundation/observability/debug/bug-report` — must ask
 * it about THIS set. Asking it about the raw literals it passed in is the same blind spot one layer up.
 */
export function secretRedactionLiterals(secrets: readonly string[]): string[] {
  const spellings = new Set<string>();
  for (const secret of secrets) {
    if (secret.length > 0) {
      spellings.add(secret);
      spellings.add(jsonEscaped(secret));
    }
  }
  return [...spellings].sort((left, right) => right.length - left.length);
}

/** A marker containing none of the known literals. Empty is the fail-closed last resort. */
export function secretSafeRedactionMarker(secrets: readonly string[]): string {
  const literals = secretRedactionLiterals(secrets);
  return MARKER_CANDIDATES.find((candidate) => literals.every((secret) => !candidate.includes(secret))) ?? "";
}

/** The JSON string escaping levels the scrub undoes: a key escaped inside a JSON string, and that string escaped again
 *  inside a JSON document (a relay's wrapped upstream body). */
const ESCAPE_DEPTH = 2;
/** The longest source run one decoded code unit takes per level: `\uXXXX`. */
const ESCAPE_WIDTH = 6;
const JSON_ESCAPE = /\\(?:u([0-9a-fA-F]{4})|(["\\/bfnrt]))/g;
const SIMPLE_ESCAPES: ReadonlyMap<string, string> = new Map([
  ['"', '"'],
  ["\\", "\\"],
  ["/", "/"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
]);

/** One level of JSON string escapes undone, and where each undone escape sat: its code unit's index in `text` and the
 *  width of the run it was spelled with. A text with no escape decodes to itself. */
interface Decoded {
  readonly text: string;
  readonly escapes: readonly { readonly at: number; readonly width: number }[];
}

function decodeEscapes(text: string): Decoded {
  const escapes: { at: number; width: number }[] = [];
  let out = "";
  let last = 0;
  for (const match of text.matchAll(JSON_ESCAPE)) {
    out += text.slice(last, match.index);
    escapes.push({ at: out.length, width: match[0].length });
    const [, hex, simple] = match;
    out += hex === undefined ? (SIMPLE_ESCAPES.get(simple ?? "") ?? "") : String.fromCharCode(Number.parseInt(hex, 16));
    last = match.index + match[0].length;
  }
  return { text: out + text.slice(last), escapes };
}

/** The offset in the level below that `offset` in `decoded` starts at: every escape before it widens it. */
function encodedOffset(decoded: Decoded, offset: number): number {
  let widened = offset;
  for (const undone of decoded.escapes) {
    if (undone.at >= offset) {
      break;
    }
    widened += undone.width - 1;
  }
  return widened;
}

/** The text at each escaping level, the source first. A level that undoes nothing ends the list. */
function escapeLevels(text: string): Decoded[] {
  const levels: Decoded[] = [{ text, escapes: [] }];
  for (let depth = 0; depth < ESCAPE_DEPTH; depth += 1) {
    const below = levels.at(-1)?.text ?? text;
    const decoded = decodeEscapes(below);
    if (decoded.escapes.length === 0) {
      break;
    }
    levels.push(decoded);
  }
  return levels;
}

/** Each source run that spells a literal at some escaping level, as `[start, end)` source offsets. */
function escapedSpans(levels: readonly Decoded[], literals: readonly string[]): [number, number][] {
  const spans: [number, number][] = [];
  for (const [depth, level] of levels.entries()) {
    for (const literal of literals) {
      for (let found = level.text.indexOf(literal); found !== -1; found = level.text.indexOf(literal, found + 1)) {
        let start = found;
        let end = found + literal.length;
        for (let down = depth; down > 0; down -= 1) {
          const decoded = levels[down] ?? level;
          start = encodedOffset(decoded, start);
          end = encodedOffset(decoded, end);
        }
        spans.push([start, end]);
      }
    }
  }
  return spans;
}

/** `text` with each span replaced by `marker`; overlapping spans join into one. */
function maskSpans(text: string, spans: readonly [number, number][], marker: string): string {
  const sorted = spans.toSorted((left, right) => left[0] - right[0]);
  let out = "";
  let from = 0;
  for (const [start, end] of sorted) {
    if (end <= from) {
      continue;
    }
    out += text.slice(from, Math.max(start, from)) + marker;
    from = end;
  }
  return out + text.slice(from);
}

function holdsLiteral(levels: readonly Decoded[], literals: readonly string[]): boolean {
  return levels.some((level) => literals.some((literal) => level.text.includes(literal)));
}

/**
 * How far past a display cut a truncating reader must read before it hands the text to the scrub: the longest run one
 * known literal can occupy in any spelling the scrub undoes. A reader that truncates first leaves a literal straddling
 * the cut half present, so no spelling matches and the surviving prefix is real key material; it over-reads by this
 * much, scrubs the whole buffer, and only then slices to its own limit.
 *
 * The number is derived from the expanded literal set and the escape depth, so it stays correct if either widens. It
 * sizes the by-value guarantee only: a shape sweep for a token we hold no literal for has no known length. The caller
 * counts in UTF-16 code units, the unit `String.includes` matches in; a byte-counted read against a code-unit slice
 * reopens the straddle for any text with multi-byte content ahead of the literal.
 */
export function secretScrubReach(secrets: readonly string[]): number {
  const longest = secretRedactionLiterals(secrets).reduce((most, literal) => Math.max(most, literal.length), 0);
  return longest * ESCAPE_WIDTH ** ESCAPE_DEPTH;
}

/** The code unit at an index of some escaping level of a text, or undefined past its end. */
type Units = (index: number) => string | undefined;

const HEX_DIGIT = /^[0-9a-fA-F]$/;
const UNICODE_OPENER = "\\u";
const UNICODE_HEX_UNITS = ESCAPE_WIDTH - UNICODE_OPENER.length;
/** A backslash and the one character it escapes. */
const SIMPLE_ESCAPE_WIDTH = 2;

/** The code unit the four hex digits from `at` spell; `null` when they are not four hex digits, undefined when the text
 *  ends inside them. */
function unicodeEscape(below: Units, at: number): string | null | undefined {
  let hex = "";
  while (hex.length < UNICODE_HEX_UNITS) {
    const digit = below(at + hex.length);
    if (digit === undefined) {
      return undefined;
    }
    if (!HEX_DIGIT.test(digit)) {
      return null;
    }
    hex += digit;
  }
  return String.fromCharCode(Number.parseInt(hex, 16));
}

/** The decoded code unit that starts at `read` and how many units of the level below spell it, read the way
 *  {@link decodeEscapes} reads them; undefined when the text ends there or inside an escape. */
function unitAt(below: Units, read: number): { readonly unit: string; readonly width: number } | undefined {
  const unit = below(read);
  if (unit !== "\\") {
    return unit === undefined ? undefined : { unit, width: 1 };
  }
  const kind = below(read + 1);
  if (kind === undefined) {
    return undefined;
  }
  const simple = SIMPLE_ESCAPES.get(kind);
  if (simple !== undefined) {
    return { unit: simple, width: SIMPLE_ESCAPE_WIDTH };
  }
  const decoded = kind === "u" ? unicodeEscape(below, read + UNICODE_OPENER.length) : null;
  if (decoded === undefined) {
    return undefined;
  }
  return decoded === null ? { unit, width: 1 } : { unit: decoded, width: ESCAPE_WIDTH };
}

/**
 * One level of JSON string escapes undone on demand, so a comparison that fails early decodes only what it compared. An
 * escape the text ends inside ends the decoded text: the next chunk may finish it.
 */
function unescapedUnits(below: Units): Units {
  const out: string[] = [];
  let read = 0;
  let ended = false;
  return (index) => {
    while (out.length <= index && !ended) {
      const next = unitAt(below, read);
      if (next === undefined) {
        ended = true;
      } else {
        out.push(next.unit);
        read += next.width;
      }
    }
    return out[index];
  };
}

/** Whether `units` end before they differ from `literal`: they can be the first part of its spelling. */
function endsInside(units: Units, literal: string): boolean {
  for (let index = 0; index < literal.length; index += 1) {
    const unit = units(index);
    if (unit === undefined) {
      return true;
    }
    if (unit !== literal.charAt(index)) {
      return false;
    }
  }
  return false;
}

/** Whether `source` can be the first part of a spelling of a literal at some escaping level the scrub undoes. */
function opensLiteral(source: Units, literals: readonly string[]): boolean {
  let units = source;
  for (let depth = 0; depth <= ESCAPE_DEPTH; depth += 1) {
    const level = units;
    if (literals.some((literal) => endsInside(level, literal))) {
      return true;
    }
    units = unescapedUnits(level);
  }
  return false;
}

/**
 * How many trailing code units of an already scrubbed `text` a streaming reader must hold back until more text or the
 * end of the stream arrives: the longest tail that can begin a spelling of a known literal, raw or escaped up to
 * {@link ESCAPE_DEPTH} levels, cut anywhere including inside an escape. A stream that publishes such a tail before the
 * rest arrives has published key material no later scrub can recall, because the next chunk alone spells no literal.
 */
export function secretSpellingTail(text: string, secrets: readonly string[]): number {
  const literals = secretRedactionLiterals(secrets);
  // A spelling opens with its literal's first code unit, or with the backslash of an escape.
  const openers = new Set(["\\", ...literals.map((literal) => literal.charAt(0))]);
  for (let start = Math.max(0, text.length - secretScrubReach(secrets)); start < text.length; start += 1) {
    const tail: Units = (index) => (start + index < text.length ? text.charAt(start + index) : undefined);
    if (openers.has(text.charAt(start)) && opensLiteral(tail, literals)) {
      return text.length - start;
    }
  }
  return 0;
}

/** Remove every non-empty known literal — in its raw and JSON-escaped spellings, and in any spelling up to
 *  {@link ESCAPE_DEPTH} levels of JSON string escaping — and verify the result before it may leave the trust boundary.
 *  The verification reads the SAME expanded set at every level, or it is blind to exactly the class the removal just
 *  widened for. */
export function redactKnownSecrets(text: string, secrets: readonly string[]): string {
  const literals = secretRedactionLiterals(secrets);
  if (literals.length === 0) {
    return text;
  }
  const marker = secretSafeRedactionMarker(secrets);
  let scrubbed = text;
  for (const secret of literals) {
    while (scrubbed.includes(secret)) {
      scrubbed = scrubbed.replaceAll(secret, marker);
    }
  }
  const levels = escapeLevels(scrubbed);
  if (levels.length > 1 && holdsLiteral(levels, literals)) {
    scrubbed = maskSpans(scrubbed, escapedSpans(levels, literals), marker);
  }
  return holdsLiteral(escapeLevels(scrubbed), literals) ? "" : scrubbed;
}

/** What {@link redactSecretShapes} writes in place of each credential it finds. It holds no digit and no run a shape
 *  matches, so a second pass leaves it as it is. */
export const SECRET_SHAPE_MARKER = "[secret removed]";

// The shortest run of letters and digits the bare-token shape takes as a key.
const LONG_TOKEN_MIN = 32;

// A whole private-key block. One whose END line is missing runs to the end of the text: a key cut short is still a key,
// and taking the rest at the first unclosed header keeps an input of many headers to one scan.
const PEM_BLOCK = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----(?:[\s\S]*?-----END [A-Z ]{0,40}PRIVATE KEY-----|[\s\S]*)/g;

// A value a credential label assigns: the label (also as the end of a name such as `client_secret` or `x-api-key`), an
// optional closing quote, `:` or `=`, an optional opening quote, then the value. The label stays so the text still reads.
// A password may be short; a key or token value shorter than eight is a count or a word (`token: 4096`), not a key. A
// value that is already the marker is left, so a second pass changes nothing.
const NOT_MARKER = `(?!${RegExp.escape(SECRET_SHAPE_MARKER)})`;
const labelledValue = (labels: string, minLength: number): RegExp =>
  new RegExp(String.raw`(?<![A-Za-z0-9])((?:${labels})["']?\s*[:=]\s*["']?)${NOT_MARKER}[^\s"']{${String(minLength)},}`, "gi");
/** The shortest value a password takes: a shorter one is a flag or a word (`on`, `1`). */
export const PASSWORD_VALUE_MIN = 4;
/** The shortest value a key or token takes: a shorter one is a count or a word (`token: 4096`). */
export const KEY_VALUE_MIN = 8;

// A word that names a credential, and the label that assigns one in free text: its spelling and the shortest value it
// assigns, or `null` for a word that is ordinary prose (`key:` and `cookie:` open story text a shape scrub must keep).
interface CredentialWord {
  readonly word: string;
  readonly label: { readonly spelling: string; readonly valueMin: number } | null;
}

// Every word that names a credential: the one vocabulary the header-name rule, the body-key rule and the free-text labels
// below read, so a spelling added here reaches all three.
const CREDENTIAL_WORDS = [
  { word: "auth", label: null },
  { word: "authorization", label: null },
  { word: "bearer", label: null },
  { word: "cookie", label: null },
  { word: "credential", label: null },
  { word: "key", label: { spelling: "api[_-]?key", valueMin: KEY_VALUE_MIN } },
  { word: "passphrase", label: null },
  { word: "passwd", label: { spelling: "passwd", valueMin: PASSWORD_VALUE_MIN } },
  { word: "password", label: { spelling: "password", valueMin: PASSWORD_VALUE_MIN } },
  { word: "pwd", label: null },
  { word: "secret", label: { spelling: "secret", valueMin: KEY_VALUE_MIN } },
  { word: "token", label: { spelling: "token", valueMin: KEY_VALUE_MIN } },
] as const satisfies readonly CredentialWord[];

const CREDENTIAL_HEADER = new RegExp(CREDENTIAL_WORDS.map(({ word }) => word).join("|"), "i");
const KEY_SEPARATORS = /[-_. ]/g;

/** Whether a header name holds a credential word anywhere: a header name is whatever the user's server reads
 *  (`X-Custom-Auth`, `Ocp-Apim-Subscription-Key`). */
export function namesCredentialHeader(name: string): boolean {
  return CREDENTIAL_HEADER.test(name);
}

/** Whether a body key names a credential: its spelling, lowercased and without separators, ends with a credential word
 *  (`api_key`, `client_secret`, `secret_access_key`). Only the end counts, because the sampling vocabulary holds the
 *  words inside a name (`max_tokens`, `stop_token_ids`). */
export function namesCredentialKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(KEY_SEPARATORS, "");
  return CREDENTIAL_WORDS.some(({ word }) => normalized.endsWith(word));
}

const labelsAssigning = (valueMin: number): string => CREDENTIAL_WORDS.flatMap(({ label }) => (label?.valueMin === valueMin ? [label.spelling] : [])).join("|");
const LABELLED_PASSWORD = labelledValue(labelsAssigning(PASSWORD_VALUE_MIN), PASSWORD_VALUE_MIN);
const LABELLED_KEY = labelledValue(labelsAssigning(KEY_VALUE_MIN), KEY_VALUE_MIN);

// The shapes, one alternation in one pass so no shape reads another's marker. Each named group is one shape; the
// prefixes are the providers' published key formats.
const SECRET_SHAPES = new RegExp(
  [
    String.raw`(?<![A-Za-z0-9_-])(?<jwt>eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})`,
    // `sk-` also opens `sk-ant-` (Anthropic) and `sk-or-` (OpenRouter).
    "(?<![A-Za-z0-9_-])(?<sk>sk-[A-Za-z0-9_-]{20,})",
    "(?<![A-Za-z0-9_-])(?<prefixed>(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])|gh[pos]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[a-z]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,}|glpat-[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{30,})",
    String.raw`(?<![A-Za-z0-9])(?<bearer>Bearer\s+)${NOT_MARKER}[A-Za-z0-9._~+/=-]{8,}`,
    `(?<![A-Za-z0-9])(?<long>[A-Za-z0-9]{${String(LONG_TOKEN_MIN)},})(?![A-Za-z0-9])`,
  ].join("|"),
  "g",
);

const HAS_DIGIT = /\d/;
// Also every all-digit run, so a long run that is not hex holds a letter.
const HEX_RUN = /^(?:[0-9a-f]+|[0-9A-F]+)$/;

// The replacement for one shape match: the marker, or the match unchanged when it is prose or an identifier.
function shapeReplacement(match: RegExpExecArray): string {
  const { bearer, sk, long } = match.groups ?? {};
  if (bearer !== undefined) {
    return `${bearer}${SECRET_SHAPE_MARKER}`;
  }
  // A real `sk-` key holds a digit; a hyphenated slug such as `sk-learn-…` holds none.
  if (sk !== undefined) {
    return HAS_DIGIT.test(sk) ? SECRET_SHAPE_MARKER : sk;
  }
  if (long !== undefined) {
    return HAS_DIGIT.test(long) && !HEX_RUN.test(long) ? SECRET_SHAPE_MARKER : long;
  }
  return SECRET_SHAPE_MARKER;
}

function redactShapeMatches(text: string): string {
  let scrubbed = "";
  let from = 0;
  for (const match of text.matchAll(SECRET_SHAPES)) {
    scrubbed += text.slice(from, match.index) + shapeReplacement(match);
    from = match.index + match[0].length;
  }
  return scrubbed + text.slice(from);
}

const keepLabel = (_match: string, label: string): string => `${label}${SECRET_SHAPE_MARKER}`;

/**
 * Replace every credential-shaped run in `text` with {@link SECRET_SHAPE_MARKER}: provider key prefixes, private-key
 * blocks, JWTs, `Bearer` values, values a `password`/`secret`/`token`/`api_key` label assigns, and bare runs of
 * {@link LONG_TOKEN_MIN} or more letters and digits that mix both. Linear in the text's length; idempotent.
 */
export function redactSecretShapes(text: string): string {
  return redactShapeMatches(text.replace(PEM_BLOCK, SECRET_SHAPE_MARKER).replace(LABELLED_PASSWORD, keepLabel).replace(LABELLED_KEY, keepLabel));
}
