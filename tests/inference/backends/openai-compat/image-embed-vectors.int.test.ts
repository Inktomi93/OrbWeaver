// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// @subject packages/inference/src/backends/wire/embedding-decode.ts
// What an image embed writes and stores. The vLLM route is a chat-shaped body: a system row carrying the cookbook
// instruction for the side (a text query takes the query instruction or the call's own, an image or a pair the document
// one) and a user row of the input's parts. One input is one POST, an empty text input is never sent and keeps its slot as
// null, and an answer that holds no vector is refused like a count that does not match. A vector arrives as numbers or as base64 float32s: the
// packed form decodes to the same vector, one whose bytes are not whole float32s is refused, a longer MRL vector is cut and
// normalised, and any other width is refused with both widths. A model that takes an input type and states no words is
// sent `query` for text and `document` for an image. The ledger prices a text-only call from the connection's rate and
// records one that carried an image unpriced. Entry: the executor's `imageEmbed`, one scripted vLLM-style server.
import type { EmbeddingCapability, TokenPricing } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ImageEmbedInput } from "@orb/contracts/role-clients";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { DOC_INSTRUCTION, QUERY_INSTRUCTION } from "#inference/backends/wire/embedding-input.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const MODEL = "joint-embedder";
const WIDTH = 2;
const IMAGE = "data:image/png;base64,iVBORw0KGgo=";

type Embedded = number[] | string;

interface Server {
  /** One answer per POST, in order; a call past the list gets the last one. */
  readonly answers: readonly { readonly embedding?: Embedded; readonly usage?: { readonly ["prompt_tokens"]: number; readonly ["total_tokens"]: number } }[];
}

interface Spec {
  readonly embedding?: Partial<EmbeddingCapability>;
  readonly declaredFeatures?: Parameters<typeof wireConnection>[1]["declaredFeatures"];
  readonly input: ImageEmbedInput;
  readonly server?: Server;
}

const packed = (...values: number[]): string => Buffer.from(new Float32Array(values).buffer).toString("base64");

async function imageEmbed(spec: Spec): Promise<{
  readonly bodies: readonly Record<string, unknown>[];
  readonly vectors: readonly (Float32Array | null)[];
  readonly costs: readonly { readonly costUsd: number | null; readonly costProvenance: string; readonly inputModalities: readonly string[] }[];
}> {
  const bodies: Record<string, unknown>[] = [];
  const answers = spec.server?.answers ?? [{ embedding: [0.6, 0.8] }];
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json({ object: "list", data: [] });
    }
    bodies.push(z.record(z.string(), z.unknown()).parse(await request.json()));
    const answer = answers[Math.min(bodies.length, answers.length) - 1];
    return Response.json({
      object: "list",
      model: MODEL,
      data: answer?.embedding === undefined ? [] : [{ object: "embedding", index: 0, embedding: answer.embedding }],
      ...(answer?.usage === undefined ? {} : { usage: answer.usage }),
    });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "imageEmbed",
    providerId: VLLM_PROVIDER_ID,
    model: MODEL,
    baseUrl: LOCAL_URL,
    capability: {
      kind: "embedding",
      embedding: { dims: WIDTH, maxInputTokens: 2048, mrl: false, input: ["text", "image"], output: ["vector"], instructionAware: false, ...spec.embedding },
    },
    ...(spec.declaredFeatures === undefined ? {} : { declaredFeatures: spec.declaredFeatures }),
  });
  const result = await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: spec.input });
  const calls = await root.services.stats.embeddingCalls(root.ownerId);
  return {
    bodies,
    vectors: result.vectors,
    costs: calls.map(({ costUsd, costProvenance, inputModalities }) => ({ costUsd, costProvenance, inputModalities })),
  };
}

const text = (value: string): object => ({ type: "text", text: value });
const imagePart = (url: string): object => ({ type: "image_url", ["image_url"]: { url } });
const messagesOf = (instruction: string, ...parts: object[]): object => ({
  ["add_generation_prompt"]: true,
  messages: [
    { role: "system", content: [text(instruction)] },
    { role: "user", content: parts },
  ],
});

test("the vLLM body is the chat-shaped one: a text query under the query instruction or the call's own, an image or a pair under the document instruction", async () => {
  const query = await imageEmbed({ input: { kind: "text", input: "a lake at dusk" } });
  expect(query.bodies[0]).toMatchObject(messagesOf(QUERY_INSTRUCTION, text("a lake at dusk")));

  const instructed = await imageEmbed({ input: { kind: "text", input: "a lake at dusk", instruction: "Find the painting." } });
  expect(instructed.bodies[0]).toMatchObject(messagesOf("Find the painting.", text("a lake at dusk")));

  const picture = await imageEmbed({ input: { kind: "image", input: IMAGE } });
  expect(picture.bodies[0]).toMatchObject(messagesOf(DOC_INSTRUCTION, imagePart(IMAGE)));

  const pair = await imageEmbed({ input: { kind: "multimodal", input: { image: IMAGE, text: "a red square" } } });
  expect(pair.bodies[0]).toMatchObject(messagesOf(DOC_INSTRUCTION, imagePart(IMAGE), text("a red square")));

  const bare = await imageEmbed({ input: { kind: "multimodal", input: { image: IMAGE, text: "   " } } });
  expect(bare.bodies[0]).toMatchObject(messagesOf(DOC_INSTRUCTION, imagePart(IMAGE)));
  expect(JSON.stringify(bare.bodies[0])).not.toContain('"text":"   "');
});

test("several inputs are one POST each in order, and an empty text input is never sent and keeps its slot as null", async () => {
  const sent = await imageEmbed({
    input: { kind: "text", input: ["a lake", "   ", "a hill", "a field"] },
    server: { answers: [{ embedding: [3, 4] }, { embedding: [5, 12] }, { embedding: [8, 15] }] },
  });
  expect(sent.bodies).toHaveLength(3);
  expect(sent.bodies.map((body) => JSON.stringify(body))).toEqual([
    expect.stringContaining("a lake"),
    expect.stringContaining("a hill"),
    expect.stringContaining("a field"),
  ]);
  expect(sent.vectors.map((vector) => (vector === null ? null : Array.from(vector, (value) => Math.round(value * 1000) / 1000)))).toEqual([
    [0.6, 0.8],
    null,
    [0.385, 0.923],
    [0.471, 0.882],
  ]);
});

test("an answer that holds no vector is refused with the count it expected and the count it got, and stores nothing", async () => {
  const { error } = await settledProviderError(() => imageEmbed({ input: { kind: "image", input: IMAGE }, server: { answers: [{}] } }));
  expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining("expected 1, got 0") });
});

test("a base64 vector decodes to the same vector the numbers give, and bytes that are not whole float32s are refused", async () => {
  const decoded = await imageEmbed({ input: { kind: "image", input: IMAGE }, server: { answers: [{ embedding: packed(3, 4) }] } });
  expect(Array.from(decoded.vectors[0] ?? [])).toEqual([expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)]);

  // Three bytes: a truncated body, not a vector.
  const { error } = await settledProviderError(() => imageEmbed({ input: { kind: "image", input: IMAGE }, server: { answers: [{ embedding: "AQID" }] } }));
  expect(error).toMatchObject({ kind: "invalid", retryable: false });
});

test("a longer vector is cut to the stated width and normalised for an MRL model, and the same answer is refused with both widths for any other", async () => {
  const served = { answers: [{ embedding: [3, 4, 12, 84] }] };
  const cut = await imageEmbed({ embedding: { mrl: true }, input: { kind: "image", input: IMAGE }, server: served });
  expect(cut.bodies[0]).toMatchObject({ dimensions: WIDTH });
  expect(Array.from(cut.vectors[0] ?? [])).toEqual([expect.closeTo(0.6, 6), expect.closeTo(0.8, 6)]);

  const { error } = await settledProviderError(() => imageEmbed({ input: { kind: "image", input: IMAGE }, server: served }));
  expect(error).toMatchObject({ kind: "invalid", retryable: false, width: { stated: WIDTH, measured: 4 } });
});

test("a model that takes an input type and states no words is sent query for text and document for an image", async () => {
  const declaredFeatures = { imageEmbedApi: "embedding-items" } as const;
  const embedding = { takesInputType: true, imageItem: "part-array" } as const;
  const textual = await imageEmbed({ embedding, declaredFeatures, input: { kind: "text", input: "a lake at dusk" } });
  expect(textual.bodies[0]).toMatchObject({ input: ["a lake at dusk"], ["input_type"]: "query" });
  const picture = await imageEmbed({ embedding, declaredFeatures, input: { kind: "image", input: IMAGE } });
  expect(picture.bodies[0]).toMatchObject({ input: [[imagePart(IMAGE)]], ["input_type"]: "document" });
});

// A price of $2 per million input tokens.
const PRICE: TokenPricing = { inputPerMTok: 2, outputPerMTok: 0 };
const REPORTED = { ["prompt_tokens"]: 500_000, ["total_tokens"]: 500_000 };

test("a text-only image-embed call on a priced connection is estimated from its tokens, and one that carried an image is recorded unpriced", async () => {
  const declaredFeatures = { pricing: PRICE };
  const server = { answers: [{ embedding: [0.6, 0.8], usage: REPORTED }] };
  const textual = await imageEmbed({ input: { kind: "text", input: "a lake at dusk" }, declaredFeatures, server });
  expect(textual.costs).toMatchObject([{ inputModalities: ["text"], costProvenance: "estimated", costUsd: expect.closeTo(1, 12) }]);

  const picture = await imageEmbed({ input: { kind: "image", input: IMAGE }, declaredFeatures, server });
  expect(picture.costs).toMatchObject([{ inputModalities: ["image", "text"], costProvenance: "unrecorded", costUsd: null }]);
});
