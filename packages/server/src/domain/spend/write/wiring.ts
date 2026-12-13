import type { Db } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import { batchForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { SpendBatchWiring, SpendRollupWiring } from "../contract/wiring.ts";
import { applyCharacterStatsDelta, applyStatsDelta, bumpStatsCanonVersion } from "../persistence/apply-delta.ts";
import {
  admitCanonSpend,
  createRetireCanonSpend,
  createShiftStatsRollups,
  guardStatsCanon,
  replaceOwnerRollups,
  replaceOwnerTimeline,
  settleRollupExtrema,
  shiftCharacterCount,
} from "../persistence/rollup-statements.ts";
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

// An owner-side op over the native batch and connection, lifted to the wiring handles.
const owned =
  <Args>(op: (batch: BatchStmt[], db: Db, args: Args) => void) =>
  (batch: BatchHandle, db: DatabaseHandle, args: Args): void =>
    op(batchForOwner(batch), databaseForOwner(db), args);

/** Append through the operation's exact DB and mutable batch, never a captured root connection. */
export function createSpendRollupWiring(idSource: IdSource): SpendRollupWiring {
  return {
    bumpStatsCanonVersion: owned(bumpStatsCanonVersion),
    guardStatsCanon: owned(guardStatsCanon),
    replaceOwnerRollups: owned(replaceOwnerRollups),
    replaceOwnerTimeline: owned(replaceOwnerTimeline),
    shiftStatsRollups: owned(createShiftStatsRollups(idSource)),
    retireCanonSpend: owned(createRetireCanonSpend(idSource)),
    admitCanonSpend: owned(admitCanonSpend),
    shiftCharacterCount: owned(shiftCharacterCount),
    settleRollupExtrema: owned(settleRollupExtrema),
  };
}
