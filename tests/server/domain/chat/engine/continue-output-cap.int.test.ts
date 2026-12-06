// A reply whose call stopped on the output cap and was then continued still says the cap was reached: the continue's own
// sidecar replaces the stopped call's, so the engine stamps the fact on the continued variant, read through
// `variantRunFactsOf`. A reply that ended on its own and is continued says nothing. Production entry: `chat.send` then
// `chat.continueTurn` on a composed chat root over a scripted chat-completions stream. Layer: domain integration. Red:
// a continue that keeps only the continue call's sidecar.
// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/contracts/src/chat/messages.ts

import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { readRoomCanon } from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { coreFrame, coreHttpRoom, coreProse, coreSse } from "./core-physical.ts";

const CUT = "The lamp flickered and the";

// The chat-completions finish words for a reply the cap cut and one that ended on its own.
type WireFinish = "length" | "stop";

function replyEndingOn(finishReason: WireFinish): Response {
  return coreSse([coreFrame({ choices: [{ delta: { content: CUT } }] }), terminalSseLine({ finishReason, usage: { promptTokens: 4, completionTokens: 6 } })]);
}

async function continuedCapFact(firstFinish: WireFinish): Promise<{ readonly before: boolean; readonly after: boolean; readonly content: string }> {
  await using h = await coreHttpRoom([(): Response => replyEndingOn(firstFinish), (): Response => coreProse(" door swung open.")]);
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Tell me what you see." });
  const reply = present(sent.messages.findLast(({ role }) => role === "assistant"));
  await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  await h.root.settleBackground();
  const continued = present((await readRoomCanon(h.root, h.owner, h.chatId)).findLast(({ role }) => role === "assistant"));
  return { before: reply.outputCapReached, after: continued.outputCapReached, content: continued.content };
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
