// @subject packages/server/src/domain/stats/substrate/rates.ts
// @subject packages/server/src/domain/stats/persistence/apply-delta.ts
// A rollup row written before the estimated share existed records no share: its cost reads recorded and its share
// unknown, never a measured zero. A live turn adds to the cost and leaves the share unknown, and Recompute writes the
// share from canon on every row it recreates.
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { meteredRoom, plantPreEstimatedShareRollups } from "@orb/testkit/node/composed";

const REPORTED_USD = 1;
const CALL = { promptTokens: 10, completionTokens: 20 } as const;
// The estimated route charges one cent per input token and two per output token: 10 x 0.01 + 20 x 0.02.
const ESTIMATED_USD = 0.5;

test("a rollup that predates the estimated share reads its share as unknown through a live turn, and Recompute fills it", async () => {
  await using room = await meteredRoom();
  const [character] = room.characters;
  if (character === undefined) {
    throw new Error("the room seats no character");
  }
  const { stats } = room.root.services;
  const spend = async (): Promise<unknown> => ({
    owner: pickSpend(present(await stats.overview(room.owner.userId))),
    character: pickSpend(present(await stats.character(room.owner.userId, character.id))),
    models: (await stats.byModel(room.owner.userId)).map(pickSpend),
    days: (await stats.timeseries(room.owner.userId)).map(pickSpend),
  });
  interface Spend {
    readonly costUsd: number;
    readonly estimatedCostUsd: number | null;
  }
  const expected = (total: Spend, models: readonly Spend[]): unknown => ({ owner: total, character: total, models, days: [total] });

  await room.reply("estimated", CALL);
  // The control: a row written with the share states it.
  const estimatedRoute = { costUsd: ESTIMATED_USD, estimatedCostUsd: ESTIMATED_USD };
  expect(await spend()).toEqual(expected(estimatedRoute, [estimatedRoute]));

  await plantPreEstimatedShareRollups(room.root, room.owner.userId);
  const unknown = { costUsd: ESTIMATED_USD, estimatedCostUsd: null };
  expect(await spend()).toEqual(expected(unknown, [unknown]));

  // A live turn on the reported route adds its cost to every grain it lands on. The old totals' origin stays unknown, and
  // the reported route's own model row, written after the share existed, states its share.
  await room.reply("reported", { ...CALL, costUsd: REPORTED_USD });
  const reportedRoute = { costUsd: REPORTED_USD, estimatedCostUsd: 0 };
  expect(await spend()).toEqual(expected({ costUsd: ESTIMATED_USD + REPORTED_USD, estimatedCostUsd: null }, [unknown, reportedRoute]));

  await stats.reconcile(room.owner.userId);
  expect(await spend()).toEqual(expected({ costUsd: ESTIMATED_USD + REPORTED_USD, estimatedCostUsd: ESTIMATED_USD }, [estimatedRoute, reportedRoute]));
});

function pickSpend(view: { readonly costUsd: number | null; readonly estimatedCostUsd: number | null }): {
  readonly costUsd: number | null;
  readonly estimatedCostUsd: number | null;
} {
  return { costUsd: view.costUsd, estimatedCostUsd: view.estimatedCostUsd };
}
