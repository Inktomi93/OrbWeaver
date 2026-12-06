// @subject packages/server/src/domain/stats/substrate/rebuild-rollups.ts
// The character grain counts a reply's retained usage legs the way the live path does. A rebuild from canon folds each
// leg's token samples and subscription share onto the character, so Recompute keeps a character's token provenance
// and its cost readout.
import { MS_PER_DAY } from "@orb/kit/time";
import { createFrozenClock, FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { sdkRoom } from "@orb/testkit/node/composed";

test("a subscription turn's character readout survives Recompute with its measured tokens and its cost", async () => {
  await using fixture = await sdkRoom({ script: { text: "A retained reply.", failed: false, cost: 0.25 } });
  const { h } = fixture;
  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the room seats no character");
  }
  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const read = (): ReturnType<typeof h.root.services.stats.character> => h.root.services.stats.character(h.owner.userId, character.id);
  const live = await read();
  // The room's greeting is the first assistant turn; the scripted reply is the second.
  expect(live).toMatchObject({
    assistantTurns: 2,
    tokensIn: 15,
    tokensOut: 20,
    tokensInProvenance: "measured",
    tokensOutProvenance: "measured",
    costUsd: 0.25,
  });
  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await read()).toEqual(live);
});

test("a swipe generated later moves the character's last activity to its own call, live and after Recompute", async () => {
  const clock = createFrozenClock();
  await using fixture = await sdkRoom({ server: { clock }, script: { text: "A retained reply.", failed: false, cost: 0.25 } });
  const { h } = fixture;
  const character = h.characters[0];
  if (character === undefined) {
    throw new Error("the room seats no character");
  }
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  const reply = sent.messages.findLast((message) => message.role === "assistant");
  if (reply === undefined) {
    throw new Error("the scripted turn committed no reply");
  }
  clock.advance(MS_PER_DAY);
  await fixture.setReply({ text: "A second take.", failed: false, cost: 0.5 });
  await h.root.services.chat.swipe({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  const read = (): ReturnType<typeof h.root.services.stats.character> => h.root.services.stats.character(h.owner.userId, character.id);
  const live = await read();
  expect(live).toMatchObject({ swipes: 1, lastActivityAt: FROZEN_AT_MS + MS_PER_DAY });
  await h.root.services.stats.reconcile(h.owner.userId);
  expect(await read()).toEqual(live);
});
