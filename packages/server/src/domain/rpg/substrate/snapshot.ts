import type { RpgActorRef, RpgSnapshotState } from "@orb/contracts/rpg";
import { rpgActorLockBase, rpgSnapshotStateSchema } from "@orb/contracts/rpg";

// THE HAND-PATCH VOCABULARY — the top-level keys an `editSnapshot` patch may address, DERIVED from the state
//  schema's own shape (never a hand-spelled second list: a new plane is patchable the day it is declared
//  above). The verb rejects any other key as errors-as-data instead of merging it into a plain object that the
//  column projection then drops on the floor — the silent-no-op class this exists to kill (a `{ambient: null}`
//  patch, addressing the TRACKER VIEW's `ambient` grouping, which is a projection of
//  `location`/`calendarDate`/`clock`/`weather` and has no state home of its own, wrote nothing, said nothing,
//  and stamped a junk `ambient` lock).
//
//  `fieldLocks` is deliberately EXCLUDED: a lock is snapshot METADATA written through the verb's
//  `lockPaths`/`releaseLocks` DELTA, never a [merge-clear] state leaf (`inputs.ts`, the `editSnapshot` input
//  header). The `satisfies` pins the exclusion to a real key — a rename fails `tsc` here.
const RPG_SNAPSHOT_STATE_PLANES: ReadonlySet<string> = new Set(
  Object.keys(rpgSnapshotStateSchema.shape).filter((key) => key !== ("fieldLocks" satisfies keyof RpgSnapshotState)),
);

/** THE OP-SHAPED PLANES — state planes that are NOT in the `editSnapshot` image vocabulary: `actorState` is authored per-FIELD through `rpg.patchActor` and removed through
 *  `rpg.dismissActor`. An image over this plane is unauthorable by construction — the client sees it only in
 *  projections (participant half + `castVolatile`, never the offstage rows), so every image it could build was
 *  partial, and the additive merge policy was the only thing standing between a hand click and data loss.
 *  `editSnapshot` refuses these keys as DATA, naming the verb that owns them. */
export const RPG_OP_SHAPED_PLANES: ReadonlySet<string> = new Set<string>(["actorState" satisfies keyof RpgSnapshotState]);

/** The planes an `editSnapshot` patch may still address — the state planes MINUS the op-shaped ones. Derived,
 *  so a plane that grows a verb door leaves this set by editing ONE line above. */
export const RPG_HAND_PATCH_PLANES: ReadonlySet<string> = new Set([...RPG_SNAPSHOT_STATE_PLANES].filter((key) => !RPG_OP_SHAPED_PLANES.has(key)));

/** The lock-path base for an npc's IDENTITY half — `actorState.<actorRefKey>.identity`. The Scene tab's
 *  hand edits (mood · relationship · the standing guides) stamp fine paths under it, exactly as the volatile
 *  edits do under their own base: on the presence plane those fields could only be pinned plane-wide, so
 *  pinning one NPC's mood froze every npc. */
export function rpgActorIdentityLockBase(ref: RpgActorRef): string {
  return `${rpgActorLockBase(ref)}.identity`;
}
