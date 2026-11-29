// domain/stats — COMPOSITION ROOT: wires the read verbs + the one write verb over the DI bundle (zero
// logic). The tRPC
// `stats.*` router's single delegation target, with `ownerId = principal.userId` (never input — §7.1). The
// rollups are maintained LIVE on the write path (persistence/apply-delta.ts, injected into chat); the full
// rebuild (persistence/rebuild-from-canon.ts) is reached BOTH ways: the `reconcile` verb (caller-scoped, awaited)
// and the `reconcile-stats` workload (the all-owners bulk sweep). `applyStatsDelta` is not a verb here.

import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { IdSource } from "@orb/kit/ids";
import type { SpendLedgerPortabilityService } from "./contract/portability.ts";
import type { ReadAmbiguousCharacterNames, StatsContext, StatsService } from "./contract/service.ts";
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
import { createSpendLedgerPortability } from "./verbs/spend-ledger-portability.ts";
import { createTimeseries } from "./verbs/timeseries.ts";
import { createWrapped } from "./verbs/wrapped.ts";

export function createStatsService(
  db: DatabaseHandle,
  now: () => number,
  idSource: IdSource,
  readAmbiguousCharacterNames: ReadAmbiguousCharacterNames,
): StatsService {
  const ctx: StatsContext = { db: databaseForOwner(db), now, idSource, readAmbiguousCharacterNames };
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

/** The spend ledger's backup descriptor halves over the same DI bundle the read verbs use. */
export function createSpendLedgerBackup(db: DatabaseHandle, idSource: IdSource): SpendLedgerPortabilityService {
  return createSpendLedgerPortability({ db: databaseForOwner(db), idSource });
}
