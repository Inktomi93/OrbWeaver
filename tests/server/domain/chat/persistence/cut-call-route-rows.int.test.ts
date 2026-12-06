// A call a Stop cuts short is stored on the route it was sent on. The shipped DeepSeek row pinned to chat-completions
// offers two routes, the plain base and `/beta`, and only `/beta` carries a prefix continue, so a Continue composes onto
// the second route; its cut call's estimated leg names that route and is priced at that route's price.
// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/inference/src/roles/executor.ts

import type { ProviderDef, ProviderRoute, RouteKey, TokenPricing } from "@orb/contracts/inference";
import { builtinProvider, providerDefSchema } from "@orb/contracts/inference";
import { chatGenerationObservations } from "@orb/db";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
  seedAdminProvider,
} from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import type { CoreWireReply } from "../engine/core-physical.ts";
import { CORE_ROOM_GROUP, corePartialReply, coreProse } from "../engine/core-physical.ts";

const DEEPSEEK = present(builtinProvider("deepseek"));
const DEEPSEEK_URL = new URL(present(DEEPSEEK.baseUrl));
// The model a user types on the connection; the catalog is never asked, so no shipped list names it.
const TYPED_MODEL = "deepseek-flash";
// The two chat-completions routes the pinned connection composes onto: the plain base, and the one whose prefix flag
// carries a Continue.
const CHAT_ROUTES = DEEPSEEK.routes.filter((route) => route.apis.includes("chat-completions"));
const PLAIN_ROUTE = present(CHAT_ROUTES.find((route) => route.features?.prefill !== "prefix-flag"));
const CONTINUE_ROUTE = present(CHAT_ROUTES.find((route) => route.features?.prefill === "prefix-flag"));
const CONTINUE_PATH = present(CONTINUE_ROUTE.path);
// Two prices far enough apart that a leg priced on the wrong route cannot pass for the right one.
const PLAIN_PRICE: TokenPricing = { inputPerMTok: 1, outputPerMTok: 2 };
const CONTINUE_PRICE: TokenPricing = { inputPerMTok: 300, outputPerMTok: 600 };

/** The fields that name the prefix route on `provider`'s row. */
function continueRoute(provider: Pick<ProviderDef, "id">): Pick<RouteKey, "provider" | "wire" | "api" | "path"> {
  return { provider: provider.id, wire: CONTINUE_ROUTE.wire, api: "chat-completions", path: CONTINUE_PATH };
}

/** A chat root whose DeepSeek host answers from `replies`, recording the path each POST dialed. */
async function deepseekRoom(
  construction: AsyncDisposableStack,
  replies: CoreWireReply[],
): Promise<{ readonly h: ChatRoot; readonly dialed: readonly string[] }> {
  const nextReply = construction.use(finiteReplies("deepseek turn", replies)).take;
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  const dialed: string[] = [];
  const h = construction.use(
    await createChatRoot({
      memoryEnabled: false,
      group: CORE_ROOM_GROUP,
      server: {
        secretBoxKey: SECRET_BOX_TEST_KEY,
        networkExecution: {
          resolver: (hostname: string): Promise<string[]> =>
            hostname === DEEPSEEK_URL.hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted address: ${hostname}`)),
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.origin !== DEEPSEEK_URL.origin) {
          return await corpus.execute(request);
        }
        if (request.method === "POST") {
          dialed.push(url.pathname);
          return await nextReply()(request);
        }
        throw new Error(`unscripted deepseek request: ${request.method} ${url.pathname}`);
      },
    }),
  );
  return { h, dialed };
}

/** Sends one turn, then stops a Continue of its reply mid-stream, and returns the room's stored observations. */
async function cutContinue(
  h: ChatRoot,
  dialed: readonly string[],
  partial: ReturnType<typeof corePartialReply>,
): Promise<(typeof chatGenerationObservations.$inferSelect)[]> {
  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Where are we?" });
  const reply = present(sent.messages.find((message) => message.role === "assistant"));
  // Positive control: a plain turn rides the first route, the plain base.
  expect(dialed).toHaveLength(1);
  expect(dialed[0]?.startsWith(CONTINUE_PATH)).toBe(false);

  const continuing = h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: reply.id });
  const settled = Promise.allSettled([continuing]);
  try {
    await partial.streamed;
    await h.root.services.chat.abort({ principal: h.owner, chatId: h.chatId });
  } finally {
    await settled;
  }
  await partial.closed;
  await h.root.settleBackground();
  // The Continue was sent on the prefix route.
  expect(dialed).toHaveLength(2);
  expect(dialed[1]?.startsWith(CONTINUE_PATH)).toBe(true);
  return await h.root.db.select().from(chatGenerationObservations).where(eq(chatGenerationObservations.chatId, h.chatId));
}

test("a Continue cut short on the second of a connection's two routes stores its estimated leg on that route", async () => {
  const partial = corePartialReply([]);
  await using construction = new AsyncDisposableStack();
  const { h, dialed } = await deepseekRoom(construction, [(): Response => coreProse("The lantern sways over the water."), partial.respond]);
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: DEEPSEEK.id, key: "sk-composed-probe-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: DEEPSEEK.id,
    credentialId: credential.id,
    baseUrl: null,
    model: TYPED_MODEL,
    api: "chat-completions",
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: connection.id });

  const cut = await cutContinue(h, dialed, partial);
  expect(cut).toHaveLength(1);
  expect(cut[0]).toMatchObject({ connectionId: connection.id, tokenProvenance: "estimated", wire: null, route: continueRoute(DEEPSEEK) });
});

// The same two routes on an authored row that prices each: the cut leg is priced at the route it was sent on, never at
// the connection's leading route.
test("a Continue cut short on a priced second route is charged at that route's price", async () => {
  const partial = corePartialReply([]);
  await using construction = new AsyncDisposableStack();
  const { h, dialed } = await deepseekRoom(construction, [(): Response => coreProse("The lantern sways over the water."), partial.respond]);
  const priced = (route: ProviderRoute, pricing: TokenPricing): ProviderRoute => ({ ...route, features: { ...route.features, pricing } });
  const definition = await seedAdminProvider(
    h.root,
    providerDefSchema.parse({
      ...DEEPSEEK,
      id: "deepseek-priced",
      label: "DeepSeek, priced per route",
      routes: [priced(PLAIN_ROUTE, PLAIN_PRICE), priced(CONTINUE_ROUTE, CONTINUE_PRICE)],
    }),
    h.owner.userId,
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: definition.id, key: "sk-composed-probe-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: definition.id,
    credentialId: credential.id,
    baseUrl: null,
    model: TYPED_MODEL,
    api: "chat-completions",
    // The shipped row's curated facts are keyed to its own id, so the authored row states the continue the model takes.
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, turns: { assistantPrefill: true } } },
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: connection.id });

  const cut = await cutContinue(h, dialed, partial);
  expect(cut).toHaveLength(1);
  expect(cut[0]).toMatchObject({ costProvenance: "estimated", route: continueRoute(definition), costDetails: { pricing: CONTINUE_PRICE } });
  expect(cut[0]?.costUsd).toBeGreaterThan(0);
});
