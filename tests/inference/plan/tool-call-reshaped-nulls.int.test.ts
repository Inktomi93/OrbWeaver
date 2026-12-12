// A strict tool under a reshaping grammar sends each optional argument as required-nullable, so a model that leaves
// one out answers null there. The turn's calls come back with exactly those nulls dropped, the same normalization a
// structured payload gets; a null the tool's own schema allows stays. A structured payload is normalized at every
// reshaped path, wherever the path runs (array items, map values, a quoted name), and an enum member the model wrote in
// another case is restored.
// @subject packages/inference/src/plan/reply.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { ResponseFormat } from "@orb/contracts/role-clients";
import type { ChatTool } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { z } from "zod";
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
  inputSchema: present(
    toolInputOf({
      type: "object",
      properties: { city: { type: "string" }, note: { type: "string" }, clear: { type: ["string", "null"] } },
      required: ["city", "clear"],
      additionalProperties: false,
    }),
  ),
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
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "reshape-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });

  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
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

/** One structured reply, `content` as the model wrote it, through a strict-compatible route; the reply the turn folds to. */
async function structuredReply(schema: z.ZodType, content: string): Promise<string> {
  const format: ResponseFormat = { name: "payload", schema: projectJsonSchema(schema) };
  using server = scriptedResponses([(): Response => eventResponse([chunk({ role: "assistant", content }, null), chunk({}, "stop")])], []);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    model: "reshape-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [USER_LINE],
    responseFormat: format,
  });
  return turn.reply;
}

test("a structured payload loses the reshaped null inside every array item, map value and quoted name, and keeps every other value", async () => {
  const schema = z.strictObject({
    rows: z.array(z.strictObject({ id: z.string(), ["odd key"]: z.string().optional() })),
    byName: z.record(z.string(), z.strictObject({ note: z.string().optional() })),
  });
  const reply = await structuredReply(
    schema,
    JSON.stringify({
      rows: [
        { id: "a", ["odd key"]: null },
        { id: "b", ["odd key"]: "kept" },
      ],
      byName: { x: { note: null }, y: { note: "kept" } },
    }),
  );
  expect(JSON.parse(reply)).toStrictEqual({ rows: [{ id: "a" }, { id: "b", ["odd key"]: "kept" }], byName: { x: {}, y: { note: "kept" } } });
});

test("an enum member the model wrote in another case is restored, through a schema reference, and an unmatched or ambiguous value stays as written", async () => {
  const Mood = z.enum(["Happy", "Sad"]).meta({ id: "Mood" });
  const Pair = z.enum(["Ab", "AB"]).meta({ id: "Pair" });
  const schema = z.strictObject({ mood: Mood, other: Mood, pair: Pair, free: z.union([Mood, z.string()]), maybe: Mood.nullable() });
  const reply = await structuredReply(schema, JSON.stringify({ mood: "happy", other: "elated", pair: "ab", free: "sad", maybe: "sad" }));
  // `happy` is `Happy`; `elated` matches nothing; `ab` matches two members ignoring case; the free-string arm accepts `sad` as
  // written, and the nullable arm that is not a string does not.
  expect(JSON.parse(reply)).toStrictEqual({ mood: "Happy", other: "elated", pair: "ab", free: "sad", maybe: "Sad" });
});
