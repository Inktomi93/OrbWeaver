// The Insights momentum bars label a row through its character id: two characters that share a name draw two
// distinguishable bars, and a name no other row shares stays as written.
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, FIXTURE_ID_CURSOR } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { momentumBarItems } from "#client/features/stats/lib/analytics-view-model.ts";

const ids = createSeededIds(FIXTURE_ID_CURSOR);

test("momentum bars tell two characters with one name apart and leave a unique name alone", () => {
  const firstTamsin = ids.typeId(ID_PREFIX.character);
  const secondTamsin = ids.typeId(ID_PREFIX.character);
  const mara = ids.typeId(ID_PREFIX.character);
  const bars = momentumBarItems([
    { characterId: firstTamsin, name: "Tamsin", delta: 12 },
    { characterId: secondTamsin, name: "Tamsin", delta: -7 },
    { characterId: mara, name: "Mara", delta: 3 },
  ]);

  expect(bars.map((bar) => bar.label)).toEqual([`Tamsin (#${firstTamsin.slice(-4)})`, `Tamsin (#${secondTamsin.slice(-4)})`, "Mara"]);
  expect(bars.map((bar) => bar.value)).toEqual([12, 7, 3]);
});
