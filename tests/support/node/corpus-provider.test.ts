// @subject tests/support/node/corpus-provider.ts

import { ZodError } from "zod";
import { CORPUS_EMBED_MODEL, CORPUS_EMBEDDING_VECTOR, CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createCorpusProviderExecution } from "./corpus-provider.ts";
import { expect, test } from "./fixtures.ts";

function postConversation(content: readonly object[], dimensions = CORPUS_EMBEDDING_VECTOR.length): Promise<Response> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  });
  return provider.execute(`${CORPUS_PROVIDER_ENDPOINT}/embeddings`, {
    method: "POST",
    body: JSON.stringify({
      model: CORPUS_EMBED_MODEL,
      dimensions,
      ["add_generation_prompt"]: true,
      messages: [{ role: "user", content }],
    }),
  });
}

test.each([
  { name: "empty content", content: [] },
  { name: "malformed supplied image URL", content: [{ type: "image_url", ["image_url"]: { url: "not-an-image-url" } }] },
])("physical multimodal embedding admission refuses $name", async ({ content }) => {
  await expect(postConversation(content)).rejects.toThrow(ZodError);
});

test("physical multimodal embedding admission preserves nonempty text conversations", async () => {
  const text = await postConversation([{ type: "text", text: "A nonempty embedding conversation." }]);
  expect(text.status).toBe(200);
  expect(await text.json()).toMatchObject({ model: CORPUS_EMBED_MODEL, data: [{ index: 0, embedding: [...CORPUS_EMBEDDING_VECTOR] }] });
});

test("physical multimodal embedding admission refuses a width other than the declared scripted model", async () => {
  await expect(postConversation([{ type: "text", text: "A width refusal witness." }], CORPUS_EMBEDDING_VECTOR.length + 1)).rejects.toThrow("width");
});

const SCORED_TOKENS = [
  { token: "Hel", logprob: -0.1, top: [{ token: "Hi", logprob: -2.5 }] },
  { token: "lo", logprob: -0.7, top: [] },
];

async function postScoredChat(logprobs: boolean): Promise<string> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
    completion: () => ({ text: "Hello", toolCalls: [], scoredTokens: SCORED_TOKENS }),
  });
  const reply = await provider.execute(`${CORPUS_PROVIDER_ENDPOINT}/chat/completions`, {
    method: "POST",
    body: JSON.stringify({ model: CORPUS_TEXT_MODEL, stream: true, logprobs, messages: [] }),
  });
  return await reply.text();
}

test("a scored completion streams each token's logprobs to a request that asked for them, and plain text to one that did not", async () => {
  const asked = await postScoredChat(true);
  expect(asked).toContain('"logprobs":{"content":[{"token":"Hel","logprob":-0.1,"top_logprobs":[{"token":"Hi","logprob":-2.5}]}]}');
  expect(asked).toContain('"logprobs":{"content":[{"token":"lo","logprob":-0.7,"top_logprobs":[]}]}');
  const plain = await postScoredChat(false);
  expect(plain).toContain('"content":"Hello"');
  expect(plain).not.toContain("top_logprobs");
});
