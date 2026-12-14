import type { ImportedTokenUsageCandidate, TokenProvenance } from "@orb/contracts/chat";
import type { LedgerSpend, StatsDelta } from "@orb/contracts/stats";
import type { UserId } from "@orb/kit/ids";

export interface ImportedTokenUsageResolution {
  readonly tokensIn: number | null;
  readonly tokensOut: number | null;
  readonly tokenProvenance: Exclude<TokenProvenance, "unrecorded">;
}

/** Returns false when the row stopped matching the candidate before the CAS landed. */
export type CompareAndSetImportedTokenUsage = (args: {
  readonly candidate: ImportedTokenUsageCandidate;
  readonly resolution: ImportedTokenUsageResolution;
}) => Promise<boolean>;

/** The injected op that records ledger spend: the `spend_ledger` row and its stats delta, pushed into the caller's
 *  batch so the two commit together or neither does. Generic over `Batch`/`Db` like {@link ApplyStatsDelta}. */
export type RecordLedgerSpend<Batch, Db> = (batch: Batch, db: Db, spend: LedgerSpend) => void;

/** The signature of the injected upsert op — chat receives this typed and calls it to enqueue the
 *  rollup-increment statements into the same canon-write batch, so chat never imports the stats
 *  schema-write at runtime. `@orb/contracts` may not import `@orb/db`/drizzle, so `Batch`/`Db` are
 *  generic, bound to concrete db types at the impl + injection sites. */
export type ApplyStatsDelta<Batch, Db> = (batch: Batch, db: Db, delta: StatsDelta) => void;

/** Append only the per-owner rebuild fence to an existing canon batch. Used when canon changes but no
 *  exact incremental rollup delta exists; the next reconcile must still detect the mutation. */
export type BumpStatsCanonVersion<Batch, Db> = (batch: Batch, db: Db, ownerId: UserId) => void;
