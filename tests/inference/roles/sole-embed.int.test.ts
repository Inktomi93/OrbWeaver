// @subject packages/inference/src/backends/openai-compat/embed.ts
// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// @subject packages/inference/src/backends/google/embed.ts
// @subject packages/inference/src/backends/local-light/tasks.ts
// @subject packages/inference/src/backends/wire/embedding-input.ts
// One text that is not blank embeds through the executor's `embedSole` and `imageEmbedSole` into its one vector, parsed out
// of the reply by each wire's backend, the same vector the general embed puts in its first slot. A reply that holds no
// vector for it, several, or a vector of the wrong width is refused by name, never answered with an empty slot. Entry: the
// executor's sole embeds, one scripted server per wire.
import type { EmbeddingCapability } from "@orb/contracts/inference";
import { LOCAL_LIGHT_SEED_ROWS, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { nonBlankLiteral } from "@orb/kit/strings";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, runtimeConnection, wireConnection } from "./runtime.fixtures.ts";

const TEXT = nonBlankLiteral("The keeper wound the orrery at dusk.");
const LOCAL_URL = "http://box.local:8080/v1";
const WIDTH = 2;
const UNIT_PAIR = [0.6, 0.8] as const;
const GOOGLE_MODEL = "gemini-embedding-001";
const GOOGLE_IMAGE_MODEL = "gemini-embedding-2";
const GOOGLE_WIDTH = 4;
const GOOGLE_IMAGE_WIDTH = 3072;

const signal = (): AbortSignal => new AbortController().signal;
type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

function expectUnitPair(vector: Float32Array): void {
  expect(vector).toHaveLength(WIDTH);
  expect(vector[0]).toBeCloseTo(UNIT_PAIR[0], 5);
  expect(vector[1]).toBeCloseTo(UNIT_PAIR[1], 5);
}

/** A vLLM-style embeddings server answering `data`, so a case states what the reply holds. */
function vllmServing(data: readonly { readonly index: number; readonly embedding: readonly number[] }[]): typeof fetch {
  return (input, init) => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Promise.resolve(Response.json({ object: "list", data: [] }));
    }
    return Promise.resolve(Response.json({ object: "list", model: "sole-embedder", data: data.map((item) => ({ object: "embedding", ...item })) }));
  };
}

const capability: { readonly kind: "embedding"; readonly embedding: EmbeddingCapability } = {
  kind: "embedding",
  embedding: { dims: WIDTH, maxInputTokens: 2048, mrl: false, input: ["text", "image"], output: ["vector"], instructionAware: false },
};

const ONE_ITEM = [{ index: 0, embedding: UNIT_PAIR }];
const TWO_ITEMS = [...ONE_ITEM, { index: 1, embedding: [0.8, 0.6] }];

test("an openai-compat sole embed answers the vector the general embed holds in its first slot, and a reply with none or several is refused", async () => {
  {
    await using root = await createRuntimeRoot({ providerFetch: vllmServing(ONE_ITEM) });
    const connection = await root.app.runtime.executor.embedSole({ signal: signal(), connection: await vllmEmbed(root), input: TEXT });
    const general = await root.app.runtime.executor.embed({ signal: signal(), connection: await vllmEmbed(root), input: TEXT });
    expectUnitPair(connection.vectors[0]);
    expect(Array.from(connection.vectors[0])).toEqual(Array.from(general.vectors[0] ?? []));
  }
  for (const [data, got] of [
    [[], 0],
    [TWO_ITEMS, 2],
  ] as const) {
    await using root = await createRuntimeRoot({ providerFetch: vllmServing(data) });
    const { error } = await settledProviderError(async () =>
      root.app.runtime.executor.embedSole({ signal: signal(), connection: await vllmEmbed(root), input: TEXT }),
    );
    expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining(`expected 1, got ${String(got)}`) });
  }
});

function vllmImage(root: Root): ReturnType<typeof wireConnection<"imageEmbed">> {
  return wireConnection(root, { task: "imageEmbed", providerId: VLLM_PROVIDER_ID, model: "sole-embedder", baseUrl: LOCAL_URL, capability });
}

async function vllmEmbed(root: Root): Promise<Awaited<ReturnType<typeof wireConnection<"embed">>>> {
  return await wireConnection(root, { task: "embed", providerId: VLLM_PROVIDER_ID, model: "sole-embedder", baseUrl: LOCAL_URL, capability });
}

test("an openai-compat sole image-space embed answers its one vector, and a reply with none or several is refused", async () => {
  {
    await using root = await createRuntimeRoot({ providerFetch: vllmServing(ONE_ITEM) });
    const connection = await vllmImage(root);
    const sole = await root.app.runtime.executor.imageEmbedSole({ signal: signal(), connection, input: { kind: "text", input: TEXT } });
    expectUnitPair(sole.vectors[0]);
  }
  for (const [data, got] of [
    [[], 0],
    [TWO_ITEMS, 2],
  ] as const) {
    await using root = await createRuntimeRoot({ providerFetch: vllmServing(data) });
    const connection = await vllmImage(root);
    const { error } = await settledProviderError(() =>
      root.app.runtime.executor.imageEmbedSole({ signal: signal(), connection, input: { kind: "text", input: TEXT } }),
    );
    expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining(`expected 1, got ${String(got)}`) });
  }
});

/** Google's embed host: one `embedContent` answer of `width` values, or none when `width` is null. */
function googleServing(width: number | null): typeof fetch {
  return () => Promise.resolve(Response.json(width === null ? {} : { embedding: { values: Array.from({ length: width }, (_, index) => [3, 4][index] ?? 0) } }));
}

function expectGoogleVector(vector: Float32Array, width: number): void {
  expect(vector).toHaveLength(width);
  // (3, 4, 0, ...) as the host answers, normalised: the first axis carries 3/5 of the unit, the second 4/5.
  expect(vector[0]).toBeCloseTo(0.6, 5);
  expect(vector[1]).toBeCloseTo(0.8, 5);
}

test("a google sole embed answers its one vector at the asked width, and a wider one or none is refused", async () => {
  {
    await using root = await createRuntimeRoot({ providerFetch: googleServing(2) });
    const connection = await wireConnection(root, { task: "embed", providerId: "google", model: GOOGLE_MODEL });
    const sole = await root.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT, dimensions: 2 });
    expectGoogleVector(sole.vectors[0], 2);
  }
  await using wide = await createRuntimeRoot({ providerFetch: googleServing(GOOGLE_WIDTH + 1) });
  const wideConnection = await wireConnection(wide, { task: "embed", providerId: "google", model: GOOGLE_MODEL });
  const refusedWide = await settledProviderError(() =>
    wide.app.runtime.executor.embedSole({ signal: signal(), connection: wideConnection, input: TEXT, dimensions: GOOGLE_WIDTH }),
  );
  expect(refusedWide.error).toMatchObject({ kind: "invalid", retryable: false, width: { stated: GOOGLE_WIDTH, measured: GOOGLE_WIDTH + 1 } });
  await using empty = await createRuntimeRoot({ providerFetch: googleServing(null) });
  const emptyConnection = await wireConnection(empty, { task: "embed", providerId: "google", model: GOOGLE_MODEL });
  const refusedNone = await settledProviderError(() =>
    empty.app.runtime.executor.embedSole({ signal: signal(), connection: emptyConnection, input: TEXT, dimensions: GOOGLE_WIDTH }),
  );
  expect(refusedNone.error).toMatchObject({ message: expect.stringContaining("Invalid JSON response") });
});

test("a google sole image-space embed answers its one vector, and a vector of the wrong width is refused", async () => {
  {
    await using root = await createRuntimeRoot({ providerFetch: googleServing(GOOGLE_IMAGE_WIDTH) });
    const connection = await wireConnection(root, { task: "imageEmbed", providerId: "google", model: GOOGLE_IMAGE_MODEL });
    const sole = await root.app.runtime.executor.imageEmbedSole({ signal: signal(), connection, input: { kind: "text", input: TEXT } });
    expectGoogleVector(sole.vectors[0], GOOGLE_IMAGE_WIDTH);
  }
  await using narrow = await createRuntimeRoot({ providerFetch: googleServing(GOOGLE_WIDTH) });
  const connection = await wireConnection(narrow, { task: "imageEmbed", providerId: "google", model: GOOGLE_IMAGE_MODEL });
  const { error } = await settledProviderError(() =>
    narrow.app.runtime.executor.imageEmbedSole({ signal: signal(), connection, input: { kind: "text", input: TEXT } }),
  );
  expect(error).toMatchObject({ kind: "invalid", retryable: false, width: { stated: GOOGLE_IMAGE_WIDTH, measured: GOOGLE_WIDTH } });
});

interface Asked {
  texts: readonly string[];
  clipTexts: readonly string[];
}

/** A scripted local-light model: each call answers `answer` vectors of `width`, so a case states how many come back. */
function localCache(asked: Asked, width: () => number, answer: number): LocalLightModelCache {
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  const vectors = (): Float32Array[] => Array.from({ length: answer }, () => new Float32Array(width()).fill(1));
  return {
    embedTexts: (_model, texts): Promise<Float32Array[]> => {
      asked.texts = texts;
      return Promise.resolve(vectors());
    },
    embedClipTexts: (_model, texts): Promise<Float32Array[]> => {
      asked.clipTexts = texts;
      return Promise.resolve(vectors());
    },
    scorePairs: unscripted,
    embedImages: unscripted,
    preload: () => Promise.resolve(),
    loadFailed: () => false,
  };
}

function expectUnitFill(vector: Float32Array, width: number): void {
  expect(vector).toHaveLength(width);
  // Every axis answered 1, so the unit vector carries 1/sqrt(width) on each.
  expect(vector[0]).toBeCloseTo(1 / Math.sqrt(width), 5);
  expect(vector[width - 1]).toBeCloseTo(1 / Math.sqrt(width), 5);
}

test("a local-light sole embed answers the one vector its model computes for the text, and a model that answers two is refused", async () => {
  const asked: Asked = { texts: [], clipTexts: [] };
  let width = 0;
  {
    await using root = await createRuntimeRoot({ localLightCache: localCache(asked, () => width, 1) });
    const connection = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
    if (connection.capability.kind !== "embedding") {
      throw new Error("the local-light embed connection did not resolve an embedding capability");
    }
    width = connection.capability.embedding.dims;
    const sole = await root.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT });
    expectUnitFill(sole.vectors[0], width);
    expect(asked.texts).toEqual([TEXT]);
  }
  await using two = await createRuntimeRoot({ localLightCache: localCache(asked, () => width, 2) });
  const connection = await runtimeConnection(two, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  const { error } = await settledProviderError(() => two.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT }));
  expect(error).toMatchObject({ message: expect.stringContaining("wrong vector count") });
});

test("a local-light sole image-space embed answers the one vector the clip text tower computes, and a tower that answers two is refused", async () => {
  const asked: Asked = { texts: [], clipTexts: [] };
  let width = 0;
  {
    await using root = await createRuntimeRoot({ localLightCache: localCache(asked, () => width, 1) });
    const connection = await runtimeConnection(root, "imageEmbed", {
      providerId: "local-light",
      model: LOCAL_LIGHT_SEED_ROWS[0].model,
      baseUrl: null,
      allowBackground: true,
    });
    if (connection.capability.kind !== "embedding") {
      throw new Error("the local-light image connection did not resolve an embedding capability");
    }
    width = connection.capability.embedding.dims;
    const sole = await root.app.runtime.executor.imageEmbedSole({ signal: signal(), connection, input: { kind: "text", input: TEXT } });
    expectUnitFill(sole.vectors[0], width);
    expect(asked.clipTexts).toEqual([TEXT]);
  }
  await using two = await createRuntimeRoot({ localLightCache: localCache(asked, () => width, 2) });
  const connection = await runtimeConnection(two, "imageEmbed", {
    providerId: "local-light",
    model: LOCAL_LIGHT_SEED_ROWS[0].model,
    baseUrl: null,
    allowBackground: true,
  });
  const { error } = await settledProviderError(() =>
    two.app.runtime.executor.imageEmbedSole({ signal: signal(), connection, input: { kind: "text", input: TEXT } }),
  );
  expect(error).toMatchObject({ message: expect.stringContaining("wrong vector count") });
});
