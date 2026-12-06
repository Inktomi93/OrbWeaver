// @subject packages/server/src/domain/chat/persistence/queries.ts
// @subject packages/server/src/domain/chat/persistence/canon-write.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
// A reply's view says why it has no cost. A row written before an unrecorded cost carried its reason reads `unstated`,
// a priced row gives none, and an SDK turn that reported no cost states and keeps its own reason.
import type { UnpricedReason } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { plantReasonlessUnpricedVariant, sdkRoom } from "@orb/testkit/node/composed";

test("a priced reply gives no reason, and an unpriced reply stored without a reason reads unstated", async () => {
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
  await plantReasonlessUnpricedVariant(h.root, reply.selectedVariantId);
  expect(await reasonRead()).toBe("unstated");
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

test("a message's view as the turn commits it gives the reason its later read gives, for a row that never carried a cost", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained reply.", failed: false, cost: 0.25 } });
  const { h } = fixture;
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const line = sent.messages.find((message) => message.role === "user");
  if (line === undefined) {
    throw new Error("the turn committed no user line");
  }
  // The owner's own line was never priced and states no reason, so both the commit's view and the read say so alike.
  expect(line).toMatchObject({ costUsd: null, costProvenance: "unrecorded", unpricedReason: "unstated" });
  expect((await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.find(({ id }) => id === line.id)).toMatchObject({
    unpricedReason: "unstated",
  });
});
