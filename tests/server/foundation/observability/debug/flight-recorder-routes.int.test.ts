// @subject packages/server/src/foundation/observability/debug/routes.ts
// The wire outcome and RPG trace routes build each row from the fields they name, so a field the ring grows
// does not leak through a whole-record dump. Each read goes over HTTP behind the debug token.
import { CUSTOM_OPENAI_PROVIDER_ID, SHIPPED_PROMPT_CACHE, WARNING_CODE } from "@orb/contracts/inference";
import type { RpgTraceEvent } from "@orb/contracts/rpg";
import type { ChatId, ChatTurnId } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const DEBUG_TOKEN = "flight-recorder-debug-token";
const DEBUG_HEADERS = { "x-debug-token": DEBUG_TOKEN };

test("the rpg trace route answers each record as its sequence, time and event, filtered to the chat asked for", async ({ ids, clock }) => {
  const chatId = castId<ChatId>(ids.next("chat"));
  const otherChatId = castId<ChatId>(ids.next("chat"));
  const turnId = castId<ChatTurnId>(ids.next("chat_turn"));
  await using root = await createServerHarness({ rpgTrace: true, debugToken: DEBUG_TOKEN, clock });
  const recorder = root.app.rpgTrace;
  if (recorder === undefined) {
    throw new Error("a root with RPG tracing on composed no flight recorder");
  }
  const mounted: RpgTraceEvent = { phase: "mount", chatId, toolNames: ["update_scene"] };
  const flushed: RpgTraceEvent = { phase: "flushed", chatId, turnId, outcome: "wrote", droppedReason: null };
  const foreign: RpgTraceEvent = { phase: "flushed", chatId: otherChatId, turnId, outcome: "dropped", droppedReason: "other chat" };
  const startedAt = clock.now();
  for (const event of [mounted, flushed, foreign]) {
    recorder.sink(event);
    clock.advance(1);
  }

  const response = await root.http.request(`/api/_debug/rpg/traces?chatId=${chatId}`, { headers: DEBUG_HEADERS });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    count: 2,
    events: [
      { seq: 1, at: startedAt, event: mounted },
      { seq: 2, at: startedAt + 1, event: flushed },
    ],
  });
});

test("the wire outcome route answers every named outcome field, including each warning's code", async () => {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "A captured reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  await using h = await createChatRoot({
    memoryEnabled: false,
    server: { wireCapture: true, debugToken: DEBUG_TOKEN },
    providerFetch: (input, init) => corpus.execute(new Request(input, init)),
  });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 } }, server: { detectServer: false } },
    promptCache: SHIPPED_PROMPT_CACHE,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).aborted).toBe(false);
  await h.root.settleBackground();

  const response = await h.root.http.request(`/api/_debug/wire/outcomes?chatId=${h.chatId}`, { headers: DEBUG_HEADERS });
  expect(response.status).toBe(200);
  const body = z.object({ enabled: z.boolean(), count: z.number(), outcomes: z.array(z.record(z.string(), z.unknown())) }).parse(await response.json());
  expect(body).toMatchObject({ enabled: true, count: 1 });
  const [outcome] = body.outcomes;
  expect(outcome).toMatchObject({ chatId: h.chatId, model: CORPUS_TEXT_MODEL, disposition: "completed", toolCalls: [], events: [] });
  // The connection stored a cache setting and the custom route cannot carry app-authored cache markers, so the real turn raised this warning.
  expect(outcome?.["warnings"]).toEqual([{ code: WARNING_CODE.cacheControlAdjusted, message: expect.any(String) }]);
  expect(Object.keys(outcome ?? {}).sort()).toEqual(
    [
      "at",
      "chatId",
      "contentChars",
      "disposition",
      "events",
      "finishReason",
      "maxOutputTokens",
      "model",
      "modelCalls",
      "reasoningChars",
      "reasoningEffort",
      "stopReason",
      "terminalReason",
      "tokensOut",
      "toolCalls",
      "warnings",
    ].sort(),
  );
});
