// domain/rpg/contract/results — internal actor-op, lock-merge and dice-engine results.
// Transport-visible verb results are owned by @orb/contracts/rpg.

import type { RpgActorEntry, RpgSnapshotState } from "@orb/contracts/rpg";

/** What the PURE actor-op applier returns (`substrate/actor-ops.ts`): the next row, the FINE lock paths its
 *  ops earned and the pin PREFIXES its removals give back, or an errors-as-data refusal (an op naming an
 *  item/condition the actor does not carry). Homed here because a domain type has no home in the substrate
 *  that produces it (substrate-not-a-type-home).
 *
 *  `lockReleases` are PREFIXES, not paths: a removed element's own path plus everything under it. The applier
 *  is pure and never sees the stored locks, so the VERB expands each prefix against the head's own
 *  `fieldLocks` — the identical expansion `verbs/dismiss-actor.ts` performs for a whole actor. Without it a
 *  dropped item leaves pins the panel can no longer render and the host can never release. */
export type ApplyActorOpsResult =
  | { readonly ok: true; readonly actor: RpgActorEntry; readonly lockPaths: readonly string[]; readonly lockReleases: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** What one lock-honoring merge produced: the merged state, parsed by the snapshot state's own schema, or the
 *  refusal that parse gave. A patch that breaks the state's shape is refused as data, so each caller drops it
 *  before it is logged or written. Homed here because a domain type has no home in the substrate that produces
 *  it (substrate-not-a-type-home): `substrate/merge.ts` is the one producer. */
export type LockedPatchResult = { readonly ok: true; readonly state: RpgSnapshotState } | { readonly ok: false; readonly reason: string };

/** {@link LockedPatchResult} with what the locks cost (rule 3): the dotted paths whose writes the locks dropped,
 *  deduplicated in the order the walk met them, and empty when no lock bit. The staging accumulator and the flush
 *  fold read it. */
export type LockedPatchOutcome =
  | { readonly ok: true; readonly state: RpgSnapshotState; readonly suppressed: readonly string[] }
  | { readonly ok: false; readonly reason: string };
