// @orb/contracts/rpg/snapshot — the swipe-volatile plane's shapes. Quests fold
// INTO the snapshot (a `quests` array — clone-forward like inventory/cast) so mutable quest state is
// swipe-consistent by the same machinery inventory already uses (resolution ladder, staging read-through,
// locks, clone-forward); a quest table would need event-sourcing along the variant chain for per-swipe
// state. Each quest carries a minted stable `id` so a hand edit or tool flip on any swipe addresses the
// same quest; per-quest lock paths (`quests.<id>`) ride the `fieldLocks` grammar.
//
// The journal is NOT here — it is a variant-AWARE TABLE (unbounded archive; snapshot-copying it every
// turn is O(archive)-wrong). See `db/schema/rpg.ts` `rpg_journal` + the lineage projection.

import { brandedId } from "@orb/kit/ids";
import { z } from "zod";
import type { RpgActorRef } from "./actor.ts";
import { actorRefKey, rpgActorEntrySchema } from "./actor.ts";
import { rpgClockTimeSchema, rpgWeatherSchema } from "./ambient.ts";
import type { RPG_CHECKPOINT_TRIGGERS } from "./enums.ts";
import { rpgQuestStatusSchema } from "./enums.ts";
import { rpgTrackerValuesSchema } from "./tracker.ts";

// Strip mode: also reads imported files, model output and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
// The PLOT plane (the campaign-scale progression datum). SNAPSHOT-
// RESIDENT like quests: clone-forward on every variant, so the acts are swipe-consistent by the same
// machinery (a swipe rewinds the act with everything else). `act` is the 1-based CURRENT act into `acts`;
// `title` is the overall story title; each act carries its own title + a short summary. Model-writable via
// `update_scene.plot` (a compact patch — the applier maintains the acts array so a small model never
// manages a nested list); hand-locked via the `plot` fieldLocks prefix. The panel act rail renders `acts`
// with the current act embered; null = no plot authored yet (the rail renders nothing — no invented acts).

// One act of the plot spine — a title (the rail's label) + a short optional summary.
const rpgPlotActSchema = z
  .object({
    title: z.string().default(""),
    summary: z.string().default(""),
  })
  .strip();

/** The most acts a plot holds, read by the model's `plot.act` argument and by the stored plot alike. The applier pads
 *  an untitled act for every number up to `act`, and the rail draws one stop per act, so the number is a size. 100 is
 *  far beyond any story's arc and keeps that padding trivial. A stored plot above it fails the plot parse
 *  (`RpgStateCorruptError` at the snapshot read); the row itself is never rewritten. */
export const RPG_PLOT_ACTS_MAX = 100;

// Strip mode: also reads imported files, model output and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** The snapshot-resident plot object. `act` indexes 1-based into `acts` (the applier keeps
 *  `acts.length >= act`, padding untitled acts, so the rail is total). */
export const rpgPlotSchema = z
  .object({
    act: z.int().min(1).max(RPG_PLOT_ACTS_MAX).default(1),
    title: z.string().default(""),
    acts: z.array(rpgPlotActSchema).max(RPG_PLOT_ACTS_MAX).default([]),
  })
  .strip();
export type RpgPlot = z.infer<typeof rpgPlotSchema>;

// Strip mode: also reads imported files, model output and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** A quest objective — a stable-`id` line with a completion flag (`n/m` derives from these). The objective
 *  `id` is a plain in-blob string (`id` doesn't trip `orb/no-raw-id`; a per-objective brand buys nothing at
 *  this cardinality — the objective is addressed only within its quest). */
export const rpgQuestObjectiveSchema = z
  .object({
    id: z.string().min(1),
    text: z.string().min(1),
    completed: z.boolean().default(false),
  })
  .strip();
export type RpgQuestObjective = z.infer<typeof rpgQuestObjectiveSchema>;

// Strip mode: also reads imported files, model output and stored rows; the wire parses a strict form (`strictTwin` or a `.strict()` view).
/** The SNAPSHOT-RESIDENT quest object. `id` is a prefix-less branded nanoid (`RpgQuestId`) minted IN the blob
 *  (no table, no FK, no `ID_PREFIX` entry) so the id flows typed through the snapshot addressing (`fieldLocks`
 *  path `quests.<id>`, the tool flip target). Identity is stable across variants. */
export const rpgQuestSchema = z
  .object({
    id: brandedId("RpgQuestId"),
    name: z.string().min(1),
    status: rpgQuestStatusSchema,
    description: z.string().default(""),
    objectives: z.array(rpgQuestObjectiveSchema).default([]),
  })
  .strip();
export type RpgQuest = z.infer<typeof rpgQuestSchema>;

/** The manual-edit-wins lock record — a presence-key set (`Record<path, true>`). Only `editSnapshot`
 *  writes it (auto-locking touched fields); tools HONOR it (the merge drops locked paths); it carries
 *  forward on clone-forward. Per-quest paths are `quests.<id>`. */
export const rpgFieldLocksSchema = z.record(z.string(), z.literal(true));
export type RpgFieldLocks = z.infer<typeof rpgFieldLocksSchema>;

// Strip mode: also reads imported files and stored rows.
/** The full swipe-volatile snapshot STATE (the `rpg_snapshots` JSON columns, born whole — full grafts
 *  ZERO columns here). This is the shape the staging accumulator overlays and clone-forwards; `quests`
 *  rides INSIDE it. The db table splits these into columns; this schema is the composed read shape the
 *  resolution ladder returns. */
export const rpgSnapshotStateSchema = z
  .object({
    clock: rpgClockTimeSchema.nullable(),
    calendarDate: z.string().nullable(),
    location: z.string().default(""),
    weather: rpgWeatherSchema.nullable(),
    // THE PRESENCE PLANE — who stands in the scene RIGHT NOW, as `actorRefKey` strings (participant refs
    // included: a participant character on stage is `character:<id>`). Nothing else lives here: carrying the npc's whole identity row
    // here would make departure a DESTRUCTION of her name, mood,
    // relationship and standing guides while her tracked state survived invisibly on `actorState` — one person,
    // two planes, opposite lifecycles. Identity rides the actor row; presence is a flag
    // over it, so departure retains everything and return re-surfaces the whole NPC.
    presentCharacters: z.array(z.string().min(1)).default([]),
    recentEvents: z.array(z.string()).default([]),
    actorState: z.array(rpgActorEntrySchema).default([]),
    // The GAME-SUBJECT tracker values — one value per `subject:"game"`
    // tracker, keyed by tracker `key`. A label-keyed map would orphan the value on rename, and its defs would
    // live in a separate table. Actor-subject values live on
    // `actorState[].trackerValues` — one shape, two homes by subject, no third.
    trackerValues: rpgTrackerValuesSchema.default({}),
    quests: z.array(rpgQuestSchema).default([]),
    // The plot plane — nullable like clock/weather (null = no plot authored; the rail renders nothing).
    // Defaulted null so a state blob without a plot self-heals at the parse seam (the quests `.default` posture).
    plot: rpgPlotSchema.nullable().default(null),
    fieldLocks: rpgFieldLocksSchema.nullable(),
  })
  .strip();
export type RpgSnapshotState = z.infer<typeof rpgSnapshotStateSchema>;

/** The lock-path base for one actor's whole ROW — `actorState.<actorRefKey>`. A lock here (or any prefix of a
 *  path under it) pins the element against the model's merge; `dismissActor` clears everything at or below it.
 *  The plane segment is pinned to the state key by `satisfies`. */
export function rpgActorLockBase(ref: RpgActorRef): string {
  return `${"actorState" satisfies keyof RpgSnapshotState}.${actorRefKey(ref)}`;
}

/** The per-field lock-path BASE for one actor's VOLATILE half — `actorState.<actorRefKey>.volatile`. The
 *  fine paths append the op's field (`.status`, `.trackerValues.<key>`, `.wallet.<name>`, …). ONE home for a
 *  grammar with two readers: the server stamps these paths (the `patchActor` auto-lock) and the panel reads
 *  them back to render the pin + its Release. It is a REAL path segment, not a naming choice — the merge walks
 *  the stored JSON, so a lock that skipped `volatile` would bite nothing. */
export function rpgActorVolatileLockBase(ref: RpgActorRef): string {
  return `${rpgActorLockBase(ref)}.volatile`;
}

/** One `rpg_checkpoints` row as a portable campaign carries it, pointing at its snapshot by POSITION in the
 *  campaign's snapshot list. The position is the one place an index appears in the portable contract: a
 *  checkpoint's target is an rpg row the same payload mints, not a chat row the caller remaps. RESTRICT at the
 *  db makes a dangling target a hard error, so the serde prunes an unresolvable one rather than letting it
 *  abort the restore. */
export interface RpgPortableCheckpoint {
  readonly snapshotIndex: number;
  readonly label: string;
  readonly trigger: (typeof RPG_CHECKPOINT_TRIGGERS)[number];
  readonly createdAt: number;
}
