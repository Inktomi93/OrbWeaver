// @subject packages/inference/src/backends/openai-compat/embed.ts
// @subject packages/inference/src/backends/wire/embedding-input.ts
// @subject packages/inference/src/backends/wire/embedding-cost.ts
// What an embed call on the openai-compat wire writes and stores. The text each input embeds as is the scaffold the
// model's row names (`chatml`, `gemini-retrieval`) around the input and the call's side and instruction. A vector the
// server returns wider than the stated width is cut only for an MRL model (the prefix is a valid shorter embedding)
// and normalised; every other width mismatch is refused with both widths, never padded or cut into the wrong space.
// The call's ledger row is priced from the connection's declared rate over the reported tokens, plus the per-request
// fee, and is recorded unpriced when no price or no count stands behind it. Entry: the executor's `embed`, one scripted
// vLLM-style server.
import type { EmbeddingCapability, EmbedInputType, TokenPricing } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { EmbeddingCallRow } from "@orb/contracts/stats";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { DOC_INSTRUCTION, QUERY_INSTRUCTION } from "#inference/backends/wire/embedding-input.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const MODEL = "scaffolded-embedder";
const MEMORY = "The keeper wound the orrery at dusk.";
const WIDTH = 2;
const requestSchema = z.looseObject({ input: z.array(z.string()), dimensions: z.number().optional() });

interface Served {
  /** The server's one vector; absent, a unit-length pair. */
  readonly vector?: readonly number[];
  /** The usage block it reports; absent, none at all. */
  readonly usage?: { readonly ["prompt_tokens"]: number; readonly ["total_tokens"]: number };
  /** The model id it reports serving; absent, the asked model. */
  readonly model?: string;
}

interface Driven {
  readonly requests: readonly z.infer<typeof requestSchema>[];
  readonly vectors: readonly (Float32Array | null)[];
  readonly call: EmbeddingCallRow;
}

interface Embed {
  readonly embedding?: Partial<EmbeddingCapability>;
  readonly inputType?: EmbedInputType;
  readonly instruction?: string;
  readonly dimensions?: number;
  readonly pricing?: TokenPricing;
  readonly served?: Served;
}

function capabilityOf(spec: Embed): { readonly kind: "embedding"; readonly embedding: EmbeddingCapability } {
  return {
    kind: "embedding",
    embedding: { dims: WIDTH, maxInputTokens: 2048, mrl: false, input: ["text"], output: ["vector"], instructionAware: false, ...spec.embedding },
  };
}

async function embed(spec: Embed): Promise<Driven> {
  const requests: z.infer<typeof requestSchema>[] = [];
  const served = spec.served ?? {};
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [] });
    }
    requests.push(requestSchema.parse(await request.json()));
    return Response.json({
      object: "list",
      model: served.model ?? MODEL,
      data: [{ object: "embedding", index: 0, embedding: served.vector ?? [0.6, 0.8] }],
      ...(served.usage === undefined ? {} : { usage: served.usage }),
    });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: VLLM_PROVIDER_ID,
    model: MODEL,
    baseUrl: LOCAL_URL,
    capability: capabilityOf(spec),
    ...(spec.pricing === undefined ? {} : { declaredFeatures: { pricing: spec.pricing } }),
  });
  const result = await root.app.runtime.executor.embed({
    signal: new AbortController().signal,
    connection,
    input: MEMORY,
    ...(spec.inputType === undefined ? {} : { inputType: spec.inputType }),
    ...(spec.instruction === undefined ? {} : { instruction: spec.instruction }),
    ...(spec.dimensions === undefined ? {} : { dimensions: spec.dimensions }),
  });
  const [call] = await root.services.stats.embeddingCalls(root.ownerId);
  return { requests, vectors: result.vectors, call: present(call) };
}

const sentText = (driven: Driven): string => driven.requests[0]?.input[0] ?? "";

const chatMl = (instruction: string): string => `<|im_start|>system\n${instruction}<|im_end|>\n<|im_start|>user\n${MEMORY}<|im_end|>\n<|im_start|>assistant\n`;

test("a chatml model embeds each input inside the conversation it was trained on, the call's side picking the cookbook instruction and a stated one replacing it", async () => {
  const embedding = { promptScaffold: "chatml" } as const;
  expect(sentText(await embed({ embedding }))).toBe(chatMl(DOC_INSTRUCTION));
  expect(sentText(await embed({ embedding, inputType: "query" }))).toBe(chatMl(QUERY_INSTRUCTION));
  expect(sentText(await embed({ embedding, inputType: "query", instruction: "Find the scene." }))).toBe(chatMl("Find the scene."));
});

test("a gemini-retrieval model embeds a document as a titled text and a query as a task, the stated instruction naming the task and a document ignoring it", async () => {
  const embedding = { promptScaffold: "gemini-retrieval" } as const;
  expect(sentText(await embed({ embedding }))).toBe(`title: none | text: ${MEMORY}`);
  expect(sentText(await embed({ embedding, inputType: "query" }))).toBe(`task: search result | query: ${MEMORY}`);
  expect(sentText(await embed({ embedding, inputType: "query", instruction: "code retrieval" }))).toBe(`task: code retrieval | query: ${MEMORY}`);
  expect(sentText(await embed({ embedding, instruction: "code retrieval" }))).toBe(`title: none | text: ${MEMORY}`);
});

test("a model that states no scaffold and is not instruction-aware embeds the input as written", async () => {
  expect(sentText(await embed({ instruction: "Find the scene." }))).toBe(MEMORY);
});

test("a vector longer than the asked width is cut to it and normalised for an MRL model, and the same answer is refused with both widths for any other", async () => {
  const served = { vector: [3, 4, 12, 84] };
  const cut = await embed({ embedding: { mrl: true }, dimensions: WIDTH, served });
  expect(cut.requests[0]?.dimensions).toBe(WIDTH);
  expect(Array.from(cut.vectors[0] ?? [])).toEqual([expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)]);

  const { error } = await settledProviderError(() => embed({ served }));
  expect(error).toMatchObject({ kind: "invalid", retryable: false, width: { stated: WIDTH, measured: 4 } });
});

test("a vector shorter than the stated width is refused with both widths, MRL or not, never padded", async () => {
  for (const mrl of [false, true]) {
    const { error } = await settledProviderError(() => embed({ embedding: { mrl }, dimensions: WIDTH, served: { vector: [1] } }));
    expect(error, `mrl ${String(mrl)}`).toMatchObject({ kind: "invalid", retryable: false, width: { stated: WIDTH, measured: 1 } });
  }
});

// A price of $2 per million input tokens and a $0.002 fee on each request.
const PRICE: TokenPricing = { inputPerMTok: 2, outputPerMTok: 0, perRequestUsd: 0.002 };
const REPORTED = { ["prompt_tokens"]: 500_000, ["total_tokens"]: 500_000 };

test("a call on a priced connection is recorded as the rate over its reported tokens plus the request fee, estimated", async () => {
  const { call } = await embed({ pricing: PRICE, served: { usage: REPORTED } });
  // 500,000 tokens at $2 per million is $1, and the one request's $0.002.
  expect(call).toMatchObject({ totalTokens: 500_000, costProvenance: "estimated", costUsd: expect.closeTo(1.002, 12) });

  const noFee = await embed({ pricing: { inputPerMTok: 2, outputPerMTok: 0 }, served: { usage: REPORTED } });
  expect(noFee.call).toMatchObject({ costProvenance: "estimated", costUsd: expect.closeTo(1, 12) });
});

test("a call with no price, or no reported token count under a price, is recorded unpriced rather than as zero", async () => {
  const unpriced = await embed({ served: { usage: REPORTED } });
  expect(unpriced.call).toMatchObject({ totalTokens: 500_000, costProvenance: "unrecorded", costUsd: null });

  const uncounted = await embed({ pricing: PRICE });
  expect(uncounted.call).toMatchObject({ totalTokens: null, costProvenance: "unrecorded", costUsd: null });
});

test("the model id a server reports serving is stored on the call's ledger row with a credential it echoes scrubbed out", async () => {
  const echoedKey = ["sk", "served", "0".repeat(16)].join("-");
  const { call } = await embed({ served: { model: `${MODEL} ${echoedKey}` } });
  // The server's own word survives, so a scrub that blanked the field fails here.
  expect(call.servedModel).toContain(MODEL);
  expect(call.servedModel).not.toContain(echoedKey);
});
