// A reply whose call stopped on the output cap and was then continued still says the cap was reached: the continue's own
// sidecar replaces the stopped call's, so the engine stamps the fact on the continued variant, read through
// `variantRunFactsOf`. A reply that ended on its own and is continued says nothing. Undoing that continue takes the fact
// back with the text it added, and a revert brings both back; a body an earlier continue already carried past the cap
// keeps the fact through the undo of a later one. A fork copies the fact with the reply. Production entry: `chat.send`,
// `chat.continueTurn`, `chat.undoContinue`, `chat.revertContinue` and `chat.forkChat` on a composed chat root over a
// scripted chat-completions stream. Layer: domain integration.
// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// @subject packages/server/src/domain/chat/verbs/fork.ts
// @subject packages/contracts/src/chat/messages.ts

import type { MessageView } from "@orb/contracts/chat";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { readRoomCanon, seedChatInvite } from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { coreFrame, coreHttpRoom, coreProse, coreSse } from "./core-physical.ts";

const CUT = "The lamp flickered and the";
const SECOND_CUT = " door creaked and the";

// The chat-completions finish words for a reply the cap cut and one that ended on its own.
type WireFinish = "length" | "stop";

function replyEndingOn(text: string, finishReason: WireFinish): Response {
  return coreSse([coreFrame({ choices: [{ delta: { content: text } }] }), terminalSseLine({ finishReason, usage: { promptTokens: 4, completionTokens: 6 } })]);
}

async function lastReply(h: ChatRoot): Promise<MessageView> {
  return present((await readRoomCanon(h.root, h.owner, h.chatId)).findLast(({ role }) => role === "assistant"));
}

async function sendAndContinue(h: ChatRoot, continues: number): Promise<{ readonly before: boolean; readonly reply: MessageView }> {
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Tell me what you see." });
  const reply = present(sent.messages.findLast(({ role }) => role === "assistant"));
  for (let step = 0; step < continues; step += 1) {
    await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
    await h.root.settleBackground();
  }
  return { before: reply.outputCapReached, reply: await lastReply(h) };
}

async function continuedCapFact(firstFinish: WireFinish): Promise<{ readonly before: boolean; readonly after: boolean; readonly content: string }> {
  await using h = await coreHttpRoom([(): Response => replyEndingOn(CUT, firstFinish), (): Response => coreProse(" door swung open.")]);
  const { before, reply } = await sendAndContinue(h, 1);
  return { before, after: reply.outputCapReached, content: reply.content };
}

test("a reply cut at its output cap and then continued keeps that the cap was reached", async () => {
  const read = await continuedCapFact("length");
  // The stopped reply alone carries no runtime receipt; the continue is what records it.
  expect(read).toMatchObject({ before: false, after: true });
  expect(read.content.startsWith(CUT)).toBe(true);
});

test("a reply that ended on its own and is continued does not say the cap was reached", async () => {
  expect(await continuedCapFact("stop")).toMatchObject({ before: false, after: false });
});

test("undoing the continue takes the cap fact back with its text, and a revert brings it back", async () => {
  await using h = await coreHttpRoom([(): Response => replyEndingOn(CUT, "length"), (): Response => coreProse(" door swung open.")]);
  const { reply } = await sendAndContinue(h, 1);
  expect(reply.outputCapReached).toBe(true);

  const undone = await h.root.services.chat.undoContinue({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  expect({ content: undone.content, outputCapReached: (await lastReply(h)).outputCapReached }).toEqual({ content: CUT, outputCapReached: false });

  await h.root.services.chat.revertContinue({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  expect(await lastReply(h)).toMatchObject({ content: reply.content, outputCapReached: true });
});

test("a body an earlier continue carried past the cap keeps the fact when a later continue is undone", async () => {
  await using h = await coreHttpRoom([
    (): Response => replyEndingOn(CUT, "length"),
    (): Response => replyEndingOn(SECOND_CUT, "length"),
    (): Response => coreProse(" hall went dark."),
  ]);
  const { reply } = await sendAndContinue(h, 2);
  expect(reply.outputCapReached).toBe(true);

  await h.root.services.chat.undoContinue({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  expect(await lastReply(h)).toMatchObject({ content: `${CUT}${SECOND_CUT}`, outputCapReached: true });
});

test("a member's fork copies a continued reply with the fact that its call stopped on the output cap", async () => {
  await using h = await coreHttpRoom([(): Response => replyEndingOn(CUT, "length"), (): Response => coreProse(" door swung open.")]);
  const member = await h.root.principalFor((await h.root.actor()).id);
  const invitation = await seedChatInvite(h.root, { principal: h.owner, chatId: h.chatId, input: { invitedHandle: member.handle } });
  await h.root.services.chat.acceptInvite({ principal: member, inviteId: invitation.inviteId });
  const { reply } = await sendAndContinue(h, 1);
  // Positive control: the source reply carries the fact the copy must keep.
  expect(reply.outputCapReached).toBe(true);

  // A member's fork runs the allow-list copy of the variant metadata; a host's copies it whole.
  await h.root.services.chat.selfLeave({ principal: h.owner, chatId: h.chatId });
  const fork = await h.root.services.chat.forkChat({ principal: member, chatId: h.chatId });
  const copied = present(
    (await h.root.services.chat.listMessages({ principal: member, chatId: fork.chat.id })).messages.findLast(({ role }) => role === "assistant"),
  );
  expect(copied).toMatchObject({ content: reply.content, outputCapReached: true });
});
