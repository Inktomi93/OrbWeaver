// domain/buddy/hatch-fire — the hatch trace's WRITE half (4505): the one join from a rule fire back to the hatch whose
// own sheet write raised it. The asset id IS the join — a packed sheet, a drawn row or a canonical image — and the
// buddy's three hatch tables are the only place "this asset is a hatch's" is written. A fact no hatch owns writes
// nothing, so an ordinary library write costs one lookup and adds no record.
//
// The domain recovers its own query capability from the inert handle composition holds (D321); compose names the root
// database, the ring and the clock, never a query handle. The dispatch calls this AFTER the fire row is committed or
// written, and isolates a fault, so a trace write can never rewrite the rule's terminal.

import type { BuddyHatchFire } from "@orb/contracts/buddy";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { Clock } from "@orb/kit/time";
import { selectHatchOwnerOfAsset } from "./persistence/hatch.ts";
import type { BuddyTraceRings } from "./trace.ts";
import { recordBuddyTrace } from "./trace.ts";

/** Build the automation dispatch's hatch-trace writer. The hatch's owner is resolved at the write, because the buddy
 *  row naming the asset is inserted just after the store that emitted the fact, and only the buddy may read it. */
export function createRecordHatchFire(input: {
  readonly db: DatabaseHandle;
  readonly rings: Pick<BuddyTraceRings, "buddyTrace">;
  readonly now: Clock;
}): (fire: BuddyHatchFire) => Promise<void> {
  const db = databaseForOwner(input.db);
  return async (fire) => {
    const ownerUserId = await selectHatchOwnerOfAsset(db, fire.assetId);
    if (ownerUserId !== undefined) {
      recordBuddyTrace(input.rings.buddyTrace, input.now(), { kind: "hatch-fire", ownerUserId, ...fire });
    }
  };
}
