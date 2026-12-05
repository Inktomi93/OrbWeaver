// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// A Claude subscription reply's view carries the context fill the runtime reported for the turn's last model call,
// against the window the runtime states for that model; a reply on any other backend carries none, so its readers
// keep the fit's estimate.
import type { MessageView } from "@orb/contracts/chat";
import type { JsonValue } from "@orb/kit/json";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { readRoomCanon, SDK_ROOM_MODEL, sdkRoom } from "@orb/testkit/node/composed";
import { coreHttpRoom, coreProse } from "./core-physical.ts";

const PROMPT_TOKENS = 40;
const WINDOW = 32_000;
// The runtime's per-model record on the result frame; on a resumed session its counters continue the saved totals.
const MODEL_USAGE: Record<string, JsonValue> = {
  [SDK_ROOM_MODEL]: {
    inputTokens: PROMPT_TOKENS,
    outputTokens: 1,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    costUSD: 0,
    webSearchRequests: 0,
    contextWindow: WINDOW,
    maxOutputTokens: 1024,
  },
};
// The scripted call answers one token beside its prompt.
const CALL_FILL = { used: PROMPT_TOKENS + 1, window: WINDOW } as const;

async function lastReply(h: ChatRoot): Promise<MessageView | undefined> {
  return (await readRoomCanon(h.root, h.owner, h.chatId)).findLast(({ role }) => role === "assistant");
}

test("a subscription reply's view carries the fill the runtime reported, and a hosted reply's view carries none", async () => {
  await using fixture = await sdkRoom({ server: { ids: createSeededIds() }, policy: { inputTokens: PROMPT_TOKENS, modelUsage: MODEL_USAGE } });
  expect((await fixture.turn()).aborted).toBe(false);
  expect((await lastReply(fixture.h))?.reportedContextFill).toEqual(CALL_FILL);

  await using h = await coreHttpRoom([(): Response => coreProse("A hosted reply.")]);
  await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Hello." });
  expect(await lastReply(h)).toMatchObject({ content: "A hosted reply.", reportedContextFill: null });
});

test("a resumed turn reports its own last call's fill, never the session's continued totals", async () => {
  await using fixture = await sdkRoom({
    server: { ids: createSeededIds() },
    history: 2,
    policy: { carryUsage: true, inputTokens: PROMPT_TOKENS, modelUsage: MODEL_USAGE },
  });
  const send = (content: string): ReturnType<typeof fixture.h.root.services.chat.send> =>
    fixture.h.root.services.chat.send({ principal: fixture.h.owner, chatId: fixture.h.chatId, content });
  expect((await send("The first question.")).aborted).toBe(false);
  expect((await send("The follow-up.")).aborted).toBe(false);
  // The second turn resumed the first one's session, so its result's counters continued the saved totals.
  expect(fixture.receipts.filter(({ marker }) => !marker).map(({ savedModels }) => savedModels)).toEqual([[], [SDK_ROOM_MODEL]]);
  expect((await lastReply(fixture.h))?.reportedContextFill).toEqual(CALL_FILL);
});
