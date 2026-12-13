// domain/stats — COMPOSITION ROOT: wires the read verbs + the one write verb over the DI bundle (zero
// logic). The tRPC
// `stats.*` router's single delegation target, with `ownerId = principal.userId` (never input — §7.1). The
// rollups are maintained LIVE on the spend ledger's write path (injected into chat); the full rebuild from canon
// (`ctx.rebuildFromCanon`) is reached BOTH ways: the `reconcile` verb (caller-scoped, awaited) and the
// `reconcile-stats` workload (the all-owners bulk sweep). The canon wiring fills chat's and character's
// canon-accounting ports. `applyStatsDelta` is spend's, not a verb here.

import type { ReconcileStatsResult } from "@orb/contracts/stats";
import type { BootDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import { batchHandle, bootDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { StatsCanonWiring, StatsCanonWiringDeps } from "./contract/canon-wiring.ts";
import type { ReconcileOpts, StatsRollupWrites, WriterFor } from "./contract/rebuild-from-canon.ts";
import type { ReadAmbiguousCharacterNames, RebuildStatsFromCanon, StatsContext, StatsService } from "./contract/service.ts";
import { shiftCharacterCensus } from "./persistence/character-census.ts";
import { reconcileOwnersMissingTimeline as rebuildMissingTimelines, reconcileStats as rebuildStats } from "./persistence/rebuild-from-canon.ts";
import { settleRetainedChatRebase } from "./persistence/retained-chat-accounting.ts";
import { createPrepareCanonAdmission, createPrepareCanonRetirement } from "./persistence/retire-canon.ts";
import { createReconcileInFlight } from "./reconcile-in-flight.ts";
import { bindStatsWrites } from "./substrate/bound-writes.ts";
import { createByModel } from "./verbs/by-model.ts";
import { createCharacter } from "./verbs/character.ts";
import { createEconomics } from "./verbs/economics.ts";
import { createEmbeddingCalls } from "./verbs/embedding-calls.ts";
import { createFreshness } from "./verbs/freshness.ts";
import { createLatency } from "./verbs/latency.ts";
import { createLeaderboard } from "./verbs/leaderboard.ts";
import { createMomentum } from "./verbs/momentum.ts";
import { createOverview } from "./verbs/overview.ts";
import { createPersonaUsage } from "./verbs/persona-usage.ts";
import { createReconcile } from "./verbs/reconcile.ts";
import { createTimeseries } from "./verbs/timeseries.ts";
import { createWrapped } from "./verbs/wrapped.ts";

export function createStatsService(
  db: DatabaseHandle,
  rebuildFromCanon: RebuildStatsFromCanon,
  readAmbiguousCharacterNames: ReadAmbiguousCharacterNames,
): StatsService {
  const ctx: StatsContext = { db: databaseForOwner(db), rebuildFromCanon, readAmbiguousCharacterNames };
  // Built HERE, not in the DI bundle: the single-flight registry is process state only `reconcile` reads,
  // and one instance per service is what makes "this user already has a rebuild running" answerable.
  const reconcileInFlight = createReconcileInFlight();
  return {
    ...createOverview(ctx),
    ...createCharacter(ctx),
    ...createLeaderboard(ctx),
    ...createTimeseries(ctx),
    ...createByModel(ctx),
    ...createEmbeddingCalls(ctx),
    ...createFreshness(ctx),
    ...createPersonaUsage(ctx),
    ...createWrapped(ctx),
    ...createMomentum(ctx),
    ...createLatency(ctx),
    ...createEconomics(ctx),
    ...createReconcile(ctx, reconcileInFlight),
  };
}

// The spend statements bound to each batch the rebuild builds on its own connection.
function writerFor(writes: StatsRollupWrites, db: DatabaseHandle): WriterFor {
  return (batch) => bindStatsWrites(writes, batchHandle(batch), db);
}

/** The rebuild the `reconcile` verb runs caller-scoped and the workload runs for one owner or every owner. */
export function createRebuildStatsFromCanon(db: DatabaseHandle, run: Pick<ReconcileOpts, "now" | "idSource" | "writes">): RebuildStatsFromCanon {
  const owned = databaseForOwner(db);
  const { now, idSource, writes } = run;
  return ({ ownerId, signal }) =>
    rebuildStats(owned, { now, idSource, signal, writerFor: writerFor(writes, db), ...(ownerId === undefined ? {} : { ownerId }) });
}

/** Preserve the complete rebuild options and import settlement semantics behind the query owner. */
export function reconcileStats(db: DatabaseHandle, { writes, ...options }: ReconcileOpts): Promise<ReconcileStatsResult> {
  return rebuildStats(databaseForOwner(db), { ...options, writerFor: writerFor(writes, db) });
}

/** Boot's timeline repair keeps the rebuild's canon-stability retry behind the query owner. */
export async function reconcileOwnersMissingTimeline(db: BootDatabaseHandle, { writes, ...run }: Omit<ReconcileOpts, "ownerId">): Promise<number> {
  return await rebuildMissingTimelines(bootDatabaseForOwner(db), { ...run, writerFor: writerFor(writes, db) });
}

/** The canon-accounting ops over spend's statements, each joining the caller's batch. */
export function createStatsCanonWiring(deps: StatsCanonWiringDeps): StatsCanonWiring {
  const prepareCanonRetirement = createPrepareCanonRetirement(deps.writes);
  return {
    prepareCanonRetirement,
    prepareCharacterCanonRetirement: prepareCanonRetirement,
    prepareCanonAdmission: createPrepareCanonAdmission(deps.writes, deps.now),
    shiftCharacterCensus: (batch, db, shift) => shiftCharacterCensus(bindStatsWrites(deps.writes, batch, db), shift),
    settleRetainedChatRebase: (batch, db, scope) => settleRetainedChatRebase(bindStatsWrites(deps.writes, batch, db), scope),
  };
}
