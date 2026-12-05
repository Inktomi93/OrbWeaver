// A model library that rejects a load's file read on a detached promise fails the load that caused it, and the local-light
// worker stays up for the next one. Only the library's model constructor is scripted; the worker thread, the load guard,
// the memo and the role client are the shipped ones, and nothing touches the network.
// @subject packages/inference/src/backends/local-light/model-cache.ts

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const LOADER_FAILURE = "scripted: the library could not read the model file";
const WORKER_LOST = "the inference worker stopped unexpectedly";
const LOG_SCAN_LIMIT = 500;

// The library leaves its file-read rejection on a promise nothing awaits, with its own frames on the stack, and the load
// that started it never settles: the shape the load guard exists to convert. The real library still loads and carries
// the tokenizer and tensor classes; only the two constructors a text embed asks for are replaced.
const KERNEL_SOURCE = `export const loadTransformers = async (nativeLoad) => {
  const library = await nativeLoad();
  class DetachedModel {
    static async from_pretrained() {
      const loaderError = new Error(${JSON.stringify(LOADER_FAILURE)});
      loaderError.stack = \`Error: \${loaderError.message}\\n    at getModelFile (file:///node_modules/@huggingface/transformers/src/utils/hub.js:1:1)\`;
      Promise.reject(loaderError);
      return await new Promise(() => {});
    }
  }
  class IdleProcessor {
    static async from_pretrained() {
      return () => ({});
    }
  }
  return { ...library, AutoModel: DetachedModel, AutoProcessor: IdleProcessor };
};
export const fetch = () => Promise.reject(new Error("the scripted kernel never fetches"));
`;

test("a detached loader rejection fails the load that caused it, and the worker survives to fail the next one the same way", {
  tags: ["slow"],
}, async () => {
  await using construction = new AsyncDisposableStack();
  const kernelDirectory = await mkdtemp(join(tmpdir(), "orb-detached-kernel-"));
  construction.defer(() => rm(kernelDirectory, { recursive: true, force: true }));
  const kernelPath = join(kernelDirectory, "detached-kernel.mjs");
  await writeFile(kernelPath, KERNEL_SOURCE);
  const root = construction.use(await createServerHarness({ logLevel: "error", allowRemoteModels: true, modelKernelModule: pathToFileURL(kernelPath).href }));
  await root.app.seedUserConnections(root.ownerId);
  const clients = await root.roleClientsFor(root.ownerId);
  const embed = (): Promise<unknown> => clients.embed("a lighthouse keeper", { signal: new AbortController().signal });

  await expect(embed()).rejects.toThrow(LOADER_FAILURE);
  // The guard's rejector is spent by the first failure, so the second load needs its own conversion to fail the same way.
  await expect(embed()).rejects.toThrow(LOADER_FAILURE);
  expect(root.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(WORKER_LOST))).toEqual([]);
});
