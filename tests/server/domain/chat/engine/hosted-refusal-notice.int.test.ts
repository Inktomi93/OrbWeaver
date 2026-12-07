// @subject packages/server/src/domain/chat/engine/engine.ts
// @subject packages/inference/src/backends/anthropic-messages/refusal.ts
// @subject packages/inference/src/backends/google/refusal.ts
// A hosted provider's own block reaches the room as the `provider_refused` notice: the wire's refusal reader lands the
// block on a runner event, the engine turns the event into a closed warning code, and the room's durable events carry
// it, beside the empty-reply refusal the turn ends in. Each case runs a plain turn first, so a notice on the refused turn is the block's and not every turn's.
import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ChatRoot } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { anthropicTextReply, messageEnd, messageStart } from "@orb/testkit/node/helpers";
import { CHAT_OP_CODES } from "#server/domain/chat/contract/errors.ts";

const ANTHROPIC_MODEL = modelIdSchema.parse("claude-fable-5-2");
const GOOGLE_MODEL = modelIdSchema.parse("gemini-3.8-flash");
const GOOGLE_STREAM_PATH = ":streamGenerateContent";

interface Wire {
  readonly name: string;
  readonly providerId: "anthropic" | "google";
  readonly model: typeof ANTHROPIC_MODEL | typeof GOOGLE_MODEL;
}

// Anthropic's classifier block is a finish with no content; Google's prompt block is a candidate-less frame carrying
// `promptFeedback.blockReason`.
const WIRES: readonly Wire[] = [
  { name: "anthropic-messages", providerId: "anthropic", model: ANTHROPIC_MODEL },
  { name: "google", providerId: "google", model: GOOGLE_MODEL },
];

function googleFrames(refused: boolean): string {
  const frames = refused
    ? [{ promptFeedback: { blockReason: "SAFETY", safetyRatings: [{ category: "HARM_CATEGORY_DANGEROUS_CONTENT", probability: "HIGH", blocked: true }] } }]
    : [
        { candidates: [{ content: { role: "model", parts: [{ text: "The lamp is lit." }] } }] },
        {
          candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
          usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
        },
      ];
  return frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("");
}

async function roomOn(wire: Wire, refuseNext: () => boolean): Promise<ChatRoot> {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("Anthropic provider has no endpoint");
  }
  const physical = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [ANTHROPIC_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    anthropicMessages: () =>
      refuseNext()
        ? [
            messageStart(ANTHROPIC_MODEL),
            ...messageEnd({ stopReason: "refusal", stopDetails: { type: "refusal", category: "cyber", explanation: "blocked under the Usage Policy" } }),
          ]
        : anthropicTextReply(ANTHROPIC_MODEL, "The lamp is lit."),
  });
  await using construction = new AsyncDisposableStack();
  const h = construction.use(
    await createChatRoot({
      promptConfig: makePromptConfig({ params: { effort: "low" } }),
      memoryEnabled: false,
      server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
      providerFetch: (input, init) => {
        const request = new Request(input, init);
        if (request.method === "POST" && new URL(request.url).pathname.endsWith(GOOGLE_STREAM_PATH)) {
          return Promise.resolve(new Response(googleFrames(refuseNext()), { headers: { "content-type": "text/event-stream" } }));
        }
        return physical.execute(request);
      },
    }),
  );
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: wire.providerId, key: "controlled-refusal-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: wire.providerId,
    credentialId: credential.id,
    baseUrl: null,
    model: wire.model,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });
  construction.move();
  return h;
}

const noticeCodes = async (h: ChatRoot): Promise<string[]> =>
  (await h.root.services.chat.replayChatEvents({ principal: h.owner, chatId: h.chatId })).flatMap(({ event }) =>
    event.type === "warning" && event.code === "provider_refused" ? [event.code] : [],
  );

test.for(WIRES)("a $name block ends in the room's provider_refused notice, and a plain turn raises none", async (wire) => {
  let refuse = false;
  await using h = await roomOn(wire, () => refuse);
  expect((await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).aborted).toBe(false);
  expect(await noticeCodes(h), "the premise: a plain turn is not refused").toEqual([]);
  refuse = true;
  // A blocked reply has no prose, so the turn is refused and writes nothing; the notice still reaches the room.
  await expect(h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).rejects.toMatchObject({ code: CHAT_OP_CODES.emptyGeneration });
  expect(await noticeCodes(h)).toEqual(["provider_refused"]);
});
