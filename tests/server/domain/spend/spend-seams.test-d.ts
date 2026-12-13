// @subject packages/server/src/domain/spend/service.ts
// @subject packages/server/src/domain/spend/write/wiring.ts
import type { IdSource } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { createRebuildStatsFromCanon, createStatsBatchWiring, reconcileOwnersMissingTimeline, reconcileStats } from "@orb/server/domain/spend";
import { expectTypeOf, test } from "vitest";

test("every stats writer requires its id source, so no direct call mints ambient rollup ids", () => {
  expectTypeOf<Parameters<typeof createRebuildStatsFromCanon>>().toEqualTypeOf<Required<Parameters<typeof createRebuildStatsFromCanon>>>();
  expectTypeOf<Parameters<typeof createRebuildStatsFromCanon>[2]>().toEqualTypeOf<IdSource>();
  expectTypeOf<Parameters<typeof createStatsBatchWiring>>().toEqualTypeOf<[IdSource, Clock]>();
  expectTypeOf<Parameters<typeof reconcileOwnersMissingTimeline>[2]>().toEqualTypeOf<IdSource>();
  expectTypeOf<Parameters<typeof reconcileOwnersMissingTimeline>>().toEqualTypeOf<Required<Parameters<typeof reconcileOwnersMissingTimeline>>>();
  type ReconcileOpts = Parameters<typeof reconcileStats>[1];
  expectTypeOf<undefined>().not.toExtend<ReconcileOpts["idSource"]>();
  // @ts-expect-error a reconcile without `idSource` must not compile
  const withoutIdSource: Pick<ReconcileOpts, "idSource"> = {};
  expectTypeOf(withoutIdSource).toBeObject();
});
