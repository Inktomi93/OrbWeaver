// @subject packages/inference/src/backends/anthropic-messages/iterations.ts
// @subject packages/server/src/domain/chat/engine/engine.ts
// A direct Anthropic reply the provider refused and retried on a fallback model reaches the room as one fallback
// notice, and the reply's spend is both billed iterations, each at its own model's price.
import { builtinProvider, SHIPPED_PROMPT_CACHE } from "@orb/contracts/inference";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  readRoomCanon,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicSse, messageEnd, messageStart, textBlock } from "@orb/testkit/node/helpers";
import { MESSAGES_PATH } from "../scenario-physical.ts";

const MODEL = "claude-opus-5.5";
const FALLBACK_MODEL = "claude-sonnet-5.5";
const ANSWER = "The fallback model answers.";

test("a refusal the API retried on a fallback model tells the room once, and the reply's spend bills both iterations", async () => {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("the canonical Anthropic provider has no endpoint");
  }
  const hostname = new URL(endpoint).hostname;
  using plan = finiteReplies("fallback refusal", [
    anthropicSse([
      messageStart(MODEL),
      ...textBlock(0, ANSWER),
      ...messageEnd({
        stopReason: "refusal",
        stopDetails: { type: "refusal", category: "cyber", explanation: "blocked under the Usage Policy" },
        iterations: [
          { type: "message", model: MODEL, ["input_tokens"]: 1000, ["output_tokens"]: 10 },
          { type: "fallback_message", model: FALLBACK_MODEL, ["input_tokens"]: 1000, ["output_tokens"]: 200 },
        ],
      }),
    ]),
  ]);
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused fallback corpus reply",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: {
      secretBoxKey: SECRET_BOX_TEST_KEY,
      networkExecution: {
        resolver: (host): Promise<readonly string[]> =>
          host === hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted fallback provider address: ${host}`)),
      },
    },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith(MESSAGES_PATH)) {
        request.signal.throwIfAborted();
        return plan.take();
      }
      return await corpus.execute(request);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "anthropic", key: "controlled-fallback-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    promptCache: SHIPPED_PROMPT_CACHE,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  const codes: string[] = [];
  using subscriptions = new DisposableStack();
  subscriptions.defer(
    h.root.app.liveBuses.chat.subscribeAllChatEvents(({ event }) => {
      if (event.type === "warning" && event.chatId === h.chatId) {
        codes.push(event.code);
      }
    }),
  );
  expect((await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Ask the declined question." })).aborted).toBe(false);
  await h.root.settleBackground();

  expect(codes).toEqual(["provider_refused_fallback"]);
  const reply = (await readRoomCanon(h.root, h.owner, h.chatId)).findLast(({ role }) => role === "assistant");
  // The pricing page's rates: Opus 5.5 at $4 in and $20 out per MTok for the refused attempt, Sonnet 5.5 at $2 and $10
  // for the answer.
  const billed = (1000 * 4 + 10 * 20 + 1000 * 2 + 200 * 10) / 1_000_000;
  expect(reply).toMatchObject({ content: ANSWER, tokensIn: 2000, tokensOut: 210, costProvenance: "estimated" });
  expect(reply?.costUsd).toBeCloseTo(billed, 12);
  expect((await h.root.services.stats.overview(h.owner.userId))?.tokensOut).toBe(210);
});
