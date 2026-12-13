// @subject packages/server/src/transport/trpc/routers/chat.ts
// @subject packages/server/src/domain/chat/verbs/compaction.ts
// The host's manual compaction door: the host compacts through the router under the room preset's compaction setting, a
// second press with nothing new writes nothing, and a member is refused before any model call.

import type { PromptConfig } from "@orb/contracts/preset";
import { DEFAULT_COMPACT_INSTRUCTIONS, DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { CHAT_OP_CODES } from "#server/domain/chat/contract/errors.ts";
import { invitePerson } from "../../../domain/chat/persona-cache-physical.ts";
import { quietOf, textRoom, wireOf, wireText } from "../../../domain/chat/scenario-physical.ts";

const STEER = "Name every lantern colour the scene mentions.";
const SUMMARY = "The keeper lit the lanterns one by one.";
const VERBATIM_TAIL = 3;
const LINES = Array.from({ length: 10 }, (_, index) =>
  index % 2 === 0
    ? { role: "user" as const, content: `lantern line ${String(index)}` }
    : { role: "assistant" as const, speakerHandle: "aria", content: `reply ${String(index)}` },
);

// The room preset's own compaction setting: its instructions and the newest rows it keeps out of a marker.
const PRESET: PromptConfig = {
  ...DEFAULT_PROMPT_CONFIG,
  params: { ...DEFAULT_PROMPT_CONFIG.params, compaction: { mode: "managed", instructions: STEER, verbatimTail: VERBATIM_TAIL } },
};

async function lastSeq(h: ChatRoot): Promise<number> {
  const { messages } = await h.caller.chat.listMessages({ chatId: h.chatId });
  return Math.max(...messages.map(({ seq }) => seq));
}

test("the host compacts through the router under the preset's instructions and tail, and a second press has nothing new", async () => {
  await using h = await textRoom([SUMMARY], { transcript: LINES, promptConfig: PRESET });

  const first = await wireOf(h, () => h.caller.chat.compact({ chatId: h.chatId }));
  expect(first.outcome).toEqual({ summary: SUMMARY, compactedAtSeq: (await lastSeq(h)) - VERBATIM_TAIL, updated: true });
  const sent = wireText(first.newest);
  expect(sent).toContain(STEER);
  expect(sent).not.toContain(DEFAULT_COMPACT_INSTRUCTIONS);

  const again = await quietOf(h, () => h.caller.chat.compact({ chatId: h.chatId }));
  expect(again).toEqual({ compactedAtSeq: first.outcome.compactedAtSeq, updated: false });
});

test("instructions the host types replace the preset's for that pass", async () => {
  await using h = await textRoom([SUMMARY], { transcript: LINES, promptConfig: PRESET });
  const typed = "Keep only the keeper's promises.";

  const sent = wireText((await wireOf(h, () => h.caller.chat.compact({ chatId: h.chatId, instructions: typed }))).newest);
  expect(sent).toContain(typed);
  expect(sent).not.toContain(STEER);
});

test("a member's compact is refused before any model call, and the host's own press still compacts", async () => {
  await using h = await textRoom([SUMMARY], { transcript: LINES, promptConfig: PRESET });
  const member = await invitePerson(h);
  const memberCaller = await h.root.internalCallerFor(member.userId);

  await expect(quietOf(h, () => memberCaller.chat.compact({ chatId: h.chatId }))).rejects.toMatchObject({ cause: { code: CHAT_OP_CODES.notHost } });
  expect((await h.caller.chat.compact({ chatId: h.chatId })).updated).toBe(true);
});
