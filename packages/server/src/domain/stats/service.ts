// domain/stats — COMPOSITION ROOT: wires the read verbs + the one write verb over the DI bundle (zero
// logic). The tRPC
// `stats.*` router's single delegation target, with `ownerId = principal.userId` (never input — §7.1). The
// rollups are maintained LIVE on the spend ledger's write path (injected into chat); the full rebuild from canon
// (`ctx.rebuildFromCanon`) is reached BOTH ways: the `reconcile` verb (caller-scoped, awaited) and the
// `reconcile-stats` workload (the all-owners bulk sweep). The canon wiring fills chat's and character's
// canon-accounting ports. `applyStatsDelta` is spend's, not a verb here.

import type { ReconcileStatsResult } from "@orb/contracts/stats";
import type { BootDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import { batchForOwner, bootDatabaseForOwner, databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { StatsCanonWiring, StatsCanonWiringDeps } from "./contract/canon-wiring.ts";
import type { ReconcileOpts } from "./contract/rebuild-from-canon.ts";
import type { ReadAmbiguousCharacterNames, RebuildStatsFromCanon, StatsContext, StatsService } from "./contract/service.ts";
import { shiftCharacterCensus } from "./persistence/character-census.ts";
import { reconcileOwnersMissingTimeline as rebuildMissingTimelines, reconcileStats as rebuildStats } from "./persistence/rebuild-from-canon.ts";
import { settleRetainedChatRebase } from "./persistence/retained-chat-accounting.ts";
import { createPrepareCanonAdmission, createPrepareCanonRetirement } from "./persistence/retire-canon.ts";
import { createReconcileInFlight } from "./reconcile-in-flight.ts";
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

/** The rebuild the `reconcile` verb runs caller-scoped and the workload runs for one owner or every owner. */
export function createRebuildStatsFromCanon(db: DatabaseHandle, now: Clock, idSource: IdSource): RebuildStatsFromCanon {
  const owned = databaseForOwner(db);
  return ({ ownerId, signal }) => rebuildStats(owned, { now, idSource, signal, ...(ownerId === undefined ? {} : { ownerId }) });
}

/** Preserve the complete rebuild options and import settlement semantics behind the query owner. */
export function reconcileStats(db: DatabaseHandle, options: ReconcileOpts): Promise<ReconcileStatsResult> {
  return rebuildStats(databaseForOwner(db), options);
}

/** Boot's timeline repair keeps the rebuild's canon-stability retry behind the query owner. */
export async function reconcileOwnersMissingTimeline(db: BootDatabaseHandle, now: Clock, idSource: IdSource, signal: AbortSignal): Promise<number> {
  return await rebuildMissingTimelines(bootDatabaseForOwner(db), now, idSource, signal);
}

/** Append through the operation's exact DB and mutable batch, never a captured root connection. */
export function createStatsCanonWiring(deps: StatsCanonWiringDeps): StatsCanonWiring {
  const mint = { idSource: deps.idSource, bumpStatsCanonVersion: deps.bumpStatsCanonVersion };
  const prepareCanonRetirement = createPrepareCanonRetirement(mint);
  return {
    prepareCanonRetirement,
    prepareCharacterCanonRetirement: prepareCanonRetirement,
    prepareCanonAdmission: createPrepareCanonAdmission(mint, deps.now),
    shiftCharacterCensus: (batch, db, shift) => shiftCharacterCensus(batchForOwner(batch), databaseForOwner(db), shift),
    settleRetainedChatRebase: (batch, db, scope) => settleRetainedChatRebase(batchForOwner(batch), databaseForOwner(db), scope),
  };
}
