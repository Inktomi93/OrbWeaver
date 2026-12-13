// @subject packages/server/src/domain/chat/verbs/turn.ts
// @subject packages/server/src/domain/chat/substrate/content-signatures.ts
// @subject packages/server/src/domain/chat/engine/engine.ts
// A cited reply continued through the continue turn keeps every source it cited at spans into the whole stored message:
// the parent's own sources unchanged, and the continuation's shifted past the text in front of it. The router's wire
// carries citations as `url_citation` annotations, so the OpenRouter row is the route that produces sources.

import { parseVariantMetadata } from "@orb/contracts/chat";
import { builtinProvider, modelIdSchema, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { messageVariants } from "@orb/db";
import { finiteReplies, makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { terminalSseLine } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";

const MODEL = modelIdSchema.parse("controlled-sources-model");
const CUT_TEXT = "The lamp flickered and the";
const CONTINUATION = " door swung open.";
const PARENT_CITED = "lamp";
const CONTINUATION_CITED = "door";

const citationFrame = (url: string, content: string, text: string, from: string): object => ({
  annotations: [
    {
      type: "url_citation",
      ["url_citation"]: { url, content, ["start_index"]: text.indexOf(from), ["end_index"]: text.indexOf(from) + from.length },
    },
  ],
});

/** One streamed router reply: its text, a citation on `cited` within that text, then the finish with the vendor's reason. */
function routerReply(text: string, cited: string, url: string, finishReason: "length" | "stop"): string {
  const frames = [{ content: text }, citationFrame(url, cited, text, cited)].map(
    (delta) => `data: ${JSON.stringify({ id: "gen-sources", choices: [{ index: 0, delta, ["finish_reason"]: null }] })}`,
  );
  return `${[...frames, terminalSseLine({ finishReason, delta: {} })].join("\n\n")}\n\ndata: [DONE]\n\n`;
}

test("a continued cited reply stores the parent's sources and the continuation's, every span reading its own words in the whole message", async () => {
  const endpoint = builtinProvider(OPENROUTER_PROVIDER_ID)?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("OpenRouter provider has no endpoint");
  }
  const chatUrl = `${endpoint.replace(/\/$/u, "")}/chat/completions`;
  // The corpus answers the catalog and embedding reads; only the router's chat stream is scripted here.
  const physical = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
  });
  using replies = finiteReplies("router stream", [
    routerReply(CUT_TEXT, PARENT_CITED, "https://example.test/parent", "length"),
    routerReply(CONTINUATION, CONTINUATION_CITED, "https://example.test/continuation", "stop"),
  ]);
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({}),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && request.url === chatUrl) {
        return new Response(replies.take(), { headers: { "content-type": "text/event-stream" } });
      }
      return await physical.execute(request);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: OPENROUTER_PROVIDER_ID, key: "controlled-sources-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 } }, server: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  const cut = (await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).messages.at(-1);
  if (cut === undefined) {
    throw new Error("the cut turn committed no reply");
  }
  expect(cut.content).toBe(CUT_TEXT);
  await h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: cut.id });

  const row = await h.root.db.select().from(messageVariants).where(eq(messageVariants.id, cut.selectedVariantId)).get();
  if (row === undefined) {
    throw new Error("the continued variant has no row");
  }
  expect(row.content).toBe(CUT_TEXT + CONTINUATION);
  const sources = parseVariantMetadata(row.metadata).sources ?? [];
  // Each stored span is read against the stored content: the parent's citation still names its words, and the
  // continuation's names its own, not whatever sits that far into the whole message.
  expect(sources.map((source) => [source.url, row.content.slice(source.atChars, source.endChars)])).toEqual([
    ["https://example.test/parent", PARENT_CITED],
    ["https://example.test/continuation", CONTINUATION_CITED],
  ]);
});
