// A call a Stop cuts short is stored on the route it was sent on. The shipped DeepSeek row pinned to chat-completions
// offers two routes, the plain base and `/beta`, and only `/beta` carries a prefix continue, so a Continue composes onto
// the second route; its cut call's estimated leg names that route and is priced at that route's price.
// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/server/src/domain/chat/engine/pipeline.ts
// @subject packages/inference/src/roles/executor.ts

import { chatGenerationObservations } from "@orb/db";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import type { CoreWireReply } from "../engine/core-physical.ts";
import { CORE_ROOM_GROUP, corePartialReply, coreProse } from "../engine/core-physical.ts";

const DEEPSEEK_ORIGIN = "https://api.deepseek.com";
const DEEPSEEK_HOST = "api.deepseek.com";
// A banked public address: nothing connects, the fetch seam answers first.
const DEEPSEEK_ADDRESS = "93.184.215.14";
const DEEPSEEK_PROVIDER = "deepseek";
const DEEPSEEK_MODEL = "deepseek-flash";
const BETA_PATH = "/beta";

test("a Continue cut short on the second of a connection's two routes stores its estimated leg on that route", async () => {
  const partial = corePartialReply([]);
  const replies: CoreWireReply[] = [(): Response => coreProse("The lantern sways over the water."), partial.respond];
  await using construction = new AsyncDisposableStack();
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
            hostname === DEEPSEEK_HOST ? Promise.resolve([DEEPSEEK_ADDRESS]) : Promise.reject(new Error(`unscripted address: ${hostname}`)),
        },
      },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        if (url.origin !== DEEPSEEK_ORIGIN) {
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
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: DEEPSEEK_PROVIDER, key: "sk-composed-probe-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: DEEPSEEK_PROVIDER,
    credentialId: credential.id,
    baseUrl: null,
    model: DEEPSEEK_MODEL,
    api: "chat-completions",
  });
  await h.root.services.connection.setBinding({ principal: h.owner, task: "chat", connectionId: connection.id });

  const sent = await h.root.services.chat.send({ principal: h.owner, chatId: h.chatId, content: "Where are we?" });
  const reply = present(sent.messages.find((message) => message.role === "assistant"));
  // Positive control: a plain turn rides the first route, the plain base.
  expect(dialed).toHaveLength(1);
  expect(dialed[0]?.startsWith(BETA_PATH)).toBe(false);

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
  // The Continue was sent on `/beta`, the route whose prefix flag carries it.
  expect(dialed).toHaveLength(2);
  expect(dialed[1]?.startsWith(BETA_PATH)).toBe(true);

  const cut = await h.root.db.select().from(chatGenerationObservations).where(eq(chatGenerationObservations.chatId, h.chatId));
  expect(cut).toHaveLength(1);
  expect(cut[0]).toMatchObject({
    connectionId: connection.id,
    tokenProvenance: "estimated",
    wire: null,
    route: { provider: DEEPSEEK_PROVIDER, wire: "openai-compat", api: "chat-completions", path: BETA_PATH },
  });
});
