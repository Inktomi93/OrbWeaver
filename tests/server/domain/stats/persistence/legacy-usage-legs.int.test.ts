// @subject packages/server/src/domain/stats/substrate/rebuild-rollups.ts
// A reply's usage legs stored before an unpriced call carried its reason rebuild to the stats the live path keeps: the
// old shape reads as `unstated`, so a priced leg beside it keeps its spend through Recompute, and the spend a deleted
// room retires stays the same whether the live path or a rebuild counts it.
import { expect, test } from "@orb/testkit/node";
import { plantReasonlessUnpricedLeg, sdkRoom } from "@orb/testkit/node/composed";

const PRICED_USD = 0.25;

test("a priced leg beside an old-shape unpriced leg keeps its spend through Recompute, and a retired room's spend rebuilds as it lived", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained reply.", failed: false, cost: PRICED_USD } });
  const { h } = fixture;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const reply = sent.messages.find((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  await plantReasonlessUnpricedLeg(h.root, reply.selectedVariantId, { tokensIn: 5, tokensOut: 5 });
  const spend = async (): Promise<unknown> => {
    const overview = await h.root.services.stats.overview(h.owner.userId);
    const models = await h.root.services.stats.byModel(h.owner.userId);
    return {
      costUsd: overview?.costUsd,
      estimatedCostUsd: overview?.estimatedCostUsd,
      tokensIn: overview?.tokensIn,
      tokensOut: overview?.tokensOut,
      models: models.map((model) => ({ model: model.model, costUsd: model.costUsd, estimatedCostUsd: model.estimatedCostUsd })),
      days: (await h.root.services.stats.timeseries(h.owner.userId)).map((day) => ({ costUsd: day.costUsd, estimatedCostUsd: day.estimatedCostUsd })),
      routes: (await h.root.services.stats.characterModelEconomics(h.owner.userId)).map((route) => ({
        costUsd: route.costUsd,
        estimatedCostUsd: route.estimatedCostUsd,
      })),
    };
  };
  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await spend()).toMatchObject({ costUsd: PRICED_USD, estimatedCostUsd: PRICED_USD });

  // Deleting the room retires its spend live; Recompute must count the same retirement from the stored legs.
  await h.caller.chat.delete({ chatId: h.chatId });
  const live = await spend();
  expect(live).toMatchObject({ costUsd: PRICED_USD });
  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await spend()).toEqual(live);
});
