// @orb/contracts/character — THE ONE canonical character card.
// No versions: the card IS the flat `characters` row, edited in place. No `raw` blob — every known field
// has a typed home, so an app-authored card round-trips identically to an imported one.

import type { AssetId, CharacterHandle, CharacterId, CharacterSnapshotId, ChatId, LookupText, PluginId, TagId, UserId } from "@orb/kit/ids";
import { brandedId, ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { injectionDirectiveSchema } from "@orb/kit/injection";
import { jsonObjectSchema } from "@orb/kit/json";
import { SLUG_HANDLE_PATTERN, slugifyHandle } from "@orb/kit/slug";
import { trimEndWhile } from "@orb/kit/strings";
import { z } from "zod";
import { cardFaceFields } from "#card-face";
import type { Principal } from "#identity";
import { ATTACHED_REGEX_SCRIPTS_WIRE_KEY, attachedRegexScriptRefSchema, regexScriptCardSchema, regexScriptCardViewSchema } from "#regex";
import { pageDirectionShape } from "#rpc";
import type { TagFolderType, TagView } from "#tag";
import { tagFolderTypeSchema, tagViewSchema } from "#tag";
import type { ThemeBackground, ThemeOverride } from "#theme";
import { themeBackgroundInputSchema, themeBackgroundSchema, themeOverrideSchema } from "#theme";
import { tolerantArray } from "#versioned-config";
// The analysis leaf avoids a cycle: refinery's public root composes these character validators.
import type { RefineryAnalyzePayload } from "../refinery/core.ts";
import { refineryAnalyzePayloadSchema, refineryAnalyzePayloadViewSchema } from "../refinery/core.ts";
// The workloads scope leaf has no import back into this area; the area root would close a cycle through refinery.
import type { WorkloadEstimateScope, WorkloadRunScope } from "../workloads/execution.ts";
import { worldBookRoleSchema } from "../world-info/schemas.ts";

const HANDLE_MIN = 1;
const HANDLE_MAX = 200;
// CARD-CONTENT ceiling (greetings/systemPrompt/…). The FACE fields (name/description/starred/
// avatarAssetId) spread `cardFaceFields` (D137(E)) — their limits live in `#card-face`, not here.
const TEXT_MAX = 100_000;
const CREATOR_MAX = 200;
const CARD_VERSION_MAX = 200;
const NICKNAME_MAX = 200;
const SOURCE_MAX = 100;
const GREETINGS_MAX = 100;
const REGEX_SCRIPTS_MAX = 500;

// ── Card spec markers (Character-Card V2 / V3) ──────────────────────────────────────────────────────────
// The wire `spec` values this serde reads AND emits. V1 + Pygmalion-Gradio cards normalize to the V2 field
// set (they predate V2 but share its `{ data }` shape). V3 is a strict SUPERSET of V2 — every V2 field plus
// the additive ones (`assets`/`nickname`/`source`/`group_only_greetings`/`creator_notes_multilingual`/
// `creation_date`/`modification_date`, lorebook `use_regex`), so a V2 card IS a V3 card with the extras
// absent. The canonical card carries the spec it was READ from so export round-trips it (V2→V2, V3→V3).
export const CHARA_CARD_V2_SPEC = "chara_card_v2";
export const CHARA_CARD_V3_SPEC = "chara_card_v3";
const CARD_SPECS = [CHARA_CARD_V2_SPEC, CHARA_CARD_V3_SPEC] as const;
export type CardSpec = (typeof CARD_SPECS)[number];
const cardSpecSchema = z.enum(CARD_SPECS) satisfies z.ZodType<CardSpec>;

/**
 * The `creator` every SHIPPED example card carries — the tell that a row in the library is app-authored
 * rather than the owner's own work or an import.
 *
 * It lives here because both ends need it and neither may import the other: the default-card pack stamps it
 * (`domain/character/seeder/cards.ts`, `AUTHORED_CARD_DEFAULTS.creator`) and the client's provenance readout
 * reads it (`character-overview-card.tsx`). The Origin readout derives from the server's projection, so a
 * fresh library's shipped cards are not reported as the owner's own work.
 *
 * It is a card-content field, so it is a HEURISTIC by construction: an imported card whose author wrote
 * `orbweaver` in its creator field reads as shipped too. That is the honest limit of a claim derived from
 * card content, and it is strictly better than a claim derived from nothing.
 */
export const AUTHORED_CARD_CREATOR = "orbweaver";

// WHERE A CHARACTER IN THE LIBRARY CAME FROM — the closed verdict both read models project.
//
// `shipped` = one of the app's own default cards ({@link AUTHORED_CARD_CREATOR}) · `imported` = brought in
// from outside (the row carries an `importedFrom`) · `authored` = the owner made it here. Three arms, total
// over every row: the Characters landing shelves a fresh install by this, and a row with no answer is a row
// with no shelf.
//
// NOT to be confused with the CARD's own `source` field, which is the V3 card's `data.source` provenance-URL
// list carried verbatim through the serde — a different fact under a name the wire already owns.
const CHARACTER_PROVENANCES = ["shipped", "imported", "authored"] as const;
export type CharacterProvenance = (typeof CHARACTER_PROVENANCES)[number];

/**
 * THE ONE DERIVATION of {@link CharacterProvenance}, from columns the `characters` row already carries — no
 * provenance column, and no second derivation at either end.
 *
 * It lives in contracts for the same reason {@link AUTHORED_CARD_CREATOR} does: the server read seam calls
 * it (`domain/character/persistence/queries.ts` — `summaryOf` and `detailOf`) and the client only DISPATCHES
 * on the result, and neither package may import the other. An Origin readout that derives this
 * itself from two raw columns cannot answer on the list row, which carries neither.
 *
 * ORDER IS LOAD-BEARING: `imported` wins outright. A card imported FROM another Orbweaver install carries
 * both signals, and what it IS to this library is an import. The shipped arm inherits
 * {@link AUTHORED_CARD_CREATOR}'s honest limit — it reads card CONTENT, so a foreign card whose author typed
 * `orbweaver` reads as shipped.
 */
export function characterProvenanceOf(row: { readonly importedFrom: string | null; readonly creator: string | null }): CharacterProvenance {
  if (row.importedFrom !== null) {
    return "imported";
  }
  return row.creator === AUTHORED_CARD_CREATOR ? "shipped" : "authored";
}

/** The `importedFrom` prefix marking a plugin-funnel canon-write — distinct from a raw filename (file-upload
 *  import) and from the OTHER synthetic provenance keys already minted elsewhere (`handoff:<chatId>:<id>`,
 *  `rpg-promotion:v1:<chatId>:<actorKey>`). A reader that wants to special-case "came in through a plugin"
 *  (the client's provenance printer) keys on this prefix rather than re-deriving the shape. */
const PLUGIN_IMPORTED_FROM_PREFIX = "plugin";

/**
 * Mint the deterministic `importedFrom` value for a card ingested through a plugin's `character.ingest` /
 * `character.ingestAsset` capability.
 *
 * THE HUB'S OWN CARD ID NEVER REACHES THIS FUNNEL, AND THAT IS THE POINT. `character.ingest`'s wire shape is
 * `{ card: Record<string, unknown> }` — arbitrary, plugin-authored JSON the funnel treats as UNTRUSTED
 * CONTENT — so a `source`/`ref` pulled out of that payload (which hub, which card path) would be a claim the
 * INGESTING PLUGIN makes about itself, unverifiable and spoofable by any plugin holding the grant. The one
 * identity the funnel actually knows and that compose has already verified is the PLUGIN's own manifest id
 * (closed over at `domain/plugin/substrate/bridge.ts`, never guest-supplied) — paired with the imported
 * bytes' own content hash (the SAME hash the row dedupes and displays by), which makes a byte-identical
 * re-ingest through the SAME plugin mint the SAME string without ever trusting plugin-authored content for
 * attribution. A hub row therefore cannot name this value; a guest matches hub cards through its own card state.
 */
export function pluginImportedFrom(pluginId: PluginId, contentHash: string): string {
  return `${PLUGIN_IMPORTED_FROM_PREFIX}:${pluginId}:${contentHash}`;
}

/** The plugin id out of a {@link pluginImportedFrom} string, or `null` for any other shape (a filename, one
 *  of the other synthetic provenance keys, or `null` itself). The client's provenance printer uses this to
 *  show the plugin rather than the raw `plugin:<id>:<hash>` string. */
export function parsePluginImportedFrom(importedFrom: string | null): { readonly pluginId: PluginId } | null {
  if (importedFrom === null) {
    return null;
  }
  const prefix = `${PLUGIN_IMPORTED_FROM_PREFIX}:`;
  if (!importedFrom.startsWith(prefix)) {
    return null;
  }
  const rest = importedFrom.slice(prefix.length);
  const sep = rest.lastIndexOf(":");
  if (sep <= 0) {
    return null;
  }
  // The stored string is re-parsed at this boundary, never cast: a provenance key whose middle segment is not
  // a plugin TypeID (a hand-edited row, a foreign shape that happened to start with the prefix) prints raw.
  const parsed = typeIdSchema(ID_PREFIX.plugin).safeParse(rest.slice(0, sep));
  return parsed.success ? { pluginId: parsed.data } : null;
}

// V3 `data.assets[]` — the media manifest; each entry is `{type,uri,name,ext}` (the RisuAI/charx shape,
// e.g. `{type:"icon",uri:"ccdefault:",name:"main",ext:"png"}` or an `embeded://…` charx-ZIP path). PARSED +
// PRESERVED only, so a card round-trips (docs/law/Spine-Config-and-Serialization.md). Resolving an asset URI — charx ZIP extraction, an `http(s)` fetch, `ccdefault:` — and
// consuming it is outside this parser. URI fetches must use the network egress guard: a card is untrusted,
// so a URI fetch is an SSRF surface. The serde stays
// pure parse-and-validate (kit is isomorphic, zero I/O). `z.looseObject` keeps unknown asset keys; the fields are
// lenient (a real-world asset with a missing `type`/`name` never throws — the card spec defaults them to `""`).
const cardAssetText = z.string().catch("");
const cardAssetSchema = z.looseObject({
  type: cardAssetText,
  uri: cardAssetText,
  name: cardAssetText,
  ext: cardAssetText,
});

// Character's Note @ Depth: reuses the shared `@orb/kit/injection` `{depth, role?}` directive.
export const cardDepthPromptSchema = injectionDirectiveSchema.extend({
  /** The note text — macro-aware (`{{char}}`/`{{user}}`/…), resolved at assemble time. */
  prompt: z.string().max(TEXT_MAX),
});
export type CardDepthPrompt = z.infer<typeof cardDepthPromptSchema>;

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// Derived pipeline signals (score + analysis) — not user-authored, absent from create/update. The
// signals object is a CARD field (this file's home turf, like depthPrompt); the analysis half is the
// refinery pipeline's TYPED analyze payload (per-run verdict/soul-check shape — `#refinery` owns it).
// The analysis validators live below both public roots in refinery's private core leaf.
// The read seam heals a malformed blob to null. `score` holds the pipeline's 1-10 rubric (a score run's
// `overallScore`); the read seam's field-level heal nulls only the half that fails, never both.
export const refinerySignalsSchema = z
  .object({
    score: z.number().min(1).max(10).nullable(),
    analysis: refineryAnalyzePayloadSchema.nullable(),
  })
  .strip();
export type RefinerySignals = z.infer<typeof refinerySignalsSchema>;

// Strip mode: also reads imported files.
// one attached world-info book REFERENCE carried on a portable card — `{worldBookId, role}` mirrors
// the `character_books` junction columns (`createdAt` is NOT carried — a re-link is a fresh attach). Books
// are NEVER cloned/embedded through this channel: export bundles the references, import re-links each id it
// can access on the importing install and skips the rest (the portability twin of the duplicate carry).
const attachedBookRefSchema = z
  .object({
    worldBookId: typeIdSchema(ID_PREFIX.worldBook),
    role: worldBookRoleSchema,
  })
  .strip();
export type AttachedBookRef = z.infer<typeof attachedBookRefSchema>;

// The V3-wire key the references ride under (orbweaver-namespaced so it never collides with a card-spec `data.*`
// field). The ONE literal home — the serde OUT-emitter + the import extractor read it from here.
export const ATTACHED_BOOKS_WIRE_KEY = "orbweaver_attached_books";

/** The V3-wire key the exported character's per-owner handle rides under. A restore asks for this handle
 *  first, because a chat bundle names its seats by handle and a handle need not be the slug of the name. */
export const CHARACTER_HANDLE_WIRE_KEY = "orbweaver_handle";

/** The V3-wire key the card's carried background rides under. An asset reference, so a restore re-links it
 *  by its content hash onto the importer's own asset; it is presentation, not part of the import identity. */
export const CHARACTER_BACKGROUND_WIRE_KEY = "orbweaver_background";

// Strip mode: also reads imported files, model output and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// ── Greeting ─────────────────────────────────────────────────────────────────────────────────────────────
// ONE greetings array folds the three V2 card-wire fields: `first_mes` (greetings[0].text), the
// `alternate_greetings` (the rest, `groupOnly` absent/false), and `group_only_greetings` (`groupOnly: true`) —
// offered only in group chats. The serde re-splits them on export (`buildCardV3`) so the round-trip is lossless.
// The extensible-shape call is settled: one array, not a parallel column.
const greetingSchema = z
  .object({
    /** The greeting text — macro-aware (`{{char}}`/`{{user}}`/…), resolved at read. */
    text: z.string().max(TEXT_MAX),
    /** True ⇒ offered ONLY in group chats (`data.group_only_greetings`). Absent ⇒ a normal greeting. Never
     *  set on greetings[0] (the first message is always solo-eligible). */
    groupOnly: z.boolean().optional(),
  })
  .strip();
export type Greeting = z.infer<typeof greetingSchema>;

/** The always-a-list DB read-seam coercion for the `characters.greetings` JSON column (+ snapshot blobs): one
 *  malformed greeting costs that greeting, and a non-array value collapses to `[]`. The ONE home the row→view
 *  readers share (queries `cardOf`). */
export const greetingsColumnSchema = tolerantArray(greetingSchema, []);

// Strip mode: also reads stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// Identity-free (no id/handle/ownerId — those are row identity columns, not card content).
const characterCardSchema = z
  .object({
    name: cardFaceFields.name,
    // The face description, `.nullable()` per card-spec fidelity (a V2/V3 card may omit it) — the wrap is
    // character's write semantics; the inner validator is the ONE home.
    description: cardFaceFields.description.nullable(),
    personality: z.string().max(TEXT_MAX).nullable(),
    scenario: z.string().max(TEXT_MAX).nullable(),
    /** Ordered greetings — `[0]` is the first message, the rest are alternates; `groupOnly` marks a
     *  group-chat-only greeting (the folded `group_only_greetings`). */
    greetings: z.array(greetingSchema).max(GREETINGS_MAX),
    exampleMessages: z.string().max(TEXT_MAX).nullable(),
    systemPrompt: z.string().max(TEXT_MAX).nullable(),
    postHistoryInstructions: z.string().max(TEXT_MAX).nullable(),
    /** Character's Note \@ Depth, or null (no/empty note). */
    depthPrompt: cardDepthPromptSchema.nullable(),
    creatorNotes: z.string().max(TEXT_MAX).nullable(),
    // ── Typed card fields (D28): first-class columns, never residue ──
    /** Card-author handle (`data.creator`). */
    creator: z.string().max(CREATOR_MAX).nullable(),
    /** Card author's freeform version STRING (`data.character_version`, e.g. "1.2") — NEVER an int counter. */
    cardVersion: z.string().max(CARD_VERSION_MAX).nullable(),
    // ── V3 content fields: the four `data.*` fields with a home of their own. Absent on a V2 / app-authored
    //    card ⇒ null (the V2-omits-them-cleanly property export relies on). ──
    /** Prompt-facing display name overriding `{{char}}` (V3 `data.nickname`). */
    nickname: z.string().max(NICKNAME_MAX).nullable(),
    /** Provenance URLs / ids the card was sourced from (V3 `data.source`). */
    source: z.array(z.string().max(TEXT_MAX)).max(SOURCE_MAX).nullable(),
    /** Unix-seconds authorship timestamp (V3 `data.creation_date`). */
    creationDate: z.int().nullable(),
    /** Unix-seconds last-modification timestamp (V3 `data.modification_date`). */
    modificationDate: z.int().nullable(),
    /** The card spec's favorite flag (`data.extensions.fav`) landing on `characters.starred` — the
     *  promote-out-of-residue pattern of `depth_prompt`/`regex_scripts` (D28): the IN-adapter reads it, the
     *  residue drops the key, and the OUT-emitter writes it back FROM THE LIVE ROW (so a star toggled in orb
     *  exports truthfully instead of replaying the imported byte). OPTIONAL on the `regexScripts` precedent:
     *  present at the serde boundary; the domain's card projection omits it (the row column is the home). */
    starred: z.boolean().optional(),
    /** The card-wire regex scripts (`data.extensions.regex_scripts` / V2 root `data.regex_scripts`) —
     *  the LIFT/RE-EMBED slot, present ONLY at the serde boundary: the importer hands these to the regex
     *  domain to mint library rows + a `character_regex_scripts` attachment, and the exporter fills it by
     *  walking that junction back out (byte-shape-identical card wire). The DOMAIN's card projection OMITS it
     *  — a character does not carry scripts by value (D121-E). */
    regexScripts: z.array(regexScriptCardSchema).max(REGEX_SCRIPTS_MAX).optional(),
    /** Residual `data.extensions` MINUS the promoted-to-column fields — genuinely-unknown vendor extras only. */
    extensions: jsonObjectSchema.nullable(),
    /** Residual TOP-LEVEL `data.*` keys MINUS the promoted-to-column fields — distinct from `extensions`. */
    residualData: jsonObjectSchema.nullable(),
    avatarAssetId: cardFaceFields.avatarAssetId,
    /** CardRefinery pipeline signals (derived, not authored). */
    refinery: refinerySignalsSchema.nullable(),
    /** The wire spec this card was READ from (`chara_card_v2`/`chara_card_v3`) so export round-trips it (V2→V2,
     *  V3→V3). Absent for app-authored / V1 / Pygmalion cards — export then defaults to V3. Serde-boundary only
     *  (no backing `characters` column), so a DB round-trip normalizes
     *  to V3; V3-native content (`assets`/`nickname`/…) still survives the DB via the `residualData` column. */
    spec: cardSpecSchema.optional(),
  })
  .strip();
export type CharacterCard = z.infer<typeof characterCardSchema>;

const storedCardText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);
const storedCardInstant = z
  .number()
  .nullish()
  .transform((value) => value ?? null);

/** History retains older card shapes; scalars validate here and structured fields use each reader's declared heal. */
export const storedCardBlobSchema = characterCardSchema.omit({ starred: true, regexScripts: true, spec: true }).extend({
  name: z.string(),
  description: storedCardText,
  personality: storedCardText,
  scenario: storedCardText,
  exampleMessages: storedCardText,
  systemPrompt: storedCardText,
  postHistoryInstructions: storedCardText,
  creatorNotes: storedCardText,
  creator: storedCardText,
  cardVersion: storedCardText,
  nickname: storedCardText,
  creationDate: storedCardInstant,
  modificationDate: storedCardInstant,
  avatarAssetId: characterCardSchema.shape.avatarAssetId.nullish().transform((value) => value ?? null),
  greetings: z.unknown().optional(),
  depthPrompt: z.unknown().optional(),
  source: z.unknown().optional(),
  extensions: z.unknown().optional(),
  residualData: z.unknown().optional(),
  refinery: z.unknown().optional(),
});
export type StoredCardBlob = z.output<typeof storedCardBlobSchema>;

/** The character-handle boundary every producer and authored input validates through: the slug alphabet
 *  ({@link SLUG_HANDLE_PATTERN}, the security property that lets a handle be an export path segment) under
 *  a cap measured in JavaScript string length (UTF-16 code units), which is also Zod's `string().max` unit. */
export const characterHandleSchema = z
  .string()
  .min(HANDLE_MIN)
  .max(HANDLE_MAX)
  .regex(SLUG_HANDLE_PATTERN)
  .pipe(brandedId("CharacterHandle")) satisfies z.ZodType<CharacterHandle>;

/** A handle as a READ projects it: length only, never the alphabet. The synthetic `__group__*` rows sit
 *  outside the alphabet by design, and a row stored before the alphabet was enforced must keep reading;
 *  anything that writes such a value somewhere else derives it through {@link portableCharacterHandle}. */
export const storedCharacterHandleSchema = z.string().min(HANDLE_MIN).max(HANDLE_MAX).pipe(brandedId("CharacterHandle")) satisfies z.ZodType<CharacterHandle>;

/** True when `value` is a handle {@link characterHandleSchema} admits. */
function isCharacterHandle(value: string): boolean {
  return characterHandleSchema.safeParse(value).success;
}

/** The handle a stored row carries off this box (a card's wire key, a chat's archive directory and seat
 *  list): the handle itself when it is inside the alphabet, else its slug, so a row stored before the
 *  alphabet was enforced still exports as a safe path segment and every file of one export agrees on it. */
export function portableCharacterHandle(stored: LookupText<CharacterHandle>): CharacterHandle {
  return characterHandleSchema.parse(isCharacterHandle(stored) ? stored : slugifyHandle(stored));
}

/** Append a machine suffix while keeping the result inside {@link characterHandleSchema}.
 *
 * The suffix gets its full UTF-16-unit budget first; the source is then shortened on a code-point boundary.
 * Iterating the source by code point is load-bearing: a plain `slice(0, budget)` can stop between a non-BMP
 * character's surrogate pair and persist an ill-formed string. The final parse is the brand boundary, so
 * callers never assert a derived string into `CharacterHandle` themselves. */
export function deriveCharacterHandle(source: CharacterHandle, suffix: string): CharacterHandle {
  const sourceBudget = HANDLE_MAX - suffix.length;
  if (sourceBudget < HANDLE_MIN) {
    throw new Error("a derived character-handle suffix must leave room for the source");
  }
  let sourceUnits = 0;
  let boundedSource = "";
  for (const point of portableCharacterHandle(source)) {
    if (sourceUnits + point.length > sourceBudget) {
      break;
    }
    boundedSource += point;
    sourceUnits += point.length;
  }
  // A cut that lands just after a separator would leave `--` against the suffix, which the alphabet refuses.
  boundedSource = trimEndWhile(boundedSource, "-");
  if (boundedSource.length < HANDLE_MIN) {
    throw new Error("a derived character handle must retain a non-empty source");
  }
  return characterHandleSchema.parse(`${boundedSource}${suffix}`);
}

// Strip mode: also reads imported files and model output; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// The ONE schema the tRPC router AND the import normalizer validate against. Pipeline-derived `refinery`
// is NOT here. null clears a field; omit to leave it unchanged.
export const createCharacterSchema = z
  .object({
    // The card-slug WIRE boundary: length-validated, then branded (`CharacterHandle`, the identity-VALUE
    // brand `characters.handle` carries) — every consumer downstream of the parse is nominally typed.
    handle: characterHandleSchema,
    name: cardFaceFields.name,
    description: cardFaceFields.description,
    personality: z.string().max(TEXT_MAX).nullable().optional(),
    scenario: z.string().max(TEXT_MAX).nullable().optional(),
    greetings: z.array(greetingSchema).max(GREETINGS_MAX).nullable().optional(),
    exampleMessages: z.string().max(TEXT_MAX).nullable().optional(),
    systemPrompt: z.string().max(TEXT_MAX).nullable().optional(),
    postHistoryInstructions: z.string().max(TEXT_MAX).nullable().optional(),
    creatorNotes: z.string().max(TEXT_MAX).nullable().optional(),
    creator: z.string().max(CREATOR_MAX).nullable().optional(),
    cardVersion: z.string().max(CARD_VERSION_MAX).nullable().optional(),
    nickname: z.string().max(NICKNAME_MAX).nullable().optional(),
    source: z.array(z.string().max(TEXT_MAX)).max(SOURCE_MAX).nullable().optional(),
    creationDate: z.int().nullable().optional(),
    modificationDate: z.int().nullable().optional(),
    // NO `regexScripts` (D121-E): a character does not carry scripts by value, so the CREATE input has no
    // slot for them. The import path reads them off the PARSED CARD and hands them to the regex domain's lift
    // op (which mints library rows + the `character_regex_scripts` attachment) — the `importLorebook` shape.
    extensions: jsonObjectSchema.nullable().optional(),
    residualData: jsonObjectSchema.nullable().optional(),
    avatarAssetId: cardFaceFields.avatarAssetId.optional(),
    /** The owner's star; an imported card lands with the star its file carries (`extensions.fav`). */
    starred: cardFaceFields.starred.optional(),
    /** Character's Note \@ Depth — null clears it; omit to leave unchanged. */
    depthPrompt: cardDepthPromptSchema.nullable().optional(),
  })
  .strip();
export type CreateCharacterInput = z.infer<typeof createCharacterSchema>;

/** Clamp a string to `max` (null/undefined pass through) — the string half of the import repair. */
function clampStr(v: string, max: number): string;
function clampStr(v: string | undefined, max: number): string | undefined;
function clampStr(v: string | null | undefined, max: number): string | null | undefined;
function clampStr(v: string | null | undefined, max: number): string | null | undefined {
  return typeof v === "string" && v.length > max ? v.slice(0, max) : v;
}

/**
 * Best-effort REPAIR of an imported card candidate BEFORE validation: clamp over-cap strings and oversized
 * arrays to the contract limits so a foreign card with a too-long field (a novella stuffed in
 * `character_version`, a hundred-and-one greetings) still imports instead of being rejected outright. This is
 * the "repair, then isolate" boundary posture — structural/type defects it cannot fix fall through to the
 * import loop's per-card isolation (skip + count, never abort the batch).
 *
 * IMPORT-ONLY: the tRPC create/update path does NOT call this — a user editing their own card must see the
 * real limit, not a silent truncation. Lives here, beside the caps + `createCharacterSchema`, so the repair
 * and the limits it clamps to can never drift.
 */
export function repairImportedCardInput(input: z.input<typeof createCharacterSchema>): z.input<typeof createCharacterSchema> {
  return {
    ...input,
    personality: clampStr(input.personality, TEXT_MAX),
    scenario: clampStr(input.scenario, TEXT_MAX),
    exampleMessages: clampStr(input.exampleMessages, TEXT_MAX),
    systemPrompt: clampStr(input.systemPrompt, TEXT_MAX),
    postHistoryInstructions: clampStr(input.postHistoryInstructions, TEXT_MAX),
    creatorNotes: clampStr(input.creatorNotes, TEXT_MAX),
    creator: clampStr(input.creator, CREATOR_MAX),
    cardVersion: clampStr(input.cardVersion, CARD_VERSION_MAX),
    nickname: clampStr(input.nickname, NICKNAME_MAX),
    greetings: Array.isArray(input.greetings)
      ? input.greetings.slice(0, GREETINGS_MAX).map((g) => ({ ...g, text: clampStr(g.text, TEXT_MAX) }))
      : input.greetings,
    source: Array.isArray(input.source) ? input.source.slice(0, SOURCE_MAX).map((s) => clampStr(s, TEXT_MAX)) : input.source,
  };
}

export const updateCharacterSchema = createCharacterSchema.partial().extend({
  starred: cardFaceFields.starred.optional(),
  archived: z.boolean().optional(),
  forbidExternalMedia: z.boolean().nullable().optional(),
  /** Tri-state: null = inherit the deployment default, true = HTML renders TRUSTED, false = force untrusted. */
  trustHtml: z.boolean().nullable().optional(),
  /** The interactive-card opt-in — the TOP RUNG of the html-trust ladder, stored beside `trustHtml`
   *  and folded with it by `resolveRenderPolicy`. `true` = build this character's routed card documents
   *  under the `interactive` frame posture (and render its HTML trusted, which the rung implies);
   *  `null`/`false`/absent = not interactive (no deployment tier inherits here). A caller that writes this
   *  pair should go through `renderPolicyOverrideForStep` rather than picking two booleans. Selecting the
   *  posture is all the top rung does: card-authored scripts stay CSP-refused on both arms until the
   *  leg-3 security pass grants them. */
  interactiveHtml: z.boolean().nullable().optional(),
  /** `undefined` = leave unchanged; `null` = clear (inherit global theme); a value = set it. */
  themeOverride: themeOverrideSchema.nullable().optional(),
  /** BG-C — the carried card BACKGROUND source (the `themeOverride` twin). `undefined` = leave unchanged;
   *  `null` = clear (no card background); a value = set it. Applies only in a true-solo room, below the
   *  chat-set override (resolution is client-side in the app-shell background resolver). */
  backgroundOverride: themeBackgroundInputSchema.nullable().optional(),
});
export type UpdateCharacterInput = z.infer<typeof updateCharacterSchema>;

// The library-list page bounds — ONE home, because the transport enforces the ceiling and the verb applies
// the default, and a second spelling of either lets the two disagree.
//
// THE CEILING IS LOUD, NOT SILENT. The router REFUSES an over-ceiling ask (a wire-level BAD_REQUEST naming
// the bound), so an ask that cannot be served fails where it is written instead of being answered with a
// silently smaller page. 500 is the ceiling the id→name/portrait LOOKUP MAP callers need. A lookup map is
// still the wrong shape to decorate a row with: the read that carries the datum is where it belongs
// (`ChatSummary.participantPortraits`, resolved by the roster read the list projection already runs).
export const CHARACTER_LIST_DEFAULT_LIMIT = 50;
export const CHARACTER_LIST_MAX_LIMIT = 500;
/** The most faces Home's shelf reads; it shows as many as fit one row beside the door. Homed here so the test corpus
 *  captures the page the client asks for. */
export const HOME_QUICK_PICKS_LIMIT = 6;

// Each sort needs its own keyset, so the wire cursor is discriminated by `sort`. Default = `recent`.
// `bestScore`/`worstScore` read the derived refinery signal (`characters.refinery.score`, 1-10), which is
// NULL until something scores the card — so both directions sink the unscored tail LAST (an unscored card is
// not "the worst", it is unjudged; the `mostChats`/`fewestChats` null-group precedent).
export const CHARACTER_LIST_SORTS = [
  "recent",
  "alpha",
  "starred",
  "newest",
  "oldest",
  "mostChats",
  "fewestChats",
  "largestCards",
  "smallestCards",
  "bestScore",
  "worstScore",
] as const;
export type CharacterListSort = (typeof CHARACTER_LIST_SORTS)[number];
const characterListSortSchema = z.enum(CHARACTER_LIST_SORTS) satisfies z.ZodType<CharacterListSort>;

// `sort` is carried in the payload so the server can reject a cursor minted under a different sort.
const characterListCursorSchema = z.discriminatedUnion("sort", [
  z.strictObject({
    sort: z.literal("recent"),
    /** `null` = the boundary row has never been chatted (the NULLS-LAST tail). */
    lastChattedAt: z.int().nullable(),
    createdAt: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("alpha"),
    name: z.string(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("starred"),
    starred: z.boolean(),
    name: z.string(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("newest"),
    createdAt: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("oldest"),
    createdAt: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("mostChats"),
    /** NOT NULLABLE: the count is a `COUNT` over the caller's visible rooms seated with this
     *  character, so a never-chatted boundary row is `0`, not absent. `0` is the tail in both directions —
     *  DESC reaches it last by arithmetic, ASC by an explicit leading term (an unchatted card is unjudged,
     *  never "fewest"; the `bestScore`/`worstScore` precedent). */
    chatCount: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("fewestChats"),
    /** NOT NULLABLE — see the `mostChats` arm. */
    chatCount: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("largestCards"),
    /** The `characters.token_size` denorm — notNull, so never null (no NULLS-LAST handling). */
    tokenSize: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("smallestCards"),
    /** The `characters.token_size` denorm — notNull, so never null (no NULLS-LAST handling). */
    tokenSize: z.int(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("bestScore"),
    /** `null` = the boundary row has no refinery score yet (the NULLS-LAST tail). Not an int: the refinery
     *  rubric is a weighted average (`refineryScorePayloadSchema.overallScore`). */
    score: z.number().nullable(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
  z.strictObject({
    sort: z.literal("worstScore"),
    /** `null` = the boundary row has no refinery score yet (the NULLS-LAST tail) — see `bestScore`. */
    score: z.number().nullable(),
    id: typeIdSchema(ID_PREFIX.character),
  }),
]);
export type CharacterListCursor = z.infer<typeof characterListCursorSchema>;

// The card wire object — a V2/V3 SUPERSET (`spec` accepts either; V3-additive fields are optional so a
// V2 card validates as "V3 with the extras absent"). The export validates through the loose schemas, so unknown
// vendor keys ride through; the import reads each field through its own schema in the strip-mode field objects,
// so a field the card spells wrong drops alone and no unknown key enters the read.

/** One `character_book` entry's fields. */
export const characterBookEntryFields = z
  .object({
    keys: z.array(z.string()),
    content: z.string(),
    enabled: z.boolean(),
    // Coerced as the import has always read it (a numeric string is the number it spells). The export writes the
    // stored `priority`, a number, so the coercion changes nothing on that side.
    insertion_order: z.coerce.number(),
    comment: z.string().optional(),
    name: z.string().optional(),
    constant: z.boolean().optional(),
    extensions: z.record(z.string(), z.unknown()).optional(),
    // V3-additive lorebook fields. `use_regex` marks the entry's keys as REGEX PATTERNS rather than literals —
    // honored on both halves of the serde: it normalizes into `world_entries.metadata.keyMode` on
    // import and is re-derived from the resolved mode on export, and the keyword matcher compiles accordingly.
    // Decorators are NOT a wire field — V3 embeds them as `@@`-prefixed lines INSIDE `content`, so they ride
    // through verbatim with the content (no separate column). `.catch` keeps a malformed value non-throwing.
    use_regex: z.boolean().optional().catch(undefined),
    /** This app's own entry flag; the export writes it only when set. */
    ignoreBudget: z.boolean().optional(),
  })
  .strip();

/** The embedded `character_book`'s fields. The export writes its name and description only when the book has them. */
export const characterBookFields = z
  .object({
    name: z.string().optional(),
    description: z.string().optional(),
    entries: z.array(characterBookEntryFields.loose()),
  })
  .strip();

/** The `data.extensions` keys this app owns a typed column for: the Character's Note, the favourite flag and the
 *  regex scripts. Every other key is a vendor's, kept whole beside them. A card spells `depth` and `role` more ways
 *  than the column stores (a numeric string, a SillyTavern role number), so the import maps them onto
 *  {@link cardDepthPromptSchema}; the export writes that shape itself. The scripts are read one by one, so each
 *  refused script is named. */
export const characterCardExtensionFields = z
  .object({
    depth_prompt: z.looseObject({ prompt: z.string().optional(), depth: z.unknown().optional(), role: z.unknown().optional() }),
    fav: z.boolean(),
    regex_scripts: z.array(z.unknown()),
  })
  .strip()
  .partial();

/** The card's `data` block fields. */
export const characterCardDataFields = z
  .object({
    name: z.string(),
    description: z.string(),
    personality: z.string(),
    scenario: z.string(),
    first_mes: z.string(),
    mes_example: z.string(),
    system_prompt: z.string(),
    post_history_instructions: z.string(),
    creator: z.string(),
    creator_notes: z.string(),
    character_version: z.string(),
    alternate_greetings: z.array(z.string()),
    tags: z.array(z.string()),
    extensions: characterCardExtensionFields.loose(),
    // The V2 spelling of the script list, at the data block's root instead of under `extensions`.
    regex_scripts: z.array(z.unknown()).optional(),
    character_book: characterBookFields.loose().optional(),
    // ── V3-additive `data.*` fields (a V2 card omits them ⇒ all optional). Each carries `.catch` so a
    // malformed real-world value is dropped rather than throwing the strict OUT `.parse` (these ride in via
    // the `residualData` passthrough, which is untrusted). A well-formed value round-trips unchanged. ──
    /** Media manifest — PARSED + PRESERVED only (round-trips on `residualData`); no consumer materializes
     *  its URIs into local storage yet — there is no card-media fetch/download path built anywhere. */
    assets: z.array(cardAssetSchema).optional().catch(undefined),
    /** Prompt-facing display name overriding `{{char}}`. */
    nickname: z.string().optional().catch(undefined),
    /** Per-language creator notes, keyed by language code. */
    creator_notes_multilingual: z.record(z.string(), z.string()).optional().catch(undefined),
    /** Provenance URLs / ids the card was sourced from. */
    source: z.array(z.string()).optional().catch(undefined),
    /** Greetings offered ONLY in group chats. */
    group_only_greetings: z.array(z.string()).optional().catch(undefined),
    /** Unix-seconds authorship timestamps. */
    creation_date: z.number().optional().catch(undefined),
    modification_date: z.number().optional().catch(undefined),
    // orbweaver-namespaced attached-book REFERENCES (never the book content). Optional so every
    // existing/foreign card stays valid; validated on the OUT boundary so a malformed ref fails loud.
    [ATTACHED_BOOKS_WIRE_KEY]: z.array(attachedBookRefSchema).optional(),
    [ATTACHED_REGEX_SCRIPTS_WIRE_KEY]: z.array(attachedRegexScriptRefSchema).optional(),
    [CHARACTER_HANDLE_WIRE_KEY]: characterHandleSchema.optional(),
    [CHARACTER_BACKGROUND_WIRE_KEY]: themeBackgroundSchema.optional(),
  })
  .strip();

/** The card wire's root fields. */
export const characterCardV3Fields = z
  .object({
    // A V2/V3 superset: accept either spec marker (`spec_version` stays a free string — the V3 spec allows 3.x).
    spec: cardSpecSchema,
    spec_version: z.string(),
    data: characterCardDataFields.loose(),
  })
  .strip();

export const characterCardV3Schema = characterCardV3Fields.loose();

/** The V3 card object the serde emits/parses (the shape `buildCardV3` returns + `writeCardChunk` writes). */
export type CharacterCardV3 = z.infer<typeof characterCardV3Schema>;

// ── Character operation reason codes — the WIRE vocabulary a refusal is keyed on ─────────────────────────
// The `TURN_ABORTED_OP_CODE`/`TURN_LOCKED_OP_CODE` precedent (`#chat`), for the same reason and by the same
// mechanism: the transport's error formatter rides a `DomainOperationError.code` on `data.reason`
// (`transport/trpc/error-mapping.ts`), so a client that wants to say something HONEST about a refusal keys
// on that structured field and never on message text — and the code therefore has to live BELOW both
// packages, not inside `domain/character/contract/errors.ts` where the client cannot reach it. A typed
// refusal that no downstream reader can reach costs the user the reason it happened.
// The server's own constants derive from these.

/** A per-owner handle collision — the `characters` unique index fired on a create, or on a rename. The
 *  refusal is TOTAL (no row was written / the other card is untouched) and the user can act on it: the
 *  handle is derived from the name, so a different name resolves it. */
export const CHARACTER_HANDLE_CONFLICT_OP_CODE = "handle_conflict" as const;
/** A list cursor minted under one sort, handed back with another. */
export const CURSOR_SORT_MISMATCH_OP_CODE = "cursor_sort_mismatch" as const;

/** A create/update tried to occupy the `__group__*` synthetic namespace, which the app mints for group
 *  rooms and no user-authored card may claim. */
export const CHARACTER_HANDLE_RESERVED_OP_CODE = "handle_reserved" as const;

/** An update whose caller declared the card BASIS it was editing from (`expectedBasis`, a `CardWriteBasis`
 *  — it covers `creatorNotes` as well as the identity hash) lost the race: the card
 *  changed between that caller's read and its write, so applying the patch would silently overwrite the
 *  edit that landed in between. The refusal is TOTAL — no field was written — and the fix is to
 *  re-read and re-apply. OPT-IN: only a caller that writes from a basis it read EARLIER declares one (the
 *  refinery apply), so the ordinary edit-in-place update can never raise this. */
export const CHARACTER_STALE_BASIS_OP_CODE = "stale_basis" as const;

// ── Bulk card-tag per-item result — the honest wire for a PARTIAL batch ────────────────────────
// A bulk write reports per item: which characters kept the write, and which refused and why. One typed
// error for a batch that partially landed tells the caller nothing true about the rows it touched.
// `error.message` is wire-safe text, never a raw `Error` serialized onto the wire.

const characterBulkFailureSchema = z.strictObject({
  characterId: typeIdSchema(ID_PREFIX.character),
  error: z.strictObject({
    message: z.string(),
  }),
});
export type CharacterBulkFailure = z.infer<typeof characterBulkFailureSchema>;

/** The per-item batch result the bulk card-tag verbs and the bulk remove return: `applied` names every character
 *  the write actually landed on; `failed` names every one it did not, and why. A character in neither array was
 *  skipped as a silent no-op (unowned or missing, or the tag was already in the target state). */
export const characterBulkResultSchema = z.strictObject({
  applied: z.array(typeIdSchema(ID_PREFIX.character)),
  failed: z.array(characterBulkFailureSchema),
});
export type CharacterBulkResult = z.infer<typeof characterBulkResultSchema>;

/** The full owned-card detail. What create/get/update/duplicate/restore return. The card's face fields
 *  compose `#card-face` (D137(E)) at the SCHEMA level; this view CONFORMS to the nullable-description
 *  `ResolvedCardFace` structurally (a
 *  zod-inferred card's mutable members cannot `extends` a readonly interface identically, so it is
 *  declared by shape). (`CharacterSummary` below is deliberately NOT a face carrier: the list row omits
 *  `description`.) */
export interface CharacterDetail extends CharacterCard {
  readonly id: CharacterId;
  readonly handle: CharacterHandle;
  readonly starred: boolean;
  readonly archived: boolean;
  /** Tri-state: null = inherit deployment default, true = forbid, false = allow. */
  readonly forbidExternalMedia: boolean | null;
  /** Tri-state: null = inherit deployment default, true = trusted, false = force untrusted. */
  readonly trustHtml: boolean | null;
  /** The interactive-card opt-in — `true` = this card's routed frames are built under the
   *  `interactive` posture, `null`/`false` = static (no deployment tier inherits here). On the DETAIL only:
   *  this view is what the editor and the roster's seat decoration pass to `resolveRenderPolicy` as the
   *  card's `RenderPolicyOverride`, while the library-list summary renders no card content and reads none
   *  of the three policy columns. */
  readonly interactiveHtml: boolean | null;
  /** Raw, unmerged theme-token override; null = inherit the user's global theme. */
  readonly themeOverride: ThemeOverride | null;
  /** BG-C — the raw carried card BACKGROUND source (the `themeOverride` twin); null = no card background. */
  readonly backgroundOverride: ThemeBackground | null;
  readonly importedFrom: string | null;
  readonly importHash: string | null;
  /** The CLOSED where-it-came-from verdict, derived ONCE at the read seam (`characterProvenanceOf`)
   *  from `importedFrom` + `creator`. The Origin readout DISPATCHES on this rather than re-deriving it, so
   *  the detail and the library row can never disagree about a card's origin. Distinct from the card's own
   *  `source` (the V3 provenance-URL list this view inherits from `CharacterCard`). */
  readonly provenance: CharacterProvenance;
  readonly contentHash: string;
  readonly createdAt: number;
  /** The last time the card was edited. */
  readonly updatedAt: number;
  readonly avatarHash: string | null;
  /** The accepted canonical tags (editor chips); pending suggestions read through tag's own surface. */
  readonly tags: readonly TagView[];
}

/** The library-list row — light, owner-scoped, synthetic rows excluded. */
interface CharacterSummaryFields {
  readonly id: CharacterId;
  readonly handle: CharacterHandle;
  readonly name: string;
  readonly starred: boolean;
  readonly archived: boolean;
  readonly themeOverride: ThemeOverride | null;
  readonly avatarAssetId: CharacterCard["avatarAssetId"];
  readonly avatarHash: string | null;
  readonly createdAt: number;
  /** Advisory card-heft estimate — list display only. */
  readonly tokenSize: number;
  readonly tags: readonly TagView[];
  /** LEFT JOIN character_summaries.elevatorPitch; null until the distill producer has run. */
  readonly elevatorPitch: string | null;
  /**
   * HOW MANY THREADS this character has: a `COUNT` of the same member-visible seated rooms
   * `lastChattedAt` maxes over, which is what the editor header's "N chats" and the context band's chip
   * already counted through `chat.listChats.totalCount`.
   *
   * IT IS NOT `character_stats.chats`. That counter is bumped only for a room's FIRST founding
   * character (`chatCreatedDelta`, `domain/chat/verbs/claim-chat.ts`); a character seated second — or
   * joined into a running room — contributes message deltas and never a chat.
   *
   * NOT NULLABLE: a character with no rooms counts zero, and the face prints a NUMBER — a nullable field
   * would push a three-state decision onto every consumer for a distinction the product does not make. The
   * two chat-count SORTS see the same zero and still sink it to their tail.
   */
  readonly chatCount: number;
  /** The CLOSED where-it-came-from verdict; the {@link CharacterDetail} twin, same one derivation.
   *  This is what lets the landing name its fresh-install shelf without a second read per row. */
  readonly provenance: CharacterProvenance;
  /**
   * Does ANOTHER of this owner's characters carry the same name (case-insensitively)? The row's
   * DISAMBIGUATION gate, and the reason it is a projection field rather than a client derivation.
   *
   * The library is keyset-paged 30 at a time, so a collision scan over the loaded rows would answer about
   * the PAGE: the same name would be "unique" on page 1 and ambiguous on page 4, and a row's announced
   * identity would change under a screen-reader user as pages arrived. This is computed over the owner's
   * WHOLE non-synthetic library and is deliberately LENS-INDEPENDENT — whether two characters share a name
   * is a fact about the library, not about the current search, so a row cannot lose (or gain) its
   * disambiguator by filtering.
   */
  readonly nameIsAmbiguous: boolean;
}

/** The newest member-visible room and its chat-recency clock are one witness, absent together.
 * Recency matches listChats: newest message, else room update; ties use room update then id. */
export type CharacterSummary = CharacterSummaryFields &
  ({ readonly lastChattedAt: null; readonly lastChatId: null } | { readonly lastChattedAt: number; readonly lastChatId: ChatId });

/**
 * ONE BUCKET OF THE LIBRARY'S GROUP-BY-TAG CENSUS — a visible tag and how many characters carry it
 * WITHIN THE CURRENT LENS.
 *
 * `characters` is a real `COUNT` over the same scope `character.list` pages and `totalCount` counts, so the
 * grouped view's headers are library facts rather than an arithmetic over whatever pages happened to be in
 * memory. It is deliberately NOT `TagFilterVocabularyEntry.characters`, which is the same shape over the
 * WHOLE library: printing a lens-blind census beside lens-filtered members is the second-wrong-answer this
 * verb exists to avoid (the refusal recorded in `character-categorized-list.tsx` — see the verb).
 *
 * `folderType` rides along because the grouped view's FIRST paint is decided by it
 * (`groupStartsOpen`), and a header the client renders from a census it did not previously have must carry
 * everything that header needs — otherwise the client is back to reading it off a loaded row, i.e. off the
 * window.
 */
export interface CharacterTagGroupCensus {
  readonly id: TagId;
  readonly name: string;
  readonly folderType: TagFolderType;
  /** How many of the owner's non-synthetic characters carry this tag WITHIN the request's lens. Always ≥ 1:
   *  a tag no matching character carries is not a group, and an empty header is not a fact worth a row. */
  readonly characters: number;
}

/** Returned by the greeting-studio verbs (`rewriteGreeting`/`generateGreeting`): the generated
 *  greeting text and what the run cost. The verb NEVER writes — the client previews `text` and appends it to
 *  `characters.greetings` via `character.update` on accept. `costUsd` is null when the connection reports no
 *  cost (a local model, or no pricing on the row). */
export interface GeneratedGreeting {
  readonly text: string;
  readonly costUsd: number | null;
}

/** Returned by `snapshot`. */
export interface SnapshotRef {
  readonly id: CharacterSnapshotId;
}

/** A browse-history row (the git "commit log" entry); the opaque blob itself is read only on `restore`
 *  and through {@link SnapshotView} (the refinery Versions walk's compare read — schema-renderer §16.2:
 *  the LIST stays trimmed; content is fetched per selected snapshot). */
export interface SnapshotSummary {
  readonly id: CharacterSnapshotId;
  readonly label: string | null;
  readonly createdAt: number;
}

/** One snapshot WITH its card blob — the compare/inspect read (`getSnapshot`). Read-only: the STORED row
 *  is the D28 opaque history entry and is never rewritten, healed or migrated (it describes the card as it
 *  stood). What crosses THIS boundary is the `cardOf` projection of it — the same seam `restore` reads the
 *  blob through — so `content` is an honest `CharacterCard` and the compare view shows what a restore
 *  would actually produce. */
export interface SnapshotView extends SnapshotSummary {
  readonly content: CharacterCard;
}

/** A cursor page of the caller's own character library — sorted per the request's `sort` (default recent),
 *  synthetic buckets excluded (invariant 3). Mirrors `domain/notifications`'s `ListInboxResult`
 *  `{items, nextCursor}` shape. */
export interface ListCharactersResult {
  readonly items: readonly CharacterSummary[];
  /** The sort-discriminated keyset cursor to pass as the next `cursor`, or `null` when a short page came
   *  back (no further row remains in this sort's order). Its `sort` matches the request's. */
  readonly nextCursor: CharacterListCursor | null;
  /** A real server `COUNT` over the SAME scope this page windows (search + chips included), never
   *  `items.length` — the `ChatListPage.totalCount` precedent. The band prints a real count, never
   *  "loaded so far". */
  readonly totalCount: number;
}

/**
 * THE GROUP-BY-TAG CENSUS — every bucket the categorized view can render, counted over the request's
 * lens.
 *
 * `uncategorized` is a FIRST-CLASS member rather than a derivation: it is the biggest bucket on a real
 * library and it cannot be computed from `groups` (a character with two tags is counted in both, so the
 * group counts do not sum to the matched total).
 */
export interface ListCharacterTagGroupsResult {
  /** One bucket per VISIBLE tag that at least one matching character carries — most-populated first, ties
   *  alphabetical, so the same total order the header list is rendered in has one author (the server). */
  readonly groups: readonly CharacterTagGroupCensus[];
  /** Matching characters carrying NO visible tag — the "Uncategorized" bucket. */
  readonly uncategorized: number;
}

// Vendor extensions and residual data retain their existing opaque contract; typed card fields do not.
export const characterCardViewSchema = characterCardSchema.strict().extend({
  greetings: z.array(greetingSchema.strict()).max(GREETINGS_MAX),
  regexScripts: z.array(regexScriptCardViewSchema).max(REGEX_SCRIPTS_MAX).optional(),
  depthPrompt: cardDepthPromptSchema.strict().nullable(),
  refinery: refinerySignalsSchema.strict().extend({ analysis: refineryAnalyzePayloadViewSchema.nullable() }).nullable(),
}) satisfies z.ZodType<CharacterCard>;
const characterListCursorViewSchema = z.union(characterListCursorSchema.options.map((option) => option.strict()));
export const characterDetailSchema = characterCardViewSchema.extend({
  id: typeIdSchema(ID_PREFIX.character),
  handle: storedCharacterHandleSchema,
  starred: z.boolean(),
  archived: z.boolean(),
  forbidExternalMedia: z.boolean().nullable(),
  trustHtml: z.boolean().nullable(),
  interactiveHtml: z.boolean().nullable(),
  themeOverride: themeOverrideSchema.nullable(),
  backgroundOverride: themeBackgroundSchema.nullable(),
  importedFrom: z.string().nullable(),
  importHash: z.string().nullable(),
  provenance: z.enum(CHARACTER_PROVENANCES),
  contentHash: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  avatarHash: z.string().nullable(),
  tags: z.array(tagViewSchema).readonly(),
}) satisfies z.ZodType<CharacterDetail>;

export const characterSummarySchema = characterDetailSchema
  .pick({
    id: true,
    handle: true,
    name: true,
    starred: true,
    archived: true,
    themeOverride: true,
    avatarAssetId: true,
    avatarHash: true,
    createdAt: true,
    tags: true,
    provenance: true,
  })
  .extend({
    tokenSize: z.number(),
    elevatorPitch: z.string().nullable(),
    lastChattedAt: z.number().nullable(),
    lastChatId: typeIdSchema(ID_PREFIX.chat).nullable(),
    chatCount: z.number(),
    nameIsAmbiguous: z.boolean(),
  })
  .transform((summary, ctx) => {
    if (summary.lastChattedAt === null && summary.lastChatId === null) {
      return { ...summary, lastChattedAt: null, lastChatId: null };
    }
    if (summary.lastChattedAt !== null && summary.lastChatId !== null) {
      return { ...summary, lastChattedAt: summary.lastChattedAt, lastChatId: summary.lastChatId };
    }
    ctx.addIssue({ code: "custom", message: "Character recency requires both timestamp and room identity" });
    return z.NEVER;
  }) satisfies z.ZodType<CharacterSummary>;

const characterTagGroupCensusSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.tag),
  name: z.string(),
  folderType: tagFolderTypeSchema,
  characters: z.number(),
}) satisfies z.ZodType<CharacterTagGroupCensus>;
export const listCharactersResultSchema = z.strictObject({
  items: z.array(characterSummarySchema).readonly(),
  nextCursor: characterListCursorViewSchema.nullable(),
  totalCount: z.number(),
}) satisfies z.ZodType<ListCharactersResult>;
export const listCharacterTagGroupsResultSchema = z.strictObject({
  groups: z.array(characterTagGroupCensusSchema).readonly(),
  uncategorized: z.number(),
}) satisfies z.ZodType<ListCharacterTagGroupsResult>;
export const generatedGreetingSchema = z.strictObject({ text: z.string(), costUsd: z.number().nullable() }) satisfies z.ZodType<GeneratedGreeting>;
export const snapshotRefSchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.characterSnapshot),
}) satisfies z.ZodType<SnapshotRef>;
export const snapshotSummarySchema = z.strictObject({
  id: typeIdSchema(ID_PREFIX.characterSnapshot),
  label: z.string().nullable(),
  createdAt: z.number(),
}) satisfies z.ZodType<SnapshotSummary>;
export const snapshotViewSchema = snapshotSummarySchema.extend({ content: characterCardViewSchema }) satisfies z.ZodType<SnapshotView>;

/** Shared census/page lens; paging and sort coordinates are separate from collection scope. */
export const characterCensusInputSchema = z.strictObject({
  search: z.string().optional(),
  starred: z.boolean().optional(),
  archived: z.boolean().optional(),
  includeTagIds: z.array(typeIdSchema(ID_PREFIX.tag)).readonly().optional(),
  excludeTagIds: z.array(typeIdSchema(ID_PREFIX.tag)).readonly().optional(),
});

export type CharacterLibraryLens = z.infer<typeof characterCensusInputSchema>;

/** WHOSE per-card state, on WHICH owned character — the three coordinates every D148 plugin card-state
 *  read/merge carries (`persistence/plugin-card-data.ts`). `characterId` is guest-supplied (owner-scope-gated,
 *  never trusted); `ownerId` is the installer the bridge closed over; `slug` is the emitter's own manifest slug,
 *  stamped host-side (never guest input) and the ONLY thing that decides which `plugin_<slug>` key is touched.
 *  Bundled so the merge stays within the 4-param house cap and the read/merge cannot drift apart on their scope.
 *  Homed HERE per §7.4 (the `CharacterListFilter` precedent above). */
export interface PluginCardDataTarget {
  readonly characterId: CharacterId;
  readonly ownerId: UserId;
  readonly slug: string;
}
/** The D148 plugin card-state read verdict (`persistence/plugin-card-data.ts`): `found:false` ⇒ no such OWNED
 *  character (foreign or absent — leak-free, the caller maps it to the plugin domain's NOT_FOUND); `found:true`
 *  ⇒ the installer owns it, `data` is the stored blob or `null` when this plugin has written none on that
 *  character. Homed HERE per §7.4. */
export type PluginCardDataRead = { readonly found: false } | { readonly found: true; readonly data: Record<string, unknown> | null };

/** What a per-card plugin-state write did: `absent` when the caller owns no such character, `unwritable` when the
 *  character's stored extensions nest past what the database's JSON functions accept, so one key cannot be set in place. */
export const PLUGIN_CARD_DATA_WRITES = ["written", "absent", "unwritable"] as const;
export type PluginCardDataWrite = (typeof PLUGIN_CARD_DATA_WRITES)[number];
/** One plugin's stamp lookup over one owner's characters: `ownerId` and `slug` are host-stamped, `values` is guest text. */
export interface PluginCardDataLookup {
  readonly ownerId: UserId;
  readonly slug: string;
  readonly values: readonly string[];
}
/** A stamp lookup hit: one distinct stored object of the plugin's and one of the owner's characters holding it. */
export interface PluginCardDataHit {
  readonly characterId: CharacterId;
  readonly data: Record<string, unknown>;
}

export const characterListInputSchema = characterCensusInputSchema
  .extend({
    sort: characterListSortSchema.optional(),
    cursor: characterListCursorSchema.optional(),
    limit: z.int().min(1).max(CHARACTER_LIST_MAX_LIMIT).optional(),
    ...pageDirectionShape,
  })
  .optional();

/** The most asset ids one by-avatar name read takes. */
export const CHARACTER_AVATAR_NAMES_MAX_IDS = 200;

/** Name the owner's characters by the avatar asset ids a caller holds (a failed image run names the pictures
 *  it could not read); an id no owned character wears as its avatar is absent from the answer. */
export const characterAvatarNamesInputSchema = z.strictObject({
  assetIds: z.array(typeIdSchema(ID_PREFIX.asset)).max(CHARACTER_AVATAR_NAMES_MAX_IDS).readonly(),
});

export const characterAvatarNamesResultSchema = z.array(z.strictObject({ assetId: typeIdSchema(ID_PREFIX.asset), name: z.string() })).readonly();
export type CharacterAvatarNames = z.infer<typeof characterAvatarNamesResultSchema>;

/** A handle to a character identity row: the return of the by-handle, by-import-hash and synthetic-group ops. */
export interface CharacterRef {
  readonly characterId: CharacterId;
}

/** Synthetic group-character mint/find (chat-injected, internal); owns the `__group__${chatId}` handle namespace. */
export interface MintGroupCharParams {
  readonly ownerId: UserId;
  readonly chatId: ChatId;
}

export interface FindGroupCharParams {
  readonly ownerId: UserId;
  readonly chatId: ChatId;
}

/** Find-or-mint the hidden group-narrator identity for a room. Idempotent, never null. */
export type MintSyntheticGroupCharacterOp = (params: MintGroupCharParams) => Promise<CharacterRef>;

/** The group identity for a room, or null if it is not yet minted. */
export type FindSyntheticGroupCharacterOp = (params: FindGroupCharParams) => Promise<CharacterRef | null>;

export interface GetCardParams extends CharacterActorParams {
  readonly characterId: CharacterId;
}

/** One card the principal may read, or null when it is gone or not theirs. */
export type GetCharacterCardOp = (params: GetCardParams) => Promise<CharacterCard | null>;

/** Card text for the embeddings indexer, keyed by id alone with no owner scope (a trusted system re-reader);
 *  null when the card is gone or synthetic. */
export type LoadCharacterCardTextOp = (characterId: CharacterId) => Promise<string | null>;

/** Every user-facing character verb carries the resolved principal; ownership scopes off `principal.userId`. */
export interface CharacterActorParams {
  readonly principal: Principal;
}

/** Import provenance stamp for `create`; importHash is the whole-file sha-256 dedup key, distinct from
 *  contentHash. Omit for app-authored cards. */
export interface CharacterImportProvenance {
  readonly importedFrom: string | null;
  readonly importHash: string;
  /** The background the card carried, re-linked by its content hash onto the owner's own asset (then by its
   *  id); one the owner holds by neither is dropped. */
  readonly background?: ThemeBackground | null;
  /** The cascade depth of the write that imported the card, carried on its `character.updated`: 0 for a person's
   *  upload, the child depth for a plugin's ingest. Not stored. An app-authored create carries no provenance and is a
   *  person's write at 0. */
  readonly automationDepth: number;
}

export interface CreateCharacterParams extends CharacterActorParams {
  readonly input: CreateCharacterInput;
  readonly provenance?: CharacterImportProvenance;
}

export interface GetCharacterParams extends CharacterActorParams {
  readonly characterId: CharacterId;
}

/** What a caller writing from an OLD basis declares it merged against — the card state the
 *  write is conditional on. `contentHash` covers the card's IDENTITY; every member beside it is a field a
 *  stale-basis caller may WRITE that the hash deliberately does not witness (`#domain/character/codec`
 *  `semanticFields` excludes the re-attribution fields on purpose, and `creatorNotes` is both excluded and
 *  refinable). A field in the second group with no member here is a silent overwrite waiting to happen, so
 *  the producer builds this object under a compile-forced mapped type. */
export interface CardWriteBasis {
  readonly contentHash: string;
  readonly creatorNotes: string | null;
}

export interface UpdateCharacterParams extends CharacterActorParams {
  readonly characterId: CharacterId;
  readonly input: UpdateCharacterInput;
  /** OPT-IN compare-and-swap for a caller writing from a basis it read EARLIER: the card state the
   *  patch was constructed against ({@link CardWriteBasis}). Supplied means the write is conditional on the
   *  card still carrying it, and a card that moved refuses TOTALLY with `CHARACTER_STALE_BASIS` instead of
   *  overwriting the edit that landed in between. Omitted is the ordinary read-and-write-back edit,
   *  unchanged (D28 in-place). NOT wire-reachable: the tRPC router builds this params object and never
   *  forwards a client value. */
  readonly expectedBasis?: CardWriteBasis;
}

export interface DuplicateCharacterParams extends CharacterActorParams {
  readonly characterId: CharacterId;
}

export interface SnapshotParams extends CharacterActorParams {
  readonly characterId: CharacterId;
  readonly label?: string | null;
}

/** Re-import dedup lookup (import-injected, internal): the owner's character already carrying importHash. */
export interface FindByImportHashParams {
  readonly ownerId: UserId;
  readonly importHash: string;
}

/** By-handle lookup (seeder-injected, internal): the default-card seeder's partial-rerun resolve path. */
export interface FindByHandleParams {
  readonly ownerId: UserId;
  readonly handle: CharacterHandle;
}

export type CreateCharacterOp = (params: CreateCharacterParams) => Promise<CharacterDetail>;
export type GetCharacterOp = (params: GetCharacterParams) => Promise<CharacterDetail>;
/** `Signal` cancels the external background fetch an update may run; a type parameter because this package cannot
 *  name `AbortSignal`. */
export type UpdateCharacterOp<Signal> = (params: UpdateCharacterParams & { readonly signal: Signal }) => Promise<CharacterDetail>;
export type DuplicateCharacterOp = (params: DuplicateCharacterParams) => Promise<CharacterDetail>;
export type SnapshotCharacterOp = (params: SnapshotParams) => Promise<SnapshotRef>;
export type FindCharacterByHandleOp = (params: FindByHandleParams) => Promise<CharacterRef | null>;

/** A gallery export's re-link: an owned character's portable handle, or `null` when it is missing or foreign. */
export type ResolveGalleryCharacterHandleOp = (ownerId: UserId, characterId: CharacterId) => Promise<CharacterHandle | null>;

/** A gallery import's re-link: the owner's own character id carrying `handle`, or `null` when none exists. */
export type FindGalleryCharacterByHandleOp = (params: FindByHandleParams) => Promise<CharacterId | null>;
export type FindCharacterByImportHashOp = (params: FindByImportHashParams) => Promise<CharacterRef | null>;

// ── Refinery's reach into the character library: the owner implements each op, refinery consumes it ──────

/** Load one OWNED character's canonical card (the full `cardOf` projection — the one home for the card's
 *  JSON parse seams). `undefined` = absent OR foreign, collapsed — the consumer throws ITS leak-free
 *  not-found (the existence-oracle posture). Refinery snapshots this into `refinery_sessions.original_card`
 *  at session start and re-reads the LIVE card at apply time (the greeting-index assert runs against the
 *  live array, never the snapshot). */
export type LoadOwnedCardOp = (args: { readonly ownerId: UserId; readonly characterId: CharacterId }) => Promise<CharacterCard | undefined>;

/** Does `ownerId` own `characterId`? Absent and foreign both answer `false`. Character implements it; assets' gallery
 *  subject gate and imagery's auto-add gate consume it. */
export type CharacterOwnedOp = (ownerId: UserId, characterId: CharacterId) => Promise<boolean>;

/** ONE card the score sweep may work on — the card itself plus the owner the stamp must be scoped to (a
 *  bulk sweep spans owners, so the row's own owner rides with it; the stamp op re-asserts it in the WHERE). */
export interface RefineryScoreTarget {
  readonly characterId: CharacterId;
  readonly ownerId: UserId;
  readonly card: CharacterCard;
}

/** What the sweep's enumeration returns. TWO numbers, because the FILL arm's whole point is that `targets`
 *  is SMALLER than the library: reporting only the targets would make a fill run over a fully-scored library
 *  say "scanned 0 cards", which reads as "your library is empty" instead of "everything already has a
 *  score". `inScope` is the whole candidate set (a COUNT, not a fetch — the cards themselves stay unread). */
interface RefineryScoreTargets {
  readonly targets: readonly RefineryScoreTarget[];
  readonly inScope: number;
}

/** Enumerate the cards a claimed `refine-score-sweep` run should consider. Every-owner reads require
 *  the existing run authority; an owned read requires its UserId. `unscoredOnly`
 *  pushes the sweep's FILL arm into SQL rather than reading the whole library to discard most of it.
 *
 *  Synthetic (`__group__`) characters are excluded: they are chat plumbing, never authored cards, so a
 *  quality score about one is meaningless — the same fence `list` applies to the library. */
export type ListRefineryScoreTargetsOp = (args: WorkloadRunScope & { readonly unscoredOnly: boolean }) => Promise<RefineryScoreTargets>;

/** Exact ready cardinality under admitted estimate scope; no execution authority or private-card output. */
export type CountRefineryScoreTargetsOp = (args: WorkloadEstimateScope & { readonly unscoredOnly: boolean }) => Promise<number>;

/** One half of the derived signals — the two halves have INDEPENDENT producers (a score run stamps
 *  `score`, an analyze run stamps `analysis`), so the patch is one arm, never
 *  both, and the stamp merges it over the currently-stored other half. */
type RefinerySignalsPatch = { readonly score: number } | { readonly analysis: RefineryAnalyzePayload };

/** Merge-stamp `characters.refinery` for one OWNED character. The owner predicate rides IN THE WHERE
 *  (injected-op-caller-gate: an op that dropped its caller would be a cross-tenant write hole) — the
 *  refinery verb's ownership belt runs first, this is defense-in-depth, and a zero-row update is a
 *  silent no-op by design. */
export type StampRefinerySignalsOp = (args: {
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
  readonly patch: RefinerySignalsPatch;
}) => Promise<void>;

/** Delete ONE `character_snapshots` row by id, scoped to the OWNER + the owning character (the
 *  `injected-op-caller-param` rule — a retraction is owner-scoped work like the stamp op above,
 *  and the owner predicate rides IN THE WHERE for the same defense-in-depth reason). The apply path's
 *  "auto: before refinery apply" belt-13 snapshot is the apply's WITNESS, not its prelude (the
 *  `restoreCardInPlace` precedent's own words) — it must be taken BEFORE the conditional write to capture
 *  the pre-image at all, so a `CHARACTER_STALE_BASIS` refusal from that write leaves a snapshot with
 *  nothing to witness. This op is how `applyFields` retracts it: never a bulk/owner-wide delete, always the
 *  exact id the failed apply's own `snapshotCharacter` call just minted. A zero-row delete is a silent
 *  no-op (nothing to retract is not an error — a foreign owner's retraction deletes nothing). */
export type DeleteSnapshotOp = (args: {
  readonly ownerId: UserId;
  readonly snapshotId: CharacterSnapshotId;
  readonly characterId: CharacterId;
}) => Promise<void>;

/** One character-to-avatar pairing the backfill proved (the stored blob's hash matched the card's `importHash`). */
export interface CharacterAvatarLink {
  readonly characterId: CharacterId;
  readonly assetId: AssetId;
}

/** The character-owned avatar relink: owner-scoped per row, one batch, a no-op on an empty list. */
export type LinkCharacterAvatars = (args: { readonly ownerId: UserId; readonly links: readonly CharacterAvatarLink[] }) => Promise<void>;

/** Finds a bundled seed character by handle for a principal, or `null` when none is seeded under it. */
export type FindSeedCharacter = (principal: Principal, handle: CharacterHandle) => Promise<CharacterId | null>;

/** The statements a delete places around itself so the live rollups equal a rebuild over the canon it leaves. Counts
 *  and activity leave with the canon; paid spend stays and moves into the owner-stamped ledger. `beforeDelete` goes
 *  ahead of the delete, because its census reads the seats the cascade removes, and opens with a guard that rolls
 *  the batch back when a live write moved the canon it read; `afterDelete` re-derives the extrema from what is left.
 *  `refused` tells that guard's rollback apart from any other failure of the batch. */
export interface CanonRetirement<Batch, Db> {
  readonly beforeDelete: (batch: Batch, db: Db) => void;
  readonly afterDelete: (batch: Batch, db: Db) => void;
  readonly refused: (error: unknown) => Promise<boolean>;
}

/** A character delete's scope: the character, with every started room it was its owner's last seat in. */
export interface CharacterCanonRetirementScope {
  readonly kind: "character";
  readonly ownerId: UserId;
  readonly characterId: CharacterId;
}

/** Read the canon a character delete takes out of its owner's stats scope and plan its retirement. The caller has
 *  already authorized the delete; a refused plan is prepared again against the canon that moved. */
export type PrepareCharacterCanonRetirement<Batch, Db> = (db: Db, scope: CharacterCanonRetirementScope) => Promise<CanonRetirement<Batch, Db>>;
