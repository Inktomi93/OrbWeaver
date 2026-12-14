// @subject packages/server/src/transport/trpc/error-mapping.ts
// @subject packages/inference/src/route/select.ts
// A turn whose pinned route cannot compose it is refused on the wire with the route `auto` would carry it on, so the
// client can offer Auto. The case runs the mounted `chat.generate` over the composed root, with the provider scripted
// at its transport edge only: the planner, the route selector and the error mapping are production.

import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { builtinProvider, modelIdSchema, OPENAI_PROVIDER_ID, UNCOMPOSABLE_DETAIL_KEYS } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { UNCOMPOSABLE_FAILURE_REASON } from "#contracts/chat/bus.ts";
import { coreFrame, coreSse } from "../../domain/chat/engine/core-physical.ts";

const GENERATE_ROUTE = "/api/trpc/chat.generate";
// OpenAI's `gpt-6-sol` states that tool calls need reasoning off on Chat Completions only; its Responses route carries them
// beside thinking. The react tool is the one tool a plain chat turn offers once the host opts in.
const MODEL = modelIdSchema.parse("gpt-6-sol");
const CARRIED = "Carried on the pinned route.";
const CHAT_COMPLETIONS_PATH = "/chat/completions";
const failureSchema = z.looseObject({
  error: z.looseObject({
    data: z.looseObject({ code: z.string(), reason: z.string().optional(), detail: z.record(z.string(), z.unknown()).optional() }),
  }),
});

/** One finished reply in OpenAI's own stream shape, whose choices carry their index. */
function openAiProse(text: string): Response {
  return coreSse([
    coreFrame({ choices: [{ index: 0, delta: { content: text } }] }),
    coreFrame({
      choices: [{ index: 0, delta: {}, ["finish_reason"]: "stop" }],
      usage: { ["prompt_tokens"]: 4, ["completion_tokens"]: 2, ["total_tokens"]: 6 },
    }),
  ]);
}

test("a pinned route that cannot compose the turn is refused on the wire with the route auto would send it on", async () => {
  const endpoint = builtinProvider(OPENAI_PROVIDER_ID)?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("OpenAI provider has no endpoint");
  }
  const provider = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: CARRIED,
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      return request.method === "POST" && new URL(request.url).pathname.endsWith(CHAT_COMPLETIONS_PATH)
        ? openAiProse(CARRIED)
        : await provider.execute(request);
    },
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
      physicalPeer: () => "127.0.0.1",
      env: { [AUTH_MODE_KEY]: "single-user", [AUTH_FALLBACK_KEY]: "owner" },
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: OPENAI_PROVIDER_ID, key: "controlled-corpus-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: OPENAI_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    api: "chat-completions",
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  const generate = async (): Promise<Response> =>
    await h.root.http.request(GENERATE_ROUTE, {
      method: "POST",
      headers: { "content-type": "application/json", [CSRF_HEADER]: "1" },
      body: JSON.stringify({ chatId: h.chatId, timeZone: UTC_TIME_ZONE }),
    });

  // Positive control: with no tool offered, the same pinned route carries the turn, so the refusal below is the tool's collision.
  expect((await generate()).status).toBe(HTTP_STATUS.ok);

  await h.caller.settings.updateUserSettingsSection({ section: "chat", patch: { charactersCanReact: true } });
  const refused = await generate();
  expect(refused.status).toBe(HTTP_STATUS.badRequest);
  const { data } = failureSchema.parse(await refused.json()).error;
  expect(data.reason).toBe(UNCOMPOSABLE_FAILURE_REASON);
  expect(data.detail).toMatchObject({
    [UNCOMPOSABLE_DETAIL_KEYS.pinned]: "chat-completions",
    [UNCOMPOSABLE_DETAIL_KEYS.auto]: "responses",
  });
});
