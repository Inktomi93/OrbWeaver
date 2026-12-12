// The two non-turn calls a caller makes on a chat connection. A forced tool round rides only a route whose tools travel in
// a `tools[]` array: the turn route asked for one answers `forcedRound`, and a round built on a route that cannot carry it
// is refused by name. A structured call is carried while any vehicle is left after the caller withholds the ones it will not
// send, and returns the model's JSON payload.
// @subject packages/inference/src/roles/chat-rounds.ts
import type { StructuredVehicle } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { StructuredRoundSend } from "@orb/inference";
import { forcedRoundAsk, runStructuredChat, structuredRoundAsk, structuredRoundSend, toForcedToolRoundRequest, turnRouteOf } from "@orb/inference";
import { projectJsonSchema, toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { carriesOfferedTools } from "#inference/roles/chat-rounds.ts";
import type { SseEvent } from "../conformance/transport.fixtures.ts";
import { eventResponse, scriptedResponses } from "../conformance/transport.fixtures.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const LOOKUP = {
  type: "function" as const,
  name: "lookup",
  description: "Look something up.",
  inputSchema: present(toolInputOf({ type: "object", properties: { q: { type: "string" } }, required: ["q"], additionalProperties: false })),
};
const ALL_VEHICLES: readonly StructuredVehicle[] = ["response-format", "forced-tool", "offered-tool"];
const ANSWER_FORMAT = { name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() })) };

function chunk(delta: Record<string, unknown>, finish: string | null): SseEvent {
  return {
    event: "",
    data: { id: "chatcmpl-fixture", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, ["finish_reason"]: finish }] },
  };
}

test("a forced tool round rides a route whose tools travel in an array, and is refused by name where they do not", async () => {
  await using root = await createRuntimeRoot();
  const carrying = await wireConnection(root, { task: "chat", providerId: OPENAI_PROVIDER_ID, model: "tool-model", capability: generationCapability() });
  const carried = turnRouteOf(forcedRoundAsk(carrying, { params: {}, tools: null }));
  expect(carried.forcedRound).toBe(true);
  expect(carriesOfferedTools(carrying)).toBe(true);
  const request = toForcedToolRoundRequest({
    route: carried,
    chatId: root.idSource.typeId("chat"),
    systemPrompt: "You use tools.",
    history: [{ role: "user", content: [{ type: "text", text: "Look up the moon." }] }],
    tools: [LOOKUP],
    signal: new AbortController().signal,
  });
  expect(request).toMatchObject({
    connection: { api: "chat-completions" },
    toolChoice: { type: "required" },
    systemPrompt: { static: "You use tools.", dynamic: "" },
  });

  const none = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "no-tools-model",
    capability: generationCapability(),
    declaredFeatures: { toolCarriage: "none" },
  });
  const uncarried = turnRouteOf(forcedRoundAsk(none, { params: {}, tools: null }));
  expect(uncarried.forcedRound).toBe(false);
  expect(carriesOfferedTools(none)).toBe(false);
  expect(() =>
    toForcedToolRoundRequest({
      route: uncarried,
      chatId: root.idSource.typeId("chat"),
      systemPrompt: "",
      history: [],
      tools: [LOOKUP],
      signal: new AbortController().signal,
    }),
  ).toThrow(expect.objectContaining({ kind: "invalid", retryable: false, message: `connection ${none.connectionId} cannot carry a forced tool round` }));
});

test("a structured call is carried while a vehicle is left, and returns the model's payload text", async () => {
  const payload = JSON.stringify({ answer: "seen" });
  using server = scriptedResponses([(): Response => eventResponse([chunk({ role: "assistant", content: payload }, null), chunk({}, "stop")])], []);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "structured-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  expect(turnRouteOf(structuredRoundAsk(connection, { params: {}, format: null, withheld: [] })).structured).not.toEqual([]);
  expect(turnRouteOf(structuredRoundAsk(connection, { params: {}, format: null, withheld: ALL_VEHICLES })).structured).toEqual([]);

  const reply = await runStructuredChat(root.app.runtime.executor, {
    send: structuredRoundSend(connection, { params: {}, format: ANSWER_FORMAT, withheld: [] }),
    chatId: root.idSource.typeId("chat"),
    systemPrompt: "Answer in JSON.",
    userPrompt: "Say it.",
    signal: new AbortController().signal,
  });
  expect(JSON.parse(reply)).toEqual({ answer: "seen" });
});

test("a structured call the model's filter ended is refused, never returned as an answer", async () => {
  using server = scriptedResponses([(): Response => eventResponse([chunk({ role: "assistant", content: "{" }, null), chunk({}, "content_filter")])], []);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "filtered-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  await expect(
    runStructuredChat(root.app.runtime.executor, {
      send: structuredRoundSend(connection, { params: {}, format: ANSWER_FORMAT, withheld: [] }),
      chatId: root.idSource.typeId("chat"),
      systemPrompt: "Answer in JSON.",
      userPrompt: "Say it.",
      signal: new AbortController().signal,
    }),
  ).rejects.toMatchObject({ kind: "refused", retryable: false, message: "the model refused the request" });
});

test("a vehicle the caller withholds is not sent: the structured call rides a forced tool where the response format is withheld", async () => {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ content: "{}" }), 2);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: OPENAI_PROVIDER_ID,
    model: "structured-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  const item = { chatId: root.idSource.typeId("chat"), systemPrompt: "Answer in JSON.", userPrompt: "Say it.", signal: new AbortController().signal };
  const sendOf = (vehicles: readonly StructuredVehicle[]): StructuredRoundSend =>
    structuredRoundSend(connection, { params: {}, format: ANSWER_FORMAT, withheld: vehicles });
  await runStructuredChat(root.app.runtime.executor, { ...item, send: sendOf([]) }).catch(() => undefined);
  await runStructuredChat(root.app.runtime.executor, { ...item, send: sendOf(["response-format"]) }).catch(() => undefined);
  const [native, withheld] = recorded.map((request) => request.body);
  expect(native).toHaveProperty("response_format");
  expect(native).not.toHaveProperty("tool_choice");
  expect(withheld).not.toHaveProperty("response_format");
  expect(withheld?.["tool_choice"]).toEqual({ type: "function", function: { name: "answer" } });
});
