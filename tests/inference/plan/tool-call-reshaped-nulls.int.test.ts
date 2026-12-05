// A strict tool under a reshaping grammar sends each optional argument as required-nullable, so a model that leaves
// one out answers null there. The turn's calls come back with exactly those nulls dropped, the same normalization a
// structured payload gets; a null the tool's own schema allows stays.
// @subject packages/inference/src/plan/reply.ts
import type { ChatTool } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import type { SseEvent } from "../conformance/transport.fixtures.ts";
import { eventResponse, scriptedResponses } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const USER_LINE = { role: "user" as const, content: [{ type: "text" as const, text: "Hello." }] };

// `note` is optional, so the reshape makes it nullable; `clear` is required and nullable as authored, so its null
// is the tool's own value.
const MARK_TOOL: ChatTool = {
  type: "function",
  name: "mark",
  description: "Mark a city.",
  inputSchema: {
    type: "object",
    properties: { city: { type: "string" }, note: { type: "string" }, clear: { type: ["string", "null"] } },
    required: ["city", "clear"],
    additionalProperties: false,
  },
};

function chunk(delta: Record<string, unknown>, finish: string | null): SseEvent {
  return {
    event: "",
    data: { id: "chatcmpl-fixture", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, ["finish_reason"]: finish }] },
  };
}

test("a strict tool's reshaped optional comes back absent when the model answers null, and an authored null stays", async () => {
  const recorded: RecordedRequest[] = [];
  using server = scriptedResponses(
    [
      (): Response =>
        eventResponse([
          chunk(
            {
              role: "assistant",
              ["tool_calls"]: [
                {
                  index: 0,
                  id: "call_1",
                  type: "function",
                  function: { name: MARK_TOOL.name, arguments: JSON.stringify({ city: "Paris", note: null, clear: null }) },
                },
              ],
            },
            null,
          ),
          chunk({}, "tool_calls"),
        ]),
    ],
    recorded,
  );
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  // DeepSeek's shape: strict tools by default under the OpenAI strict grammar.
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "custom-openai",
    model: "reshape-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });

  const turn = await root.app.runtime.executor.runChatTurn({
    api: "chat-completions",
    connection,
    signal: new AbortController().signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    tools: [MARK_TOOL],
  });

  // The wire carried the tool strict, with the optional reshaped to accept null.
  expect(recorded[0]?.body["tools"]).toMatchObject([
    {
      function: {
        name: MARK_TOOL.name,
        strict: true,
        parameters: { required: ["city", "note", "clear"], properties: { note: { anyOf: [{ type: "string" }, { type: "null" }] } } },
      },
    },
  ]);
  const args: unknown = JSON.parse(turn.toolCalls?.[0]?.arguments ?? "null");
  expect(args).toStrictEqual({ city: "Paris", clear: null });
});
