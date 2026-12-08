// @subject packages/server/src/domain/chat/verbs/read.ts
// The chat's two context readouts, the transcript divider's fit (`previewContextFit`) and the Preview tab's budget
// (`previewAssembly`), name how the fit counted their figures: measured where the bound route's tokenize endpoint
// answered, the estimate where the route has none. Each reads the counter of the connection the room is bound to,
// through the composed server; only the provider's HTTP edge is scripted.

import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createChatRoot,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import { CORE_ROOM_GROUP } from "../engine/core-physical.ts";

const BOX = "http://127.0.0.1:8000/v1";
const WINDOW = 8192;
const MEASURED = "endpoint" satisfies TokenCountMechanism;
const ESTIMATED = "quad-chars" satisfies TokenCountMechanism;
const TOKENIZE_PATH = "/tokenize";

/** The corpus answers everything but the tokenize route, which counts one token per word. */
async function room(): Promise<ChatRoot> {
  const corpus = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "No unplanned foreground reply.",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createChatRoot({
    memoryEnabled: false,
    group: CORE_ROOM_GROUP,
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith(TOKENIZE_PATH)) {
        const body: unknown = await request.json();
        const prompt = typeof body === "object" && body !== null && "prompt" in body && typeof body.prompt === "string" ? body.prompt : "";
        return Response.json({ tokens: prompt.split(" ").map((_word, at) => at) });
      }
      return await corpus.execute(request);
    },
  });
}

async function bind(h: ChatRoot, providerId: typeof VLLM_PROVIDER_ID | typeof CUSTOM_OPENAI_PROVIDER_ID): Promise<void> {
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId,
    credentialId: null,
    baseUrl: BOX,
    model: CORPUS_TEXT_MODEL,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: WINDOW } }, server: { detectServer: false } },
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
}

async function readouts(h: ChatRoot): Promise<{ divider: unknown; preview: unknown }> {
  const signal = new AbortController().signal;
  const fit = await h.root.services.chat.previewContextFit({ principal: h.owner, chatId: h.chatId, signal });
  const assembly = await h.root.services.chat.previewAssembly({ principal: h.owner, chatId: h.chatId, signal });
  return { divider: "unbound" in fit ? fit : fit.countMechanism, preview: assembly.budget.countMechanism };
}

test("a room bound to a route whose tokenize endpoint answers reads both context readouts as measured", async () => {
  await using h = await room();
  await bind(h, VLLM_PROVIDER_ID);
  expect(await readouts(h)).toEqual({ divider: MEASURED, preview: MEASURED });
});

test("a room bound to a route with no tokenize endpoint reads both context readouts as the estimate", async () => {
  await using h = await room();
  await bind(h, CUSTOM_OPENAI_PROVIDER_ID);
  expect(await readouts(h)).toEqual({ divider: ESTIMATED, preview: ESTIMATED });
});
