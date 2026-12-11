// @subject packages/inference/src/backends/openai-compat/embed.ts
// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// @subject packages/inference/src/backends/google/embed.ts
// @subject packages/inference/src/backends/local-light/tasks.ts
// One text that is not blank embeds through the executor's `embedSole` into its one vector, parsed out of the reply by
// each wire's backend, the same vector the general embed puts in its first slot. A reply that holds no vector for it, or a
// vector of the wrong width, is refused by name, never answered with an empty slot. Entry: the executor's `embedSole`
// and `imageEmbedSole`, one scripted server per wire.
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { nonBlankLiteral } from "@orb/kit/strings";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, runtimeConnection, wireConnection } from "./runtime.fixtures.ts";

const TEXT = nonBlankLiteral("The keeper wound the orrery at dusk.");
const LOCAL_URL = "http://box.local:8080/v1";
const WIDTH = 2;
const GOOGLE_MODEL = "gemini-embedding-001";
const GOOGLE_WIDTH = 4;

const signal = (): AbortSignal => new AbortController().signal;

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

async function vllmConnection(root: Awaited<ReturnType<typeof createRuntimeRoot>>): ReturnType<typeof wireConnection<"embed">> {
  return await wireConnection(root, {
    task: "embed",
    providerId: VLLM_PROVIDER_ID,
    model: "sole-embedder",
    baseUrl: LOCAL_URL,
    capability: {
      kind: "embedding",
      embedding: { dims: WIDTH, maxInputTokens: 2048, mrl: false, input: ["text"], output: ["vector"], instructionAware: false },
    },
  });
}

test("an openai-compat sole embed answers the vector the general embed holds in its first slot, and a reply with no vector is refused", async () => {
  {
    await using root = await createRuntimeRoot({ providerFetch: vllmServing([{ index: 0, embedding: [0.6, 0.8] }]) });
    const connection = await vllmConnection(root);
    const sole = await root.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT });
    const general = await root.app.runtime.executor.embed({ signal: signal(), connection, input: TEXT });
    expect(Array.from(sole.vectors[0])).toEqual(Array.from(general.vectors[0] ?? []));
    expect(sole.vectors[0]).toHaveLength(WIDTH);
  }
  await using empty = await createRuntimeRoot({ providerFetch: vllmServing([]) });
  const { error } = await settledProviderError(async () =>
    empty.app.runtime.executor.embedSole({ signal: signal(), connection: await vllmConnection(empty), input: TEXT }),
  );
  expect(error).toMatchObject({ kind: "invalid", retryable: false, message: expect.stringContaining("embedding count does not match the inputs") });
});

/** Google's embed host: one `embedContent` answer of `width` values. */
function googleServing(width: number): typeof fetch {
  return () => Promise.resolve(Response.json({ embedding: { values: Array.from({ length: width }, (_, index) => (index === 0 ? 3 : 1)) } }));
}

test("a google sole embed answers its one vector at the asked width, and a wider one is refused with both widths", async () => {
  {
    await using root = await createRuntimeRoot({ providerFetch: googleServing(GOOGLE_WIDTH) });
    const connection = await wireConnection(root, { task: "embed", providerId: "google", model: GOOGLE_MODEL });
    const sole = await root.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT, dimensions: GOOGLE_WIDTH });
    expect(sole.vectors[0]).toHaveLength(GOOGLE_WIDTH);
  }
  await using wide = await createRuntimeRoot({ providerFetch: googleServing(GOOGLE_WIDTH + 1) });
  const connection = await wireConnection(wide, { task: "embed", providerId: "google", model: GOOGLE_MODEL });
  const { error } = await settledProviderError(() =>
    wide.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT, dimensions: GOOGLE_WIDTH }),
  );
  expect(error).toMatchObject({ kind: "invalid", retryable: false, width: { stated: GOOGLE_WIDTH, measured: GOOGLE_WIDTH + 1 } });
});

test("a local-light sole embed answers the one vector its model computes for the text", async () => {
  let asked: readonly string[] = [];
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  let width = 0;
  await using root = await createRuntimeRoot({
    localLightCache: {
      embedTexts: (_model, texts) => {
        asked = texts;
        return Promise.resolve([new Float32Array(width).fill(1)]);
      },
      scorePairs: unscripted,
      embedImages: unscripted,
      embedClipTexts: unscripted,
      preload: () => Promise.resolve(),
      loadFailed: () => false,
    },
  });
  const connection = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (connection.capability.kind !== "embedding") {
    throw new Error("the local-light embed connection did not resolve an embedding capability");
  }
  width = connection.capability.embedding.dims;
  const sole = await root.app.runtime.executor.embedSole({ signal: signal(), connection, input: TEXT });
  expect(sole.vectors[0]).toHaveLength(width);
  expect(asked).toEqual([TEXT]);
});
