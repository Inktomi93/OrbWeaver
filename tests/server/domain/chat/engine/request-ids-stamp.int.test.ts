// @subject packages/inference/src/backends/http/request-ids.ts
// @subject packages/server/src/domain/chat/persistence/queries.ts
// A reply keeps the request ids its provider's response headers named, on the committed view and on every later read,
// so a support ticket can quote them. Only the listed headers are kept: a trace header beside them is not stored, and a
// response that names none leaves the reply with none.

import type { RequestIds } from "@orb/contracts/chat";
import type { ProviderId } from "@orb/contracts/inference";
import { builtinProvider, modelIdSchema, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicTextReply } from "@orb/testkit/node/helpers";

const REPLY = "The lamp is lit.";
const TRACE_HEADER = "x-amzn-trace-id";
const GOOGLE_STREAM_PATH = ":streamGenerateContent";

/** One streamed Google reply; the corpus answers every other request. */
function googleStream(): Response {
  const frames = [
    { candidates: [{ content: { role: "model", parts: [{ text: REPLY }] } }] },
    {
      candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
    },
  ];
  return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
}

interface WireCase {
  readonly name: string;
  readonly providerId: ProviderId;
  readonly model: string;
  /** The response headers the provider sends on the first turn. */
  readonly sent: Readonly<Record<string, string>>;
  readonly kept: RequestIds;
}

const CASES: readonly WireCase[] = [
  {
    name: "the Messages wire keeps the request-id header",
    providerId: providerIdSchema.parse("anthropic"),
    model: "claude-opus-5-5",
    sent: { "request-id": "req_011CVz1", [TRACE_HEADER]: "Root=1-trace" },
    kept: { "request-id": "req_011CVz1" },
  },
  {
    name: "the chat-completions wire keeps the x-request-id header",
    providerId: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
    model: "anthropic/claude-opus-5.5",
    sent: { "x-request-id": "req_9f2c", [TRACE_HEADER]: "Root=1-trace" },
    kept: { "x-request-id": "req_9f2c" },
  },
  {
    name: "the Google wire keeps the x-request-id header",
    providerId: providerIdSchema.parse("google"),
    model: "gemini-3.8-flash",
    sent: { "x-request-id": "req_g7", [TRACE_HEADER]: "Root=1-trace" },
    kept: { "x-request-id": "req_g7" },
  },
];

for (const wire of CASES) {
  test(`${wire.name}, and a response that names none leaves the reply with none`, async () => {
    const endpoint = builtinProvider(wire.providerId)?.baseUrl;
    if (endpoint === undefined) {
      throw new Error(`${wire.providerId} has no endpoint`);
    }
    const model = modelIdSchema.parse(wire.model);
    const provider = createCorpusProviderExecution({
      baseUrl: endpoint,
      modelIds: [model],
      embedding: CORPUS_EMBEDDING_VECTOR,
      chatText: REPLY,
      images: [],
      structuredReplies: CORPUS_STRUCTURED_REPLIES,
      anthropicMessages: () => anthropicTextReply(model, REPLY),
    });
    // Only the provider's response headers are scripted: the first turn names its request, the second names none.
    let sent: Readonly<Record<string, string>> = wire.sent;
    await using h = await createChatRoot({
      promptConfig: makePromptConfig({ params: { effort: "low" } }),
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: async (input, init) => {
        const request = new Request(input, init);
        const reply =
          request.method === "POST" && new URL(request.url).pathname.endsWith(GOOGLE_STREAM_PATH) ? googleStream() : await provider.execute(request);
        const headers = new Headers(reply.headers);
        for (const [name, value] of Object.entries(sent)) {
          headers.set(name, value);
        }
        return new Response(reply.body, { status: reply.status, headers });
      },
    });
    const credential = await h.root.services.credentials.add({ principal: h.owner, provider: wire.providerId, key: "controlled-corpus-key" });
    const connection = await h.root.services.connection.create({
      principal: h.owner,
      providerId: wire.providerId,
      credentialId: credential.id,
      baseUrl: null,
      model,
    });
    await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

    const named = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });
    sent = {};
    const unnamed = await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId });

    expect(named.messages.at(-1)?.content).toBe(REPLY);
    expect(named.messages.at(-1)?.requestIds).toEqual(wire.kept);
    expect(unnamed.messages.at(-1)?.requestIds).toBeNull();
    const listed = (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.filter((row) => row.role === "assistant");
    expect(listed.map((row) => row.requestIds)).toEqual([wire.kept, null]);
  });
}
