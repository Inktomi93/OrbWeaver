// domain/spend — composition root for the spend ledger's own surface: its backup halves. The batched write wiring every
// producing domain joins lives in `write/wiring.ts`.

import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { SpendLedgerPortabilityService } from "./contract/portability.ts";
import { createSpendLedgerPortability } from "./verbs/spend-ledger-portability.ts";

/** The spend ledger's backup descriptor halves. */
export function createSpendLedgerBackup(db: DatabaseHandle, idSource: IdSource): SpendLedgerPortabilityService {
  return createSpendLedgerPortability({ db: databaseForOwner(db), idSource });
}
