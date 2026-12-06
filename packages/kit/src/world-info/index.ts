// World-info kit primitives — the const tuples, pure metadata resolvers, and keyword-matching
// helpers. Pure/isomorphic: a future client-side entry editor previews matches without a server
// roundtrip, and the server reads the same values at context-build time.
// Only leaf primitives live here — the wire schemas built on these tuples live in
// @orb/contracts/world-info and import these tuples down.

import { z } from "zod";
import { isPlainObject } from "#guards";
import type { InjectionPlacement } from "#injection";
import { injectionDirectiveSchema } from "#injection";
import { UNICODE_WORD_CHARS } from "#strings";

// Per-entry knob the user can set to force a scope independent of keys: "auto" (default) derives
// from keys.length; "always"/"keyword" force it. It's the only scope knob — entry-level pins were
// dropped in migration 0003, so there is no higher-precedence per-attachment scope to beat it.
export const ENTRY_SCOPE_MODES = ["auto", "always", "keyword"] as const;
export type EntryScopeMode = (typeof ENTRY_SCOPE_MODES)[number];

// Depth-injection (WI-at-depth) is opt-in: instead of the system-prompt half, the entry splices into
// chat history at `depth` with `role` — the shared `@orb/kit/injection` primitive. Depth 0 = at the
// tail after the new user turn.

// `position` selects the seat an entry renders at, one tuple per place the prompt has for it. Each seat exists
// only on a turn that has its place: the before and after seats need the preset's matching world-info section,
// the Author's Note seats need a chat injection, the example-message seats need the preset's example-messages
// section. An entry whose seat is missing keeps its default placement (always-scope in the static system block,
// keyword-fired in the per-turn suffix) and is never dropped.
/** The seats beside the character definitions: the preset's world-info sections. */
export const ANCHOR_POSITIONS = ["before", "after"] as const;
/** The seats at the top and bottom of the chat's Author's Note, which is its list of injections. */
const AUTHORS_NOTE_POSITIONS = ["authors_note_top", "authors_note_bottom"] as const;
/** The seats at the top and bottom of the preset's example-messages section. */
const EXAMPLE_MESSAGES_POSITIONS = ["example_messages_top", "example_messages_bottom"] as const;
export const ENTRY_POSITIONS = [...ANCHOR_POSITIONS, ...AUTHORS_NOTE_POSITIONS, ...EXAMPLE_MESSAGES_POSITIONS] as const;
export type EntryPosition = (typeof ENTRY_POSITIONS)[number];
/** The seat an entry with no stored seat renders at. */
export const DEFAULT_ENTRY_POSITION = "before" as const satisfies EntryPosition;
export type AuthorsNotePosition = (typeof AUTHORS_NOTE_POSITIONS)[number];

/** Which end of the Author's Note each of its seats is. */
export const AUTHORS_NOTE_EDGE = { ["authors_note_top"]: "top", ["authors_note_bottom"]: "bottom" } as const;
export type AuthorsNoteEdge = (typeof AUTHORS_NOTE_EDGE)[AuthorsNotePosition];
/** The two ends of the Author's Note as a tuple, for a schema over {@link AuthorsNoteEdge}. */
export const AUTHORS_NOTE_EDGES = ["top", "bottom"] as const satisfies readonly AuthorsNoteEdge[];

export function isAuthorsNotePosition(position: EntryPosition): position is AuthorsNotePosition {
  return AUTHORS_NOTE_POSITIONS.some((seat) => seat === position);
}

/** Field-isolated read of a metadata blob — a malformed sibling field never poisons this one
 *  (read-side leniency: one bad `scopeMode` must not also drop a valid `inject`). */
function metadataField(metadata: unknown, key: string): unknown {
  if (!isPlainObject(metadata)) {
    return;
  }
  return metadata[key];
}

/** Resolve the depth-injection directive from an entry's metadata, or null when the entry renders into
 *  the system half (the default — an absent/invalid `inject`, including a missing `depth`, means "no
 *  injection"). Role defaults to `user` (world-info's own initial value; other injectors pass their own).
 *  Parses `inject` in isolation — a malformed `scopeMode` riding alongside doesn't disable it. */
export function resolveEntryInjection(metadata: unknown): InjectionPlacement | null {
  const parsed = injectionDirectiveSchema.safeParse(metadataField(metadata, "inject"));
  if (!parsed.success) {
    return null;
  }
  return { depth: parsed.data.depth, role: parsed.data.role ?? "user" };
}

/** Derive the runtime scope for a book-expansion entry. Reads the explicit override from metadata when
 *  present, otherwise falls back to the keys-presence heuristic. Parses `scopeMode` in isolation — a
 *  malformed `inject` riding alongside doesn't knock the entry back to the heuristic. */
export function resolveEntryScope(metadata: unknown, hasKeys: boolean): "always" | "keyword" {
  const parsed = z.enum(ENTRY_SCOPE_MODES).safeParse(metadataField(metadata, "scopeMode"));
  const mode = parsed.success ? parsed.data : undefined;
  if (mode === "always" || mode === "keyword") {
    return mode;
  }
  return hasKeys ? "keyword" : "always";
}

/** The seat an entry renders at (ST worldInfoBefore/After and the Author's Note and example-message edges): an
 *  always-scope entry in the static half, a keyword-fired one in the per-turn half. Reads `metadata.position` in
 *  isolation; defaults to `before` (ST default). Only consulted when the turn has the seat's place — otherwise the
 *  entry uses default placement. */
export function resolveEntryPosition(metadata: unknown): EntryPosition {
  const parsed = z.enum(ENTRY_POSITIONS).safeParse(metadataField(metadata, "position"));
  return parsed.success ? parsed.data : DEFAULT_ENTRY_POSITION;
}

// SillyTavern's `world_info_position` enum (`public/scripts/world-info.js` in a SillyTavern checkout): the prompt slot
// a world entry fills there, by its numeric spelling.
export const ST_WORLD_INFO_POSITION = { before: 0, after: 1, anTop: 2, anBottom: 3, atDepth: 4, emTop: 5, emBottom: 6, outlet: 7 } as const;
export type StWorldInfoPosition = keyof typeof ST_WORLD_INFO_POSITION;

/** The SillyTavern slot each seat is. A `Record`, so a seat added to {@link ENTRY_POSITIONS} fails `tsc` until it names its slot. */
export const ST_SLOT_OF_ENTRY_POSITION = {
  before: "before",
  after: "after",
  ["authors_note_top"]: "anTop",
  ["authors_note_bottom"]: "anBottom",
  ["example_messages_top"]: "emTop",
  ["example_messages_bottom"]: "emBottom",
} as const satisfies Record<EntryPosition, StWorldInfoPosition>;

/** The seat a SillyTavern numeric slot is, or null for a slot that has no seat (at-depth, outlet, unknown). */
export function entryPositionOfStSlot(slot: unknown): EntryPosition | null {
  return ENTRY_POSITIONS.find((position) => ST_WORLD_INFO_POSITION[ST_SLOT_OF_ENTRY_POSITION[position]] === slot) ?? null;
}

/** The SillyTavern slots with no seat here: a named outlet. An entry from one is placed before or after the character,
 *  as its card's before or after string says, and its metadata keeps the slot it came from. */
export const ST_SEATLESS_POSITIONS = ["outlet"] as const satisfies readonly StWorldInfoPosition[];
export type StSeatlessPosition = (typeof ST_SEATLESS_POSITIONS)[number];

/** Every slot an entry's metadata can keep. The Author's Note and example-message slots are kept by entries an
 *  earlier import placed in the before or after bucket; they stay readable, and such an entry keeps its bucket and
 *  its SillyTavern slot on export. A new import keeps only the seatless slots. */
const ST_KEPT_SLOTS = ["anTop", "anBottom", "emTop", "emBottom", ...ST_SEATLESS_POSITIONS] as const satisfies readonly StWorldInfoPosition[];
export type StKeptSlot = (typeof ST_KEPT_SLOTS)[number];

/** The metadata key that keeps a slot the entry was not seated at, with the bucket the entry was placed in when it was kept. */
export const ST_SLOT_METADATA_KEY = "stSlot";

export const stSlotSchema = z.strictObject({ slot: z.enum(ST_KEPT_SLOTS), placed: z.enum(ENTRY_POSITIONS).nullable() });
export type StSlot = z.infer<typeof stSlotSchema>;

/** The kept slot an entry's metadata holds, read in isolation; null when it keeps none or a malformed one. */
export function resolveEntryStSlot(metadata: unknown): StSlot | null {
  return stSlotSchema.safeParse(metadataField(metadata, ST_SLOT_METADATA_KEY)).data ?? null;
}

/** Each kept slot a book's entries came from, with how many entries came from it, in first-seen order. */
export function seatlessSlotCounts(entries: readonly { readonly metadata?: unknown }[]): { readonly slot: StKeptSlot; readonly entries: number }[] {
  const counts = new Map<StKeptSlot, number>();
  for (const entry of entries) {
    const kept = resolveEntryStSlot(entry.metadata);
    if (kept !== null) {
      counts.set(kept.slot, (counts.get(kept.slot) ?? 0) + 1);
    }
  }
  return [...counts].map(([slot, count]) => ({ slot, entries: count }));
}

// How an entry's keys are COMPILED: `literal` (the default — every key is `RegExp.escape`d, so a `.` is a
// period) or `regex` (the keys ARE patterns). The orb spelling of Character-Card-V3's `use_regex`, which the
// card serde normalizes into `metadata.keyMode` the way it normalizes ST `constant` into `scopeMode`.
export const ENTRY_KEY_MODES = ["literal", "regex"] as const;
export type EntryKeyMode = (typeof ENTRY_KEY_MODES)[number];

/** Resolve how an entry's keys compile, from its metadata blob. Reads `metadata.keyMode` in isolation and
 *  defaults to `literal` — the safe arm: an unreadable/absent value can only ever under-match, never turn a
 *  user's literal key into an accidental pattern. */
export function resolveEntryKeyMode(metadata: unknown): EntryKeyMode {
  const parsed = z.enum(ENTRY_KEY_MODES).safeParse(metadataField(metadata, "keyMode"));
  return parsed.success ? parsed.data : "literal";
}

// Callers lowercase both keys and haystack via locale-INDEPENDENT `.toLowerCase()` (never
// `toLocaleLowerCase()`) so server and client fold identically across platforms. (A `regex`-mode key is the
// one exception — a pattern is never folded; see `matchEntryKeys`.) The cache is keyed by MODE + key.
const KEY_REGEX_CACHE_MAX = 1024;
const keyRegexCache = new Map<string, RegExp>();

// Scripts that write WITHOUT word separators (scriptio continua) fall back to substring matching —
// a whole-word boundary would make the key unmatchable in running text (`北京` must fire inside
// `我去北京了`). Latin/Cyrillic/Greek/etc. keep whole-word boundaries.
const BOUNDARYLESS_SCRIPT = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}\p{sc=Tibetan}]/u;

// No key pattern is refused for its SHAPE, as no regex script is (D53): a quantifier count refuses a key of lazy
// groups that finishes in microseconds and still admits `(a+)+$`. The cost guard is the server's per-key watchdog
// (`createRegexTest` in `packages/server/src/primitives/regex/index.ts`); the only pre-compile refusal is this
// length cap, kept local because pulling `@orb/kit/regex` in here would drag the macro engine into every consumer of
// these leaf primitives (contracts/world-info imports this module).
const MAX_KEY_PATTERN_LENGTH = 2048;
function keyPatternTooLong(pattern: string): string | null {
  return pattern.length > MAX_KEY_PATTERN_LENGTH ? `pattern length ${pattern.length} exceeds cap ${MAX_KEY_PATTERN_LENGTH}` : null;
}

// A regex key may be written bare (`he(llo|y)`) or in ST's delimited form (`/he(llo|y)/i`). `g`/`y` are
// STRIPPED from the author's flags: compiled keys are cached and `.test()` on a sticky/global RegExp advances
// `lastIndex`, so keeping them would make a cached key match every OTHER turn. `i` is forced on because the
// haystack reaches us already case-folded — case sensitivity is not expressible on this seam.
function parseKeyPattern(raw: string): { pattern: string; flags: string } {
  const lastSlash = raw.lastIndexOf("/");
  const delimited = raw.startsWith("/") && lastSlash > 0;
  const pattern = delimited ? raw.slice(1, lastSlash) : raw;
  const authored = delimited ? raw.slice(lastSlash + 1) : "";
  const flags = new Set(Array.from(authored.replace(/[gy]/g, "")).concat("i"));
  return { pattern, flags: [...flags].join("") };
}

/** The boundary class a LITERAL key is bounded by: the shared {@link UNICODE_WORD_CHARS} plus `_`.
 *
 *  The class is `#strings`' rather than a local spelling — this was the FOURTH copy of the same
 *  question, and the only one still missing `\p{M}`, so `keyRegex("ann").test("caféann")` was TRUE when the
 *  é was decomposed (`cafe`+U+0301): a combining mark satisfied the "not a word character" lookbehind and a
 *  world-info entry keyed `ann` activated on a word that does not contain it. `_` is world-info's OWN
 *  addition, kept because a snake_case key (`old_gods`) must not match inside `the_old_gods_return`, and it
 *  lives here rather than in the shared class because it is a KEY convention, not a property of words. */
const KEY_WORD_CHARS = `${UNICODE_WORD_CHARS}_`;

/** Compile the LITERAL form of a key: Unicode whole-word for spaced scripts, substring for boundary-less ones. */
function literalKeyRegex(key: string): RegExp {
  return BOUNDARYLESS_SCRIPT.test(key)
    ? new RegExp(RegExp.escape(key), "u")
    : new RegExp(`(?<![${KEY_WORD_CHARS}])${RegExp.escape(key)}(?![${KEY_WORD_CHARS}])`, "u");
}

// Compile-or-return the cached RegExp for a key. `literal` (the default) escapes the key — the whole-word /
// boundary-less compile above. `regex` compiles the key AS a pattern (a V3 `use_regex` entry): an invalid or
// too-long pattern falls back to the LITERAL compile and reports through `onCompileFailure` — a bad key
// must never take a turn's context build down. A failed compile is NOT cached, so the report fires per call
// rather than once per process lifetime. Updates the LRU position on hit so the cap doesn't evict hot keys.
function keyRegex(key: string, mode: EntryKeyMode = "literal", onCompileFailure?: (key: string, reason: string) => void): RegExp {
  // Mode-prefixed so the two compiles of one key never collide (`dr.` is a period literally, a wildcard as a pattern).
  const cacheKey = `${mode}\u0000${key}`;
  const existing = keyRegexCache.get(cacheKey);
  if (existing !== undefined) {
    // Touch: bump to most-recent by re-inserting at the tail. Map iteration order is insertion order,
    // so this is the cheap re-MRU.
    keyRegexCache.delete(cacheKey);
    keyRegexCache.set(cacheKey, existing);
    return existing;
  }
  let re: RegExp;
  if (mode === "regex") {
    const compiled = compileKeyPattern(key, onCompileFailure);
    if (compiled === null) {
      return literalKeyRegex(key);
    }
    re = compiled;
  } else {
    re = literalKeyRegex(key);
  }
  keyRegexCache.set(cacheKey, re);
  if (keyRegexCache.size > KEY_REGEX_CACHE_MAX) {
    const oldest = keyRegexCache.keys().next().value;
    if (oldest !== undefined) {
      keyRegexCache.delete(oldest);
    }
  }
  return re;
}

/** The guarded pattern compile — null when the key is too long or syntactically invalid (reported, then
 *  the caller falls back to the literal compile). */
function compileKeyPattern(key: string, onCompileFailure?: (key: string, reason: string) => void): RegExp | null {
  const { pattern, flags } = parseKeyPattern(key);
  const tooLong = keyPatternTooLong(pattern);
  if (tooLong !== null) {
    onCompileFailure?.(key, tooLong);
    return null;
  }
  // reported to the optional onCompileFailure, which matchEntryKeys passes down from its options;
  // the only chat caller (assembly/context.ts keyMatchOptions) wires it to getLog().warn. The null makes keyRegex compile the key literally, and
  // isDelimitedKeyPattern reads it as "not a pattern". Ends if a matchEntryKeys caller omits onKeyCompileFailure.
  try {
    return new RegExp(pattern, flags);
  } catch (err) {
    onCompileFailure?.(key, err instanceof Error ? err.message : String(err));
    return null;
  }
}

// Every RegExp flag letter the runtime accepts. Used ONLY to reject a slash-containing literal key
// (`/path/to/file` → trailing "file" is not a flag string) before {@link isDelimitedKeyPattern} treats
// a key as authored-as-a-pattern.
const REGEX_FLAG_LETTERS = /^[dgimsuvy]*$/;

/** Is this key written in ST's DELIMITED regex form (`/pattern/` or `/pattern/flags`)? — the exact spelling
 *  {@link matchEntryKeys} already compiles under `keyMode: "regex"`, asked as a question so an importer can DERIVE the mode
 *  for a source format that carries no explicit flag.
 *
 *  Owner ruling: ST's NATIVE world file (`worlds/*.json`) has no `use_regex` field
 *  at all, so for THAT format the delimited form IS the regex marker; card-embedded books keep flag-only
 *  semantics. The sole consumer is `domain/import/substrate/world` — this is deliberately NOT applied in the
 *  shared entry mapper, and stored data is never re-interpreted.
 *
 *  Strict on purpose — a false positive would silently turn a user's literal key into a pattern. All four
 *  must hold: opens with `/`, has a LATER closing `/`, the pattern between them is non-empty, the trailing
 *  characters are all real flag letters, and the whole thing actually compiles under the same length cap +
 *  flag normalization that regex-mode compile applies. `and/or`, `/path/to/file` and `/unclosed` are literal keys. */
export function isDelimitedKeyPattern(key: string): boolean {
  const lastSlash = key.lastIndexOf("/");
  // < 2 covers both "no closing slash" (`/unclosed`, lastSlash 0) and an empty pattern (`//`, lastSlash 1).
  if (!key.startsWith("/") || lastSlash < 2 || !REGEX_FLAG_LETTERS.test(key.slice(lastSlash + 1))) {
    return false;
  }
  return compileKeyPattern(key) !== null;
}

/** Seam over `regex.test(haystack)` for a REGEX-mode (V3 `use_regex`) key — the world-info twin of the regex
 *  executor's `applyReplace`. Default (see {@link matchEntryKeys}): native `.test` with NO timeout — the
 *  browser's lot, guarded only by the pre-compile length cap. The server injects a node:vm-sandboxed
 *  version with a per-call budget so a catastrophic-backtracking USER key throws (→ treated as a non-match +
 *  reported) instead of hanging the event loop for every user on the process (a ReDoS). Isomorphic —
 *  RegExp+string in, boolean out, no `node:*` — so kit stays browser-safe and the timeout lives server-side. */
export type TestKeyRegex = (regex: RegExp, haystack: string) => boolean;

/** The default {@link TestKeyRegex}: a bare native `.test`, no runtime budget. This is all the browser can do;
 *  the server overrides it with its node:vm watchdog. */
const nativeTestKeyRegex: TestKeyRegex = (regex, haystack) => regex.test(haystack);

/** How {@link matchEntryKeys} compiles an entry's keys. `keyMode` comes from {@link resolveEntryKeyMode} off
 *  the entry's metadata; `onKeyCompileFailure` is the host's warn seam for a bad user-authored pattern (kit is
 *  pure — the caller owns the logger, as it does for the regex executor's `onScriptFailure`); `testRegex` is
 *  the injected ReDoS-bounded `.test` seam (see {@link TestKeyRegex}). */
export interface MatchEntryKeysOptions {
  readonly keyMode?: EntryKeyMode | undefined;
  readonly onKeyCompileFailure?: ((key: string, reason: string) => void) | undefined;
  readonly testRegex?: TestKeyRegex | undefined;
}

/** The keys of `keys` that match the (already lowercased) haystack. Empty array = no fire. Shared by the
 *  server's keyword scan / WI-at-depth partition and (future) the client's live entry-key preview.
 *
 *  LITERAL mode (the default) folds + trims each key and returns the FOLDED spelling. REGEX mode
 *  (a V3 `use_regex` entry) uses the key VERBATIM and returns it verbatim — folding a pattern would rewrite
 *  its escapes (`\W` → `\w` inverts the class); case-insensitivity comes from the forced `i` flag instead. */
export function matchEntryKeys(keys: readonly string[], haystack: string, options?: MatchEntryKeysOptions): string[] {
  if (options?.keyMode === "regex") {
    // A user-authored pattern is UNTRUSTED: no pre-compile check can tell a runaway from a lazy key
    // (`(a|a)+$`, `(a+)+$`), so the actual `.test` runs under the injected budget (`testRegex`). A throw from
    // it (the server watchdog's timeout, or any executor error) is caught HERE — the key is treated as a
    // NON-match (fail-closed on the pathological key) and reported through `onKeyCompileFailure`, exactly as a
    // bad compile is; the turn proceeds fail-open on the remaining keys rather than hanging or crashing.
    const testRegex = options.testRegex ?? nativeTestKeyRegex;
    return keys.filter((key) => {
      if (key.trim().length === 0) {
        return false;
      }
      const compiled = keyRegex(key, "regex", options.onKeyCompileFailure);
      // a throw is a non-match (fail-closed) and is reported to the optional
      // onKeyCompileFailure, which the only chat caller (assembly/context.ts keyMatchOptions) wires to getLog().warn.
      // Ends if the report call is removed or a matchEntryKeys caller omits the sink.
      try {
        return testRegex(compiled, haystack);
      } catch (err) {
        options.onKeyCompileFailure?.(key, err instanceof Error ? err.message : String(err));
        return false;
      }
    });
  }
  return keys.map((key) => key.trim().toLowerCase()).filter((key) => key.length > 0 && keyRegex(key).test(haystack));
}

/** Build the lowercased keyword-scan haystack: recent message text + the supplied names (char +
 *  personas). ST parity (`world_info_include_names`) — keyword entries should fire when the convo is
 *  ABOUT someone, not just when the name is typed. */
export function buildKeywordHaystack(recentMessages: readonly string[], names: readonly string[]): string {
  return [...recentMessages, ...names.filter((n) => n.length > 0)].join("\n").toLowerCase();
}

// ── SillyTavern activation fields the import keeps but the engine does not apply ─────────────────────
// An imported entry's metadata carries every ST field untouched (owner ruling). The fields below steer
// activation in ST and have no engine here yet; the entry editor and the import report show them as kept
// and not active, so the owner never reads a stored knob as a working one.

/** The ST entry fields that steer activation there and are stored inert here. */
const ST_INERT_ACTIVATION_FIELDS = [
  "keysecondary",
  "probability",
  "scanDepth",
  "caseSensitive",
  "matchWholeWords",
  "group",
  "sticky",
  "cooldown",
  "delay",
  "excludeRecursion",
  "preventRecursion",
  "delayUntilRecursion",
  "vectorized",
  "triggers",
  "characterFilter",
  "automationId",
  "outletName",
  "matchPersonaDescription",
  "matchCharacterDescription",
  "matchCharacterPersonality",
  "matchCharacterDepthPrompt",
  "matchScenario",
  "matchCreatorNotes",
] as const;

type StInertActivationField = (typeof ST_INERT_ACTIVATION_FIELDS)[number];

/** One inert field an entry carries with a value that departs from ST's own default. */
export interface InertActivationField {
  readonly field: StInertActivationField;
  readonly value: unknown;
}

/** ST's `probability` default: an entry at this value is not gated. */
const ST_PROBABILITY_ALWAYS = 100;

const isTrue = (value: unknown): boolean => value === true;
const isBoolean = (value: unknown): boolean => typeof value === "boolean";
const isNumber = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value);
const isPositive = (value: unknown): boolean => typeof value === "number" && value > 0;
const nonEmptyString = (value: unknown): boolean => typeof value === "string" && value.trim().length > 0;
const nonEmptyArray = (value: unknown): boolean => Array.isArray(value) && value.length > 0;

/** When each inert field carries a value ST would act on. A `Record` over the tuple, so a new member fails
 *  `tsc` until it says when it is set. */
const SET_WHEN: Record<StInertActivationField, (value: unknown, gates: Readonly<Record<string, unknown>>) => boolean> = {
  keysecondary: nonEmptyArray,
  probability: (value, gates) => typeof value === "number" && Number.isFinite(value) && value < ST_PROBABILITY_ALWAYS && gates["useProbability"] !== false,
  scanDepth: isNumber,
  caseSensitive: isBoolean,
  matchWholeWords: isBoolean,
  group: nonEmptyString,
  sticky: isPositive,
  cooldown: isPositive,
  delay: isPositive,
  excludeRecursion: isTrue,
  preventRecursion: isTrue,
  delayUntilRecursion: isTrue,
  vectorized: isTrue,
  triggers: nonEmptyArray,
  characterFilter: (value) => isPlainObject(value) && (nonEmptyArray(value["names"]) || nonEmptyArray(value["tags"])),
  automationId: nonEmptyString,
  outletName: nonEmptyString,
  matchPersonaDescription: isTrue,
  matchCharacterDescription: isTrue,
  matchCharacterPersonality: isTrue,
  matchCharacterDepthPrompt: isTrue,
  matchScenario: isTrue,
  matchCreatorNotes: isTrue,
};

/** Where an embedded card book (`character_book`) keeps a field: a key of the entry, or of its `extensions`. */
type CardSpelling = { readonly entry: string } | { readonly extensions: string };

/** Each inert field's card spellings, read after the world-file spelling. A card entry names secondary keys
 *  `secondary_keys` and keeps the rest under `extensions` in snake case; `characterFilter` has no card spelling. */
const CARD_SPELLINGS: Record<StInertActivationField, readonly CardSpelling[]> = {
  keysecondary: [{ entry: "secondary_keys" }],
  probability: [{ extensions: "probability" }],
  scanDepth: [{ extensions: "scan_depth" }],
  caseSensitive: [{ extensions: "case_sensitive" }, { entry: "case_sensitive" }],
  matchWholeWords: [{ extensions: "match_whole_words" }],
  group: [{ extensions: "group" }],
  sticky: [{ extensions: "sticky" }],
  cooldown: [{ extensions: "cooldown" }],
  delay: [{ extensions: "delay" }],
  excludeRecursion: [{ extensions: "exclude_recursion" }],
  preventRecursion: [{ extensions: "prevent_recursion" }],
  delayUntilRecursion: [{ extensions: "delay_until_recursion" }],
  vectorized: [{ extensions: "vectorized" }],
  triggers: [{ extensions: "triggers" }],
  characterFilter: [],
  automationId: [{ extensions: "automation_id" }],
  outletName: [{ extensions: "outlet_name" }],
  matchPersonaDescription: [{ extensions: "match_persona_description" }],
  matchCharacterDescription: [{ extensions: "match_character_description" }],
  matchCharacterPersonality: [{ extensions: "match_character_personality" }],
  matchCharacterDepthPrompt: [{ extensions: "match_character_depth_prompt" }],
  matchScenario: [{ extensions: "match_scenario" }],
  matchCreatorNotes: [{ extensions: "match_creator_notes" }],
};

/** The probability gate's switch, which both spellings name `useProbability`. */
const USE_PROBABILITY = "useProbability";

/** The first defined value among a field's spellings: the world-file key, then each card spelling in order. */
function firstDefined(metadata: Record<string, unknown>, extensions: Record<string, unknown>, world: string, card: readonly CardSpelling[]): unknown {
  const candidates = [metadata[world], ...card.map((spelling) => ("entry" in spelling ? metadata[spelling.entry] : extensions[spelling.extensions]))];
  return candidates.find((value) => value !== undefined && value !== null);
}

/** The inert ST activation fields an entry's metadata carries with a non-default value, in tuple order. The one
 *  reader of every spelling a stored entry can hold: a world-file entry and a card book entry, first defined wins. */
export function inertActivationFields(metadata: unknown): InertActivationField[] {
  if (!isPlainObject(metadata)) {
    return [];
  }
  const extensions = isPlainObject(metadata["extensions"]) ? metadata["extensions"] : {};
  const gates = { [USE_PROBABILITY]: firstDefined(metadata, extensions, USE_PROBABILITY, [{ extensions: USE_PROBABILITY }]) };
  const out: InertActivationField[] = [];
  for (const field of ST_INERT_ACTIVATION_FIELDS) {
    const value = firstDefined(metadata, extensions, field, CARD_SPELLINGS[field]);
    if (value !== undefined && SET_WHEN[field](value, gates)) {
      out.push({ field, value });
    }
  }
  return out;
}

/** Each inert field a book's entries carry, with how many entries carry it, in first-seen order. */
export function inertFieldCounts(entries: readonly { readonly metadata?: unknown }[]): { readonly field: StInertActivationField; readonly entries: number }[] {
  const counts = new Map<StInertActivationField, number>();
  for (const entry of entries) {
    for (const { field } of inertActivationFields(entry.metadata)) {
      counts.set(field, (counts.get(field) ?? 0) + 1);
    }
  }
  return [...counts].map(([field, count]) => ({ field, entries: count }));
}
