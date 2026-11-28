// domain/rpg/tools/apply — the PURE delta→plane appliers for the cheap-mode state tools (D58).
// Zero I/O: each takes the turn's CURRENT effective plane (read-through from the staging accumulator) + the
// tool's parsed DELTA args and returns the new ABSOLUTE plane the handler stages (the accumulator's `stage`
// merge honors locks + the [merge-clear] contract over that absolute value). Kept out of the handler so the
// arithmetic is unit-testable without a db + the accumulator (the `substrate/`-style pure-core discipline; but
// these read contract shapes, so they live in the tool subsystem, not zero-domain `substrate/`).
//
// ALIAS RESOLUTION: `targetRef` is a model-facing NAME (projection-clean tool args — no branded ids).
// `resolveActor` matches an existing `actorState` entry by a npc-key/actor-name projection; an unknown name
// MINTS a new `npc` actor (the model naming a fresh NPC — the wallet/inventory-on-every-actor ruling).
// TRACKERS address by `key` on both subjects (never a label — a rename must not orphan a value). The FOLD gates
// that mint behind the R5 ghost guard (`ghostTargetRefs`) — an NPC must be on stage (or put there by the same
// extraction) to be written; the per-tool handlers keep the open mint (a live tool call is the host's own turn).

import type {
  AddJournalEntryArgs,
  RpgActorEntry,
  RpgActorIdentity,
  RpgActorRef,
  RpgActorVolatile,
  RpgExtraction,
  RpgInventoryItem,
  RpgQuestObjective,
  RpgQuestStatus,
  RpgRefusedQuestCall,
  RpgSnapshotState,
  RpgTrackerDef,
  RpgTrackerValue,
  SetTrackerArgs,
  UpdateInventoryArgs,
  UpdatePartyArgs,
  UpdateSceneArgs,
  UpsertQuestArgs,
} from "@orb/contracts/rpg";
import {
  actorRefKey,
  journalTitleFor,
  journalTypeFor,
  RPG_TRACKER_VALUE_EMPTY,
  rpgNameMatchKey,
  rpgNpcSlug,
  TIME_OF_DAY_HOURS,
  trackerCeiling,
  trackerNumber,
} from "@orb/contracts/rpg";
import { stripHiddenSpans } from "@orb/kit/content";
import type { RpgQuestId } from "@orb/kit/ids";
import type { ActorRefIndex, ExtractionFoldRefs, ExtractionMints, ScenePatch, StagedJournalEntry, UpsertQuestOutcome } from "../contract/params.ts";
import type { RpgStateDelta } from "../contract/service.ts";
import { emptyActorEntry } from "../substrate/actor-ops.ts";

/** The universal self-aliases a model reaches for when it means the human player — resolved to the player
 *  (user-kind) participant actor so a "player"/"you"/"self" targetRef lands on the real ref, never a phantom
 *  `npc:player`. Belt-and-suspenders alongside the schema-level enum constraint (R2, the mis-target fix). */
const PLAYER_SELF_ALIASES = ["player", "you", "self", "me", "the player"] as const;

/** Build the name→ref index from resolved participant actors (name lowercased — the model's free-text ref). The
 *  player (user-kind) actor ALSO answers to the universal self-aliases (`player`/`you`/`self`/…), so a model
 *  that targets "player" when the participant name is "You" still resolves to the real ref (never a `npc:player`
 *  phantom the panel can't render). An explicit participant name always wins over an alias (aliases fill only
 *  gaps the participants didn't already claim). */
export function buildActorRefIndex(participants: readonly { readonly actorRef: RpgActorRef; readonly name: string }[]): ActorRefIndex {
  const index = new Map<string, RpgActorRef>(participants.map((r) => [r.name.toLowerCase(), r.actorRef]));
  const player = participants.find((r) => r.actorRef.kind === "user");
  if (player !== undefined) {
    for (const alias of PLAYER_SELF_ALIASES) {
      if (!index.has(alias)) {
        index.set(alias, player.actorRef);
      }
    }
  }
  return index;
}

/** The `RpgActorRef` a model-facing target NAME addresses: a participant's own ref when the name is on the
 *  participant list (F2 — the tracker view + reminder read that key), else a `npc` ref under the name's stable SLUG.
 *  The ONE resolution rule, shared by the party/inventory appliers AND the scene applier's presence writes, so
 *  an npc introduced by `presentUpsert` and wounded by `update_party` in the same round is ONE actor. */
function refForTarget(targetRef: string, participantIndex: ActorRefIndex): RpgActorRef {
  const name = addressName(targetRef);
  return participantIndex.get(name.toLowerCase()) ?? { kind: "npc", npcKey: rpgNpcSlug(name) };
}

// The span-free name addresses the same person the slug does: a participant written with a hidden span still
// resolves to her own ref, and the ghost guard recognises an npc introduced under one.
function addressName(targetRef: string): string {
  return stripHiddenSpans(targetRef).content.trim();
}

// The case-folded `addressName`: what the ghost guard compares.
function addressMatchKey(name: string): string {
  return addressName(name).toLowerCase();
}

/** Resolve the actor a `targetRef` NAME addresses (the model never sees ids). Match order:
 *  1. an EXISTING `actorState` entry whose ref key already matches (participant ref OR npc slug) — keep addressing it;
 *  2. else a PARTICIPANT by name → mint with its `character:<id>`/`user:<id>` ref (F2), so a party-member
 *     write is FIRST-CLASS and rendered;
 *  3. else a genuine non-participant scene NPC → mint a `npc:<slug>` (the additive, hand-editable actor).
 *  Returns the matched/minted actor + its index (-1 = minted, appended). */
function resolveActor(actors: readonly RpgActorEntry[], targetRef: string, participantIndex: ActorRefIndex): { actor: RpgActorEntry; index: number } {
  const ref = refForTarget(targetRef, participantIndex);
  const wantedKey = actorRefKey(ref);
  const index = actors.findIndex((a) => actorRefKey(a.actorRef) === wantedKey);
  if (index !== -1) {
    const found = actors[index];
    if (found !== undefined) {
      return { actor: found, index };
    }
  }
  // The zero row is one-homed in `substrate/actor-ops` (the hand door mints the SAME shape — a row's birth
  // shape must not depend on which writer got there first).
  return { actor: emptyActorEntry(ref), index: -1 };
}

/** Write a resolved actor back into the plane (replace at `index`, or append a minted one). */
function withActor(actors: readonly RpgActorEntry[], resolved: { actor: RpgActorEntry; index: number }): RpgActorEntry[] {
  if (resolved.index === -1) {
    return [...actors, resolved.actor];
  }
  return actors.map((a, i) => (i === resolved.index ? resolved.actor : a));
}

/** Apply named-amount deltas onto the `wallet` list: add the delta to a matching entry, or append a fresh one.
 *  A fresh WALLET amount is unconstrained (the contract allows a negative/no-max amount — a debt slot). */
function applyWalletDeltas(
  list: readonly RpgActorVolatile["wallet"][number][],
  deltas: readonly { name: string; delta: number }[],
): RpgActorVolatile["wallet"][number][] {
  const out = [...list];
  for (const d of deltas) {
    const i = out.findIndex((e) => e.name === d.name);
    const entry = out[i];
    if (entry === undefined) {
      out.push({ name: d.name, amount: d.delta });
    } else {
      out[i] = { ...entry, amount: entry.amount + d.delta };
    }
  }
  return out;
}

/** Where a `delta` starts on a meter with no numeric reading: the carrier's ceiling (a full stamina bar is
 *  spent from 10, not from 0). The def declares no other starting value, so an uncapped meter, a non-meter, or
 *  a key with no def starts from 0. */
function unsetMeterStart(defs: readonly RpgTrackerDef[], key: string, current: RpgTrackerValue | undefined): number {
  const def = defs.find((d) => d.key === key);
  return def?.shape === "meter" ? (trackerCeiling(def, current) ?? 0) : 0;
}

/** The tracked-value WRITE (the tracked-field unification): apply the two arms — `delta` (spend/restore a
 *  resource) and `set` (record a new reading) — over a `trackerValues` record, keyed by tracker `key`.
 *  TOTAL by construction: every write produces a whole `{value,max,items}` value, so the snapshot merge (which
 *  recurses into objects) can never strand a previous reading's `max` on a new one. A `delta` against a
 *  non-numeric/absent reading starts from {@link unsetMeterStart}. Nothing clamps the result at either end: a
 *  tracker's floor is the host's business, and the contract no longer forces `max >= 1`.
 *
 *  `max` (the per-carrier ceiling OVERRIDE) is HOST-AUTHORED: neither arm carries
 *  a max, and the spread PRESERVES an existing override — the model moves the reading, never the ceiling.
 *
 *  The def catalogue only prices that starting value: an unknown key is written as-is. An enforcing backend's
 *  grammar already confines keys to the per-actor enums (R6), and the panel projects only DEFINED
 *  trackers — so a stray key is inert data, never a phantom row, and dropping it here would silently discard
 *  a legitimate write during the beat where a host adds the def.
 *
 *  The keys are model-authored, so the walk runs over a `Map`: a plain-object index reads an inherited member
 *  (`constructor`) as the current reading. The arg schemas refuse `__proto__`, the one key a record cannot store. */
function applyTrackerWrites(
  base: Readonly<Record<string, RpgTrackerValue>>,
  defs: readonly RpgTrackerDef[],
  deltas: readonly { key: string; delta: number }[] | undefined,
  sets: readonly { key: string; value?: number | string | undefined; items?: readonly string[] | undefined }[] | undefined,
): Record<string, RpgTrackerValue> {
  const out = new Map(Object.entries(base));
  for (const d of deltas ?? []) {
    const current = out.get(d.key);
    out.set(d.key, { ...(current ?? RPG_TRACKER_VALUE_EMPTY), value: (trackerNumber(current) ?? unsetMeterStart(defs, d.key, current)) + d.delta });
  }
  for (const s of sets ?? []) {
    if (s.value === undefined && s.items === undefined) {
      continue; // a set arm naming neither datum is a no-op, never a blanked tracker
    }
    const current = out.get(s.key) ?? RPG_TRACKER_VALUE_EMPTY;
    out.set(s.key, {
      ...current,
      ...(s.value !== undefined ? { value: s.value } : {}),
      ...(s.items !== undefined ? { items: [...s.items] } : {}),
    });
  }
  return Object.fromEntries(out);
}

/** `update_party` → the new `actorState` plane (per-actor tracker/condition/status writes). `participantIndex` resolves
 *  the target NAME to a participant's ref (F2 — a party-member write lands FIRST-CLASS).
 *
 *  TOTAL since R3 — there is no refusal arm left. The one that existed (an `hpDelta` on a null-hp actor)
 *  disappeared with `hp`'s demotion to an ordinary meter: health now rides `trackerDeltas`, whose keys the
 *  per-actor enum already constrains to the trackers that actor CARRIES, so the illegal write is untypeable
 *  rather than refused after the fact. */
export function applyUpdateParty(
  state: RpgSnapshotState,
  args: UpdatePartyArgs,
  participantIndex: ActorRefIndex,
  trackerDefs: readonly RpgTrackerDef[],
): { actorState: RpgActorEntry[] } {
  const resolved = resolveActor(state.actorState, args.targetRef, participantIndex);
  const actor = resolved.actor.volatile;

  const nextTrackers =
    args.trackerDeltas === undefined && args.trackerSets === undefined
      ? actor.trackerValues
      : applyTrackerWrites(actor.trackerValues, trackerDefs, args.trackerDeltas, args.trackerSets);
  const conditions = args.removeCondition === undefined ? actor.conditions : actor.conditions.filter((c) => c.name !== args.removeCondition);
  const nextConditions =
    args.addCondition === undefined
      ? conditions
      : [
          ...conditions.filter((c) => c.name !== args.addCondition?.name),
          { name: args.addCondition.name, stat: null, modifier: args.addCondition.modifier ?? 0, turnsLeft: null },
        ];

  const volatile: RpgActorVolatile = {
    ...actor,
    trackerValues: nextTrackers,
    conditions: nextConditions,
    ...(args.status !== undefined ? { status: args.status } : {}),
  };
  return { actorState: withActor(state.actorState, { actor: { ...resolved.actor, volatile }, index: resolved.index }) };
}

/** `update_inventory` → the new `actorState` plane (item add/update/remove + wallet deltas). `add` mints item
 *  ids via the injected `mintItemId` (determinism); `update` patches the first name-matched existing item and
 *  preserves its id/type/icon. A missing update target is salvaged as an add: hosted models sometimes choose
 *  the tool's `update` arm for a newly introduced item despite the wire description, and silently dropping a
 *  fully described story item makes an `applied` call disagree with resolved state. `participantIndex` resolves the
 *  target NAME to a participant's ref (F2). */
function applyInventoryUpdates(
  inventory: RpgInventoryItem[],
  updates: NonNullable<UpdateInventoryArgs["update"]>,
  mintItemId: () => string,
): RpgInventoryItem[] {
  const next = [...inventory];
  for (const patch of updates) {
    const index = next.findIndex((item) => item.name === patch.name);
    const current = next[index];
    if (current === undefined) {
      next.push({
        id: mintItemId(),
        name: patch.name,
        description: patch.description ?? "",
        quantity: patch.quantity ?? 1,
        location: patch.location ?? "",
        type: "",
      });
      continue;
    }
    next[index] = {
      ...current,
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.quantity !== undefined ? { quantity: patch.quantity } : {}),
      ...(patch.location !== undefined ? { location: patch.location } : {}),
    };
  }
  return next;
}

/** One `remove` entry applied — the QUANTITY is denominated in ITEMS, spent across the name's stacks in order
 *.
 *
 *  WHAT WAS WRONG. `add` permits duplicate names, so a name can address several stacks, while `update` patches
 *  the FIRST name match. Remove used to walk the whole inventory and take the requested quantity off EVERY
 *  matching stack, so "the party used 2 potions" burned 2 from each of two stacks — the two verbs disagreed
 *  about what a name addresses, in the direction that silently destroys the player's things. The tool's own
 *  contract settles it: `update` "addresses an existing item by its model-visible name"
 *  (`contracts/rpg/tools.ts`), so the NAME is the address and the quantity is a count of items under it.
 *
 *  AN OMITTED QUANTITY still drops every stack of that name — "they lost the potions" is the whole-name
 *  sentence, and that arm was already correct. */
function applyInventoryRemoval(
  inventory: readonly RpgInventoryItem[],
  rem: { readonly name: string; readonly quantity?: number | undefined },
): RpgInventoryItem[] {
  if (rem.quantity === undefined) {
    return inventory.filter((it) => it.name !== rem.name);
  }
  let remaining = rem.quantity;
  const out: RpgInventoryItem[] = [];
  for (const it of inventory) {
    if (it.name !== rem.name || remaining <= 0) {
      out.push(it);
      continue;
    }
    const spent = Math.min(remaining, it.quantity);
    remaining -= spent;
    if (it.quantity > spent) {
      out.push({ ...it, quantity: it.quantity - spent });
    }
  }
  return out;
}

export function applyUpdateInventory(
  state: RpgSnapshotState,
  args: UpdateInventoryArgs,
  mintItemId: () => string,
  participantIndex: ActorRefIndex,
): { actorState: RpgActorEntry[] } {
  const resolved = resolveActor(state.actorState, args.targetRef, participantIndex);
  const actor = resolved.actor.volatile;

  let inventory: RpgInventoryItem[] = [...actor.inventory];
  for (const item of args.add ?? []) {
    inventory.push({
      id: mintItemId(),
      name: item.name,
      description: item.description ?? "",
      quantity: item.quantity ?? 1,
      location: item.location ?? "",
      type: "",
    });
  }
  inventory = applyInventoryUpdates(inventory, args.update ?? [], mintItemId);
  for (const rem of args.remove ?? []) {
    inventory = applyInventoryRemoval(inventory, rem);
  }
  const wallet = args.walletDeltas === undefined ? actor.wallet : applyWalletDeltas(actor.wallet, args.walletDeltas);

  const volatile: RpgActorVolatile = { ...actor, inventory, wallet };
  return { actorState: withActor(state.actorState, { actor: { ...resolved.actor, volatile }, index: resolved.index }) };
}

/** Pick the string field that WINS a npc merge: the tool's value if provided, else the existing value, else
 *  empty. Kills the nested-ternary spread in the npc merge below. */
function pick(next: string | undefined, existing: string | undefined): string {
  if (next !== undefined) {
    return next;
  }
  return existing ?? "";
}

/** Optional carry: the tool's value if provided, else keep the existing (omit when both absent). */
function carry<T>(next: T | undefined, existing: T | undefined): T | undefined {
  return next ?? existing;
}

/** The default relationship a fresh npc is born with (neutral, no label). */
const DEFAULT_RELATIONSHIP: RpgActorIdentity["relationship"] = { kind: "neutral", label: "" };

/** Merge a `presentUpsert.relationship` patch onto the existing stance (§2.1). Omit = keep (MA-4). A `custom`
 *  kind carries its `label`; a non-custom kind clears the label (the built-ins carry their own meaning). */
function mergeRelationship(
  up: NonNullable<UpdateSceneArgs["presentUpsert"]>[number]["relationship"],
  existing: RpgActorIdentity["relationship"] | undefined,
): RpgActorIdentity["relationship"] {
  if (up === undefined) {
    return existing ?? DEFAULT_RELATIONSHIP;
  }
  return { kind: up.kind, label: up.kind === "custom" ? (up.label ?? "") : "" };
}

/** Merge one `presentUpsert` entry onto an npc's existing IDENTITY half (or a fresh one) — a per-actor
 *  PATCH. Since R2 this writes the ACTOR ROW, so a departure (`presentRemove`) no longer destroys any of it:
 *  the guides, the mood and the whole relationship ARC survive offstage and re-surface on return. */
function mergeNpcIdentity(up: NonNullable<UpdateSceneArgs["presentUpsert"]>[number], existing: RpgActorIdentity | undefined): RpgActorIdentity {
  const appearance = carry(up.appearance, existing?.appearance);
  const outfit = carry(up.outfit, existing?.outfit);
  const thoughts = carry(up.thoughts, existing?.thoughts);
  return {
    // The model's spelling of the name is the DISPLAY name and wins on every upsert (that is how a story
    // renames an NPC); the SLUG it resolves to is what keys the row, so a re-spelling never mints a sibling.
    name: up.name,
    emoji: pick(up.emoji, existing?.emoji),
    mood: pick(up.mood, existing?.mood),
    relationship: mergeRelationship(up.relationship, existing?.relationship),
    ...(appearance !== undefined ? { appearance } : {}),
    ...(outfit !== undefined ? { outfit } : {}),
    ...(thoughts !== undefined ? { thoughts } : {}),
    ...(existing?.characterId !== undefined ? { characterId: existing.characterId } : {}),
  };
}

/** Apply the `presentRemove` + `presentUpsert` patches over BOTH halves (R2): presence (a flat `actorRefKey`
 *  list) and the per-actor identity rows.
 *
 *  `presentRemove` drops PRESENCE ONLY — nothing else. That single line is the review's MS-2 fix: departure
 *  used to delete the npc row outright, taking the NPC's mood, emoji, standing guides and relationship stance
 *  with it while her tracked state survived invisibly, so a returning enemy came back neutral with no journal
 *  beat. A `presentUpsert` naming a PARTICIPANT adds her presence and writes NO identity (her name is
 *  chat's, her standing prose the sheet's — one home per fact). */
function applyPresencePatch(
  state: RpgSnapshotState,
  args: UpdateSceneArgs,
  participantIndex: ActorRefIndex,
): { presentCharacters: string[]; actorState: RpgActorEntry[] } {
  const removed = new Set((args.presentRemove ?? []).map((name) => actorRefKey(refForTarget(name, participantIndex))));
  let present = state.presentCharacters.filter((key) => !removed.has(key));
  let actorState = state.actorState;
  for (const up of args.presentUpsert ?? []) {
    const resolved = resolveActor(actorState, up.name, participantIndex);
    const ref = resolved.actor.actorRef;
    const entry: RpgActorEntry = ref.kind === "npc" ? { ...resolved.actor, identity: mergeNpcIdentity(up, resolved.actor.identity) } : resolved.actor;
    actorState = withActor(actorState, { actor: entry, index: resolved.index });
    const key = actorRefKey(ref);
    if (!present.includes(key)) {
      present = [...present, key];
    }
  }
  return { presentCharacters: present, actorState: [...actorState] };
}

/** The P5 plot-patch applier: the model's FLAT patch (`act`/`title`/`actTitle`/`actSummary`) onto the
 *  ABSOLUTE plot plane. The applier maintains the `acts` array — pads untitled acts up to the current act
 *  (a small model declares "act: 3" without managing a nested list) and writes the current act's
 *  title/summary in place. A first-ever patch births the plane from the defaults (act 1, empty acts). */
function applyPlotPatch(current: RpgSnapshotState["plot"], patch: NonNullable<UpdateSceneArgs["plot"]>): NonNullable<RpgSnapshotState["plot"]> {
  const base = current ?? { act: 1, title: "", acts: [] };
  const act = patch.act ?? base.act;
  const acts = base.acts.map((a) => ({ ...a }));
  while (acts.length < act) {
    acts.push({ title: "", summary: "" });
  }
  const idx = act - 1;
  const curAct = acts[idx];
  if (curAct !== undefined) {
    acts[idx] = {
      title: patch.actTitle ?? curAct.title,
      summary: patch.actSummary ?? curAct.summary,
    };
  }
  return { act, title: patch.title ?? base.title, acts };
}

/** The clock the scene args resolve to (§2.7 — `timeOfDay`/`day` onto the engine `{day,hour,minute}`).
 *
 *  The base for a story that has stated no `when` yet is `day 1` with NO TIME: `hour: null` rather than the
 *  old `hour: 0`, which silently asserted MIDNIGHT for a model that named only a day. Naming a `day` and
 *  naming a `timeOfDay` are separate assertions and each now writes only its own half. */
function sceneClock(state: RpgSnapshotState, args: UpdateSceneArgs): RpgSnapshotState["clock"] {
  const base = state.clock ?? { day: 1, hour: null, minute: null };
  return {
    day: args.day ?? base.day,
    hour: args.timeOfDay === undefined ? base.hour : TIME_OF_DAY_HOURS[args.timeOfDay],
    minute: args.timeOfDay === undefined ? base.minute : 0,
  };
}

/** `update_scene` → the ambient/cast/beat patch (§2.7). `timeOfDay`/`day` map onto the engine `clock` via the
 *  ONE `TIME_OF_DAY_HOURS` home; `presentUpsert` is a per-npc PATCH (merge by `key` = normalized name);
 *  `recentEvent` appends one beat. `customFields` array-of-pairs collapses to the stored record. */
export function applyUpdateScene(state: RpgSnapshotState, args: UpdateSceneArgs, participantIndex: ActorRefIndex): ScenePatch {
  const patch: ScenePatch = {};
  if (args.location !== undefined) {
    patch.location = args.location;
  }
  if (args.calendarDate !== undefined) {
    patch.calendarDate = args.calendarDate;
  }
  if (args.weather !== undefined) {
    // TOTAL by construction: every field is written, with its empty value when the model wrote none. The plane
    // merge recurses into this object, so an omitted field would leave the PREVIOUS sky's value stranded on the
    // new weather ("torrential sleet" over `clear`).
    patch.weather = {
      type: args.weather.type,
      label: args.weather.label ?? "",
      temperatureC: args.weather.temperatureC ?? null,
      visibility: args.weather.visibility ?? "",
    };
  }
  if (args.timeOfDay !== undefined || args.day !== undefined) {
    patch.clock = sceneClock(state, args);
  }
  if (args.presentUpsert !== undefined || args.presentRemove !== undefined) {
    const presence = applyPresencePatch(state, args, participantIndex);
    patch.presentCharacters = presence.presentCharacters;
    patch.actorState = presence.actorState;
  }
  if (args.recentEvent !== undefined) {
    patch.recentEvents = [...state.recentEvents, args.recentEvent];
  }
  if (args.plot !== undefined) {
    patch.plot = applyPlotPatch(state.plot, args.plot);
  }
  return patch;
}

/** `set_tracker` → the GAME-subject `trackerValues` patch (keyed by tracker `key`). Runs through the SAME
 *  {@link applyTrackerWrites} the per-actor arm uses — one write mechanic for both subjects, so a delta on a
 *  game tracker behaves exactly like a delta on an actor's. */
export function applySetTracker(
  state: RpgSnapshotState,
  args: SetTrackerArgs,
  trackerDefs: readonly RpgTrackerDef[],
): { trackerValues: RpgSnapshotState["trackerValues"] } {
  const deltas = args.delta === undefined ? [] : [{ key: args.key, delta: args.delta }];
  const sets =
    args.value === undefined && args.items === undefined
      ? []
      : [{ key: args.key, ...(args.value !== undefined ? { value: args.value } : {}), ...(args.items !== undefined ? { items: args.items } : {}) }];
  return { trackerValues: applyTrackerWrites(state.trackerValues, trackerDefs, deltas, sets) };
}

/** The MATCH key for an objective line (EXT-4c): trimmed + case-folded. A model restating its own objective
 *  list re-types it, and "Find the road north" vs "find the road north " is the same objective — matching on
 *  the raw string would re-mint it (losing its completion) for a difference no reader can see. */
/** MERGE the authored objective list onto the quest's existing lines (EXT-4c — the defect: an `update` carrying
 *  `objectives` used to re-mint every line `completed:false`, so a model could not mark ONE objective done
 *  without wiping the others, and the host's hand-edits died with them). A line whose text matches an existing
 *  one KEEPS its id and its `completed` flag (taking the incoming wording — the list is the authoring arm); an
 *  unmatched line is a genuinely new objective and mints fresh. A line the list omits is dropped: the authored
 *  list IS the quest's objectives. */
function mergeObjectives(existing: readonly RpgQuestObjective[], texts: readonly string[], mintObjectiveId: () => string): RpgQuestObjective[] {
  const byText = new Map(existing.map((o) => [rpgNameMatchKey(o.text), o]));
  return texts.map((text) => {
    const prior = byText.get(rpgNameMatchKey(text));
    return prior === undefined ? { id: mintObjectiveId(), text, completed: false } : { ...prior, text };
  });
}

/** Mark objectives done BY TEXT (EXT-4c `completeObjectives`) — the gesture that lets a model report progress
 *  without restating the list at all. A name matching no live objective is DROPPED (errors-as-data: completing
 *  an objective that doesn't exist is a ghost, never a mint — the `ghostTargetRefs` posture). */
function withCompletedObjectives(list: readonly RpgQuestObjective[], names: readonly string[]): RpgQuestObjective[] {
  const wanted = new Set(names.map(rpgNameMatchKey));
  return list.map((o) => (wanted.has(rpgNameMatchKey(o.text)) ? { ...o, completed: true } : { ...o }));
}

/** `upsert_quest` → the new `quests` plane (§2.5). Every action addresses the quest by NAME (the model never
 *  sees ids), matched by {@link rpgNameMatchKey}. Only `create` mints a quest via the injected `mintQuestId`;
 *  `update`/`complete`/`fail` on a name no quest matches is REFUSED as data, so a misspelled completion never
 *  invents a finished quest beside the real open one. `objectives` MERGES by text (ids + completion preserved,
 *  {@link mergeObjectives}) and `completeObjectives` marks lines done by text — the two gestures the model
 *  needs to advance a quest without destroying its own progress. */
export function applyUpsertQuest(
  state: RpgSnapshotState,
  args: UpsertQuestArgs,
  mintQuestId: () => RpgQuestId,
  mintObjectiveId: () => string,
): UpsertQuestOutcome {
  const wanted = rpgNameMatchKey(args.name);
  const i = state.quests.findIndex((q) => rpgNameMatchKey(q.name) === wanted);
  if (i === -1 && args.action !== "create") {
    return { ok: false, refused: { name: args.name, action: args.action } };
  }
  const existing = i === -1 ? [] : (state.quests[i]?.objectives ?? []);
  const merged = args.objectives === undefined ? undefined : mergeObjectives(existing, args.objectives, mintObjectiveId);
  const statusFor = (): RpgQuestStatus => {
    if (args.action === "complete") {
      return "completed";
    }
    if (args.action === "fail") {
      return "failed";
    }
    return "active";
  };
  /** The objective list after BOTH arms: the merge (or the untouched current list), then the completions. */
  const resolveObjectives = (current: readonly RpgQuestObjective[]): RpgQuestObjective[] => {
    const base = merged ?? current;
    return args.completeObjectives === undefined ? [...base] : withCompletedObjectives(base, args.completeObjectives);
  };

  if (i === -1) {
    const created = {
      id: mintQuestId(),
      name: args.name,
      status: statusFor(),
      description: args.description ?? "",
      objectives: resolveObjectives([]),
    };
    return { ok: true, quests: [...state.quests, created] };
  }
  const quests = state.quests.map((q, idx) => {
    if (idx !== i) {
      return q;
    }
    const touchesObjectives = merged !== undefined || args.completeObjectives !== undefined;
    return {
      ...q,
      status: args.action === "update" ? q.status : statusFor(),
      ...(args.description !== undefined ? { description: args.description } : {}),
      ...(touchesObjectives ? { objectives: resolveObjectives(q.objectives) } : {}),
    };
  });
  return { ok: true, quests };
}

/** `add_journal_entry` → a staged journal entry (flushed at commit stamped with the committed variant, §2.5).
 *  `title` is DERIVED from the content head when the model omitted it (`journalTitleFor` — the small-model-robust
 *  arm: an 8B dropping the nested-required `title` would otherwise fail the whole extraction `safeParse`);
 *  `type` is HEALED to `note` the same way (EXT-4b — the identical nested-array blind spot, `journalTypeFor`).
 *  The heal is VISIBLE: `healedJournalTypes` names the entries this healed and the caller logs them. */
export function toStagedJournalEntry(args: AddJournalEntryArgs): StagedJournalEntry {
  const type = journalTypeFor(args);
  // R4c — the free `label` is meaningful ONLY on a `custom` type; a non-custom type clears it (the
  // relationship-kind precedent: the built-ins carry their own meaning, so a stray label would be noise).
  return { type, label: type === "custom" ? (args.label ?? "") : "", title: journalTitleFor(args), content: args.content };
}

/** The actors a write can legally land on GIVEN THE STATE ALONE (lowercased): the participant index (members + the
 *  player self-aliases) ∪ the tracked npcs ∪ the scene npcs. The ONE home for "who exists right now" —
 *  {@link ghostTargetRefs} adds the in-flight `presentUpsert` arm on top, and the R1 fold reports this SIZE as
 *  the diagnostic denominator on a write-nothing extraction (it is exactly the target menu the model had),
 *  which is what lets the fold log that fact without re-resolving the whole per-call ref bundle. */
export function reachableActorRefs(base: RpgSnapshotState, participantIndex: ActorRefIndex): Set<string> {
  const known = new Set<string>(participantIndex.keys()); // already lowercased by `buildActorRefIndex`
  for (const actor of base.actorState) {
    if (actor.actorRef.kind === "npc") {
      // BOTH spellings answer: the stable slug (what the ref key is) AND the current DISPLAY name (what the
      // enum offers and the model actually writes back). Since R2 they are deliberately different strings.
      known.add(actor.actorRef.npcKey.toLowerCase());
      const name = actor.identity?.name;
      if (name !== undefined) {
        known.add(addressMatchKey(name));
      }
    }
  }
  return known;
}

/** The round's scene calls in call order: the first, then every follow-up the tool vehicles keep. */
function sceneCallsOf(extraction: RpgExtraction): readonly UpdateSceneArgs[] {
  return extraction.scene === undefined ? [] : [extraction.scene, ...(extraction.sceneFollowUps ?? [])];
}

/** The GHOST-ACTOR guard (R5). The per-call `targetRef` enum is a MENU the model can misread: a measured spike
 *  saw a hosted model target "Aldric Vane" — an actor from a STALE enum who was in no live scene — and the
 *  mint arm of {@link resolveActor} happily made him real, so a hallucinated name became a tracked actor the
 *  panel then rendered forever. This returns the party/inventory `targetRef`s that name NOBODY reachable this
 *  turn; {@link extractionToStateDelta} DROPS those args (errors-as-data — a ghost never fails the turn) and
 *  the caller logs them.
 *
 *  Legally reachable = the participant index (members + the player self-aliases) ∪ the tracked npcs ∪ the
 *  scene npcs ∪ the npcs this SAME extraction puts on stage (`scene.presentUpsert`) — that last arm keeps the
 *  legitimate introduce-and-wound beat working (the model presents a new NPC and damages her in one round),
 *  so the guard only kills names with no referent anywhere. */
export function ghostTargetRefs(base: RpgSnapshotState, extraction: RpgExtraction, participantIndex: ActorRefIndex): string[] {
  const known = reachableActorRefs(base, participantIndex);
  for (const up of sceneCallsOf(extraction).flatMap((scene) => scene.presentUpsert ?? [])) {
    known.add(addressMatchKey(up.name));
  }
  const named = [...extraction.party, ...extraction.inventory].map((e) => e.targetRef);
  return [...new Set(named.filter((n) => !known.has(addressMatchKey(n))))];
}

/** The ACTOR-plane arms of the fold (`party` + `inventory`) applied over the running state — hoisted out of
 *  {@link extractionToStateDelta} so the R5 ghost drop stays under the cognitive-complexity ceiling. Each entry
 *  reads the previous entry's write (the staging-accumulator read-through); a GHOST-targeted arg is dropped
 *  whole (errors-as-data — never a throw, never a hallucinated mint). */
function applyActorArgs(base: RpgSnapshotState, extraction: RpgExtraction, mints: ExtractionMints, fold: ExtractionFoldRefs): RpgSnapshotState {
  const { participantIndex, trackerDefs } = fold;
  const ghosts = new Set(ghostTargetRefs(base, extraction, participantIndex).map(addressMatchKey));
  let state = base;
  for (const args of extraction.party) {
    if (ghosts.has(addressMatchKey(args.targetRef))) {
      continue;
    }
    state = { ...state, ...applyUpdateParty(state, args, participantIndex, trackerDefs) };
  }
  for (const args of extraction.inventory) {
    if (ghosts.has(addressMatchKey(args.targetRef))) {
      continue;
    }
    state = { ...state, ...applyUpdateInventory(state, args, mints.item, participantIndex) };
  }
  return state;
}

/** Fold an `RpgExtraction` (arrays of the SAME cheap-mode tool args) into ONE `RpgStateDelta` —
 *  the shared-plane proof made runtime: an extraction is exactly "a batch of the tool calls the model
 *  would otherwise have made" (§4.6). Each entry applies over the RUNNING state (read-through, exactly like the
 *  staging accumulator during a cheap turn: entry N sees entry N-1's write), so the delta's `statePatch` is the
 *  final ABSOLUTE plane values (the accumulator overlays them under the [merge-clear] contract + locks).
 *  A GHOST-targeted party/inventory arg is DROPPED ({@link ghostTargetRefs}, R5 — errors-as-data: a
 *  hallucinated name never fails the turn and never mints an actor), and so is a non-create quest action on a
 *  name no quest matches, which the delta names in `refusedQuestCalls` for the turn's record. */
export function extractionToStateDelta(base: RpgSnapshotState, extraction: RpgExtraction, mints: ExtractionMints, fold: ExtractionFoldRefs): RpgStateDelta {
  const { participantIndex, trackerDefs } = fold;
  let state = base;
  const overlay = (patch: Partial<RpgSnapshotState>): void => {
    state = { ...state, ...patch };
  };

  state = applyActorArgs(state, extraction, mints, fold);
  // Every scene call of the round, in call order, each over the state the previous one left: exactly what the
  // calls would do applied one by one (presence ops keep their order, each `recentEvent` is its own beat).
  for (const args of sceneCallsOf(extraction)) {
    // `ScenePatch.recentEvents` is `readonly string[]`; the state plane is mutable — split it off and copy it so
    // the overlay type matches (the `update_scene` tool handler spreads the same way through the accumulator).
    const { recentEvents, ...scene } = applyUpdateScene(state, args, participantIndex);
    overlay({ ...scene, ...(recentEvents !== undefined ? { recentEvents: [...recentEvents] } : {}) });
  }
  for (const args of extraction.trackers) {
    overlay(applySetTracker(state, args, trackerDefs));
  }
  const refusedQuestCalls: RpgRefusedQuestCall[] = [];
  for (const args of extraction.quests) {
    const applied = applyUpsertQuest(state, args, mints.quest, mints.objective);
    if (applied.ok) {
      overlay({ quests: applied.quests });
    } else {
      refusedQuestCalls.push(applied.refused);
    }
  }

  // The statePatch is the accumulated ABSOLUTE planes — but ONLY the planes any write touched, so an empty
  // extraction stays an empty patch (the byte-identical non-writing turn, `chat-ops/flush.ts`). A plane is
  // included iff its running value diverged from the base (reference-changed by an `overlay`).
  const statePatch: Record<string, unknown> = {};
  for (const key of [
    "actorState",
    "presentCharacters",
    "recentEvents",
    "clock",
    "location",
    "calendarDate",
    "weather",
    "trackerValues",
    "quests",
    "plot",
  ] as const) {
    if (state[key] !== base[key]) {
      statePatch[key] = state[key];
    }
  }
  // Drop a genuinely-empty beat (no content AND no title — nothing to log); a content-full but title-less
  // entry is KEPT (title derived from the content head — the small-model-robust arm).
  const journal = extraction.journal.filter((e) => e.content.trim().length > 0 || (e.title?.trim().length ?? 0) > 0).map(toStagedJournalEntry);
  // §2.4 — DERIVE a journal beat for each relationship-KIND change (a durable, swipe-consistent record of "when
  // did she turn"). Derived at the fold (both old + new state are in hand), NOT model-authored (a second write
  // is a second failure point). Appended AFTER the model's own beats. Only fires when the actor plane changed.
  const relationshipBeats = state.actorState === base.actorState ? [] : deriveRelationshipBeats(base.actorState, state.actorState);
  return { statePatch, journal: [...journal, ...relationshipBeats], ...(refusedQuestCalls.length > 0 ? { refusedQuestCalls } : {}) };
}

/** Derive the relationship-change journal beats (§2.4) — one `event` entry per npc whose relationship
 *  KIND flipped from its base snapshot value (`Mari: friend → enemy`). Matched by the actor's REF KEY; a
 *  first-seen actor or a label-only change (same kind) is NOT a beat (the kind is the arc-turning datum). A
 *  custom→custom kind with a changed label IS a turn (both read as "custom" by kind, so we also fire when the
 *  label moved).
 *
 *  Since R2 it walks the ACTOR plane, which is what makes a returning NPC's turn legible at all: the stance
 *  used to die with her presence row, so she came back "first-seen" and neutral and the arc reset in silence. */
function deriveRelationshipBeats(prev: readonly RpgActorEntry[], cur: readonly RpgActorEntry[]): StagedJournalEntry[] {
  const before = new Map(prev.map((a) => [actorRefKey(a.actorRef), a.identity?.relationship]));
  const beats: StagedJournalEntry[] = [];
  for (const actor of cur) {
    const identity = actor.identity;
    const was = before.get(actorRefKey(actor.actorRef));
    if (identity === undefined || was === undefined || !relationshipTurned(was, identity.relationship)) {
      continue; // a participant actor has no stance; a newly-tracked one has no prior stance to have "turned" from
    }
    const from = relationshipBeatLabel(was);
    const to = relationshipBeatLabel(identity.relationship);
    const name = identity.name;
    beats.push({ type: "event", label: "", title: `${name}: ${from} → ${to}`, content: `${name}'s relationship shifted from ${from} to ${to}.` });
  }
  return beats;
}

/** Did the stance TURN? The `kind` is the arc datum, so a label-only change on the built-ins is not a beat —
 *  but a custom→custom relabel IS one (both read as "custom" by kind, and the label carries the meaning). */
function relationshipTurned(was: RpgActorIdentity["relationship"], now: RpgActorIdentity["relationship"]): boolean {
  if (was.kind !== now.kind) {
    return true;
  }
  return was.kind === "custom" && was.label !== now.label;
}

/** How a stance NAMES itself in a beat line: a labelled custom stance by its label, anything else by its kind. */
function relationshipBeatLabel(rel: RpgActorIdentity["relationship"]): string {
  return rel.kind === "custom" && rel.label !== "" ? rel.label : rel.kind;
}
