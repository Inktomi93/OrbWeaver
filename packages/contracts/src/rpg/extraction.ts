// @orb/contracts/rpg/extraction — the STRUCTURED-OUTPUT extraction schema. ONE `z.object` the structured
// extraction turn carries; the model
// fills the WHOLE state delta at once (no user-facing prose, so structured output is the natural fit — never
// a prose-parser fork).
//
// HOW IT REACHES THE WIRE is not this file's: the caller states the schema and `@orb/inference`'s structured plan picks the
// vehicle, scrubs it for the endpoint and hands back a reply already normalized (a null the reshape introduced is
// dropped; this contract has no nullable field, so every null the parse sees is a model error).
//
// THE SHARED-PLANE PROOF (every plane shape authored ONCE, exposed two ways): this schema
// is DERIVED from the SAME per-tool arg schemas the cheap-mode tools use (`./tools`) — it does NOT re-spell
// the plane shapes. Each field is an ARRAY of the corresponding tool's args (a structured extraction emits many
// actor/quest/journal writes in one object where cheap-mode fires one tool call each), so it is
// exactly "a batch of the tool calls the model would otherwise have made", and the fold
// converts a parsed `RpgExtraction` into the `RpgStateDelta` (statePatch + journal) the accumulator flushes —
// the SAME two planes cheap-mode tools stage during the turn. `roll_dice` is absent: it is zero-state (the
// ToolCallRecord is the canon stamp), so it has no delta to extract.
//
// PROJECTION-CLEAN (inherited from `./tools`): every arg schema is a top-level `z.object` carrying no
// `.transform()` (`z.toJSONSchema` THROWS on a transform, and this repo's ids are transform-based). (zod
// `.brand()` no longer throws on 4.4.3 and is unused here anyway — see the mechanism note in `./tools`.) So
// this composed object projects to a structured-output JSON Schema without throwing.
// Strip mode: these schemas also read model output, which can carry keys this release does not declare.

import type { ObjectRootSchema } from "@orb/kit/json-schema";
import { z } from "zod";
import type { UpdateSceneArgs, UpsertQuestArgs } from "./tools.ts";
import {
  addJournalEntryArgsSchema,
  setTrackerArgsSchema,
  updateInventoryArgsSchema,
  updatePartyArgsSchema,
  updateSceneArgsSchema,
  upsertQuestArgsSchema,
} from "./tools.ts";
import type { RpgTrackerWriteGroup } from "./tracker.ts";

/** The extraction delta the model emits in ONE structured-output object. Every field is
 *  OPTIONAL and defaults empty — a "nothing changed this turn" extraction is the empty object, which the
 *  fold maps to an empty `RpgStateDelta` (no snapshot write — the byte-identical non-writing turn,
 *  `chat-ops/flush.ts`). Each field derives from the matching cheap-mode tool's args (the shared-plane proof):
 *    • `party`      ⟵ `update_party`      (per-actor tracker/condition/hp/status writes)
 *    • `inventory`  ⟵ `update_inventory`  (per-actor item add/remove + wallet deltas)
 *    • `scene`      ⟵ `update_scene`      (ambient + present-cast patch + a recent beat) — a SINGLE object,
 *                                          not an array (one scene per turn; the tool is a per-call patch too)
 *    • `trackers`   ⟵ `set_tracker`       (GAME-subject tracker writes)
 *    • `quests`     ⟵ `upsert_quest`      (create/update/complete/fail)
 *    • `journal`    ⟵ `add_journal_entry` (STAGED → flushed stamped with the committed variant) */
export const rpgExtractionSchema = z
  .object({
    party: z.array(updatePartyArgsSchema).default([]),
    inventory: z.array(updateInventoryArgsSchema).default([]),
    scene: updateSceneArgsSchema.optional(),
    trackers: z.array(setTrackerArgsSchema).default([]),
    quests: z.array(upsertQuestArgsSchema).default([]),
    journal: z.array(addJournalEntryArgsSchema).default([]),
  })
  .strip();
export type RpgExtraction = z.infer<typeof rpgExtractionSchema> & {
  /** Every `update_scene` call after the one in `scene`, in call order (the tool vehicles only; the structured
   *  extraction states one scene). The fold applies `scene` and then each of these over the running state, so
   *  several scene calls in one round leave exactly what they leave applied one by one: a later `presentRemove`
   *  undoes an earlier upsert's presence, every `recentEvent` is a beat, and an unstated field keeps its value. */
  readonly sceneFollowUps?: readonly UpdateSceneArgs[];
};

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// The MIS-TARGET guard — per-call REF CONSTRAINT injected into the PROJECTED schema.
// ══════════════════════════════════════════════════════════════════════════════════════════════════
// The extraction fields reference actors by NAME (`targetRef`) and trackers by KEY. A model producing
// SCHEMA-VALID but WRONG refs (targeting "player" when the participant actor is "You", or shoving a location into
// a nonexistent tracker) yields a silent empty panel — the phantom mint never renders. Constraining those
// string fields to an `enum` of the ACTUAL per-call refs makes an invalid ref UNREPRESENTABLE at the token
// level under a schema-enforcing backend (xgrammar forces the ask onto a valid participant ref; a hosted
// `strict` json_schema binds the same enum; a non-enforcing wire at least sharpens the post-parse belt).
// PORTABLE by construction — it returns plain JSON Schema, so each backend's existing response_format
// mapping enforces it with ZERO provider-specific code. The extraction PROMPT still
// enumerates the valid refs as the fallback arm for a non-enforcing model.
//
// COMPILE COST: xgrammar caches compiled grammars by schema, so a fresh per-call enum set is a cache MISS that
// recompiles the full extraction grammar. The enum lists are kept SMALL (only the live participants +
// tracker refs), so the grammar stays cheap to compile.

/** The per-call refs the constraint binds: the participant actor names (party/inventory/scene targets) + the
 *  per-actor TRACKER write surface. Empty arrays leave their field unconstrained (a fresh game doesn't
 *  force an impossible empty enum). */
export interface ExtractionRefs {
  /** Participant actor names the model may target (`targetRef` on party/inventory; `presentRemove` on scene). */
  readonly actorRefs: readonly string[];
  /** The per-actor WRITE SURFACE, grouped by identical writable-tracker set. Each group binds its
   *  actors' `party[].trackerDeltas[].key` / `trackerSets[].key` enums, so the schema NEVER offers a tracker
   *  on an actor that doesn't carry it and a `locked` tracker is unrepresentable rather than stripped at
   *  apply. One group ⇒ a flat schema (the common case, byte-cheap); several ⇒ an `anyOf` branch each, keyed
   *  on `targetRef`, and `update_party` takes a batch of entries. Empty ⇒ no tracker arms at all (the game tracks nothing per-actor). */
  readonly trackerWriteGroups: readonly RpgTrackerWriteGroup[];
  /** The GAME-subject write surface (the `trackers` plane / `set_tracker`): the unlocked game trackers'
   *  keys split by write axis. Both empty ⇒ the whole plane is REMOVED from the schema (a disabled feature's
   *  tool omitted entirely, never an empty-enum husk). */
  readonly gameTrackerKeys: { readonly deltaKeys: readonly string[]; readonly setKeys: readonly string[] };
  /** The CURRENTLY-ACTIVE condition names across the tracked actors — constrains `party[].removeCondition`.
   *  A retirement can only name a condition that is actually on someone, which makes a comma-joined LIST
   *  shoved into the `{type:"string"}` scalar (semantically right, structurally invalid) UNREPRESENTABLE
   *  under xgrammar, and is free defence on a hosted `strict` schema. Empty (nobody carries a condition)
   *  leaves the field unconstrained — never an impossible empty enum. */
  readonly conditionNames: readonly string[];
  /** ESTABLISH-WHEN-UNSET: force scene fields REQUIRED (in the enforced grammar) ONLY while the current scene
   *  hasn't set them yet. Derived per-call from the base snapshot: a FRESH game is forced to establish the
   *  scene from the first beat, but once a field is set it returns to the optional omit=keep patch — no
   *  re-emit churn/drift on ongoing turns. This is what makes a weak model populate the scene (an all-optional
   *  scene is skipped; the forced one fills location/time/weather + a present-cast entry with
   *  mood/thoughts/relationship). `location`/`timeOfDay` ⟵ `location === ""` / `clock === null`;
   *  `presentCast` (forces `presentUpsert` non-empty) ⟵ `presentCharacters.length === 0`. */
  readonly establishScene: { readonly location: boolean; readonly timeOfDay: boolean; readonly presentCast: boolean };
}

// A projected JSON-schema node (the `projectJsonSchema` output shape — a plain object tree).
export type JsonSchemaNode = Record<string, unknown>;

/** A state tool's input schema: projected from its own arg schema, so its root is one object by type. */
export type StateToolInputSchema = ObjectRootSchema;

/** The state tools' input schemas for one call's refs. `trackers` is `null` when the game defines no writable
 *  game-subject tracker (the tool is then omitted, never offered as an empty husk). */
export interface RpgStateToolSchemas {
  readonly party: StateToolInputSchema;
  readonly inventory: StateToolInputSchema;
  readonly scene: StateToolInputSchema;
  readonly trackers: StateToolInputSchema | null;
  readonly quests: StateToolInputSchema;
  readonly journal: StateToolInputSchema;
  readonly noChanges: StateToolInputSchema;
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// The CHEAP-mode TOOL ROUND — the parallel-tool-call vehicle.
// ══════════════════════════════════════════════════════════════════════════════════════════════════
// Cheap mode is a DEDICATED, state-only request. The model gets the six state-writing tools + a `no_changes`
// escape, `tool_choice:"required"`, and
// a state-focused prompt; it emits PARALLEL tool calls in ONE request (a change beat gets several calls, a
// quiet one a single `no_changes` under `required`). The parsed calls fold to an `RpgExtraction` — the
// shared-plane proof made
// literal: a tool round IS "the batch of tool calls the model would otherwise have made", so it reuses the
// SAME `extractionToStateDelta` fold the structured arm uses. Symmetric with it (tools vs schema; same
// delta). `roll_dice` is EXCLUDED (zero-state — the ToolCallRecord is the canon stamp, never a snapshot).

/** The escape tool a tool round always offers: the model calls it (and NOTHING else) when the latest beat
 *  changed nothing trackable — so `tool_choice:"required"` never fabricates a fake write on a quiet exchange.
 *  The fold treats it as a no-op (contributes no plane to the extraction). */
export const RPG_NO_CHANGES_TOOL = "no_changes";

/** One parsed tool call off the round's `ChatResult.toolCalls`: the tool name + its raw JSON args string. */
export interface RpgToolCall {
  readonly name: string;
  readonly arguments: string;
}

/** One salvaged call: the args that DID parse once the invalid top-level fields were removed. */
interface SalvagedArgs<T> {
  readonly data: T;
  /** Top-level field names dropped to make the rest parse — the observability payload. */
  readonly dropped: readonly string[];
}

/**
 * Drop as little as possible, applied to invalid VALUES (strip mode covers undeclared KEYS only). A whole-call
 * drop for one bad optional field is the failure this closes:
 * `update_scene` carries `location`, `timeOfDay`, `weather`, the present-cast patch, `plot` AND
 * `recentEvent`, so a `weather.type` the closed enum cannot express would otherwise discard the scene, the cast
 * and the recent beat together — leaving a game whose scene plane never establishes at all.
 *
 * Retry once with the offending TOP-LEVEL fields removed. Coarse on purpose: a nested issue
 * (`presentUpsert.0.mood`) drops the whole `presentUpsert` array rather than surgically repairing an
 * element — still saving every sibling field, with no schema introspection to drift out of date.
 *
 * REQUIRED fields need no special case: removing one cannot parse, so the retry fails and the call drops
 * exactly as before. Salvage never invents a value and never widens what the schema accepts.
 */
export function salvageArgs<T>(schema: z.ZodType<T>, args: unknown): SalvagedArgs<T> | null;
export function salvageArgs(schema: z.ZodType, args: unknown): SalvagedArgs<unknown> | null;
export function salvageArgs(schema: z.ZodType, args: unknown): SalvagedArgs<unknown> | null {
  const first = schema.safeParse(args);
  if (first.success) {
    return { data: first.data, dropped: [] };
  }
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return null; // not an object — nothing to drop a field from
  }
  const offending = new Set<string>();
  for (const issue of first.error.issues) {
    const head = issue.path[0];
    if (typeof head === "string") {
      offending.add(head);
    }
  }
  if (offending.size === 0) {
    return null; // a root-level failure — the whole shape is wrong, not one field
  }
  // Null prototype: the keys are model output, and copying a `__proto__` key into `{}` would re-parent the remainder
  // onto a model object whose fields the re-parse then reads, including the ones just dropped.
  const remainder: Record<string, unknown> = { __proto__: null };
  for (const [key, value] of Object.entries(args)) {
    if (!offending.has(key)) {
      remainder[key] = value;
    }
  }
  if (Object.keys(remainder).length === 0) {
    return null; // nothing survived — that is a DROP, not a salvage (every field an all-optional schema
    // would otherwise "rescue" into an empty no-op patch, reporting a write that never happened)
  }
  const second = schema.safeParse(remainder);
  return second.success ? { data: second.data, dropped: [...offending].sort() } : null;
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// EQUAL DROP SEMANTICS — the STRUCTURED arm salvages PER PLANE / PER ENTRY, like the tool arms.
// ══════════════════════════════════════════════════════════════════════════════════════════════════
// The invariant: **an equivalent payload
// delivered on any of the three vehicles leaves IDENTICAL surviving state** — a bad journal entry drops that
// entry, never the party/inventory/scene/tracker/quest writes beside it. One `safeParse` over the WHOLE
// extraction object would let a single malformed nested field (a journal entry missing `type`, in the
// nested-array required blind spot) discard ALL SIX planes while cheap/folded, validating per CALL, lost only
// the bad call.
//
// Errors-as-data, D112 (3): the drop list comes OUT of the same function that builds the extraction (one home,
// stronger than the `malformedToolCallDetails` mirror — a log here cannot disagree with what applied by construction).

// The plane a salvage drop belongs to — an extraction plane, or `root` when the payload wasn't an object at
//  all (non-JSON / an array / a scalar), in which case NOTHING was salvageable. `sheet` is the populate round's
//  identity half, which no turn vehicle writes.
export type RpgExtractionDropPlane = keyof RpgExtraction | "root" | "sheet";

// ONE thing {@link salvageExtraction} threw away: which plane, which entry (`null` = the whole plane — a
//  non-array field, a malformed `scene`, or the unusable root), and the zod issues that condemned it.
export interface RpgExtractionDrop {
  readonly plane: RpgExtractionDropPlane;
  readonly index: number | null;
  readonly issues: readonly string[];
}

/** What a salvaging parse yields: the extraction assembled from everything that DID conform, the itemized
 *  losses, and the SILENT losses (both empty on the happy path).
 *
 *  `dropped` and `stripped` are the two distinct failure classes and are deliberately NOT merged: a drop threw
 *  away a whole plane/entry (nothing of it applied), while a strip applied the entry MINUS a key the schema
 *  never declared. Conflating them would make the drop list lie about what landed. See the strip-observability
 *  block below {@link malformedToolCallDetails} for why detection, not `z.strictObject`, is the closing arm. */
export interface RpgExtractionSalvage {
  readonly extraction: RpgExtraction;
  readonly dropped: readonly RpgExtractionDrop[];
  /** Dotted paths of keys the model sent that the schema silently stripped (`party.0.mana`). */
  readonly stripped: readonly string[];
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// POPULATE-FROM-CHARACTER — the BORN-STATE schema, the ONE hand-only doorway.
// ══════════════════════════════════════════════════════════════════════════════════════════════════
// A host-invoked, per-character, ONE-SHOT round over the character CARD + the room's OPENING message. It is a
// DIFFERENT schema from `rpgExtractionSchema`, deliberately, and the difference cuts BOTH ways:
//   • it ADDS the identity `sheet` plane (`title`/`level`) — the hand-only fields `patchSheet` otherwise owns
//     alone (`./sheet`: "ABSENT from the extraction schema + every tool arg"). That law stands for PLAY: no
//     turn vehicle (folded/cheap) can reach these, because they are in neither the extraction schema nor any
//     tool arg, and this schema rides NO turn. ONE doorway exists, and this is it — a
//     host clicking a button on one character, once, before the numbers mean anything.
//   • it REMOVES every LIVE-PLAY plane (`scene`/`party`/`trackers`/`journal`): a card read is not a beat, so
//     mood/ambient/hp/beat-log are not its business. The removal is STRUCTURAL, not prompt-side — the planes
//     are absent from the schema AND {@link salvagePopulate} rebuilds them EMPTY, so even a non-enforcing wire
//     that emits `scene` writes nothing (unreachable, not merely untaught).
// What survives is the shared-plane proof: `inventory`/`quests` are the SAME tool arg schemas the extraction
// planes derive from, so the populate delta folds through the SAME `extractionToStateDelta` → locks → write
// tail (no bespoke write path).

// The identity-sheet half of a populate round — the hand-only fields a card implies but no beat ever writes.
//  `title` is the model-facing name for `RpgSheet.className` (what the takeover renders beside the name); the
//  storage name is not the wire's.
//  Both are OPTIONAL in the zod (a card that implies neither must still PARSE) and both are re-marked REQUIRED
//  in the projected grammar ({@link constrainPopulateSchema}) — the LOOSE-ZOD + STRICT-PROJECTION pattern
//  D112 (3) documents: an enforcing wire must answer, a non-enforcing one degrades to "the card said nothing".
export const rpgPopulateSheetSchema = z
  .object({
    title: z.string().min(1).optional(),
    level: z.int().min(0).optional(),
  })
  .strip();
type RpgPopulateSheet = z.infer<typeof rpgPopulateSheetSchema>;

/** What a salvaging populate parse yields: the sheet half (`null` = the model wrote none), the state half as
 *  an `RpgExtraction` whose LIVE-PLAY planes are empty BY CONSTRUCTION (so the one `extractionToStateDelta`
 *  fold applies it unchanged), and the itemized losses (equal-drop semantics). */
export interface RpgPopulateSalvage {
  readonly sheet: RpgPopulateSheet | null;
  readonly extraction: RpgExtraction;
  readonly dropped: readonly RpgExtractionDrop[];
  /** The parts of the card fill that lost something, in {@link RPG_POPULATE_PARTS} order, each named once. */
  readonly droppedParts: readonly RpgPopulatePart[];
}

/** The parts of a card fill the host can be told were lost: the identity sheet, the gear, the goals, or the whole reply
 *  when it was not a usable object. */
export const RPG_POPULATE_PARTS = ["sheet", "inventory", "quests", "reply"] as const;
export type RpgPopulatePart = (typeof RPG_POPULATE_PARTS)[number];

/** One dropped call, with WHY. The tool NAME alone cannot be acted on: a `weather.type` that rejected
 *  `"indoors"` and one that rejected `""` are the same log line but different bugs, and a whole class of
 *  vocabulary defect (a closed enum the fiction cannot land inside) is invisible without the sent value.
 *  `issues` is never empty — a non-JSON `arguments` payload carries its own single entry. */
export interface RpgMalformedToolCall {
  readonly name: string;
  readonly issues: readonly string[];
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// THE RECORDED CALL — the ONE projection of "what the model called and what survived the schema"
// ══════════════════════════════════════════════════════════════════════════════════════════════════
// THREE consumers read this and they may never disagree: the compose WARN (`logToolCallLosses`), the rpg
// flight-recorder RING (`/api/_debug/rpg/traces`), and the DURABLE per-variant row the user-facing
// disclosure reads (`rpg_turn_tool_calls`). Each would otherwise re-derive the verdict from the
// two loss lenses below, and three re-derivations of one rule is three chances for the surface to say
// "applied" about a call the fold dropped. So the rule lives HERE, once, beside the lenses it composes.
//
// The folded turn's tool traffic is server-internal by design — chat never
// resolves, executes or persists it — so a RECORD made by the CONTRIBUTOR is the only honest way the user
// ever sees what a turn did. That is what this shape is for.

// What the fold DID with one call. Declared ONCE as a tuple and DERIVED — a new loss class fails
//  `tsc` at every reader instead of silently rendering as its neighbour.
//
//  THE FOURTH MEMBER IS A DIFFERENT LAYER OF LOSS. `salvaged`/`dropped` are SCHEMA verdicts: the vocabulary
//  could not hold what the model sent. `overridden` is a MERGE verdict: the call was well-formed and applied,
//  and then a hand LOCK dropped part of the write it produced (`domain/rpg/substrate/merge.ts` — manual-edit-
//  wins), or a later concurrent beat wrote the same datum and its value stands. Both are real losses the reader is owed, and neither may report as `applied`.
//  A whole call the FOLD refused against the state it ran over (an `upsert_quest` naming no quest, see
//  {@link markRefusedQuestCalls}) is `dropped` too: like a schema drop, nothing it sent reached the state.
//  Precedence when a call earns more than one, worst first: `dropped`, then `salvaged`, then `overridden`,
//  then `applied` — the badge names the loss the reader must act on first, and `issues` carries EVERY reason
//  regardless of which verdict won.
const RPG_TOOL_CALL_VERDICTS = ["applied", "salvaged", "dropped", "overridden"] as const;
export type RpgToolCallVerdict = (typeof RPG_TOOL_CALL_VERDICTS)[number];

/** ONE model-emitted tool call as the record keeps it: the name, the args VERBATIM, and the fold's verdict.
 *
 *  `args` is the RAW JSON string the model sent, deliberately unparsed — the calls most worth showing are
 *  exactly the ones that did not parse, so a parsed-only capture erases its own reason for existing. */
export const rpgRecordedToolCallSchema = z.strictObject({
  name: z.string(),
  args: z.string(),
  verdict: z.enum(RPG_TOOL_CALL_VERDICTS),
  /** WHY, for the two non-clean verdicts: the salvaged field paths (`update_scene.weather`) or the parse
   *  issues with the value the model actually sent. EMPTY on `applied`. */
  issues: z.array(z.string()).readonly(),
});
export type RpgRecordedToolCall = Readonly<z.infer<typeof rpgRecordedToolCallSchema>>;

/** One thing the model sent that could not even be assembled into a call's arguments, with why. */
export interface RpgUnassembledValue {
  /** Schema words only, never model bytes: a member's view belts hidden spans out of the sent half alone, so any
   *  name the model sent belongs in `sent`. */
  readonly path: string;
  readonly message: string;
  readonly sent: unknown;
}

/** The writes a turn lost at a merge, by cause: a hand LOCK held the path, or a later concurrent beat wrote it
 *  too and its value stands (`domain/rpg/snapshot-edit.ts` header). */
export interface RpgMergeLosses {
  readonly locked: readonly string[];
  readonly superseded: readonly string[];
}

/** One `upsert_quest` call the fold refused against the state it ran over. Only `create` mints a quest, so
 *  update, complete or fail on a name no quest matches ({@link rpgNameMatchKey}) is dropped: a misspelled
 *  completion must not invent a finished quest and leave the real one open. `name` is the model's own text. */
export interface RpgRefusedQuestCall {
  readonly name: string;
  readonly action: UpsertQuestArgs["action"];
}

// ══════════════════════════════════════════════════════════════════════════════════════════════════
// STRIP OBSERVABILITY — the SILENT-write hole at the arg boundary, closed (D112 (3))
// ══════════════════════════════════════════════════════════════════════════════════════════════════
// THE HOLE: every arg schema is a plain `z.object`, and zod v4 `z.object` is STRIP mode — a key the schema
// does not declare is silently REMOVED and the parse SUCCEEDS. So a model emitting `{"targetRef":"Kael",
// "mana":-3}` instead of a `trackerDeltas` entry produces a SUCCESSFUL ToolCallRecord whose write simply never
// exists: invisible to `malformedToolCallDetails` (the call parsed), invisible to `salvageExtraction`'s drops (the
// entry conformed), invisible to `rpg.extraction.empty` (the other five planes wrote fine). A delivery fork
// that resolves silently is exactly what D112 (3) bans.
//
// WHY NOT `z.strictObject`: strictness FAILS the whole call/entry over one junk key, discarding the writes
// beside it — the precise opposite of the equal-drop philosophy (drop as little as possible), and it
// would also make an enforcing-wire model's over-eager key cost a real beat. The D79 projection pin
// (`additionalProperties:false` on every object node) stays the PREVENTION arm where the wire enforces it;
// this is the DETECTION arm for the wires that don't (the folded D112 wire sends tools without `strict`).
//
// MECHANISM: a structural diff of the RAW payload against the PARSED result rather than a strict-schema twin.
// It observes the ACTUAL outcome, so — like the drop list — it cannot disagree with what applied; it needs no
// parallel schema that could drift; and it is uniform across all three vehicles. Sound here specifically
// because the arg schemas carry no `.default()`, no `.catch()` and no `.transform()`: on a successful parse the
// ONLY reason a key present in the input is absent from the output is that the schema did not declare it.
