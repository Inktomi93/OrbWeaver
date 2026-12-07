// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// A Claude subscription reply's view carries the context fill the runtime reported for the turn's last model call,
// against the window the runtime states for that model; a reply on any other backend carries none, so its readers
// keep the fit's estimate.
import type { MessageView } from "@orb/contracts/chat";
import { EMPTY_GENERATION_CAUSE } from "@orb/contracts/chat";
import type { JsonValue } from "@orb/kit/json";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import { readRoomCanon, SDK_ROOM_MODEL, sdkRoom } from "@orb/testkit/node/composed";
import { coreHttpRoom, coreProse } from "./core-physical.ts";

const PROMPT_TOKENS = 40;
const WINDOW = 32_000;
// The runtime's per-model record on the result frame; on a resumed session its counters continue the saved totals.
const RUNTIME_RECORD = {
  inputTokens: PROMPT_TOKENS,
  outputTokens: 1,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  costUSD: 0,
  webSearchRequests: 0,
  contextWindow: WINDOW,
  maxOutputTokens: 1024,
} as const satisfies JsonValue;
const MODEL_USAGE: Record<string, JsonValue> = { [SDK_ROOM_MODEL]: RUNTIME_RECORD };
// The scripted call answers one token beside its prompt.
const CALL_FILL = { used: PROMPT_TOKENS + 1, window: WINDOW } as const;

async function lastReply(h: ChatRoot): Promise<MessageView | undefined> {
  return (await readRoomCanon(h.root, h.owner, h.chatId)).findLast(({ role }) => role === "assistant");
}

test("a subscription reply's view carries the fill the runtime reported, and a hosted reply's view carries none", async () => {
  await using fixture = await sdkRoom({ server: { ids: createSeededIds() }, policy: { inputTokens: PROMPT_TOKENS, modelUsage: MODEL_USAGE } });
  const outcome = await fixture.turn();
  expect(outcome.aborted).toBe(false);
  // The view the turn returns as it saves the reply and the stored row's view both carry it.
  expect(outcome.messages.at(-1)?.reportedContextFill).toEqual(CALL_FILL);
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

// A model call before the reply's own: its prompt is larger, and the result's usage sums both calls.
const EARLIER_CALL = { input: 900, output: 50 } as const;
const EARLIER_FRAME = {
  slot: "frame-1",
  frame: {
    type: "assistant",
    message: {
      role: "assistant",
      model: SDK_ROOM_MODEL,
      content: [{ type: "text", text: "Looking." }],
      ["stop_reason"]: "tool_use",
      usage: {
        ["input_tokens"]: EARLIER_CALL.input,
        ["output_tokens"]: EARLIER_CALL.output,
        ["cache_read_input_tokens"]: 0,
        ["cache_creation_input_tokens"]: 0,
      },
    },
  },
};
// The connection resolves one window; the runtime states another for the model.
const RESOLVED_WINDOW = 64_000;
const RUNTIME_WINDOW = 200_000;

test("a turn of several model calls reports its last call's fill against the window the runtime states for the model", async () => {
  const modelUsage = { [SDK_ROOM_MODEL]: { ...RUNTIME_RECORD, contextWindow: RUNTIME_WINDOW } };
  await using fixture = await sdkRoom({
    server: { ids: createSeededIds() },
    window: RESOLVED_WINDOW,
    policy: { inputTokens: PROMPT_TOKENS, modelUsage, frames: [EARLIER_FRAME] },
  });
  expect((await fixture.turn()).aborted).toBe(false);
  const reply = await lastReply(fixture.h);
  // The control: the turn's counts are both calls', so the fill is read from a source that differs from them.
  expect(reply).toMatchObject({ tokensIn: PROMPT_TOKENS + EARLIER_CALL.input, tokensOut: 1 + EARLIER_CALL.output });
  expect(reply?.reportedContextFill).toEqual({ used: PROMPT_TOKENS + 1, window: RUNTIME_WINDOW });
});

// The runtime's own failure notice: an assistant frame that carries an error code, a placeholder model and zero usage.
const SYNTHETIC_TEXT = "API Error: the response exceeded the output token maximum";
const SYNTHETIC_FRAME = {
  slot: "frame-2",
  frame: {
    type: "assistant",
    error: "max_output_tokens",
    message: {
      role: "assistant",
      model: "<synthetic>",
      content: [{ type: "text", text: SYNTHETIC_TEXT }],
      ["stop_reason"]: "stop_sequence",
      usage: { ["input_tokens"]: 0, ["output_tokens"]: 0, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 },
    },
  },
};

test("a reply cut at the output cap before any text settles as the chat's own output-limit refusal, never the runtime's failure", async () => {
  await using fixture = await sdkRoom({
    server: { ids: createSeededIds() },
    policy: { foreground: "fail", inputTokens: PROMPT_TOKENS, modelUsage: MODEL_USAGE, frames: [SYNTHETIC_FRAME] },
  });
  await expect(fixture.turn()).rejects.toMatchObject({ detail: { cause: EMPTY_GENERATION_CAUSE.outputLimit } });
  // The control: the refused turn wrote no reply, and the runtime's notice is no model output.
  expect(await lastReply(fixture.h)).toBeUndefined();
});

test("a reply cut at the output cap keeps its own text and last real call's fill, never the runtime's failure notice", async () => {
  await using fixture = await sdkRoom({
    server: { ids: createSeededIds() },
    policy: { foreground: "fail", inputTokens: PROMPT_TOKENS, modelUsage: MODEL_USAGE, frames: [EARLIER_FRAME, SYNTHETIC_FRAME] },
  });
  expect((await fixture.turn()).aborted).toBe(false);
  const reply = await lastReply(fixture.h);
  // The kept reply is the real call's words; the notice's words and its zero usage belong to no model call.
  expect(reply).toMatchObject({
    content: "Looking.",
    outputCapReached: true,
    reportedContextFill: { used: EARLIER_CALL.input + EARLIER_CALL.output, window: WINDOW },
  });
});
