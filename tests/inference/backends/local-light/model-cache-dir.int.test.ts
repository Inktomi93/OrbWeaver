// A model cache directory the worker cannot create fails the call with a refusal that names the env var to set and never
// the resolved host path, which would disclose the deployment layout and, under a home directory, the OS account. The
// operator's log line beside it keeps the path.
// @subject packages/inference/src/backends/local-light/model-cache.ts

import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { CACHE_DIR_NOT_CREATABLE_MESSAGE } from "#inference/backends/local-light/local-light-copy.ts";

// The real library loads; the cache directory fails before any model is asked for, so nothing else is scripted.
const KERNEL_SOURCE = `export const loadTransformers = (nativeLoad) => nativeLoad();
export const fetch = () => Promise.reject(new Error("the cache-directory kernel never fetches"));
`;

const cacheDirFieldSchema = z.object({ cacheDir: z.string() });

test("an uncreatable model cache directory refuses without the host path, and only the operator's log line names it", async () => {
  await using construction = new AsyncDisposableStack();
  const kernelDirectory = await ownedTempDir(construction, "orb-cache-dir-kernel-");
  const kernelPath = join(kernelDirectory, "cache-dir-kernel.mjs");
  await writeFile(kernelPath, KERNEL_SOURCE);
  const root = construction.use(await createServerHarness({ logLevel: "error", modelKernelModule: pathToFileURL(kernelPath).href }));
  await root.app.seedUserConnections(root.ownerId);
  const clients = await root.roleClientsFor(root.ownerId);
  // A file where the cache directory belongs: creating it fails on every OS and for every user, root included.
  await rm(root.modelCacheDir, { recursive: true, force: true });
  await writeFile(root.modelCacheDir, "");

  const refusal: unknown = await clients.embed("a lighthouse keeper", { signal: new AbortController().signal }).then(
    () => null,
    (error: unknown) => error,
  );
  expect(refusal).toMatchObject({ kind: "server", retryable: false, message: CACHE_DIR_NOT_CREATABLE_MESSAGE });
  expect(refusal).not.toMatchObject({ message: expect.stringContaining(root.modelCacheDir) });
  // Control: the operator's line beside the refusal carries the path the caller never sees.
  const loggedDirs = root.observability.logLines().flatMap((line) => {
    const entry = cacheDirFieldSchema.safeParse(JSON.parse(line));
    return entry.success ? [entry.data.cacheDir] : [];
  });
  expect(loggedDirs).toEqual([root.modelCacheDir]);
});
