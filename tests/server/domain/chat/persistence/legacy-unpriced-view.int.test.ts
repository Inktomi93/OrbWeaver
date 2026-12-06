// @subject packages/server/src/domain/chat/persistence/queries.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
// A reply's view says why it has no cost. A row written before an unrecorded cost carried its reason reads `unstated`,
// a row that states its reason keeps it, a priced row gives none, and an SDK turn that reported no cost says so.
import type { UnpricedReason } from "@orb/contracts/inference";
import { messageVariants } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { sdkRoom } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";

test("an unrecorded reply stored without a reason reads unstated, and a stated reason or a priced reply reads as stored", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained reply.", failed: false, cost: 0.25 } });
  const { h } = fixture;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const reply = sent.messages.find((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  const reasonRead = async (): Promise<UnpricedReason | null | undefined> =>
    (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.find(({ id }) => id === reply.id)?.unpricedReason;
  // The control: the priced reply gives no reason.
  expect(await reasonRead()).toBeNull();

  const store = async (costDetails: { readonly unpricedReason: UnpricedReason } | null): Promise<void> => {
    await h.root.db
      .update(messageVariants)
      .set({ costUsd: null, costProvenance: "unrecorded", costDetails })
      .where(eq(messageVariants.id, reply.selectedVariantId));
  };
  await store(null);
  expect(await reasonRead()).toBe("unstated");
  await store({ unpricedReason: "no-price" });
  expect(await reasonRead()).toBe("no-price");
});

test("an SDK turn whose result reports no per-model cost commits a reply that says the SDK reported none", async () => {
  // The policy child's result carries no `modelUsage` unless its policy scripts one, so the SDK reports no cost.
  await using fixture = await sdkRoom();
  const { h } = fixture;
  const reply = (await fixture.turn()).messages.at(-1);
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  expect(reply).toMatchObject({ costUsd: null, costProvenance: "unrecorded", unpricedReason: "sdk-unreported" });
  expect((await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.find(({ id }) => id === reply.id)).toMatchObject({
    costUsd: null,
    costProvenance: "unrecorded",
    unpricedReason: "sdk-unreported",
  });
});
