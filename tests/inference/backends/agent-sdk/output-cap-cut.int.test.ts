// @subject packages/inference/src/backends/agent-sdk/runner.ts
// A native agent-sdk reply the output cap ends returns as a length reply, like every other wire, even when the cap went
// to thinking and no text was written. The runtime gives up after its own continuations and reports a failed result
// beside a synthetic notice frame; the notice is no model output. The scripted child writes those protocol frames, and
// the real runner reduces them. A cut that wrote text keeps it: `tests/server/domain/chat/engine/sdk-reported-context-fill.int.test.ts`.

import { WIRE } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario, seedRecallRoom } from "@orb/testkit/node/composed";
import { conformanceRoot, modelForWire } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const SESSION_ID = "7c1a0a8e-0f3b-4f55-9d0e-1c2b3a4d5e6f";
const MODEL = modelForWire(WIRE.agentSdk);
const CAP_NOTICE = "API Error: the response exceeded the output token maximum";

const INIT = { type: "system", subtype: "init", ["session_id"]: SESSION_ID, apiKeySource: "none", model: MODEL };
const USAGE = { ["input_tokens"]: 40, ["output_tokens"]: 24, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 };

/** The runtime's own failure notice: an error code, a placeholder model and zero usage. */
const NOTICE_FRAME = {
  type: "assistant",
  ["session_id"]: SESSION_ID,
  error: "max_output_tokens",
  message: {
    role: "assistant",
    model: "<synthetic>",
    content: [{ type: "text", text: CAP_NOTICE }],
    ["stop_reason"]: "stop_sequence",
    usage: { ["input_tokens"]: 0, ["output_tokens"]: 0, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 },
  },
};

const FAILED_RESULT = {
  type: "result",
  subtype: "success",
  ["session_id"]: SESSION_ID,
  ["is_error"]: true,
  ["num_turns"]: 4,
  ["duration_api_ms"]: 5,
  ["ttft_ms"]: 1,
  ["total_cost_usd"]: 0,
  ["api_error_status"]: null,
  ["terminal_reason"]: "api_error",
  result: CAP_NOTICE,
  errors: [],
  ["permission_denials"]: [],
  usage: USAGE,
  modelUsage: {
    [MODEL]: {
      inputTokens: 40,
      outputTokens: 24,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      costUSD: 0,
      webSearchRequests: 0,
      contextWindow: 200_000,
      maxOutputTokens: 1024,
    },
  },
};

/** One native turn whose every model call the cap ended inside thinking: the notice frame, then the failed result. */
async function cutInThinking(): Promise<ChatResult> {
  await using edge = physicalSdkScenario({ frames: [INIT, NOTICE_FRAME, FAILED_RESULT] });
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  return await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      connection: await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" }),
      params: { maxOutputTokens: 24 },
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "What is the weather in Oslo?" }] }],
      chatId,
      signal: new AbortController().signal,
    }),
  );
}

test("a reply the output cap ends before any text returns empty with finish length, never the runtime's notice", async () => {
  const turn = await cutInThinking();
  expect(turn).toMatchObject({ reply: "", finishReason: "length", stopReason: "max_tokens" });
  expect(turn.providerMetadata).toMatchObject({ outputCapReached: true });
});
