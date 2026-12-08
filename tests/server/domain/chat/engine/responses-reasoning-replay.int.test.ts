// A conversation on OpenAI's `/responses` route keeps its reasoning across turns without vendor storage: the first turn
// asks for its reasoning item encrypted, the variant keeps the item, and the next turn sends it back as encrypted
// content while every request stays `store: false`.
// @subject packages/inference/src/plan/turns.ts
// @subject packages/inference/src/backends/openai-compat/responses.ts
import { builtinProvider, modelIdSchema, OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { jsonValueSchema } from "@orb/kit/json";
import { finiteReplies, makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createChatRoot, SECRET_BOX_TEST_KEY } from "@orb/testkit/node/composed";
import type { RecordedRequest, ResponsesReply } from "@orb/testkit/node/helpers";
import { openAiResponsesServer } from "@orb/testkit/node/helpers";
import { z } from "zod";

const PROVIDER = OPENAI_PROVIDER_ID;
const MODEL = modelIdSchema.parse("gpt-6-luna");
const SEALED = "enc-oath-item-sealed-by-the-vendor";
const inputItems = z.array(z.looseObject({ type: z.string().optional(), id: z.string().optional(), ["encrypted_content"]: z.string().optional() }));

test("a second turn on the OpenAI responses route sends the first turn's reasoning back as its encrypted item", { tags: ["slow"] }, async () => {
  const endpoint = builtinProvider(PROVIDER)?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the OpenAI provider row names no endpoint");
  }
  const origin = new URL(endpoint).origin;
  const recorded: RecordedRequest[] = [];
  using plan = finiteReplies<ResponsesReply>("responses replay", [
    { kind: "text", text: "I keep my oath.", reasoning: "Weighing the oath.", encryptedContent: SEALED },
    { kind: "text", text: "Still kept." },
  ]);
  using responses = openAiResponsesServer(recorded, () => plan.take());
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "medium", carryReasoning: "conversation" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (url.origin === origin && request.method === "GET" && url.pathname === "/v1/models") {
        return Response.json({ data: [{ id: MODEL, object: "model", created: 0, ["owned_by"]: PROVIDER }] });
      }
      if (url.origin === origin && request.method === "POST" && url.pathname === "/v1/responses") {
        return await responses.execute(request);
      }
      throw new Error(`unscripted provider request: ${request.method} ${request.url}`);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: PROVIDER, key: "controlled-openai-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    api: "responses",
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Will you keep your oath?" })).aborted).toBe(false);
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "And now?" })).aborted).toBe(false);

  const [first, second] = recorded;
  if (first === undefined || second === undefined || recorded.length !== 2) {
    throw new Error(`expected two /responses requests, got ${String(recorded.length)}`);
  }
  for (const body of [first.body, second.body]) {
    expect(body["store"]).toBe(false);
    expect(jsonValueSchema.parse(body["include"])).toEqual(["reasoning.encrypted_content"]);
  }
  // The first turn has no earlier reasoning to send; the second sends the first turn's item, encrypted, by its id.
  const reasoningOf = (body: RecordedRequest["body"]): z.infer<typeof inputItems> =>
    inputItems.parse(body["input"]).filter((item) => item.type === "reasoning");
  expect(reasoningOf(first.body)).toEqual([]);
  expect(reasoningOf(second.body)).toEqual([expect.objectContaining({ type: "reasoning", id: "rs-1", ["encrypted_content"]: SEALED })]);
});
