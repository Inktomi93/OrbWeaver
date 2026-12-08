// The role clients a worker calls by task: each folds its binding at call time. A task with no binding, or whose bound
// row withholds background work, reads as no connection (`resolved` answers null, a call refuses by name); a structured
// call runs the bound model and returns its payload per input.
// @subject packages/inference/src/roles/role-clients.ts
import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { createRuntimeRoot, generationCapability, wireConnection } from "./runtime.fixtures.ts";

const signal = new AbortController().signal;

test("a task with no binding reads null, and one bound to a row that withholds background work refuses by name and reads null", async () => {
  await using root = await createRuntimeRoot();
  const principal = await root.principalFor(root.ownerId);
  const clients = await root.roleClientsFor(root.ownerId);
  expect(await clients.resolved("summarize", signal)).toBeNull();
  await expect(clients.summarize([{ systemPrompt: "Summarize.", userPrompt: "A scene." }], { signal, maxOutputTokens: 64 })).rejects.toMatchObject({
    name: "NoConnectionError",
    message: expect.stringContaining('"summarize"'),
  });

  const foreground = await wireConnection(root, {
    task: "summarize",
    providerId: OPENAI_PROVIDER_ID,
    model: "foreground-only",
    capability: generationCapability(),
  });
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: foreground.connectionId });
  // The owner withdraws background consent after the bind: the next call folds the row as it is now.
  await root.services.connection.update({ principal, connectionId: foreground.connectionId, patch: { allowBackground: false } });
  expect(await clients.resolved("summarize", signal)).toBeNull();
  await expect(clients.summarize([{ systemPrompt: "Summarize.", userPrompt: "A scene." }], { signal, maxOutputTokens: 64 })).rejects.toMatchObject({
    name: "NoConnectionError",
    message: 'the connection bound for "summarize" does not allow background work — enable it in Connections',
  });
});

test("a bound summarize resolves for the caller, and a structured call returns one payload per input", async () => {
  const recorded: RecordedRequest[] = [];
  // The call folds its binding at full reach, which reads the model list once before the two items run.
  using server = openAiServer(recorded, () => ({ content: JSON.stringify({ answer: "seen" }) }), 3);
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const principal = await root.principalFor(root.ownerId);
  const bound = await wireConnection(root, {
    task: "summarize",
    providerId: OPENAI_PROVIDER_ID,
    model: "structured-model",
    capability: generationCapability(),
    declaredFeatures: { structuredMode: "strict-compatible", strictJson: "default-on" },
  });
  // A structured call rides the summarize binding: it has no slot of its own.
  await root.services.connection.setBinding({ principal, task: "summarize", connectionId: bound.connectionId });
  const clients = await root.roleClientsFor(root.ownerId);
  expect(await clients.resolved("structured", signal)).toMatchObject({ connectionId: bound.connectionId, task: "structured" });
  const result = await clients.structured(
    [
      { systemPrompt: "Answer in JSON.", userPrompt: "One." },
      { systemPrompt: "Answer in JSON.", userPrompt: "Two." },
    ],
    { signal, maxOutputTokens: 64, responseFormat: { name: "answer", schema: projectJsonSchema(z.strictObject({ answer: z.string() })) } },
  );
  expect(result.items.map((item) => JSON.parse(item.text))).toEqual([{ answer: "seen" }, { answer: "seen" }]);
  const turns = recorded.filter((request) => "messages" in request.body);
  expect(turns).toHaveLength(2);
  // The caller's response format reaches the wire on every item.
  expect(turns.map((request) => "response_format" in request.body)).toEqual([true, true]);
});
