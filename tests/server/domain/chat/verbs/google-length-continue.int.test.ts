// @subject packages/server/src/domain/chat/verbs/turn.ts
// @subject packages/inference/src/backends/google/chat.ts
// A Google reply the output cap cut continues through the domain's continue turn on the native route, not a backend
// loop: the continue sends the cut reply back as history and the room ends with one message whose body is the cut
// text followed by the continuation, carrying the undo snapshot.
import { builtinProvider, modelIdSchema } from "@orb/contracts/inference";
import { appendedBy, makePromptConfig, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  createChatRoot,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { z } from "zod";

const GOOGLE_MODEL = modelIdSchema.parse("gemini-3-flash");
const GOOGLE_STREAM_PATH = ":streamGenerateContent";
const CUT_TEXT = "The lamp flickered and the";
const CONTINUATION = " door swung open.";

/** One streamed Google reply: its text, then a finish frame with the vendor's own reason. */
function googleFrames(text: string, finishReason: "MAX_TOKENS" | "STOP"): string {
  const frames = [
    { candidates: [{ content: { role: "model", parts: [{ text }] } }] },
    {
      candidates: [{ content: { role: "model", parts: [] }, finishReason }],
      usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 6, totalTokenCount: 15 },
    },
  ];
  return frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("");
}

// The Gemini request body, narrowed to the turns a continue owes the vendor.
const googleBodySchema = z.object({
  contents: z.array(z.object({ role: z.string(), parts: z.array(z.object({ text: z.string().optional() }).loose()) }).loose()),
});

test("a length-cut Google reply continued by the continue turn lands as one extended message", async () => {
  const endpoint = builtinProvider("anthropic")?.baseUrl;
  if (endpoint === undefined) {
    throw new Error("Anthropic provider has no endpoint");
  }
  // The corpus answers the catalog and embedding reads; only the Google stream is scripted here.
  const physical = createCorpusProviderExecution({
    baseUrl: endpoint,
    modelIds: [],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    images: [],
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
  });
  const replies = [googleFrames(CUT_TEXT, "MAX_TOKENS"), googleFrames(CONTINUATION, "STOP")];
  const bodies: string[] = [];
  await using h = await createChatRoot({
    promptConfig: makePromptConfig({ params: { effort: "low" } }),
    memoryEnabled: false,
    server: { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } },
    providerFetch: async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "POST" && new URL(request.url).pathname.endsWith(GOOGLE_STREAM_PATH)) {
        bodies.push(await request.text());
        const reply = replies.shift();
        if (reply === undefined) {
          throw new Error("the Google stream was asked for more replies than the case scripts");
        }
        return new Response(reply, { headers: { "content-type": "text/event-stream" } });
      }
      return await physical.execute(request);
    },
  });
  const credential = await h.root.services.credentials.add({ principal: h.owner, provider: "google", key: "controlled-continue-key" });
  const connection = await h.root.services.connection.create({
    principal: h.owner,
    providerId: "google",
    credentialId: credential.id,
    baseUrl: null,
    model: GOOGLE_MODEL,
  });
  await h.caller.connection.setBinding({ task: "chat", connectionId: connection.id });

  const cut = (await h.root.services.chat.generate({ principal: h.owner, chatId: h.chatId })).messages.at(-1);
  if (cut === undefined) {
    throw new Error("the cut turn committed no reply");
  }
  expect(cut.content).toBe(CUT_TEXT);
  expect(cut.finishReason).toBe("length");
  expect(cut.hasContinuation).toBe(false);

  const { outcome: continued, newest } = await appendedBy(bodies, () =>
    h.root.services.chat.continueTurn({ principal: h.owner, chatId: h.chatId, messageId: cut.id }),
  );

  // The continue sent the cut reply back as the model's own turn, so the vendor continues from its text.
  const sent = googleBodySchema.parse(JSON.parse(newest));
  const modelTurns = sent.contents.filter((turn) => turn.role === "model");
  expect(
    modelTurns
      .at(-1)
      ?.parts.map((part) => part.text)
      .join(""),
  ).toBe(CUT_TEXT);

  const listed = (await h.root.services.chat.listMessages({ principal: h.owner, chatId: h.chatId })).messages.filter((row) => row.role === "assistant");
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({ id: cut.id, content: CUT_TEXT + CONTINUATION, finishReason: "stop", hasContinuation: true });
  expect(continued.messages.at(-1)).toMatchObject({ id: cut.id, content: CUT_TEXT + CONTINUATION });
});
