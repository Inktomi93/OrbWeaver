// @subject packages/server/src/domain/stats/persistence/rollups.ts
// The activity timeline states each bucket's whole cost and, below it, the share a declared price estimated: a bucket
// that holds a reported and an estimated reply carries their sum and the estimate alone, and a reported-only bucket
// carries no estimated share. Recompute rebuilds the same timeline.
import { MS_PER_DAY } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import { meteredRoom } from "@orb/testkit/node/composed";

// Whole dollars on the reported route, so the sums are exact.
const FIRST_REPORTED_USD = 1;
const LATER_REPORTED_USD = 2;
const CALL = { promptTokens: 10, completionTokens: 20 } as const;

test("a bucket's cost sums its reported and estimated spend and names the estimated share, and Recompute rebuilds it", async () => {
  await using room = await meteredRoom();
  await room.reply("reported", { ...CALL, costUsd: FIRST_REPORTED_USD });
  await room.reply("estimated", CALL);
  room.clock.advance(2 * MS_PER_DAY);
  await room.reply("reported", { ...CALL, costUsd: LATER_REPORTED_USD });

  // The estimated route charges one cent per input token and two per output token: 10 x 0.01 + 20 x 0.02.
  const estimatedUsd = 0.5;
  const spend = async (): Promise<unknown> =>
    (await room.root.services.stats.timeseries(room.owner.userId)).map((bucket) => ({ costUsd: bucket.costUsd, estimatedCostUsd: bucket.estimatedCostUsd }));
  const expected = [
    { costUsd: FIRST_REPORTED_USD + estimatedUsd, estimatedCostUsd: estimatedUsd },
    { costUsd: LATER_REPORTED_USD, estimatedCostUsd: 0 },
  ];
  expect(await spend()).toEqual(expected);
  await room.root.services.stats.reconcile(room.owner.userId);
  expect(await spend()).toEqual(expected);
});
