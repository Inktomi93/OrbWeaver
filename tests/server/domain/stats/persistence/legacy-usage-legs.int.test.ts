// @subject packages/server/src/domain/stats/substrate/rebuild-rollups.ts
// A reply's usage legs stored before an unpriced call carried its reason rebuild to the stats the live path keeps: the
// old shape reads as `unstated`, so a priced leg beside it keeps its spend through Recompute, and the spend a deleted
// room retires stays the same whether the live path or a rebuild counts it.
import { builtinProvider } from "@orb/contracts/inference";
import { messageVariants, ownerStats } from "@orb/db";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { plantPreRouteUsageLegs, plantReasonlessUnpricedLeg, sdkRoom } from "@orb/testkit/node/composed";
import { eq, sql } from "drizzle-orm";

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

// A leg stored before legs named their route keeps the wire it ran on, and that wire alone says the call ran as a child
// process: with its connection deleted there is no route left to read, yet the sample stays notional on the live
// rollup and on a rebuild.
test("an old agent-sdk leg whose connection is gone stays notional, live and after Recompute", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained notional reply.", failed: false, cost: PRICED_USD } });
  const { h, connection } = fixture;
  const sdkWire = present(builtinProvider(connection.providerId)?.routes[0]).wire;
  // The owner view does not serve the notional count, so the rollup row is read where it is kept.
  const notionalSamples = async (): Promise<number | undefined> =>
    (await h.root.db.select({ notional: ownerStats.notionalCostSamples }).from(ownerStats).where(eq(ownerStats.ownerId, h.owner.userId)).get())?.notional;
  const seeded = (await notionalSamples()) ?? 0;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const reply = present(sent.messages.find((message) => message.role === "assistant"));
  await h.root.settleBackground();
  const live = await notionalSamples();
  const liveSpend = await h.root.services.stats.overview(h.owner.userId);
  // Positive control: the turn itself counted as notional.
  expect(live).toBe(seeded + 1);

  await plantPreRouteUsageLegs(h.root, reply.selectedVariantId);
  await h.root.services.connection.remove({ principal: h.owner, connectionId: connection.id });
  // The planted state: every stored leg holds the historic wire and no route key at all, and no connection is left to
  // read a route from.
  const stored = await h.root.db
    .select({
      legs: sql<number>`json_array_length(${messageVariants.metadata}, '$.usageLegs')`,
      historic: sql<number>`(SELECT count(*) FROM json_each(${messageVariants.metadata}, '$.usageLegs') AS leg
        WHERE json_type(leg.value, '$.route') IS NULL AND json_extract(leg.value, '$.wire') = ${sdkWire})`,
    })
    .from(messageVariants)
    .where(eq(messageVariants.id, reply.selectedVariantId))
    .get();
  expect(stored).toEqual({ legs: 1, historic: 1 });
  expect((await h.root.services.connection.list({ principal: h.owner })).map((row) => row.id)).not.toContain(connection.id);

  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await notionalSamples()).toBe(live);
  expect(await h.root.services.stats.overview(h.owner.userId)).toEqual(liveSpend);
});
