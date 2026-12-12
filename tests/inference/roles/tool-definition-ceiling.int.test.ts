// The tool-count ceiling ({@link GenerationCapability.maxToolDefinitions}): a chat turn carrying more definitions than
// the route states is refused at the executor, naming both counts, because a vendor answers a 400 for the whole
// `tools` array and that turn has already been sent. The guard sits on the executor rather than on `toChatRequest`
// because `toChatRequest` is only ONE caller that builds a `ChatRequest`; a hand-assembled request reaches the same
// backend, so the check has to be on the door every chat turn uses. Refused rather than trimmed: unlike a stop list,
// dropping a definition changes what the model can call.
// @subject packages/inference/src/roles/executor.ts

import { NANOGPT_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatRequest, ChatTool, Resolved } from "@orb/inference";
import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { scriptedResponses } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const USER_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Hello." }] };

const WIRE_TOOL = (name: string): ChatTool => ({
  type: "function",
  name,
  description: `${name} tool.`,
  inputSchema: present(toolInputOf({ type: "object", properties: {} })),
});

/** A turn that ends at once: one content delta, one finish frame, usage on the last. */
function immediateReply(): Response {
  const frame = (delta: Record<string, unknown>, finish: string | null, usage?: Record<string, number>): string =>
    `data: ${JSON.stringify({
      id: "chatcmpl_ceiling",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta, ["finish_reason"]: finish }],
      ...(usage === undefined ? {} : { usage }),
    })}\n\n`;
  return new Response(
    `${frame({ content: "ok" }, null)}${frame({}, "stop", { ["prompt_tokens"]: 1, ["completion_tokens"]: 1, ["total_tokens"]: 2 })}data: [DONE]\n\n`,
    {
      headers: { "content-type": "text/event-stream" },
    },
  );
}

/** A real resolved connection, so the ceiling is whatever the fold produced rather than a hand-built object. */
function connectionFor(root: ServerTestHarness, ceiling?: number): Promise<Resolved<"chat">> {
  return wireConnection(root, {
    task: "chat",
    providerId: NANOGPT_PROVIDER_ID,
    model: "vendor/chat-model",
    capability: generationCapability({ ...(ceiling === undefined ? {} : { maxToolDefinitions: ceiling }), tools: { parallel: true } }),
  });
}

/** A request assembled by hand — the path that never touches `toChatRequest`, which is the one the guard must cover. */
function requestOf(connection: Resolved<"chat">, count: number): ChatRequest {
  return {
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: Array.from({ length: count }, (_, index) => WIRE_TOOL(`t${String(index)}`)),
    toolChoice: { type: "auto" },
  };
}

test("a hand-assembled turn past the stated ceiling is refused before the provider is reached", async () => {
  // A provider that cannot answer: reaching it at all replaces the ceiling error with this one, failing the case.
  const providerFetch = (): Promise<Response> => Promise.reject(new Error("the provider must not be reached"));
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await connectionFor(root, 2);
  // The refusal names the ceiling and the count, so a preset author can act without a provider round trip.
  await expect(root.app.runtime.executor.runChatTurn(requestOf(connection, 3))).rejects.toThrow("at most 2 tool definitions, and the turn carries 3");
});

test("a turn inside the stated ceiling reaches the provider with every definition", async () => {
  const recorded: RecordedRequest[] = [];
  using server = scriptedResponses([immediateReply], recorded);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await connectionFor(root, 2);
  const turn = await root.app.runtime.executor.runChatTurn(requestOf(connection, 2));
  expect(turn.reply).toBe("ok");
  expect(recorded[0]?.body["tools"]).toMatchObject([{ function: { name: "t0" } }, { function: { name: "t1" } }]);
});

test("a route that states no ceiling carries every definition, however many", async () => {
  const recorded: RecordedRequest[] = [];
  using server = scriptedResponses([immediateReply], recorded);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await connectionFor(root);
  await root.app.runtime.executor.runChatTurn(requestOf(connection, 12));
  // No stated ceiling ⇒ all twelve ride rather than being refused.
  expect(recorded[0]?.body["tools"]).toHaveLength(12);
});
