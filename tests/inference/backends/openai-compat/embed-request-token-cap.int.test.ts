// @subject packages/contracts/src/inference/builtin-providers.ts
// OpenAI caps the inputs of one embeddings request at 300,000 tokens together and refuses the whole request past it
// (`docs/law/openai-api-surface-replies.md`, Embeddings). Long inputs on the built-in OpenAI row split into requests under that
// cap, so every input still gets its vector.
import type { Capability } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

/** OpenAI's per-request ceiling, as the vendor counts it. */
const VENDOR_REQUEST_TOKENS = 300_000;
/** The probe's batch: 128 inputs whose tokens together pass the ceiling (`embed-128x2400` in the law's probe record). */
const INPUTS = 128;
const WORDS_PER_INPUT = 3000;
const embedBodySchema = z.object({ input: z.array(z.string()) });

/** The vendor's count of one input: this text is one token per word. */
function vendorTokens(text: string): number {
  return text.split(" ").length;
}

test("long inputs on the OpenAI row split into requests under the vendor's request token cap, and each gets a vector", async () => {
  const sent: number[] = [];
  const openAi = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const { input: texts } = embedBodySchema.parse(await new Request(input, init).json());
    const tokens = texts.reduce((sum, text) => sum + vendorTokens(text), 0);
    sent.push(tokens);
    if (tokens > VENDOR_REQUEST_TOKENS) {
      const message = `Requested ${tokens} tokens, max ${VENDOR_REQUEST_TOKENS} tokens per request`;
      return Response.json({ error: { message, type: "max_tokens_per_request", param: null, code: "max_tokens_per_request" } }, { status: 400 });
    }
    const data = texts.map((_text, index) => ({ object: "embedding", index, embedding: [0.6, 0.8] }));
    return Response.json({ object: "list", model: "text-embedding-3-small", data, usage: { ["prompt_tokens"]: tokens, ["total_tokens"]: tokens } });
  };
  await using root = await createRuntimeRoot({ providerFetch: openAi });
  const capability: Capability = {
    kind: "embedding",
    embedding: { dims: 2, maxInputTokens: 8192, mrl: false, input: ["text"], output: ["vector"], instructionAware: false },
  };
  const connection = await wireConnection(root, { task: "embed", providerId: OPENAI_PROVIDER_ID, model: "text-embedding-3-small", baseUrl: null, capability });
  const texts = Array.from({ length: INPUTS }, (_value, i) => `input ${String(i)} ${"word ".repeat(WORDS_PER_INPUT - 2).trim()}`);

  const { vectors } = await root.app.runtime.executor.embed({ connection, input: texts, signal: new AbortController().signal });

  expect(vectors).toHaveLength(INPUTS);
  // The control: the inputs split into several requests, so the cap was in play and the vendor's 400 path stayed unused.
  expect(sent.length).toBeGreaterThan(1);
  expect(Math.max(...sent)).toBeLessThanOrEqual(VENDOR_REQUEST_TOKENS);
});
