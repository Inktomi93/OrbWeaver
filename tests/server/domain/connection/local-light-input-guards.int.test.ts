// The local-light worker host refuses a model id that is not a Hub `owner/repo` and an image that is not bytes, before
// either reaches the worker thread, where transformers.js would read the id as a host path and fetch or read the image
// outside the server thread's egress firewall. The scripted kernel loads every model and names what reached it, so a
// refusal that came from the guard reads differently from a call that went through.
// @subject packages/inference/src/backends/local-light/worker-cache.ts

import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { modelIdSchema } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import type { AdmittedFunder } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { ownedTempDir, resolvedFor } from "@orb/testkit/node/helpers";
import { IMAGE_NOT_BYTES_MESSAGE, NOT_HUB_MODEL_ID_MESSAGE } from "#inference/backends/local-light/local-light-copy.ts";

const PROCESSED = "scripted kernel: the processor of ";
const READ = "scripted kernel: the image reader read ";
const READ_BYTES = "scripted kernel: the image reader read image bytes";

// Only the library's model, processor and image reader are scripted. Every load resolves, so the readiness preload
// passes and a call reaches the cache member the guard sits in; the processor and the reader then fail naming what they
// were handed, which is the evidence that a call crossed into the worker.
const KERNEL_SOURCE = `export const loadTransformers = async (nativeLoad) => {
  const library = await nativeLoad();
  class ScriptedProcessor {
    static async from_pretrained(id) {
      return () => { throw new Error(${JSON.stringify(PROCESSED)} + id); };
    }
  }
  class ScriptedModel {
    static async from_pretrained() {
      return { dispose: async () => {} };
    }
  }
  const ScriptedImage = {
    read: async (source) => {
      throw new Error(typeof source === "string" ? ${JSON.stringify(READ)} + source : ${JSON.stringify(READ_BYTES)});
    },
  };
  return { ...library, AutoModel: ScriptedModel, AutoProcessor: ScriptedProcessor, RawImage: ScriptedImage };
};
export const fetch = () => Promise.reject(new Error("the scripted kernel never fetches"));
`;

const HUB_ID_REFUSAL = { kind: "invalid", retryable: false, message: NOT_HUB_MODEL_ID_MESSAGE };
const IMAGE_REFUSAL = { kind: "invalid", retryable: false, message: IMAGE_NOT_BYTES_MESSAGE };

// A call that crossed into the worker fails as the backend's typed model fault, the library's own error its cause (an
// error refuses and names its kind: `docs/law/inference-model-facts-detail.md`); a guard refusal is `invalid` instead.
function modelFault(libraryMessage: string): object {
  return { kind: "server", retryable: false, cause: { message: libraryMessage } };
}

async function scriptedRoot(construction: AsyncDisposableStack): Promise<ServerTestHarness> {
  const kernelDirectory = await ownedTempDir(construction, "orb-input-guard-kernel-");
  const kernelPath = join(kernelDirectory, "input-guard-kernel.mjs");
  await writeFile(kernelPath, KERNEL_SOURCE);
  const root = construction.use(await createServerHarness({ logLevel: "error", modelKernelModule: pathToFileURL(kernelPath).href }));
  await root.app.seedUserConnections(root.ownerId);
  return root;
}

// No door stores these under a local-light route: create, update and a provider move all refuse them, a plugin cannot
// redefine a claimed provider, and an admin row keeps its wire. The guard is the loader's own boundary check for a row
// that was never re-judged on read, so these feed the refusal path as bad input: the seeded connection, resolved by
// production, carries each one in place of its model.
const STORED_PATH_IDS = [
  "/etc/hostname",
  "../escape/model",
  "owner/../../escape",
  "owner/repo/../../../escape",
  "C:\\models\\owner\\repo",
  "C:/models/repo",
  "\\\\host\\share\\repo",
  "..\\escape\\repo",
  "file:///etc/hostname",
  "https://example.com/owner/repo",
  "owner%2F..%2Fescape",
  "%2e%2e/escape",
  "repo",
];

test("a stored model id that is a path or a URL is refused before the worker loads it, and a Hub id is admitted", async () => {
  await using construction = new AsyncDisposableStack();
  const root = await scriptedRoot(construction);
  const signal = new AbortController().signal;
  const resolved = await (await root.roleClientsFor(root.ownerId)).resolved("embed", signal);
  if (resolved === null) {
    throw new Error("the seeded owner resolved no embed connection");
  }
  const connection: Resolved<"embed"> = resolvedFor(resolved, "embed");
  const embedAs = (model: string): Promise<unknown> =>
    root.app.runtime.executor.embed({ connection: { ...connection, model: modelIdSchema.parse(model) }, input: ["a lighthouse keeper"], signal });

  // Control: the seeded Hub id passes the guard and reaches the worker's loader, which names it in the model fault the
  // backend raises with the loader's error as its cause.
  await expect(embedAs(connection.model)).rejects.toMatchObject(modelFault(`${PROCESSED}${connection.model}`));
  // A Hub id with every character class the rule admits (dots, dashes, underscores, digits) is admitted the same way.
  const punctuated = "Xenova/ms-marco-MiniLM-L-6_v2.1";
  await expect(embedAs(punctuated)).rejects.toMatchObject(modelFault(`${PROCESSED}${punctuated}`));
  for (const stored of STORED_PATH_IDS) {
    await expect(embedAs(stored), stored).rejects.toMatchObject(HUB_ID_REFUSAL);
  }
});

test("an image given as a URL or a path is refused before the worker reads it, and image bytes are admitted", async () => {
  await using construction = new AsyncDisposableStack();
  const root = await scriptedRoot(construction);
  const signal = new AbortController().signal;
  const { connection } = await root.app.embeddings.resolveGeneration(castId<AdmittedFunder>(root.ownerId), "imageEmbed");

  // Control: bytes cross to the worker and reach the library's image reader.
  await expect(connection.imageEmbed({ kind: "image", input: new Uint8Array([137, 80, 78, 71]) }, { signal })).rejects.toMatchObject(modelFault(READ_BYTES));
  for (const image of ["https://example.com/avatar.png", "/etc/hostname", "file:///etc/hostname"]) {
    await expect(connection.imageEmbed({ kind: "image", input: image }, { signal }), image).rejects.toMatchObject(IMAGE_REFUSAL);
    // One string among bytes still refuses the whole batch: no element crosses on its own.
    await expect(connection.imageEmbed({ kind: "image", input: [new Uint8Array([1]), image] }, { signal }), image).rejects.toMatchObject(IMAGE_REFUSAL);
  }
});
