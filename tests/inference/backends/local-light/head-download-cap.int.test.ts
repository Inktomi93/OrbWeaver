// @subject packages/inference/src/backends/local-light/model-cache.ts
// A reranker head file the Hub serves past `HEAD_FILE_LIMIT_BYTES` is refused by name, never read whole and never written
// into the model cache, so a hostile or broken mirror cannot grow the worker's memory or plant a file that reads as
// cached. The kernel scripts only the external edge: its encoder loads, and its Hub transport answers every head file with
// a body one byte past the bound, streamed in chunks.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { LOCAL_LIGHT_MODELS, modelIdSchema } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { HEAD_FILE_LIMIT_BYTES } from "#inference/backends/local-light/local-light-copy.ts";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

const POOLING_FILE = "1_Pooling/config.json";
const CHUNK_BYTES = 1_048_576;
const OVER_BOUND = `the download ran past ${HEAD_FILE_LIMIT_BYTES} bytes`;

function kernelSource(bodyBytes: number): string {
  return `export const loadTransformers = async (nativeLoad) => {
  const library = await nativeLoad();
  class ScriptedTokenizer {
    static async from_pretrained() {
      const tokenize = () => ({});
      tokenize.encode = () => [];
      tokenize.decode = () => "";
      return tokenize;
    }
  }
  class ScriptedEncoder {
    static async from_pretrained() {
      const model = async () => ({});
      model.config = {};
      model.dispose = async () => undefined;
      return model;
    }
  }
  return { ...library, AutoTokenizer: ScriptedTokenizer, AutoModel: ScriptedEncoder };
};
export const fetch = async () => {
  let left = ${bodyBytes};
  return new Response(new ReadableStream({
    pull(controller) {
      if (left <= 0) {
        controller.close();
        return;
      }
      const size = Math.min(${CHUNK_BYTES}, left);
      left -= size;
      controller.enqueue(new Uint8Array(size));
    },
  }));
};
`;
}

interface Download {
  readonly failure: unknown;
  readonly cached: boolean;
}

/** Rerank on the built-in reranker while the Hub answers every head file with `bodyBytes` zero bytes. */
async function rerankDownloading(bodyBytes: number): Promise<Download> {
  await using construction = new AsyncDisposableStack();
  const directory = await ownedTempDir(construction, "orb-head-cap-");
  const kernelPath = join(directory, "kernel.mjs");
  await mkdir(directory, { recursive: true });
  await writeFile(kernelPath, kernelSource(bodyBytes));
  const root = construction.use(await createRuntimeRoot({ logLevel: "error", allowRemoteModels: true, modelKernelModule: pathToFileURL(kernelPath).href }));
  const connection = await runtimeConnection(root, "rerank", {
    providerId: "local-light",
    model: modelIdSchema.parse(LOCAL_LIGHT_MODELS.reranker),
    baseUrl: null,
    allowBackground: true,
  });
  const revision = connection.capability.kind === "rerank" ? connection.capability.rerank.onnx?.revision : undefined;
  if (revision === undefined) {
    throw new Error("the built-in reranker row states no revision");
  }

  const failure = await root.app.runtime.executor
    .rerank({ signal: new AbortController().signal, connection, query: "q", documents: [{ id: "doc-0", text: "d" }] })
    .then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
  return { failure, cached: existsSync(join(root.modelCacheDir, connection.model, revision, POOLING_FILE)) };
}

test("a head file the Hub serves past the download bound fails the rerank by name and leaves nothing in the model cache", async () => {
  const { failure, cached } = await rerankDownloading(HEAD_FILE_LIMIT_BYTES + 1);

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "server", retryable: false, message: expect.stringContaining(`${POOLING_FILE}: ${OVER_BOUND}`) });
  expect(cached).toBe(false);
});

// The positive control: a file exactly at the bound downloads and is cached, so it fails later, on its zero bytes.
test("a head file exactly at the download bound is read whole and cached, then refused as a malformed head", async () => {
  const { failure, cached } = await rerankDownloading(HEAD_FILE_LIMIT_BYTES);

  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ message: expect.stringContaining(`${POOLING_FILE} is malformed`) });
  expect(failure).not.toMatchObject({ message: expect.stringContaining(OVER_BOUND) });
  expect(cached).toBe(true);
});
