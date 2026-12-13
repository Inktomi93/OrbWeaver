// domain/spend — composition root for the spend ledger's own surfaces: the rebuild from canon and the ledger's
// backup halves. The batched write wiring every producing domain joins lives in `write/wiring.ts`.

import type { RebuildStatsFromCanon } from "@orb/contracts/stats";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { SpendLedgerPortabilityService } from "./contract/portability.ts";
import { reconcileStats } from "./persistence/rebuild-from-canon.ts";
import { createSpendLedgerPortability } from "./verbs/spend-ledger-portability.ts";

/** The rebuild the stats aggregator runs, caller-scoped from its `reconcile` verb or bulk from its workload. */
export function createRebuildStatsFromCanon(db: DatabaseHandle, now: Clock, idSource: IdSource): RebuildStatsFromCanon<AbortSignal> {
  const owned = databaseForOwner(db);
  return ({ ownerId, signal }) => reconcileStats(owned, { now, idSource, signal, ...(ownerId === undefined ? {} : { ownerId }) });
}

/** The spend ledger's backup descriptor halves. */
export function createSpendLedgerBackup(db: DatabaseHandle, idSource: IdSource): SpendLedgerPortabilityService {
  return createSpendLedgerPortability({ db: databaseForOwner(db), idSource });
}
