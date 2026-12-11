// @subject packages/inference/src/backends/local-light/model-cache.ts
// @subject packages/inference/src/backends/local-light/st-head.ts
// A built-in reranker whose head files are not JSON (a corrupt or partial download) fails the rerank as the loader's typed
// head error, which names the file, so it reads as a model that cannot load and not as a programming fault. The kernel is
// scripted so its encoder loads; the head file sits in the model cache at the row's own revision, so the head's own read is
// what fails.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { LOCAL_LIGHT_MODELS, modelIdSchema } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, runtimeConnection } from "../../roles/runtime.fixtures.ts";

const NOT_JSON = "{ this is not json";
const POOLING_FILE = "1_Pooling/config.json";

function kernelSource(): string {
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
export const fetch = () => Promise.reject(new Error("the scripted kernel never fetches"));
`;
}

/** Rerank on the built-in reranker with `files` seeded into its model cache at the row's own revision; returns the failure. */
async function rerankFailureWith(files: Readonly<Record<string, string | Uint8Array>>): Promise<ProviderError> {
  await using construction = new AsyncDisposableStack();
  const directory = await ownedTempDir(construction, "orb-st-head-");
  const kernelPath = join(directory, "kernel.mjs");
  await mkdir(directory, { recursive: true });
  await writeFile(kernelPath, kernelSource());
  const root = construction.use(await createRuntimeRoot({ logLevel: "error", modelKernelModule: pathToFileURL(kernelPath).href }));
  const connection = await runtimeConnection(root, "rerank", {
    providerId: "local-light",
    model: modelIdSchema.parse(LOCAL_LIGHT_MODELS.reranker),
    baseUrl: null,
    allowBackground: true,
  });
  const { capability } = connection;
  const revision = capability.kind === "rerank" ? capability.rerank.onnx?.revision : undefined;
  if (revision === undefined) {
    throw new Error("the built-in reranker row states no revision");
  }
  for (const [file, content] of Object.entries(files)) {
    const path = join(root.modelCacheDir, connection.model, revision, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  const failure = await root.app.runtime.executor
    .rerank({ signal: new AbortController().signal, connection, query: "q", documents: [{ id: "doc-0", text: "d" }] })
    .then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
  if (!(failure instanceof ProviderError)) {
    throw new Error(`the rerank did not fail as a ProviderError: ${String(failure)}`);
  }
  return failure;
}

test("a reranker whose head files are not JSON fails the rerank as the typed head error naming the file", async () => {
  const failure = await rerankFailureWith({ [POOLING_FILE]: NOT_JSON });
  expect(failure.message).toContain(POOLING_FILE);
});

// A safetensors file is an 8-byte little-endian header length, then that many bytes of JSON, then the tensor data.
function safetensorsWithHeader(header: string): Uint8Array {
  const text = new TextEncoder().encode(header);
  const bytes = new Uint8Array(8 + text.length);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(text.length), true);
  bytes.set(text, 8);
  return bytes;
}

test("a reranker whose safetensors header is not JSON fails the rerank as the typed head error", async () => {
  const dense = JSON.stringify({ ["in_features"]: 2, ["out_features"]: 2, ["activation_function"]: "torch.nn.modules.linear.Identity" });
  const failure = await rerankFailureWith({
    [POOLING_FILE]: JSON.stringify({ ["pooling_mode"]: "cls" }),
    "2_Dense/config.json": dense,
    "4_Dense/config.json": dense,
    "2_Dense/model.safetensors": safetensorsWithHeader(NOT_JSON),
    "3_LayerNorm/model.safetensors": safetensorsWithHeader(NOT_JSON),
    "4_Dense/model.safetensors": safetensorsWithHeader(NOT_JSON),
  });
  expect(failure.message).toContain("safetensors header");
});
