// @subject packages/inference/src/backends/google/embed.ts
// What a Google embed call sends and what it accepts back. It asks the retrieval task type the curated row names and
// the width an MRL model is cut to, sends one `embedContent` per lone input and `batchEmbedContents` beyond it, split
// at the SDK's per-call ceiling with every vector back in its input's place, and sends an image as inline bytes or a
// typed file URI. An input past the model's window is cut and logged. An answer with too few vectors, or one the
// wrong width, is refused rather than stored in the wrong place or the wrong space. Entry: the executor's `embed` and
// `imageEmbed`, Google's host scripted.
// Model ids: gemini-embedding-001 stays beside gemini-embedding-2, because the two answer with different usage and width and the case reads both.
import { ProviderError } from "@orb/inference";
import { estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { EMBED_CLAMPED_EVENT } from "#inference/contract/provider-events.ts";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const TEXT_MODEL = "gemini-embedding-001";
// The curated `gemini-embedding-001` row's window and full width.
const TEXT_MODEL_WINDOW = 2048;
const FULL_WIDTH = 3072;
const IMAGE_MODEL = "gemini-embedding-2";
const WIDTH = 4;
// The installed `@ai-sdk/google@4.0.133` embedding model's `maxEmbeddingsPerCall`.
const SDK_PER_CALL = 100;
const PNG_BYTES = "iVBORw0KGgo=";
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES}`;
const PNG_URL = "https://images.example.test/orb.v2.png";
const JPEG_URL = "https://images.example.test/orb.JPG";
const LOG_SCAN_LIMIT = 500;

const requestSchema = z.looseObject({
  content: z.looseObject({ parts: z.array(z.looseObject({ text: z.string().optional() })) }),
  taskType: z.string().optional(),
  outputDimensionality: z.number().optional(),
});
const batchSchema = z.object({ requests: z.array(requestSchema) });
type EmbedBody = z.infer<typeof requestSchema>;

interface Sent {
  readonly method: string;
  /** Each embedded input's request: one for `embedContent`, one per input for `batchEmbedContents`. */
  readonly requests: readonly EmbedBody[];
}

interface Answer {
  /** Every vector's length; absent, the 4-wide ordinal vector. */
  readonly width?: number;
  /** How many of a batch's vectors the answer leaves off its end. */
  readonly short?: number;
}

function textOf(request: EmbedBody): string {
  return request.content.parts[0]?.text ?? "";
}

/** The vector Google answers for an input: its ordinal on the first axis over a unit second axis, so a vector out of
 *  place is seen after the backend normalises it. */
function vectorFor(text: string, width: number): number[] {
  const ordinal = Number(/item (\d+)/u.exec(text)?.[1] ?? "0");
  return Array.from({ length: width }, (_, index) => [ordinal + 1, 1][index] ?? 0);
}

/** Google's embed host, recording each call's method and requests. */
function embedHost(sent: Sent[], answer: Answer = {}): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const method = new URL(request.url).pathname.split(":").at(-1) ?? "";
    const body: unknown = await request.json();
    const requests = method === "batchEmbedContents" ? batchSchema.parse(body).requests : [requestSchema.parse(body)];
    sent.push({ method, requests });
    const vectors = requests.map((one) => ({ values: vectorFor(textOf(one), answer.width ?? WIDTH) }));
    return Response.json(method === "batchEmbedContents" ? { embeddings: vectors.slice(0, vectors.length - (answer.short ?? 0)) } : { embedding: vectors[0] });
  };
}

test("an embed asks the curated row's retrieval task type for its side and the MRL width, on one embedContent call", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent) });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model: TEXT_MODEL });
  const signal = new AbortController().signal;
  await root.app.runtime.executor.embed({ signal, connection, input: "item 0", inputType: "query", dimensions: WIDTH });
  await root.app.runtime.executor.embed({ signal, connection, input: "item 0", inputType: "document", dimensions: WIDTH });
  expect(sent.map(({ method, requests }) => ({ method, taskType: requests[0]?.taskType, outputDimensionality: requests[0]?.outputDimensionality }))).toEqual([
    { method: "embedContent", taskType: "RETRIEVAL_QUERY", outputDimensionality: WIDTH },
    { method: "embedContent", taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: WIDTH },
  ]);
});

test("inputs past the per-call ceiling split into calls, and every vector lands in its own input's place", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent) });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model: TEXT_MODEL });
  const input = Array.from({ length: SDK_PER_CALL + 1 }, (_, index) => `item ${String(index)}`);
  const result = await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input, dimensions: WIDTH });
  expect(sent.map((call) => ({ method: call.method, count: call.requests.length }))).toEqual([
    { method: "batchEmbedContents", count: SDK_PER_CALL },
    { method: "embedContent", count: 1 },
  ]);
  const ordinals = result.vectors.map((vector) => (vector === null ? null : Math.round((vector[0] ?? 0) / (vector[1] ?? 1)) - 1));
  expect(ordinals).toEqual(input.map((_, index) => index));
});

test("an input past the model's window is sent cut to it, and the cut is logged against the input's length", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent), logLevel: "warn" });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model: TEXT_MODEL });
  const long = "The keeper of the orbital ledger weighs every harbor witness. ".repeat(400);
  const signal = new AbortController().signal;
  await root.app.runtime.executor.embed({ signal, connection, input: long, dimensions: WIDTH });
  await root.app.runtime.executor.embed({ signal, connection, input: "item 0", dimensions: WIDTH });
  const sentText = textOf(sent[0]?.requests[0] ?? { content: { parts: [] } });
  expect(sentText.length).toBeLessThan(long.length);
  expect(estimateTokens(sentText)).toBeLessThanOrEqual(safeTokenWindow(TEXT_MODEL_WINDOW));
  const clampLogs = root.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(EMBED_CLAMPED_EVENT));
  expect(clampLogs, "one cut, logged against the long input; the short input logs none").toEqual([expect.stringContaining(`"chars":${String(long.length)}`)]);
});

test("a batch answer with fewer vectors than inputs is refused, and a short input set is a positive control", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent, { short: 1 }) });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model: TEXT_MODEL });
  const signal = new AbortController().signal;
  const { error } = await settledProviderError(() => root.app.runtime.executor.embed({ signal, connection, input: ["item 0", "item 1"], dimensions: WIDTH }));
  expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining("expected 2, got 1") });
  const lone = await root.app.runtime.executor.embed({ signal, connection, input: "item 0", dimensions: WIDTH });
  expect(lone.vectors).toHaveLength(1);
});

test("an MRL model's vector wider than the asked width is cut to it, as the connection's space width rules", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent, { width: FULL_WIDTH }) });
  const connection = await wireConnection(root, { task: "embed", providerId: "google", model: TEXT_MODEL });
  const { vectors } = await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: "item 0", dimensions: WIDTH });
  expect(vectors[0]).toHaveLength(WIDTH);
});

test("an image embeds as inline bytes, a typed URL as a file URI, and a pair leads with its text", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent, { width: FULL_WIDTH }) });
  const connection = await wireConnection(root, { task: "imageEmbed", providerId: "google", model: IMAGE_MODEL });
  const signal = new AbortController().signal;
  await root.app.runtime.executor.imageEmbed({ signal, connection, input: { kind: "image", input: [PNG_DATA_URL, PNG_URL, JPEG_URL] } });
  await root.app.runtime.executor.imageEmbed({ signal, connection, input: { kind: "multimodal", input: { text: "an orb", image: PNG_DATA_URL } } });
  const [images, pair] = sent;
  expect(images?.method).toBe("batchEmbedContents");
  expect(images?.requests.map((request) => request.content)).toEqual([
    { role: "user", parts: [{ inlineData: { mimeType: "image/png", data: PNG_BYTES } }] },
    { role: "user", parts: [{ fileData: { fileUri: PNG_URL, mimeType: "image/png" } }] },
    { role: "user", parts: [{ fileData: { fileUri: JPEG_URL, mimeType: "image/jpeg" } }] },
  ]);
  expect(
    images?.requests.map((request) => request.taskType),
    "a row with no retrieval task type asks none",
  ).toEqual([undefined, undefined, undefined]);
  expect(pair).toMatchObject({
    method: "embedContent",
    requests: [{ content: { parts: [{ text: "an orb" }, { inlineData: { mimeType: "image/png", data: PNG_BYTES } }] } }],
  });
});

test("an image URL with no image extension is refused before any call", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent) });
  const connection = await wireConnection(root, { task: "imageEmbed", providerId: "google", model: IMAGE_MODEL });
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.imageEmbed({
      signal: new AbortController().signal,
      connection,
      input: { kind: "image", input: "https://images.example.test/orb" },
    }),
  );
  expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining("typed image URL") });
  expect(sent, "the refusal is decided before Google is called").toEqual([]);
});

test("image bytes the image transform cannot decode leave as a typed provider error before any call, and a decodable image is a positive control", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent, { width: FULL_WIDTH }) });
  const connection = await wireConnection(root, { task: "imageEmbed", providerId: "google", model: IMAGE_MODEL });
  const signal = new AbortController().signal;
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.imageEmbed({ signal, connection, input: { kind: "image", input: new TextEncoder().encode("not an image") } }),
  );
  expect(error).toBeInstanceOf(ProviderError);
  expect(sent, "the refusal is decided before Google is called").toEqual([]);
  const decoded = await root.app.runtime.executor.imageEmbed({ signal, connection, input: { kind: "image", input: PNG_DATA_URL } });
  expect(decoded.vectors).toHaveLength(1);
});

test("a text query on the multimodal model is sent in the model's retrieval scaffold", async () => {
  const sent: Sent[] = [];
  await using root = await createRuntimeRoot({ providerFetch: embedHost(sent, { width: FULL_WIDTH }) });
  const connection = await wireConnection(root, { task: "imageEmbed", providerId: "google", model: IMAGE_MODEL });
  await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "text", input: "an orb" } });
  expect(sent.map(({ requests }) => requests.map(textOf))).toEqual([["task: search result | query: an orb"]]);
});
