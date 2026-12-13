import { batchForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { SpendBatchWiring } from "../contract/wiring.ts";
import { applyCharacterStatsDelta, applyStatsDelta, bumpStatsCanonVersion } from "../persistence/apply-delta.ts";
import { recordLedgerSpend } from "./ledger-spend.ts";

/** Append through the operation's exact DB and mutable batch, never a captured root connection. */
export function createSpendBatchWiring(idSource: IdSource): SpendBatchWiring {
  return {
    applyStatsDelta: (batch, db, delta) => applyStatsDelta(batchForOwner(batch), databaseForOwner(db), delta, idSource),
    applyCharacterStatsDelta: (batch, db, delta) => applyCharacterStatsDelta(batchForOwner(batch), databaseForOwner(db), delta, idSource),
    bumpStatsCanonVersion: (batch, db, ownerId) => bumpStatsCanonVersion(batchForOwner(batch), databaseForOwner(db), ownerId),
    recordLedgerSpend: (batch, db, spend) => recordLedgerSpend(batchForOwner(batch), databaseForOwner(db), spend, idSource),
  };
}
