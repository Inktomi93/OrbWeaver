// @subject packages/server/src/domain/stats/service.ts
// @subject packages/server/src/domain/spend/write/wiring.ts
import type { IdSource } from "@orb/kit/ids";
import type { createSpendBatchWiring } from "@orb/server/domain/spend";
import type { createRebuildStatsFromCanon, reconcileOwnersMissingTimeline, reconcileStats } from "@orb/server/domain/stats";
import { expectTypeOf, test } from "vitest";

test("every stats writer requires its id source, so no direct call mints ambient rollup ids", () => {
  expectTypeOf<Parameters<typeof createRebuildStatsFromCanon>>().toEqualTypeOf<Required<Parameters<typeof createRebuildStatsFromCanon>>>();
  expectTypeOf<Parameters<typeof createRebuildStatsFromCanon>[1]["idSource"]>().toEqualTypeOf<IdSource>();
  expectTypeOf<Parameters<typeof createSpendBatchWiring>>().toEqualTypeOf<[IdSource]>();
  expectTypeOf<Parameters<typeof reconcileOwnersMissingTimeline>[1]["idSource"]>().toEqualTypeOf<IdSource>();
  expectTypeOf<Parameters<typeof reconcileOwnersMissingTimeline>>().toEqualTypeOf<Required<Parameters<typeof reconcileOwnersMissingTimeline>>>();
  type ReconcileOpts = Parameters<typeof reconcileStats>[1];
  expectTypeOf<undefined>().not.toExtend<ReconcileOpts["idSource"]>();
  // @ts-expect-error a reconcile without `idSource` must not compile
  const withoutIdSource: Pick<ReconcileOpts, "idSource"> = {};
  expectTypeOf(withoutIdSource).toBeObject();
});
