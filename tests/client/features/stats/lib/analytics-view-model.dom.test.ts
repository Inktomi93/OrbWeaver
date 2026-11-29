// The Insights momentum bars label a row through its character id across both columns: two characters that share a
// name draw distinguishable bars, in one column or one in each, and a name no other row shares stays as written.
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { momentumBarItems } from "#client/features/stats/lib/analytics-view-model.ts";

const ids = createSeededIds(FIXTURE_ID_CURSOR);

test("momentum bars tell same-named characters apart within a column and across Rising and Falling", () => {
  const risingTamsin = ids.typeId(ID_PREFIX.character);
  const secondRisingTamsin = ids.typeId(ID_PREFIX.character);
  const mara = ids.typeId(ID_PREFIX.character);
  const fallingTamsin = ids.typeId(ID_PREFIX.character);
  const bars = momentumBarItems({
    rising: [
      { characterId: risingTamsin, name: "Tamsin", delta: 12 },
      { characterId: secondRisingTamsin, name: "Tamsin", delta: 5 },
      { characterId: mara, name: "Mara", delta: 3 },
    ],
    falling: [{ characterId: fallingTamsin, name: "Tamsin", delta: -7 }],
  });

  expect(bars.rising).toEqual([
    { label: "Tamsin (#0001)", value: 12 },
    { label: "Tamsin (#0002)", value: 5 },
    { label: "Mara", value: 3 },
  ]);
  expect(bars.falling).toEqual([{ label: "Tamsin (#0004)", value: 7 }]);
});
