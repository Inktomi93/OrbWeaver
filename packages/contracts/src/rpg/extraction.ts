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
import { isPlainObject } from "@orb/kit/guards";
import { parseJsonText } from "@orb/kit/json";
import type { ObjectRootSchema } from "@orb/kit/json-schema";
import { projectObjectNode } from "@orb/kit/json-schema";
import { z } from "zod";
import { rpgNpcSlug } from "./actor.ts";
import type { UpdateSceneArgs, UpsertQuestArgs } from "./tools.ts";
import {
  addJournalEntryArgsSchema,
  rpgNameMatchKey,
  setTrackerArgsSchema,
  updateInventoryArgsSchema,
  updatePartyArgsSchema,
  updateSceneArgsSchema,
  upsertQuestArgsSchema,
} from "./tools.ts";
import type { RpgTrackerDef, RpgTrackerWriteGroup } from "./tracker.ts";
import { actorTrackerWriteKeys } from "./tracker.ts";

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
type JsonSchemaNode = Record<string, unknown>;

/** The per-actor plane's field: the extraction schema's `party` array, and `update_party`'s batch of entries. */
export const PARTY_PLANE = "party";

// The field every per-actor entry (`party[]`, `inventory[]`) names its actor by.
const TARGET_REF_KEY = "targetRef";

/** `no_changes` takes no arguments: an object of no fields, closed. */
const noChangesArgsSchema = z.strictObject({});

/** `update_party`'s input when the write surface diverges ({@link isPartyBatched}): a batch of `party` entries, each
 *  one per-group branch. A tool's input root must be one object (no root `anyOf`), so the per-group union nests
 *  under this property instead of standing at the root. The fold reads each entry as one flat `update_party` call. */
const updatePartyBatchArgsSchema = z.object({ [PARTY_PLANE]: z.array(updatePartyArgsSchema).min(1) }).strip();

// Set `enum` on a leaf string property node IN PLACE (clone-safe: the caller passes a fresh clone). A
// non-empty enum both constrains the value AND documents the valid set to the model; an empty list is a
// no-op (never an impossible `enum:[]`).
function constrainStringProperty(node: unknown, values: readonly string[] | undefined): void {
  if (values === undefined || values.length === 0 || !isPlainObject(node)) {
    return;
  }
  node["enum"] = [...values];
}

// The `properties` map of an object schema node, or undefined.
function propsOf(node: unknown): JsonSchemaNode | undefined {
  if (!isPlainObject(node)) {
    return;
  }
  const props = node["properties"];
  return isPlainObject(props) ? props : undefined;
}

// The `items` schema of an array node (the element schema an array field constrains).
function itemsOf(node: unknown): JsonSchemaNode | undefined {
  if (!isPlainObject(node)) {
    return;
  }
  const items = node["items"];
  return isPlainObject(items) ? items : undefined;
}

// Constrain one `inventory[]` entry's `targetRef` to the given enum.
function constrainInventoryEntry(item: unknown, values: readonly string[]): void {
  constrainStringProperty(propsOf(item)?.[TARGET_REF_KEY], values);
}

// Constrain `inventory.items.targetRef` to the given enum, when both the array + its item property exist.
function constrainInventoryTargetRef(root: JsonSchemaNode, values: readonly string[]): void {
  constrainInventoryEntry(itemsOf(propsOf(root)?.["inventory"]), values);
}

// Delete an object schema node's property AND its `required` entry (the pruning half of prevent-at-schema:
// an arm no live def needs is REMOVED, never left as an empty-enum husk the model burns attention on).
function removeField(node: unknown, field: string): void {
  const props = propsOf(node);
  if (props === undefined || !isPlainObject(node)) {
    return;
  }
  node["properties"] = Object.fromEntries(Object.entries(props).filter(([key]) => key !== field));
  const req = node["required"];
  if (Array.isArray(req)) {
    node["required"] = req.filter((k: unknown) => k !== field);
  }
}

// Clone the cached projection before applying per-turn constraints.
// Generic, so a constrainer hands back the caller's own type (a `WireReady` stays one) without naming it.
function cloneNode<S extends JsonSchemaNode>(node: S): S {
  return structuredClone(node);
}

/**
 * constrain ONE `party[]` item schema to a write-surface group IN PLACE: the group's target names, the
 * tracker keys each write arm may name, and the arm pruning. An arm whose key list is empty is REMOVED (an
 * actor carrying no `delta` tracker is never offered `trackerDeltas`), so what the model is handed is exactly
 * what it may legally write on that target.
 */
function constrainPartyItem(item: JsonSchemaNode, group: RpgTrackerWriteGroup, conditionNames: readonly string[]): void {
  const props = propsOf(item);
  if (props === undefined) {
    return;
  }
  constrainStringProperty(props[TARGET_REF_KEY], group.targetRefs);
  // A retirement names ONE currently-active condition (a comma-joined list becomes untypeable under an
  // enforcing grammar).
  constrainStringProperty(props["removeCondition"], conditionNames);
  for (const [arm, keys] of [
    ["trackerDeltas", group.deltaKeys],
    ["trackerSets", group.setKeys],
  ] as const) {
    if (keys.length === 0) {
      removeField(item, arm);
      continue;
    }
    const armItem = itemsOf(props[arm]);
    constrainStringProperty(armItem !== undefined ? propsOf(armItem)?.["key"] : undefined, keys);
  }
}

/** Whether the per-actor write surface diverges: several write groups, so a `party` entry is a per-group union and
 *  `update_party` takes a batch of entries instead of one. The ONE home of that decision for every builder. */
export function isPartyBatched(refs: ExtractionRefs): boolean {
  return refs.trackerWriteGroups.length > 1;
}

// Constrain ONE flat `party` entry (one write group, or none at all — then both key lists are empty and the arms
// prune away, which is the honest "this game tracks nothing per-actor" schema).
function constrainPartyEntry(item: JsonSchemaNode, refs: ExtractionRefs): void {
  const [group] = refs.trackerWriteGroups;
  constrainPartyItem(item, group ?? { targetRefs: refs.actorRefs, deltaKeys: [], setKeys: [] }, refs.conditionNames);
  if (group !== undefined) {
    constrainStringProperty(propsOf(item)?.[TARGET_REF_KEY], refs.actorRefs);
  }
}

/**
 * bind a `party` array property (the extraction plane, or `update_party`'s batch) to the per-actor write surface.
 * ONE group (or none) keeps the entry FLAT (the overwhelmingly common shape: a game whose trackers all apply to
 * everyone projects exactly the schema it would have without this machinery). SEVERAL groups make the entry an
 * `anyOf` with a branch per group, each pinned to its own target names — the grammar only pays for divergence that
 * actually exists, never for headcount. `anyOf`, not `oneOf`: the branches are disjoint by their required
 * `targetRef` enums, so the two mean the same, and the Anthropic grammar refuses `oneOf` (D113).
 */
function constrainPartyPlane(root: JsonSchemaNode, refs: ExtractionRefs): void {
  const partyNode = propsOf(root)?.[PARTY_PLANE];
  const item = itemsOf(partyNode);
  if (item === undefined || !isPlainObject(partyNode)) {
    return;
  }
  if (!isPartyBatched(refs)) {
    constrainPartyEntry(item, refs);
    return;
  }
  const branches = refs.trackerWriteGroups.map((group) => {
    const branch = cloneNode(item);
    constrainPartyItem(branch, group, refs.conditionNames);
    return branch;
  });
  partyNode["items"] = { anyOf: branches };
}

/**
 * bind the GAME-subject `trackers` plane (`set_tracker`). Constrains `key` to the unlocked game trackers,
 * prunes the write arm no live game tracker needs, and REMOVES the whole plane when the game defines none (a
 * disabled feature's tool is omitted entirely, per the read-vs-write-surface principle).
 */
function constrainGameTrackerPlane(clone: JsonSchemaNode, refs: ExtractionRefs): void {
  if (!hasGameTrackerPlane(refs)) {
    removeField(clone, "trackers");
    return;
  }
  const item = itemsOf(propsOf(clone)?.["trackers"]);
  if (item !== undefined) {
    constrainGameTrackerEntry(item, refs);
  }
}

// Whether the game defines any writable game-subject tracker; with none the plane and its tool are removed.
function hasGameTrackerPlane(refs: ExtractionRefs): boolean {
  return refs.gameTrackerKeys.deltaKeys.length > 0 || refs.gameTrackerKeys.setKeys.length > 0;
}

// Constrain one `trackers[]` entry: `key` to the unlocked game trackers, and the write arm no live tracker needs pruned.
function constrainGameTrackerEntry(item: JsonSchemaNode, refs: ExtractionRefs): void {
  const { deltaKeys, setKeys } = refs.gameTrackerKeys;
  constrainStringProperty(propsOf(item)?.["key"], [...deltaKeys, ...setKeys]);
  if (deltaKeys.length === 0) {
    removeField(item, "delta");
  }
  if (setKeys.length === 0) {
    removeField(item, "value");
    removeField(item, "items");
  }
}

// Add `field` to an object schema node's `required` list IN PLACE (creating the list if absent). Idempotent.
// Under a schema-enforcing backend (xgrammar/`strict`) a required field is one the model MUST emit — the lever
// that makes an otherwise-skippable field populate. No-op on a missing/non-object node.
function requireField(node: unknown, field: string): void {
  if (!isPlainObject(node) || propsOf(node)?.[field] === undefined) {
    return; // never require a field the schema doesn't define (a projection drift would make the grammar impossible)
  }
  const n = node;
  const req = n["required"];
  const list = Array.isArray(req) ? (req as string[]) : [];
  if (!list.includes(field)) {
    list.push(field);
  }
  n["required"] = list;
}

/**
 * Constrain the `scene` node (the extraction plane, or `update_scene`'s input) IN PLACE, and answer whether the scene
 * must be stated at all this call.
 *
 * `presentRemove` is an ARRAY of ref strings (not an object array): its item enum takes the actor refs.
 *
 * ESTABLISH-WHEN-UNSET: the projected schema leaves `scene` OPTIONAL with every inner field optional, so under
 * xgrammar/`strict` a weak model legally OMITS the scene — leaving a fresh game with no location/time and an empty
 * panel (`rpg.extraction.empty`). Force the ambient anchor REQUIRED, but ONLY while the current scene hasn't set it
 * (`establishScene`, derived from the base snapshot): a fresh game is guaranteed to establish location/time from the
 * first beat, while ongoing turns keep the optional omit=keep patch — no re-emit churn or drift on a standing scene.
 * The zod stays the loose superset; the grammar tightens per call — the enforced schema, not the prompt, is the
 * xgrammar lever.
 */
function constrainSceneNode(sceneNode: unknown, refs: ExtractionRefs): boolean {
  const sceneProps = propsOf(sceneNode);
  constrainStringProperty(sceneProps?.["presentRemove"] !== undefined ? itemsOf(sceneProps["presentRemove"]) : undefined, refs.actorRefs);
  const { location, timeOfDay, presentCast } = refs.establishScene;
  if (location) {
    requireField(sceneNode, "location");
  }
  if (timeOfDay) {
    requireField(sceneNode, "timeOfDay");
  }
  if (presentCast) {
    // Force a NON-EMPTY present-character set on a fresh scene: an optional presentUpsert is skipped by a weak model
    // (the "No one on stage" gap), so require the array AND minItems:1 (xgrammar enforces both). Once the cast is
    // set, unforced.
    requireField(sceneNode, "presentUpsert");
    const presentUpsert = propsOf(sceneNode)?.["presentUpsert"];
    if (isPlainObject(presentUpsert)) {
      presentUpsert["minItems"] = 1;
    }
  }
  return location || timeOfDay || presentCast;
}

// PREVENTION WHERE ENFORCEMENT WORKS. `journal[].type` is `.optional()` in the zod (the heal arm, for the backends
// that ignore `required` on nested array items), which would otherwise ALSO tell a strict backend the field is
// skippable. Re-marking it required in the projected grammar keeps the strong arm strong: an enforcing wire (OR
// `strict`) must emit the kind, a non-enforcing one omits it and the applier heals to `note` + logs. `title` is
// deliberately NOT re-required — its absence is fully recoverable from the content head.
function constrainJournalEntry(item: unknown): void {
  requireField(item, "type");
}

/**
 * Constrain the projected extraction schema's REF fields to the actual per-call refs. Returns a fresh
 * schema (never mutates the cached `projectJsonSchema` output — the same object also feeds other wires).
 * Portable: plain JSON Schema out, enforced by each backend's own `response_format` mapping. A ref list left
 * empty leaves its field unconstrained (a fresh game targets no phantom, and an empty enum is never emitted).
 *
 *   • `party[]`                   ⟵ trackerWriteGroups (per-actor tracker keys, `targetRef`-pinned)
 *   • `party[].removeCondition`   ⟵ conditionNames (one ACTIVE condition, never a comma-joined list)
 *   • `inventory[].targetRef`     ⟵ actorRefs   (whose items/wallet move)
 *   • `scene.presentRemove[]`     ⟵ actorRefs   (removing a present actor — must name a real one)
 *   • `trackers[]`                ⟵ gameTrackerKeys (the game-subject write surface, pruned when empty)
 */
export function constrainExtractionSchema<S extends Record<string, unknown>>(schema: S, refs: ExtractionRefs): S {
  const clone = cloneNode(schema);
  constrainPartyPlane(clone, refs);
  constrainGameTrackerPlane(clone, refs);
  constrainInventoryTargetRef(clone, refs.actorRefs);
  if (constrainSceneNode(propsOf(clone)?.["scene"], refs)) {
    requireField(clone, "scene");
  }
  constrainJournalEntry(itemsOf(propsOf(clone)?.["journal"]));
  // Brand-transparent: the clone of a projected schema is still projected (enums/required/pruning never
  // re-open an object node), so echo the caller's own type — a `WireReady` in stays `WireReady` out, without
  // this function ever MINTING the brand (`projectJsonSchema` is the one producer).
  return clone;
}

/**
 * The CACHE-STABLE projection of a per-call ref bundle: the same bundle with every field that derives from
 * LIVE SCENE STATE neutralized, so two calls one turn apart produce a BYTE-IDENTICAL tool payload.
 *
 * WHY: the OpenAI-compat `tools` field sits UPSTREAM of the provider's cached prompt prefix — a few hundred
 * bytes of change in one tool drops `cached_tokens` to zero and re-bills the WHOLE prefix at the write rate.
 * The FOLDED turn (D112) mounts these
 * tools on the CHARACTER turn, whose prefix is otherwise stable (the rpg state block rides an `in_chat` depth-0
 * injection, BELOW the rolling breakpoint), so a new NPC or a gained/retired condition would otherwise re-bill
 * the whole story every few beats.
 *
 * WHAT SURVIVES (enforcement is not traded away):
 *   • `gameTrackerKeys` + the actor tracker KEY enums (config-derived) — "never invent a key" and the LOCKED-
 *     tracker prevention both hold, from the game's own defs instead of the live carrier split.
 *   • `establishScene` — state-dependent but not per-turn churn (a fresh game establishes once; a reconcile beat
 *     forces deliberately), and it is the lever that makes the scene populate at all.
 * WHAT IS DROPPED, and its backstop: the `actorRefs` enums (`targetRef`/`presentRemove`) — the ghost guard
 * drops a write naming nobody reachable, and the state block already enumerates the cast by name; the per-actor
 * branch split — a key on an actor who doesn't carry it lands as inert data the panel never projects; the
 * `conditionNames` enum — a `removeCondition` naming nothing active is a filter no-op.
 * WHICH WIRES ENFORCE IT: the state tools state no `strict`, so each takes its route's `features.strictJson`. Where
 * that is `default-on` (the `vllm` rows and DeepSeek's `/beta` and Responses routes in
 * `packages/contracts/src/inference/builtin-providers.ts`) every tool goes out strict, so a folded turn there
 * grammar-enforces this looser schema; elsewhere it is advisory. `tests/inference/plan/plan-limits.int.test.ts` pins
 * the default, and `tests/inference/plan/tool-object-root.int.test.ts` pins every two-group state tool strict on the
 * `vllm` route. Either way the swap only loosens: each dropped enum has the backstop above. The DEDICATED tool round
 * (whose own prefix is per-turn volatile anyway) keeps the full live bundle — de-volatilizing it would buy nothing and
 * cost real enforcement.
 */
export function cacheStableExtractionRefs(refs: ExtractionRefs, defs: readonly RpgTrackerDef[]): ExtractionRefs {
  return {
    ...refs,
    actorRefs: [],
    conditionNames: [],
    // ONE group, targetRef unconstrained: keeps both write arms present (an empty group list would PRUNE
    // trackerDeltas/trackerSets entirely — losing the write surface, not just the pinning).
    trackerWriteGroups: [{ targetRefs: [], ...actorTrackerWriteKeys(defs) }],
  };
}

/** A state tool's input schema: projected from its own arg schema, so its root is one object by type. */
type StateToolInputSchema = ObjectRootSchema;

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

/**
 * Each state tool's input schema, ref-constrained by the SAME per-plane constrainers {@link constrainExtractionSchema}
 * applies to the extraction's planes, so a tool and its plane offer one write surface. Every builder of the state
 * tools (the dedicated round, the folded mount, the resync, the pricer) reads this, so they cannot build two ways.
 *
 * Each schema is its arg schema projected as a nested node, so it is byte-identical to that plane's entry in the
 * constrained extraction schema. The one difference is `update_party` on a diverging write surface: its per-group
 * union cannot be a tool's root, so the tool takes the batch ({@link isPartyBatched}).
 */
export function constrainStateToolSchemas(refs: ExtractionRefs): RpgStateToolSchemas {
  let party: StateToolInputSchema;
  if (isPartyBatched(refs)) {
    party = projectObjectNode(updatePartyBatchArgsSchema);
    constrainPartyPlane(party, refs);
  } else {
    party = projectObjectNode(updatePartyArgsSchema);
    constrainPartyEntry(party, refs);
  }
  const inventory = projectObjectNode(updateInventoryArgsSchema);
  constrainInventoryEntry(inventory, refs.actorRefs);
  const scene = projectObjectNode(updateSceneArgsSchema);
  constrainSceneNode(scene, refs);
  let trackers: StateToolInputSchema | null = null;
  if (hasGameTrackerPlane(refs)) {
    trackers = projectObjectNode(setTrackerArgsSchema);
    constrainGameTrackerEntry(trackers, refs);
  }
  const journal = projectObjectNode(addJournalEntryArgsSchema);
  constrainJournalEntry(journal);
  return { party, inventory, scene, trackers, quests: projectObjectNode(upsertQuestArgsSchema), journal, noChanges: projectObjectNode(noChangesArgsSchema) };
}

/** The entry schema of an `update_party` batch input, or `null` for any other input. A reader that addresses one
 *  entry's fields (the structured patch list) reads through the batch with this, and its assembled entries are the
 *  flat calls the fold already reads. */
export function partyBatchEntrySchema(inputSchema: JsonSchemaNode): JsonSchemaNode | null {
  const props = propsOf(inputSchema);
  if (props === undefined || Object.keys(props).length !== 1) {
    return null;
  }
  return itemsOf(props[PARTY_PLANE]) ?? null;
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

/** The tools a cheap tool round exposes: the six STATE-WRITING lite tools (roll_dice excluded — zero state)
 *  plus the `no_changes` escape. One home, so the round's tool set can't drift from the fold's arm coverage. */
export const RPG_TOOL_ROUND_TOOL_NAMES = [
  "update_party",
  "update_inventory",
  "update_scene",
  "set_tracker",
  "upsert_quest",
  "add_journal_entry",
  RPG_NO_CHANGES_TOOL,
] as const;

/** One parsed tool call off the round's `ChatResult.toolCalls`: the tool name + its raw JSON args string. */
export interface RpgToolCall {
  readonly name: string;
  readonly arguments: string;
}

/** Parse a tool call's raw JSON args, or null on non-JSON (a malformed call is DROPPED — errors-as-data for
 *  canon, mirroring the structured path's non-conforming-drop; never a throw into the flush).
 *
 *  EXPORTED because it is the ONE verdict on whether the model's args string is readable. rpg's member-facing
 *  projection asks it before it strips: the strip decodes first (`stripHiddenSpansInJsonText` in `@orb/kit/content`),
 *  because running it over the ENCODED string conceals from the tag to the end and leaves JSON that does not parse,
 *  and a tag whose opening bracket is JSON-escaped passes a strip over the raw text unchanged. The projection's
 *  withhold reads this function's `null`, so the fold and the projection never answer "is this
 *  payload readable at all" differently. A literal `null` payload decodes to
 *  `null` and is therefore indistinguishable from unparseable: both are "nothing a reader can act on", which
 *  is the same verdict both consumers want. */
export function parseToolCallArgs(raw: string): unknown {
  // a malformed tool call is dropped on purpose and the null is read by two owners:
  // `malformedToolCallDetails` records "arguments: not valid JSON" (the recorded call's `dropped` verdict), and
  // `stripHiddenInJson` in rpg's tool-call-visibility marks the member view `withheld: "unparseable"`. Ends if either
  // stops reading null as "this payload is not readable".
  return parseJsonText(raw) ?? null;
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
function salvageArgs<T>(schema: z.ZodType<T>, args: unknown): SalvagedArgs<T> | null;
function salvageArgs(schema: z.ZodType, args: unknown): SalvagedArgs<unknown> | null;
function salvageArgs(schema: z.ZodType, args: unknown): SalvagedArgs<unknown> | null {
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

type ExtractionArrayPlane = Exclude<keyof RpgExtraction, "scene">;

interface ToolRoundArrayPlaneByKey {
  readonly party: "party";
  readonly inventory: "inventory";
  readonly tracker: "trackers";
  readonly quest: "quests";
  readonly journal: "journal";
}

type ToolRoundArrayArmByKey = {
  readonly [Key in keyof ToolRoundArrayPlaneByKey]: {
    readonly name: string;
    readonly schema: z.ZodType<RpgExtraction[ToolRoundArrayPlaneByKey[Key]][number]>;
    readonly field: ToolRoundArrayPlaneByKey[Key];
  };
};

// The ARRAY-plane tool name → { schema, extraction field } — authored once as a kind-correlated mapped
// contract, then indexed as a Map because tool names arrive as untrusted string values. The `scene` plane is
// handled separately (one scene, merged field by field across calls). `no_changes`/unknown names are absent ⇒ no
// contribution.
const TOOL_ROUND_ARRAY_ARM_DEFS = {
  party: { name: "update_party", schema: updatePartyArgsSchema, field: "party" },
  inventory: { name: "update_inventory", schema: updateInventoryArgsSchema, field: "inventory" },
  tracker: { name: "set_tracker", schema: setTrackerArgsSchema, field: "trackers" },
  quest: { name: "upsert_quest", schema: upsertQuestArgsSchema, field: "quests" },
  journal: { name: "add_journal_entry", schema: addJournalEntryArgsSchema, field: "journal" },
} as const satisfies ToolRoundArrayArmByKey;

interface ToolRoundArrayRuntimeArm {
  readonly schema: z.ZodType;
  readonly field: ExtractionArrayPlane;
}

const TOOL_ROUND_ARRAY_ARMS: ReadonlyMap<string, ToolRoundArrayRuntimeArm> = new Map(
  Object.values(TOOL_ROUND_ARRAY_ARM_DEFS).map((arm) => [arm.name, arm] as const),
);

// The entries of an `update_party` batch call, or `null` when the call is not one (a flat call, another tool, or a
// batch with nothing in it, which stays one call so its drop is recorded rather than vanishing).
function partyBatchEntries(call: RpgToolCall): readonly unknown[] | null {
  if (call.name !== TOOL_ROUND_ARRAY_ARM_DEFS.party.name) {
    return null;
  }
  const args = parseToolCallArgs(call.arguments);
  // Every flat entry requires `targetRef`, and a batch's root has none: a flat call that also carries a stray `party`
  // stays the flat call it is, and the stray key is reported as stripped.
  if (!isPlainObject(args) || args[TARGET_REF_KEY] !== undefined) {
    return null;
  }
  const entries = args[PARTY_PLANE];
  return Array.isArray(entries) && entries.length > 0 ? entries : null;
}

/** Whether the fold can use any write in `call`: a state tool (or `no_changes`), not an invented name, with at least
 *  one entry that parses. A batch is judged entry by entry, as the same writes sent as flat calls would be, so one bad
 *  entry is dropped by name and never makes its good siblings look unusable. */
export function isUsableToolCall(call: RpgToolCall): boolean {
  return (
    (RPG_TOOL_ROUND_TOOL_NAMES as readonly string[]).includes(call.name) &&
    expandPartyBatches([call]).some((entry) => malformedToolCallDetails([entry]).length === 0)
  );
}

/**
 * Every call as the lenses read it: an `update_party` batch (the input a diverging write surface is offered,
 * {@link isPartyBatched}) becomes one flat `update_party` call per entry, in order, and every other call is itself.
 * The fold, the drop, salvage and strip lenses and the record all read calls through this, so a batch entry is
 * validated, salvaged, dropped and recorded exactly as the same write sent as its own call.
 */
function expandPartyBatches(calls: readonly RpgToolCall[]): readonly RpgToolCall[] {
  return calls.flatMap((call) => partyBatchEntries(call)?.map((entry) => ({ name: call.name, arguments: JSON.stringify(entry) })) ?? [call]);
}

/**
 * Fold a tool round's PARALLEL tool calls into ONE `RpgExtraction` — each call's args are re-validated against
 * its own arg schema (a malformed/unknown call is DROPPED, errors-as-data), and same-plane calls accumulate
 * (several `update_party` calls in one round → several `party` entries, exactly like the model firing them
 * sequentially). `no_changes` (and any unknown name) contributes nothing. Several `update_scene` calls keep their
 * order: the first is `scene` and the rest are `sceneFollowUps`, so a model that splits one scene update across
 * calls loses none of it. The result feeds the SAME `extractionToStateDelta` fold the structured arm uses.
 */
export function toolCallsToExtraction(calls: readonly RpgToolCall[]): RpgExtraction {
  const out: RpgExtraction = { party: [], inventory: [], trackers: [], quests: [], journal: [] };
  const scenes: UpdateSceneArgs[] = [];
  for (const call of expandPartyBatches(calls)) {
    const args = parseToolCallArgs(call.arguments);
    if (args === null) {
      continue;
    }
    if (call.name === "update_scene") {
      const salvaged = salvageArgs(updateSceneArgsSchema, args);
      if (salvaged !== null) {
        scenes.push(salvaged.data);
      }
      continue;
    }
    // `no_changes`/unknown names aren't in the arm map → skipped (the quiet-turn no-op). No cast: `.get`
    // returns the typed arm-or-undefined honestly.
    const arm = TOOL_ROUND_ARRAY_ARMS.get(call.name);
    if (arm === undefined) {
      continue;
    }
    const salvaged = salvageArgs(arm.schema, args);
    if (salvaged !== null) {
      // The field names a specific plane array; the parsed data matches by the map's schema↔field pairing.
      (out[arm.field] as unknown[]).push(salvaged.data);
    }
  }
  const [scene, ...sceneFollowUps] = scenes;
  return { ...out, ...(scene === undefined ? {} : { scene }), ...(sceneFollowUps.length > 0 ? { sceneFollowUps } : {}) };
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
type RpgExtractionDropPlane = keyof RpgExtraction | "root" | "sheet";

// ONE thing {@link salvageExtraction} threw away: which plane, which entry (`null` = the whole plane — a
//  non-array field, a malformed `scene`, or the unusable root), and the zod issues that condemned it.
interface RpgExtractionDrop {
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

// The ARRAY planes' field → arg-schema pairing, DERIVED from the tool-round arm map (never re-spelled: the
// shared-plane proof means the structured plane and its tool validate through the identical schema).
const EXTRACTION_ARRAY_PLANES = new Map(Object.values(TOOL_ROUND_ARRAY_ARM_DEFS).map((arm) => [arm.field, arm.schema] as const));

// A zod error's issues as `path: message` lines (the log-ready shape the structured arm already emitted).
function issueLines(error: z.ZodError): string[] {
  return error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

// Salvage ONE array plane IN PLACE: push every conforming entry onto `out` and return the drops. An omitted
// plane is "nothing changed here" (never a drop); a non-array field is one whole-plane drop; a bad entry costs
// exactly itself. Hoisted out of {@link salvageExtraction} to keep it under the complexity ceiling.
function salvageArrayPlane(args: {
  readonly raw: unknown;
  readonly plane: keyof RpgExtraction;
  readonly schema: z.ZodType;
  /** The plane's array on the extraction being assembled — conforming entries are pushed here. */
  readonly out: unknown[];
  /** The run's strip accumulator — undeclared keys on a CONFORMING entry are appended here. */
  readonly stripped: string[];
}): RpgExtractionDrop[] {
  const { raw, plane, schema } = args;
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [{ plane, index: null, issues: ["expected an array"] }];
  }
  const dropped: RpgExtractionDrop[] = [];
  for (const [index, entry] of raw.entries()) {
    const parsed = schema.safeParse(entry);
    if (parsed.success) {
      args.out.push(parsed.data);
      // The structured arm's half of the strip observability — same detection, same vocabulary as the tool
      // vehicles' `strippedToolCallKeys`, so an invented key reads identically whichever way it arrived.
      vanishedKeyPaths(entry, parsed.data, `${plane}.${String(index)}.`, args.stripped);
    } else {
      dropped.push({ plane, index, issues: issueLines(parsed.error) });
    }
  }
  return dropped;
}

/**
 * Parse a RELIABLE-mode extraction payload PER PLANE / PER ENTRY. Never throws, never all-or-nothing:
 * each array plane's entries are validated one at a time (a bad entry is dropped, its siblings survive), the
 * single `scene` object stands or falls alone, an absent plane is simply empty, and a payload that isn't an
 * object at all yields the empty extraction with ONE `root` drop. The result feeds the SAME
 * `extractionToStateDelta` fold the tool vehicles feed — so the three delivery paths differ in transport only.
 */
export function salvageExtraction(value: unknown): RpgExtractionSalvage {
  const extraction: RpgExtraction = { party: [], inventory: [], trackers: [], quests: [], journal: [] };
  const dropped: RpgExtractionDrop[] = [];
  const stripped: string[] = [];
  if (!isPlainObject(value)) {
    return { extraction, dropped: [{ plane: "root", index: null, issues: ["expected a JSON object"] }], stripped };
  }
  const record = value;
  // ROOT-level strip: a payload whose top-level key names no plane at all (`{"trackerDeltas":[…]}` — the tool
  // ARG vocabulary emitted where a plane belongs) was the most invisible shape of all, since the per-plane
  // walk below simply never looks at it. Named here so the whole-payload loss can't read as a quiet beat.
  for (const key of Object.keys(record)) {
    if (!(EXTRACTION_ARRAY_PLANES.has(key as keyof RpgExtraction) || key === "scene")) {
      stripped.push(key);
    }
  }
  for (const [plane, schema] of EXTRACTION_ARRAY_PLANES) {
    // The plane key names an array field; each surviving entry parsed through that plane's own arg schema.
    dropped.push(...salvageArrayPlane({ raw: record[plane], plane, schema, out: extraction[plane], stripped }));
  }
  const scene = record["scene"];
  if (scene !== undefined && scene !== null) {
    const parsed = updateSceneArgsSchema.safeParse(scene);
    if (parsed.success) {
      extraction.scene = parsed.data;
      vanishedKeyPaths(scene, parsed.data, "scene.", stripped);
    } else {
      dropped.push({ plane: "scene", index: null, issues: issueLines(parsed.error) });
    }
  }
  return { extraction, dropped, stripped };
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
const rpgPopulateSheetSchema = z
  .object({
    title: z.string().min(1).optional(),
    level: z.int().min(0).optional(),
  })
  .strip();
type RpgPopulateSheet = z.infer<typeof rpgPopulateSheetSchema>;

/** The populate round's whole payload: the identity sheet + the two BORN-STATE planes a background implies —
 *  what this character CARRIES (`inventory`, incl. `walletDeltas` = the starting purse) and what they are
 *  already chasing (`quests`, the background-implied hooks). Array planes `.default([])` so an empty round is
 *  the empty object, exactly like the extraction schema. */
export const rpgPopulateSchema = z
  .object({
    sheet: rpgPopulateSheetSchema.optional(),
    inventory: z.array(updateInventoryArgsSchema).default([]),
    quests: z.array(upsertQuestArgsSchema).default([]),
  })
  .strip();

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

/** The part a drop on each plane is reported against. The live-play planes are discarded by construction and are
 *  never offered, so a drop can never be reported against one. */
const POPULATE_DROP_PARTS: Record<RpgExtractionDropPlane, RpgPopulatePart | null> = {
  sheet: "sheet",
  inventory: "inventory",
  quests: "quests",
  root: "reply",
  party: null,
  scene: null,
  sceneFollowUps: null,
  trackers: null,
  journal: null,
};

function populateParts(dropped: readonly RpgExtractionDrop[]): RpgPopulatePart[] {
  const named = new Set(dropped.map((drop) => POPULATE_DROP_PARTS[drop.plane]));
  return RPG_POPULATE_PARTS.filter((part) => named.has(part));
}

/**
 * Parse a populate payload PER PLANE / PER ENTRY (the equal-drop contract, reused whole): the two state planes ride
 * {@link salvageExtraction} — the SAME per-entry validation the three turn vehicles use, so a bad item costs
 * that item and never the quests beside it — and the sheet stands or falls alone. The result's `extraction`
 * carries ONLY `inventory`/`quests`: the live-play planes are rebuilt EMPTY here rather than filtered at the
 * caller, which is what makes "populate cannot touch scene/party/trackers/journal" a property of the parse
 * instead of a promise about the prompt.
 */
export function salvagePopulate(value: unknown): RpgPopulateSalvage {
  const salvaged = salvageExtraction(value);
  // The live-play planes are DISCARDED here (never merely unread): a non-enforcing wire that volunteered a
  // `scene`/`party`/`trackers`/`journal` write gets nothing, by construction.
  const extraction: RpgExtraction = { party: [], inventory: salvaged.extraction.inventory, trackers: [], quests: salvaged.extraction.quests, journal: [] };
  const dropped = salvaged.dropped.filter((drop) => POPULATE_DROP_PARTS[drop.plane] !== null);
  const rawSheet = isPlainObject(value) ? value["sheet"] : undefined;
  if (rawSheet === undefined || rawSheet === null) {
    return { sheet: null, extraction, dropped, droppedParts: populateParts(dropped) };
  }
  const parsed = rpgPopulateSheetSchema.safeParse(rawSheet);
  if (!parsed.success) {
    const withSheet = [...dropped, { plane: "sheet", index: null, issues: issueLines(parsed.error) } satisfies RpgExtractionDrop];
    return { sheet: null, extraction, dropped: withSheet, droppedParts: populateParts(withSheet) };
  }
  return { sheet: parsed.data, extraction, dropped, droppedParts: populateParts(dropped) };
}

/**
 * Constrain the PROJECTED populate schema for ONE target actor: `inventory[].targetRef` is pinned to that
 * actor's name (a populate round writes exactly one character — any other ref is untypeable), and the sheet
 * plane + both its fields are re-marked REQUIRED.
 *
 * The REQUIRED marking is the xgrammar lever, not decoration: a small local model SKIPS optional fields
 * outright (the establish-when-unset scene fix exists for the same reason), and a populate round
 * whose entire point is "fill the born fields nobody else can write" has nothing to fall back on if it skips
 * them. Returns a fresh schema (never mutates the cached projection).
 */
export function constrainPopulateSchema<S extends Record<string, unknown>>(schema: S, targetRef: string): S {
  const clone = cloneNode(schema);
  constrainInventoryTargetRef(clone, [targetRef]);
  const sheetNode = propsOf(clone)?.["sheet"];
  requireField(clone, "sheet");
  requireField(sheetNode, "title");
  requireField(sheetNode, "level");
  // Brand-transparent (see {@link constrainExtractionSchema}): echo the caller's type, never mint the brand.
  return clone;
}

/**
 * The HEAL predicate, read off a folded extraction so ALL THREE vehicles report it identically: the
 * `journal` indexes whose `type` the model omitted and `journalTypeFor` therefore healed to `note`. One
 * home with nothing to drift from — the applier heals exactly the entries this names.
 */
export function healedJournalTypes(extraction: RpgExtraction): readonly number[] {
  const healed: number[] = [];
  for (const [index, entry] of extraction.journal.entries()) {
    if (entry.type === undefined) {
      healed.push(index);
    }
  }
  return healed;
}

/** One dropped call, with WHY. The tool NAME alone cannot be acted on: a `weather.type` that rejected
 *  `"indoors"` and one that rejected `""` are the same log line but different bugs, and a whole class of
 *  vocabulary defect (a closed enum the fiction cannot land inside) is invisible without the sent value.
 *  `issues` is never empty — a non-JSON `arguments` payload carries its own single entry. */
export interface RpgMalformedToolCall {
  readonly name: string;
  readonly issues: readonly string[];
}

/** Cap on a rendered offending value — a log line, not a payload dump. */
const MALFORMED_VALUE_MAX = 80;

/** THE SEPARATOR BEFORE THE MODEL-SENT VALUE, and the ONE home for it. An issue line is
 *  `<path>: <message> — sent <json>`, and everything after this marker is bytes the MODEL wrote — which on a
 *  deception-active game can be a `<lie …/>` an extractor quoted into a state field. A member-facing reader
 *  therefore has to be able to find the seam, so the builder below and {@link projectIssueSentValue} read the
 *  same constant instead of two agreeing literals. */
const SENT_VALUE_MARKER = " — sent ";

/**
 * Re-render ONE issue line's model-sent value through `project`, keeping the `<path>: <message>` half intact.
 * `project` returns the replacement rendering, or `null` to DROP the value half entirely — the
 * fail-closed arm for a value that cannot be safely re-rendered (a truncated JSON literal, a non-JSON
 * `(absent)` marker). A line with no sent value is returned unchanged.
 *
 * WHY THE CALLER PROJECTS RATHER THAN THIS FUNCTION STRIPPING: the value is JSON-ENCODED here, so a tag's quotes
 * arrive as `\"`, which the hidden-span recognizer reads as a broken tag — running a strip over the ENCODED form
 * conceals from the tag to the end of the line instead of removing the tag, and a tag whose opening bracket is
 * JSON-escaped passes that strip unchanged. Only a caller that decodes first can
 * strip the value and keep the rest, and only rpg knows the belt.
 */
export function projectIssueSentValue(issue: string, project: (sent: string) => string | null): string {
  const at = issue.indexOf(SENT_VALUE_MARKER);
  if (at === -1) {
    return issue;
  }
  const head = issue.slice(0, at);
  const projected = project(issue.slice(at + SENT_VALUE_MARKER.length));
  return projected === null ? head : `${head}${SENT_VALUE_MARKER}${projected}`;
}

/** The value the model actually SENT at an issue's path, rendered and truncated. Walks `args` rather than
 *  reading zod's own `received` because that field is absent on several issue codes (and carries the parsed
 *  form, not the wire form) — the wire form is the one that names a vocabulary gap. */
function sentValueAtPath(root: unknown, path: readonly PropertyKey[]): string {
  let node: unknown = root;
  for (const segment of path) {
    if (typeof node !== "object" || node === null) {
      return "(absent)";
    }
    // A path walks arrays by index as well as objects by key, so the read is by any property key.
    node = Reflect.get(node, segment);
  }
  if (node === undefined) {
    return "(absent)"; // a required field the model omitted — distinct from one it sent wrong
  }
  const rendered = JSON.stringify(node);
  return rendered.length > MALFORMED_VALUE_MAX ? `${rendered.slice(0, MALFORMED_VALUE_MAX)}…` : rendered;
}

/**
 * The DROP predicate that mirrors {@link toolCallsToExtraction}'s silent `continue`s — the calls the fold THREW
 * AWAY because their args were non-JSON or failed their own arg schema, each with WHY. ONE home with the fold
 * itself (the `ghostTargetRefs` precedent), so an observability log can never disagree with what actually
 * applied. An UNKNOWN tool name (incl. the `no_changes` escape) is NOT malformed — it is a legitimate no-op and
 * is excluded here; a caller that wants "the model called nothing applicable" reads the empty extraction.
 *
 * Observability is TOTAL: a state write may fail only VISIBLY. The structured arm already logs its
 * `unparseable` class off the zod issues; this is the tool-vehicle's equivalent, and it is what lets the
 * folded turn tell a MALFORMED beat apart from a legitimately QUIET one.
 */
export function malformedToolCallDetails(calls: readonly RpgToolCall[]): readonly RpgMalformedToolCall[] {
  const bad: RpgMalformedToolCall[] = [];
  for (const call of expandPartyBatches(calls)) {
    const schema = call.name === "update_scene" ? updateSceneArgsSchema : TOOL_ROUND_ARRAY_ARMS.get(call.name)?.schema;
    if (schema === undefined) {
      continue; // `no_changes` / an unknown name — a no-op, never a malformed call
    }
    const args = parseToolCallArgs(call.arguments);
    if (args === null) {
      bad.push({ name: call.name, issues: ["arguments: not valid JSON"] });
      continue;
    }
    const parsed = schema.safeParse(args);
    if (parsed.success) {
      continue;
    }
    // MIRRORS THE FOLD: a call the salvage rescued is NOT a drop — it applied, minus the offending fields
    // (those are the `salvagedToolCallFields` class). Reporting it here would claim a loss that did not
    // happen, which is the exact disagreement this predicate exists to prevent.
    if (salvageArgs(schema, args) !== null) {
      continue;
    }
    bad.push({
      name: call.name,
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}${SENT_VALUE_MARKER}${sentValueAtPath(args, issue.path)}`,
      ),
    });
  }
  return bad;
}

/** The SALVAGE predicate — the dotted `tool.field` paths a call kept applying WITHOUT, because their values
 *  failed the schema. The third loss class beside DROPPED (whole call) and STRIPPED (undeclared key), and
 *  the one that says "the model tried to write this and the vocabulary could not hold it" — the signal that
 *  a closed enum has a hole in it. Mirrors {@link toolCallsToExtraction}'s salvage exactly. */
export function salvagedToolCallFields(calls: readonly RpgToolCall[]): readonly string[] {
  const out: string[] = [];
  for (const call of expandPartyBatches(calls)) {
    const schema = call.name === "update_scene" ? updateSceneArgsSchema : TOOL_ROUND_ARRAY_ARMS.get(call.name)?.schema;
    if (schema === undefined) {
      continue;
    }
    const args = parseToolCallArgs(call.arguments);
    if (args === null) {
      continue;
    }
    const salvaged = salvageArgs(schema, args);
    if (salvaged === null) {
      continue;
    }
    for (const field of salvaged.dropped) {
      out.push(`${call.name}.${field}`);
    }
  }
  return out;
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

/** Project a turn's tool calls onto their per-call verdicts, by composing the two loss lenses above — so the
 *  record, the warn and the ring are the same derivation rather than three agreeing ones.
 *
 *  THE JOIN IS THE CALL, NOT THE NAME. A turn may hold SEVERAL calls to one tool, and
 *  a name-keyed `Map` keeps only the last: one malformed `update_party` would mark EVERY
 *  `update_party` in the turn `dropped`, with the malformed call's issues attached to the valid one — and that
 *  verdict is written to `rpg_turn_tool_calls`, the row the user-facing disclosure reads, permanently CLAIMING
 *  a loss that never happened in the direction that sends a reader hunting for a change already in their state.
 *
 *  Running each lens over a ONE-CALL slice is what makes the occurrence the key while keeping the single-home
 *  rule this section exists for: the verdicts still come from those two functions, never from a third copy of
 *  their logic. Cost is one extra `parseArgs` per call over a turn's handful of calls. */
export function recordToolCalls(calls: readonly RpgToolCall[]): readonly RpgRecordedToolCall[] {
  const flat = expandPartyBatches(calls);
  const replaced = replacedSceneValues(flat);
  return flat.map((call, index): RpgRecordedToolCall => {
    const [dropped] = malformedToolCallDetails([call]);
    if (dropped !== undefined) {
      return { name: call.name, args: call.arguments, verdict: "dropped", issues: dropped.issues };
    }
    const issues = [...salvagedToolCallFields([call]), ...(replaced.get(index) ?? [])];
    return { name: call.name, args: call.arguments, verdict: issues.length > 0 ? "salvaged" : "applied", issues };
  });
}

const SCENE_VALUE_REPLACED = "a later update_scene this turn set this field again, so this value was replaced";

/** One value a scene call states that a later call can replace: `key` identifies it across calls (an upsert is
 *  keyed by its actor's slug), `path` is the schema's own words for the issue line, and `sent` is what the issue's
 *  sent half carries (an upsert's names the actor, which is model text and so belongs there). */
interface SceneValue {
  readonly key: string;
  readonly path: string;
  readonly value: unknown;
  readonly sent: unknown;
}

const SCENE_SCALARS = ["location", "calendarDate", "day", "timeOfDay", "weather"] as const;

/** The replaceable values one parsed scene call states. `weather` and an upsert's `relationship` are written
 *  whole, so they compare whole; `recentEvent` appends a beat and the presence lists apply in order, so none of
 *  those is ever replaced. */
function sceneValues(args: UpdateSceneArgs): SceneValue[] {
  const out: SceneValue[] = [];
  for (const field of SCENE_SCALARS) {
    if (args[field] !== undefined) {
      out.push({ key: field, path: field, value: args[field], sent: args[field] });
    }
  }
  for (const [field, value] of Object.entries(args.plot ?? {})) {
    out.push({ key: `plot.${field}`, path: `plot.${field}`, value, sent: value });
  }
  for (const upsert of args.presentUpsert ?? []) {
    for (const [field, value] of Object.entries(upsert)) {
      const actor = rpgNpcSlug(upsert.name);
      out.push({ key: `presentUpsert:${actor}.${field}`, path: `presentUpsert.${field}`, value, sent: { name: upsert.name, [field]: value } });
    }
  }
  return out;
}

/** The scene values a LATER `update_scene` in the same turn restated differently, as issue lines keyed by the
 *  index of the call that sent them. The fold applies the calls in order, so the later value stands; this keeps
 *  the replaced one visible. The path half is schema words only; the replaced value rides the sent half. */
function replacedSceneValues(calls: readonly RpgToolCall[]): ReadonlyMap<number, readonly string[]> {
  const latest = new Map<string, { readonly index: number; readonly value: SceneValue }>();
  const replaced = new Map<number, string[]>();
  for (const [index, call] of calls.entries()) {
    const args = call.name === "update_scene" ? parseToolCallArgs(call.arguments) : null;
    const parsed = args === null ? null : salvageArgs(updateSceneArgsSchema, args);
    for (const value of parsed === null ? [] : sceneValues(parsed.data)) {
      const prior = latest.get(value.key);
      // Only a LATER call replaces: one call that upserts an actor twice is that call's own business.
      if (prior !== undefined && prior.index !== index && JSON.stringify(prior.value.value) !== JSON.stringify(value.value)) {
        const line = `${prior.value.path}: ${SCENE_VALUE_REPLACED}${SENT_VALUE_MARKER}${sentValueAtPath(prior.value.sent, [])}`;
        replaced.set(prior.index, [...(replaced.get(prior.index) ?? []), line]);
      }
      latest.set(value.key, { index, value });
    }
  }
  return replaced;
}

/** One thing the model sent that could not even be assembled into a call's arguments, with why. */
export interface RpgUnassembledValue {
  /** Schema words only, never model bytes: a member's view belts hidden spans out of the sent half alone, so any
   *  name the model sent belongs in `sent`. */
  readonly path: string;
  readonly message: string;
  readonly sent: unknown;
}

/** The record row for a call that never reached the per-call parse because nothing in it could be assembled into
 *  arguments (a structured patch entry naming a tool or field the round lacks, or an id out of range). A `dropped` row in
 *  the parse's own `<path>: <message> — sent <value>` issue vocabulary, so every reader of the record, and the
 *  member projection that re-renders the sent half, reads it like any other drop. `args` is what was sent. */
export function recordUnassembledCall(name: string, args: string, values: readonly RpgUnassembledValue[]): RpgRecordedToolCall {
  return {
    name,
    args,
    verdict: "dropped",
    issues: values.map((value) => `${value.path}: ${value.message}${SENT_VALUE_MARKER}${sentValueAtPath(value.sent, [])}`),
  };
}

/** One suppressed path as the disclosure says it. The PATH is the half that lets a reader of a multi-call turn
 *  tell which of their pins ate which write. */
function lockIssue(path: string): string {
  return `locked ${path} — your manual edit holds this value`;
}

/** One path a later beat replaced, as the disclosure says it. */
function supersededIssue(path: string): string {
  return `replaced ${path} — a later turn wrote it while this one was still recording, and its value stands`;
}

/** The writes a turn lost at a merge, by cause: a hand LOCK held the path, or a later concurrent beat wrote it
 *  too and its value stands (`domain/rpg/snapshot-edit.ts` header). */
export interface RpgMergeLosses {
  readonly locked: readonly string[];
  readonly superseded: readonly string[];
}

// The verdict a contributing call takes when the merge lost some of it: a salvaged call stays salvaged, an applied one is
// overridden. A dropped call contributed nothing and keeps its verdict.
const MERGE_LOSS_VERDICT = {
  applied: "overridden",
  salvaged: "salvaged",
  overridden: "overridden",
  dropped: "dropped",
} as const satisfies Readonly<Record<RpgToolCallVerdict, RpgToolCallVerdict>>;

/** Mark a turn's recorded calls with the writes it lost at a merge: a hand LOCK suppressed them, or a later
 *  concurrent beat replaced them.
 *
 *  WHY IT IS A SEPARATE PASS over {@link recordToolCalls}: the schema verdicts are knowable the instant the
 *  calls parse, while a lock drop is only knowable after the state is composed and merged — two different
 *  moments, one row. The flush composes them at record time so the row is written truthful ONCE, never
 *  written `applied` and corrected later.
 *
 *  ATTRIBUTION IS PER-TURN, NOT PER-CALL, AND THAT LIMIT IS DELIBERATE. A round composes every call of the
 *  turn into ONE state patch (`extractionToStateDelta`), so a suppressed path belongs to that JOINT patch and
 *  cannot be pinned on one call without a tool→state-plane map that would drift silently from the appliers.
 *  Every call that CONTRIBUTED to the patch therefore carries the trail, and the path in the issue text is
 *  what disambiguates. Calls that contributed NOTHING are left alone: a `dropped` call never reached the
 *  merge, and `no_changes` authors no state by definition — marking either would be a plain lie. */
export function markMergeLosses(calls: readonly RpgRecordedToolCall[], losses: RpgMergeLosses): readonly RpgRecordedToolCall[] {
  const issues = [...losses.locked.map(lockIssue), ...losses.superseded.map(supersededIssue)];
  if (issues.length === 0) {
    return calls; // the ordinary turn — byte-identical to the schema projection
  }
  return calls.map((call): RpgRecordedToolCall => {
    if (call.verdict === "dropped" || call.name === RPG_NO_CHANGES_TOOL) {
      return call;
    }
    return { ...call, verdict: MERGE_LOSS_VERDICT[call.verdict], issues: [...call.issues, ...issues] };
  });
}

/** One `upsert_quest` call the fold refused against the state it ran over. Only `create` mints a quest, so
 *  update, complete or fail on a name no quest matches ({@link rpgNameMatchKey}) is dropped: a misspelled
 *  completion must not invent a finished quest and leave the real one open. `name` is the model's own text. */
export interface RpgRefusedQuestCall {
  readonly name: string;
  readonly action: UpsertQuestArgs["action"];
}

const QUEST_NAME_UNKNOWN = "no quest has this name, and only create starts a quest";

/** Mark the recorded `upsert_quest` calls the fold refused as `dropped`, with the reason.
 *
 *  THE JOIN IS IN CALL ORDER. The fold decides each call against the running state, so a refusal list is in call
 *  order, and each refusal claims the FIRST still-unclaimed call with the same action and name key. That keeps
 *  "complete X, create X, complete X" honest: the first complete is the refused one, the second applied. A call
 *  the schema already dropped never reached the fold, so it is never claimed. */
export function markRefusedQuestCalls(calls: readonly RpgRecordedToolCall[], refused: readonly RpgRefusedQuestCall[]): readonly RpgRecordedToolCall[] {
  if (refused.length === 0) {
    return calls;
  }
  const pending = [...refused];
  return calls.map((call): RpgRecordedToolCall => {
    if (call.name !== TOOL_ROUND_ARRAY_ARM_DEFS.quest.name || call.verdict === "dropped") {
      return call;
    }
    const args = parseToolCallArgs(call.args);
    const parsed = args === null ? null : salvageArgs(upsertQuestArgsSchema, args);
    if (parsed === null) {
      return call;
    }
    const at = pending.findIndex((entry) => entry.action === parsed.data.action && rpgNameMatchKey(entry.name) === rpgNameMatchKey(parsed.data.name));
    const claimed = pending[at];
    if (claimed === undefined) {
      return call;
    }
    pending.splice(at, 1);
    return { ...call, verdict: "dropped", issues: [...call.issues, `name: ${QUEST_NAME_UNKNOWN}${SENT_VALUE_MARKER}${sentValueAtPath(claimed.name, [])}`] };
  });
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

// Collect every path in `raw` that did not survive into `parsed`, at any depth. Descends only where both sides
// are the same container shape (an equal-length array, or two plain objects) — anywhere else the payload was
// re-shaped by the parse and a key-level comparison would be meaningless.
function vanishedKeyPaths(raw: unknown, parsed: unknown, prefix: string, out: string[]): void {
  if (Array.isArray(raw) && Array.isArray(parsed) && raw.length === parsed.length) {
    for (const [index, item] of raw.entries()) {
      vanishedKeyPaths(item, parsed[index], `${prefix}${String(index)}.`, out);
    }
    return;
  }
  if (!(isPlainObject(raw) && isPlainObject(parsed))) {
    return;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (key in parsed) {
      vanishedKeyPaths(value, parsed[key], `${prefix}${key}.`, out);
    } else {
      out.push(`${prefix}${key}`);
    }
  }
}

// The keys an `update_party` batch sent beside its entries, as strip paths: expansion hands each entry on alone, so
// such a key reaches no entry and is reported at the batch itself.
function batchSideKeys(call: RpgToolCall): string[] {
  const args = partyBatchEntries(call) === null ? null : parseToolCallArgs(call.arguments);
  return isPlainObject(args) ? Object.keys(args).flatMap((key) => (key === PARTY_PLANE ? [] : [`${call.name}.${key}`])) : [];
}

/**
 * The STRIP predicate that mirrors {@link toolCallsToExtraction}'s successful parses — the dotted paths of keys
 * the model sent on a call that PARSED, and which the schema silently dropped (`update_party.mana`,
 * `update_scene.presentUpsert.0.vibe`). ONE home with the fold, the `malformedToolCallDetails` precedent: a call can
 * now be malformed (dropped whole), stripped (applied minus an invented key), or clean — and each is NAMED.
 *
 * A call whose args are non-JSON or fail their schema is NOT reported here — it is already a whole-call drop
 * that `malformedToolCallDetails` names, and reporting its keys too would double-count one loss.
 */
export function strippedToolCallKeys(calls: readonly RpgToolCall[]): readonly string[] {
  const stripped: string[] = calls.flatMap(batchSideKeys);
  for (const call of expandPartyBatches(calls)) {
    const schema = call.name === "update_scene" ? updateSceneArgsSchema : TOOL_ROUND_ARRAY_ARMS.get(call.name)?.schema;
    if (schema === undefined) {
      continue; // `no_changes` / an unknown name — nothing was meant to apply, so nothing was stripped
    }
    const args = parseToolCallArgs(call.arguments);
    if (args === null) {
      continue;
    }
    const parsed = schema.safeParse(args);
    if (parsed.success) {
      vanishedKeyPaths(args, parsed.data, `${call.name}.`, stripped);
    }
  }
  return stripped;
}
