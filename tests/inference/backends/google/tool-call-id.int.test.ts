// Gemini names no id on a function call, so the SDK mints one. It mints from the runtime's injected id source, so a
// replayed turn names its call the same way every run.
// @subject packages/inference/src/backends/google/model.ts

import type { ChatTool } from "@orb/inference";
import { textPart } from "@orb/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { toolInputOf } from "@orb/kit/json-schema";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, generationCapability, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOOKUP: ChatTool = {
  type: "function",
  name: "lookup",
  description: "Look up a fact",
  inputSchema: present(toolInputOf({ type: "object", properties: { topic: { type: "string" } }, required: ["topic"], additionalProperties: false })),
};

/** Gemini's reply: one function call, which carries no `id`. */
const CALL_FRAME = {
  candidates: [{ content: { role: "model", parts: [{ functionCall: { name: LOOKUP.name, args: { topic: "rain" } } }] }, finishReason: "STOP" }],
};

test("a Gemini tool call with no vendor id takes the next id from the runtime's id source", async () => {
  await using root = await createRuntimeRoot({
    providerFetch: (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Promise.resolve(Response.json({ models: [] }));
      }
      return Promise.resolve(new Response(`data: ${JSON.stringify(CALL_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } }));
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3.8-flash", capability: generationCapability() });
  const replay = createSeededIds(root.ids.snapshot());
  // The turn's own id is the first draw from the source; the call's id is the next.
  replay.typeId(ID_PREFIX.inferenceTurn);
  const expected = replay.next("");
  const turn = await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [textPart("Is it raining?")] }],
    tools: [LOOKUP],
  });
  expect(turn.toolCalls?.map((call) => ({ id: call.toolCallId, name: call.name }))).toEqual([{ id: expected, name: LOOKUP.name }]);
});

/** Gemini's prose reply: no function call. */
const PROSE_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "It is dry." }] }, finishReason: "STOP" }] };

// The tool channel: tools that rode and drew prose report none called; a turn offering none reports no channel.
test("a Gemini prose reply states an empty tool channel when tools rode and no channel when none were offered", async () => {
  const sent: unknown[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ models: [] });
      }
      sent.push(await request.json());
      return new Response(`data: ${JSON.stringify(PROSE_FRAME)}\n\n`, { headers: { "content-type": "text/event-stream" } });
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "google", model: "gemini-3.8-flash", capability: generationCapability() });
  const ask = {
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user" as const, content: [textPart("Is it raining?")] }],
  };
  const offered = await root.app.runtime.executor.runChatTurn({ ...ask, signal: new AbortController().signal, tools: [LOOKUP] });
  expect(sent[0]).toMatchObject({ tools: [{ functionDeclarations: [{ name: LOOKUP.name }] }] });
  expect(offered.toolCalls).toEqual([]);
  const plain = await root.app.runtime.executor.runChatTurn({ ...ask, signal: new AbortController().signal });
  expect(plain.toolCalls).toBeNull();
});
