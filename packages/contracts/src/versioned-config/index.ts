// `defineVersionedConfig` — the ONE "versioned blob + lift loop" primitive shared by AppSettings,
// UserSettings, and PromptConfig: only the schema, version, default, and lifts vary, so one owner is what
// keeps the three from drifting. Boot-critical:
// it must exist before `@orb/contracts/settings` AND `@orb/contracts/preset` can compile (the single most
// boot-fragile contracts edge).
//
// Parse contract: ALWAYS returns a valid T. A non-object input, a corrupted blob that fails even after
// lifts, or null/undefined → the `default` (the lenient shape; a malformed stored preset degrading to
// its default beats a hard load failure mid-session).
//
// …but degrading is only correct for the CURRENT REQUEST. A read-modify-WRITE that cannot tell the
// degraded stand-in from the real blob persists the default and destroys the user's data silently.
// `parseOutcome` is that discriminator: same value as
// `parse`, plus whether it is the stored blob or a stand-in for one that could not be read. Every write
// seam branches on it (`domain/settings/substrate/stored-config.ts`); read seams keep using `parse`.
//
// TWO ways `intact: true` can LIE, both closed here (the same wipe family):
//
//  1. A blob from the FUTURE (a newer build wrote it; a rollback / branch switch / older client reads it).
//     There is no lift for a version ABOVE `def.version`, so the walk never runs and the current
//     (non-strict) schema simply STRIPS every field this build has never heard of — a successful parse
//     over a truncated blob. READ POSTURE (chosen deliberately): serve the stripped value so the
//     session stays usable, but report `intact: false` + `versionFromFuture` so every write seam REFUSES.
//     Degrading the VALUE to `default` instead would read to the user as "my settings reset", which is the
//     visible half of the very failure this guard exists to prevent; the write refusal is the load-bearing
//     half. (A future blob the current schema cannot parse at all still falls back to `default`.)
//  2. A leaf that SELF-HEALS with `.catch()`. `intact` is decided by `def.schema.safeParse`, so a leaf
//     that catches its own failure makes the parse succeed over data the blob no longer carries —
//     `intact: true` cannot mean "the stored blob was fully read" while any `.catch()` sits below it.
//     A whole-COLLECTION `.catch([])` therefore erases every good row with the one bad one, invisibly to
//     the guard (`appearance.backgroundLibrary`). Collection leaves under a versioned config use
//     {@link tolerantArray} — one bad element costs one element. The array leaves divide three ways:
//     `appearance.backgroundLibrary` + `chat.customStoppingStrings` carry user CONTENT and use
//     `tolerantArray`; `appearance.blurSurfaces` KEEPS its whole-collection self-heal because an empty set
//     is itself a meaningful stored value there (filtering would fabricate a deliberate opt-out — the
//     reasoning is at its own leaf); and `chat.autoSwipe.blacklist`
//     (`settings/index.ts`, the `autoSwipe` object) carries NO `.catch` AT ALL — LOUD not
//     LOSSY: one non-string element fails `z.array(z.string())`, which fails the enclosing `autoSwipe` object
//     (its own `.prefault({})` only supplies a MISSING object, it does not cushion an internal validation
//     failure), which fails the whole blob — every settings write for that user refuses until the blacklist
//     is fixed, rather than silently losing an entry. A blacklist entry is compared against
//     `{{user}}`/`{{char}}`-resolved reply text at swipe time, so a SILENTLY dropped entry would be a silent
//     BEHAVIOR regression (fewer things trigger an auto-swipe) with no on-screen signal, where the loud
//     refusal at least surfaces at the write.
//     The object-valued `.catch(undefined)` override groups (`memoryDefaults`, `rateLimits`, …) keep their
//     documented whole-group self-heal — they are re-enterable admin overrides, and the tradeoff is stated
//     at each group in `settings/index.ts`.
//     Scalar `.catch()` leaves are unchanged: self-heal is right for a scalar.
//
// A FILE the user hands in (a settings backup) is read per leaf instead (`parseDroppingRejected`): every leaf the schema
// accepts lands as the file has it, and each rejected leaf is named. A rejected leaf takes the user's current value at
// the same path, so an import never silently overwrites a good value; with no current value it is removed and its
// default applies. A leaf the schema answers with its own `.catch()` default is rejected too: a value the parse changed is not the
// file's. A rejected list element is left out and the rest of the list lands. Reading such a file through
// `parse` would answer the whole default for one bad leaf, and the import would write those defaults over every section
// the file carried.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare.
import { isPlainObject } from "@orb/kit/guards";
import { UnreadableJsonText } from "@orb/kit/json";
import { z } from "zod";

// Schema versions are 1-based; v1 is the floor a probe/lift walk starts from.
const INITIAL_VERSION = 1;

/** Why a stored blob could not be read as `T` — the honest reason a WRITE seam refuses on. */
export const VERSIONED_PARSE_FAILURES = {
  /** The stored value is not a plain object (null/undefined, a scalar, an array, a truncated write). */
  notAnObject: "not-an-object",
  /** The stored text is not JSON at all; the column carries it whole as an {@link UnreadableJsonText}. */
  notJson: "not-json",
  /** A lift in the walk returned a non-object — the migration chain broke on this blob. */
  liftBrokeShape: "lift-broke-shape",
  /** The final-version schema rejected the (possibly lifted) blob. */
  schemaRejected: "schema-rejected",
  /**
   * The blob's version is NEWER than this build knows: there is no lift for it, so the current schema
   * would silently STRIP every field this build has never heard of. The value is still served
   * (see the read posture in the header) but no write may be derived from it.
   */
  versionFromFuture: "version-from-future",
} as const;

export type VersionedParseFailure = (typeof VERSIONED_PARSE_FAILURES)[keyof typeof VERSIONED_PARSE_FAILURES];

/** The FIRST zod issue off a `schema-rejected` failure — enough for a caller to name WHICH field
 *  blew the schema, without carrying the whole zod `ZodError` (an internal detail this contract has never
 *  otherwise leaked). `path` is dot-joined (`"sections.0.content"`), never the raw `PropertyKey[]` — a
 *  caller renders it, never re-walks it structurally (walking it back to source vocabulary, e.g. an ST
 *  prompt identifier, is the CALLER's domain knowledge, not this primitive's). */
export interface VersionedParseIssue {
  readonly path: string;
  readonly message: string;
}

/**
 * `parse`'s value plus its PROVENANCE. `intact: true` ⇒ `value` IS the stored blob (lifted + validated);
 * `intact: false` ⇒ `value` is a STAND-IN for a blob that could not be read faithfully — the `default`,
 * or (for `version-from-future` only) the stored blob minus the fields this build cannot represent — and
 * overwriting storage with anything derived from it would destroy the real data.
 *
 * `issue` is populated ONLY for `schema-rejected` — the one failure with a zod error to name; a
 * write-time REFUSAL (`requireIntactStoredConfig`) still names only the table/scope, never blob contents
 * (the leak-free posture), but an IMPORT door reading its own freshly-mapped value back through this seam
 * is not reading someone else's stored blob, so naming the offending field there is safe and load-bearing
 * (without it, a 100k-character prompt's owner could not tell which prompt to shrink).
 */
export type VersionedParseOutcome<T> =
  | { readonly intact: true; readonly value: T }
  | { readonly intact: false; readonly value: T; readonly failure: VersionedParseFailure; readonly issue?: VersionedParseIssue };

/** What took a rejected leaf's place: the caller's current value, the schema default, or nothing (a list element). */
export const VERSIONED_LEAF_FALLBACKS = ["kept", "default", "left-out"] as const;

export type VersionedLeafFallback = (typeof VERSIONED_LEAF_FALLBACKS)[number];

/** One rejected leaf of a file read leaf by leaf, and what took its place. */
interface VersionedDroppedLeaf extends VersionedParseIssue {
  readonly fallback: VersionedLeafFallback;
}

/** A file read leaf by leaf: the value, and each rejected leaf with what took its place. */
interface VersionedLeafParse<T> {
  readonly value: T;
  readonly dropped: readonly VersionedDroppedLeaf[];
}

export interface VersionedConfigDef<T> {
  /** Final-version Zod schema. Must accept the output of the last lift. */
  schema: z.ZodType<T>;
  /** Current schema version (1-based). Bump and add a lift when the shape changes. */
  version: number;
  /** Maps a blob at version N → a blob at version N+1. Identity for missing keys is a no-op. */
  lifts: Record<number, (config: Record<string, unknown>) => Record<string, unknown>>;
  /** The fully-defaulted value returned on parse failure / non-object input. */
  default: T;
}

export interface VersionedConfig<T> {
  /**
   * Parse a stored blob, lifting older shapes to the current version first.
   *
   * `storedVersion` — the version the STORAGE layer recorded for this blob (e.g. the
   * `user_settings.schemaVersion` column). When provided (a positive integer) it wins over the
   * in-blob `schemaVersion` probe. Callers whose schema strips `schemaVersion` from the persisted
   * blob MUST pass it — otherwise every blob probes as v1 and all lifts re-run on every read, which
   * corrupts data the moment a lift is non-idempotent (the load-bearing invariant).
   */
  parse: (raw: unknown, storedVersion?: number) => T;
  /**
   * `parse` with its provenance attached — the ONLY read a write path may build on. Same walk, same
   * value; the caller learns whether it got the stored blob or a degraded stand-in.
   *
   * Absence is the CALLER's to model: a never-written blob arrives here as `undefined` and reports
   * `not-an-object`, which is honest (there is nothing to read) but is NOT a corruption — a write seam
   * checks "row absent?" first and only then asks this.
   */
  parseOutcome: (raw: unknown, storedVersion?: number) => VersionedParseOutcome<T>;
  /**
   * Read a file the user hands in, keeping every leaf the schema accepts. Each rejected leaf takes the value `kept`
   * holds at the same path (the caller's current config), or is removed so its default applies; a rejected list
   * element is left out. Every one is named in `dropped`. `null` when the lifts break the blob's shape or it is from a
   * newer build, which no leaf-level repair can fix.
   */
  parseDroppingRejected: (raw: Readonly<Record<string, unknown>>, version: number, kept: Readonly<Record<string, unknown>>) => VersionedLeafParse<T> | null;
}

const versionProbeSchema = z.object({ schemaVersion: z.int().optional() }).strip();

/**
 * The version the walk STARTS from: the externally-recorded version (a storage column) beats the in-blob
 * probe; garbage (non-positive / non-integer) falls back to the probe rather than poisoning the walk.
 */
function startVersion(raw: Record<string, unknown>, storedVersion: number | undefined): number {
  const probe = versionProbeSchema.safeParse(raw);
  const probedVersion = probe.success ? (probe.data.schemaVersion ?? INITIAL_VERSION) : INITIAL_VERSION;
  return storedVersion !== undefined && Number.isInteger(storedVersion) && storedVersion >= INITIAL_VERSION ? storedVersion : probedVersion;
}

/** The first zod issue off a failed `safeParse`, in this contract's own (dot-path) shape — `undefined` only
 *  when zod reports success (never called on that arm) or, defensively, an empty issue list. */
function firstIssue(parsed: z.ZodSafeParseError<unknown>): VersionedParseIssue | undefined {
  const issue = parsed.error.issues[0];
  return issue === undefined ? undefined : { path: issue.path.join("."), message: issue.message };
}

/** The verdict once the lift walk is done: a from-the-future blob (served, never intact), a schema pass
 *  (intact), or a schema rejection (degraded, carrying the first offending field). Split out of
 *  `parseOutcome` purely to keep that function's own branching under the complexity ceiling. */
function verdictAfterLifts<T>(def: VersionedConfigDef<T>, config: Record<string, unknown>, version: number): VersionedParseOutcome<T> {
  const parsed = def.schema.safeParse(config);
  if (version > def.version) {
    // A blob from a NEWER build. The walk above cannot have lifted it — lifts only go forward — so
    // `parsed.data` is the stored blob with every unknown field stripped. Serve it (the session stays
    // usable) and mark it NOT intact so the write seams refuse; header §1 states the posture.
    return { intact: false, value: parsed.success ? parsed.data : def.default, failure: VERSIONED_PARSE_FAILURES.versionFromFuture };
  }
  if (parsed.success) {
    return { intact: true, value: parsed.data };
  }
  const issue = firstIssue(parsed);
  return { intact: false, value: def.default, failure: VERSIONED_PARSE_FAILURES.schemaRejected, ...(issue === undefined ? {} : { issue }) };
}

export interface ConfigLiftResult {
  readonly config: Record<string, unknown>;
  readonly version: number;
}

/** The shared forward walk; callers decide whether an unreadable result degrades or rejects. */
export function liftConfigForward(config: Record<string, unknown>, fromVersion: number, lifts: VersionedConfigDef<never>["lifts"]): ConfigLiftResult | null {
  let version = fromVersion;
  let out = config;
  for (let lift = lifts[version]; lift !== undefined; lift = lifts[version]) {
    const next = lift(out);
    if (!isPlainObject(next)) {
      return null;
    }
    out = next;
    version += 1;
  }
  return { config: out, version };
}

// The deepest part of a rejected path the blob still holds: the leaf itself, or, when a required leaf is already gone,
// its nearest present container. Located before any repair of the pass runs, so each target is a holder reference
// plus a key, and an array index is the one the issue named.
interface RejectedPart {
  readonly holder: object;
  readonly key: PropertyKey;
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

function locate(config: Record<string, unknown>, path: readonly PropertyKey[], message: string): RejectedPart | null {
  const at: PropertyKey[] = [];
  let holder: object | null = null;
  let key: PropertyKey | null = null;
  let node: unknown = config;
  for (const segment of path) {
    if (!((isPlainObject(node) || Array.isArray(node)) && Object.hasOwn(node, segment))) {
      break;
    }
    holder = node;
    key = segment;
    at.push(segment);
    node = Reflect.get(node, segment);
  }
  return holder === null || key === null ? null : { holder, key, path: at, message };
}

const CAUGHT_MESSAGE = "the schema replaced this value";
const CAUGHT_ELEMENT_MESSAGE = "the schema cannot read this list element";

// Held only while a file is read leaf by leaf (`parseDroppingRejected`), whose parse is synchronous: a `tolerantArray`
// then reports each element it cannot read as an issue instead of dropping it unseen.
let namingDroppedElements = false;

function safeParseNamingDropped<T>(schema: z.ZodType<T>, config: Record<string, unknown>): z.ZodSafeParseResult<T> {
  namingDroppedElements = true;
  try {
    return schema.safeParse(config);
  } finally {
    namingDroppedElements = false;
  }
}

// The paths whose value the schema replaced: a scalar the parse answered differently, or a value whose container kind
// the parse changed. A list is compared by kind only; its elements are the schema's own to keep or drop. A key the
// parse omits is a key the schema strips, not a replacement.
function caughtPaths(raw: unknown, parsed: unknown, at: readonly string[] = []): (readonly string[])[] {
  if (isPlainObject(raw)) {
    if (!isPlainObject(parsed)) {
      return [at];
    }
    return Object.keys(raw).flatMap((key) => (Object.hasOwn(parsed, key) ? caughtPaths(raw[key], parsed[key], [...at, key]) : []));
  }
  if (Array.isArray(raw)) {
    return Array.isArray(parsed) ? [] : [at];
  }
  return isPlainObject(parsed) || Array.isArray(parsed) || !Object.is(raw, parsed) ? [at] : [];
}

// The value `kept` holds at `path`. A path through a list has none: an index in the file names no element of `kept`.
function keptAt(kept: Readonly<Record<string, unknown>>, path: readonly PropertyKey[]): unknown {
  let node: unknown = kept;
  for (const segment of path) {
    if (!isPlainObject(node) || typeof segment !== "string" || !Object.hasOwn(node, segment)) {
      return undefined;
    }
    node = node[segment];
  }
  return node;
}

// One pass of repairs. Object members are set or removed first; list elements go last, highest index first, so no
// splice moves an element another issue of the same pass names. A path restored from `kept` once and rejected again
// is removed, so a pass always restores a new path or shrinks the blob, and the walk ends.
function repair(parts: readonly RejectedPart[], kept: Readonly<Record<string, unknown>>, dropped: Map<string, VersionedDroppedLeaf>): void {
  const unique = [...new Map(parts.map((part) => [part.path.map(String).join("."), part])).entries()];
  const elements: [string, RejectedPart & { readonly holder: unknown[]; readonly key: number }][] = [];
  for (const [path, part] of unique) {
    const { holder, key, message } = part;
    if (Array.isArray(holder) && typeof key === "number") {
      elements.push([path, { ...part, holder, key }]);
      continue;
    }
    const current = dropped.get(path)?.fallback === "kept" ? undefined : keptAt(kept, part.path);
    if (current === undefined) {
      Reflect.deleteProperty(holder, key);
    } else {
      Reflect.set(holder, key, structuredClone(current));
    }
    dropped.set(path, { path, message, fallback: current === undefined ? "default" : "kept" });
  }
  for (const [path, { holder, key, message }] of elements.toSorted(([, a], [, b]) => b.key - a.key)) {
    holder.splice(key, 1);
    dropped.set(path, { path, message, fallback: "left-out" });
  }
}

export function defineVersionedConfig<T>(def: VersionedConfigDef<T>): VersionedConfig<T> {
  const degraded = (failure: VersionedParseFailure): VersionedParseOutcome<T> => ({ intact: false, value: def.default, failure });

  // The ONE walk. `parse` is this minus the provenance, so the two can never disagree.
  const parseOutcome = (raw: unknown, storedVersion?: number): VersionedParseOutcome<T> => {
    if (raw instanceof UnreadableJsonText) {
      return degraded(VERSIONED_PARSE_FAILURES.notJson);
    }
    if (!isPlainObject(raw)) {
      return degraded(VERSIONED_PARSE_FAILURES.notAnObject);
    }
    const lifted = liftConfigForward(raw, startVersion(raw, storedVersion), def.lifts);
    return lifted === null ? degraded(VERSIONED_PARSE_FAILURES.liftBrokeShape) : verdictAfterLifts(def, lifted.config, lifted.version);
  };

  const parseDroppingRejected = (
    raw: Readonly<Record<string, unknown>>,
    version: number,
    kept: Readonly<Record<string, unknown>>,
  ): VersionedLeafParse<T> | null => {
    const lifted = liftConfigForward(structuredClone({ ...raw }), version, def.lifts);
    if (lifted === null || lifted.version > def.version) {
      return null;
    }
    const config = lifted.config;
    const dropped = new Map<string, VersionedDroppedLeaf>();
    for (let parsed = safeParseNamingDropped(def.schema, config); ; parsed = safeParseNamingDropped(def.schema, config)) {
      if (parsed.success) {
        // A leaf with its own `.catch()` never fails: the schema answers its default and nothing says so. A value the schema
        // changed is not the file's value, so it is repaired as rejected: the current value, or the default.
        const caught = caughtPaths(config, parsed.data).flatMap((path) => locate(config, path, CAUGHT_MESSAGE) ?? []);
        if (caught.length === 0) {
          return { value: parsed.data, dropped: [...dropped.values()] };
        }
        repair(caught, kept, dropped);
        continue;
      }
      const parts = parsed.error.issues.flatMap((issue) => locate(config, issue.path, issue.message) ?? []);
      if (parts.length === 0) {
        return null;
      }
      repair(parts, kept, dropped);
    }
  };

  return {
    parse(raw: unknown, storedVersion?: number): T {
      return parseOutcome(raw, storedVersion).value;
    },
    parseOutcome,
    parseDroppingRejected,
  };
}

/**
 * A COLLECTION leaf for a versioned config: element-wise tolerance instead of a whole-array `.catch()`.
 * One malformed element costs THAT element; every readable element survives. A whole-array `.catch([])`
 * would let a single malformed `backgroundLibrary` row erase the whole library, and because that `.catch`
 * makes the parse succeed, `parseOutcome` reports `intact: true` and the intact write guard persists the
 * erasure.
 *
 * `whenNotAnArray` is the only whole-collection fallback left, and it fires ONLY when the stored value is
 * not an array at all — a shape with no element-wise reading. It exists because
 * `appearanceSettingsSchema.parse()` is contractually TOTAL (the client's device-local boot hint parses an
 * untrusted localStorage blob through it and must not throw — `client/src/state/appearance-boot-hint.ts`).
 *
 * Lives here rather than in a schema module because it is the other half of the `intact` contract above:
 * this is what a leaf must use so `intact: true` keeps meaning "the stored blob was fully read".
 */
export function tolerantArray<T>(entry: z.ZodType<T>, whenNotAnArray: readonly T[]): z.ZodType<T[]> {
  return z.preprocess(
    (value) => (Array.isArray(value) ? value : [...whenNotAnArray]),
    z.array(z.unknown()).transform((rows, ctx): T[] =>
      rows.flatMap((row, index): T[] => {
        const parsed = entry.safeParse(row);
        if (parsed.success) {
          return [parsed.data];
        }
        // A stored blob loses the element quietly; a file read raises it so the read names it and takes it out.
        if (namingDroppedElements) {
          ctx.issues.push({ code: "custom", message: CAUGHT_ELEMENT_MESSAGE, input: row, path: [index] });
        }
        return [];
      }),
    ),
  );
}

export const versionedParseFailureSchema = z.enum(VERSIONED_PARSE_FAILURES) satisfies z.ZodType<VersionedParseFailure>;
