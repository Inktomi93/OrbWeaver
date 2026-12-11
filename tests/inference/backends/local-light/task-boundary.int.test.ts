// @subject packages/inference/src/backends/local-light/tasks.ts
// The local tier answers by the rules every embed and rerank path answers by: a vector at a width other than the
// connection's stated one is refused unless an MRL model's longer one is cut, a fault out of the native model leaves as a
// typed provider error, and a rerank side cut to the window is logged. Entry: the executor's `embed` and `rerank`, the
// model cache scripted.
import type { Capability } from "@orb/contracts/inference";
import { LOCAL_LIGHT_MODELS } from "@orb/contracts/inference";
import type { LocalLightModelCache } from "@orb/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { RERANK_CLAMPED_EVENT } from "#inference/contract/provider-events.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const DIMS = 4;
const LOG_SCAN_LIMIT = 500;
const WINDOW = 512;
// Far past the first cut the task layer makes before the worker's own: that cut is four estimated tokens to the window token.
const LONG_TEXT_CHARS = 100_000;
const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));

function encoder(mrl: boolean): Capability {
  return {
    kind: "embedding",
    embedding: {
      dims: DIMS,
      maxInputTokens: WINDOW,
      mrl,
      input: ["text"],
      output: ["vector"],
      instructionAware: false,
    },
  };
}

function scripted(overrides: Partial<LocalLightModelCache>): LocalLightModelCache {
  return {
    embedTexts: unscripted,
    scorePairs: unscripted,
    embedImages: unscripted,
    embedClipTexts: unscripted,
    preload: () => Promise.resolve(),
    loadFailed: () => false,
    ...overrides,
  };
}

async function embedWith(cache: LocalLightModelCache, mrl: boolean): Promise<Float32Array<ArrayBuffer>[]> {
  await using root = await createRuntimeRoot({ localLightCache: cache });
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: "local-light",
    model: LOCAL_LIGHT_MODELS.encoder,
    baseUrl: null,
    capability: encoder(mrl),
  });
  const { vectors } = await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: ["one text"] });
  return vectors.flatMap((vector) => (vector === null ? [] : [vector]));
}

test("a non-MRL model whose vector is wider than the connection's stated width is refused, an MRL model's is cut", async () => {
  const wide = scripted({ embedTexts: () => Promise.resolve([new Float32Array(DIMS + 2).fill(1)]) });
  const refusal = await embedWith(wide, false).catch((error: unknown) => error);
  expect(refusal).toBeInstanceOf(ProviderError);
  expect(refusal).toMatchObject({ kind: "invalid", retryable: false, width: { stated: DIMS, measured: DIMS + 2 } });
  const [cut] = await embedWith(wide, true);
  expect(cut).toHaveLength(DIMS);
});

test("a fault the native model raises leaves as a typed, non-retryable provider error that keeps the original as its cause", async () => {
  const fault = new Error("the session ran out of memory");
  const failure = await embedWith(scripted({ embedTexts: () => Promise.reject(fault) }), false).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: false, message: expect.stringContaining("ran out of memory"), cause: fault });
});

test("a rerank side cut before the window is logged, as the hosted rerank logs its cut", async () => {
  const cache = scripted({ scorePairs: (_model, _query, documents) => Promise.resolve(documents.map(() => 0.5)) });
  await using root = await createRuntimeRoot({ localLightCache: cache, logLevel: "warn" });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: "local-light",
    model: LOCAL_LIGHT_MODELS.reranker,
    baseUrl: null,
    capability: { kind: "rerank", rerank: { maxInputTokens: WINDOW, input: ["text"], instructionAware: false } },
  });
  await root.app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection,
    query: "lake",
    documents: [
      { id: "long", text: "word ".repeat(LONG_TEXT_CHARS / 5) },
      { id: "short", text: "a lake" },
    ],
  });
  const clamps = root.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(RERANK_CLAMPED_EVENT));
  expect(clamps).toHaveLength(1);
  expect(clamps[0]).toContain('"side":"document"');
});
