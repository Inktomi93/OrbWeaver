// domain/buddy/hatch-fire — the hatch trace's WRITE half (4505): the one join from a rule fire back to the hatch whose
// own sheet write raised it. The asset id IS the join — a packed sheet, a drawn row or a canonical image — and the
// buddy's three hatch tables are the only place "this asset is a hatch's" is written. A fact no hatch owns writes
// no record, so an ordinary library write costs two lookups and adds one refusal line (4539).
//
// The domain recovers its own query capability from the inert handle composition holds (D321); compose names the root
// database, the ring, the clock and the log, never a query handle. The dispatch calls this AFTER the fire row is
// committed or written, and isolates a fault, so a trace write can never rewrite the rule's terminal.

import type { BuddyHatchFire } from "@orb/contracts/buddy";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { Clock } from "@orb/kit/time";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import { selectHatchOwnerOfAsset } from "./persistence/hatch.ts";
import type { BuddyTraceRings } from "./trace.ts";
import { recordBuddyTrace } from "./trace.ts";

/** The next macrotask: the hatch's joining row is written by the same verb that stored the asset, one turn after the
 *  `asset.created` emit returned, so a lookup that loses the dispatch race finds it here. */
const nextTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Build the automation dispatch's hatch-trace writer. The hatch's owner is resolved at the write, because the buddy
 *  row naming the asset is inserted just after the store that emitted the fact, and only the buddy may read it. A
 *  miss is retried ONCE on the next turn (the verb may not have written the row yet); a second miss is named and
 *  logged rather than dropped silently — a real race leaves a visible line, and so does an ordinary library write. */
export function createRecordHatchFire(input: {
  readonly db: DatabaseHandle;
  readonly rings: Pick<BuddyTraceRings, "buddyTrace">;
  readonly now: Clock;
  readonly logger: Logger;
}): (fire: BuddyHatchFire) => Promise<void> {
  const db = databaseForOwner(input.db);
  const log = getLog(input.logger);
  return async (fire) => {
    let ownerUserId = await selectHatchOwnerOfAsset(db, fire.assetId);
    if (ownerUserId === undefined) {
      await nextTurn();
      ownerUserId = await selectHatchOwnerOfAsset(db, fire.assetId);
    }
    if (ownerUserId !== undefined) {
      recordBuddyTrace(input.rings.buddyTrace, input.now(), { kind: "hatch-fire", ownerUserId, ...fire });
      return;
    }
    log.warn({ assetId: fire.assetId, ruleId: fire.ruleId }, "buddy: a hatch fire names no hatch owner after a second lookup; the trace row is refused");
  };
}
