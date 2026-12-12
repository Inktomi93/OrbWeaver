// The `local-light` wire's sealed backend (D39): the keyless tier, in-process transformers.js/ONNX on its own worker
// thread. It serves only embed, imageEmbed and rerank; every other method is absent from `Backend<"local-light">`, so a
// call to one fails `tsc`. The prefetch handle rides beside the backend for the composition root.

import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { embedSpaceOf, localLightQueryWorkerSchema } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { LocalLightPrefetchTarget, LocalLightReadinessHandle } from "#src/contract/backend-lifetimes.ts";
import { resolveEmbedDtype } from "#src/contract/embed-dtype.ts";
import type { LocalLightModelCache } from "#src/contract/runtime.ts";
import type { LocalLightBackend, LocalLightBackendDeps } from "./contract.ts";
import { LOADED_MARKER_PREFIX } from "./local-light-copy.ts";
import { createLocalLightPrefetch } from "./prefetch.ts";
import { createLocalLightReadiness } from "./readiness.ts";
import { createScheduledCache } from "./scheduled-cache.ts";
import {
  createLocalLightEmbed,
  createLocalLightEmbedSole,
  createLocalLightImageEmbed,
  createLocalLightImageEmbedSole,
  createLocalLightRerank,
} from "./tasks.ts";
import { createWorkerModelCache } from "./worker-cache.ts";

// Every model call waits for its model's load through the readiness door before it runs, so a load a background job
// starts is the same one a search's check reports as downloading, never a second load the door cannot see.
function throughReadiness(cache: LocalLightModelCache, readiness: LocalLightReadinessHandle): LocalLightModelCache {
  return {
    embedTexts: async (modelId, ...rest): Promise<Float32Array[]> => {
      await readiness.ready({ slot: "embed", modelId });
      return await cache.embedTexts(modelId, ...rest);
    },
    embedClipTexts: async (modelId, ...rest): Promise<Float32Array[]> => {
      await readiness.ready({ slot: "embed", modelId });
      return await cache.embedClipTexts(modelId, ...rest);
    },
    embedImages: async (modelId, images): Promise<Float32Array[]> => {
      await readiness.ready({ slot: "embed", modelId });
      return await cache.embedImages(modelId, images);
    },
    scorePairs: async (modelId, query, documents, serving): Promise<number[]> => {
      await readiness.ready({ slot: "rerank", modelId, onnx: serving.onnx });
      return await cache.scorePairs(modelId, query, documents, serving);
    },
    preload: (slot, modelId, onnx): Promise<void> => readiness.ready({ slot, modelId, onnx }),
    loadFailed: cache.loadFailed,
  };
}

export function createLocalLightBackend(deps: LocalLightBackendDeps): LocalLightBackend {
  const config = deps.config ?? {};
  const detach = (name: string, fn: () => Promise<void>): void => deps.superviseDetached(name, {}, fn);
  let cache: LocalLightModelCache;
  let queryWorkerCache: LocalLightModelCache | undefined;
  let close = (): Promise<void> => Promise.resolve();
  let settle = (): Promise<void> => Promise.resolve();
  if (config.cache !== undefined) {
    cache = config.cache;
  } else {
    const queryWorker = localLightQueryWorkerSchema.parse(config.queryWorker) === "on";
    const workerCache = createWorkerModelCache({
      ...config,
      queryWorker,
      scheduleTimeout: deps.scheduleTimeout,
      log: deps.log,
      childEnv: deps.childEnv,
    });
    deps.log.info({ queryWorker }, "local-light: worker pool built");
    cache = workerCache;
    queryWorkerCache = workerCache.query;
    close = workerCache.close;
    settle = workerCache.settle;
  }
  const scheduled = createScheduledCache(cache, queryWorkerCache === undefined ? undefined : { cache: queryWorkerCache, log: deps.log });
  // The lib keeps a model's files under `<cacheDir>/<model id>/`. With no cache directory configured the files' place is
  // the lib's own, so a load is treated as on disk and awaited.
  const cacheDir = config.cacheDir === undefined ? undefined : resolve(config.cacheDir);
  // A finished load leaves a marker beside the model's files, one per slot, since a slot loads its own files.
  const markerOf = (dir: string, { slot, modelId }: LocalLightPrefetchTarget): string => join(dir, modelId, `${LOADED_MARKER_PREFIX}${slot}`);
  const readiness = createLocalLightReadiness({
    cache: () => scheduled,
    completed: (target) => cacheDir === undefined || existsSync(markerOf(cacheDir, target)),
    markCompleted: async (target) => {
      if (cacheDir !== undefined) {
        await writeFile(markerOf(cacheDir, target), "");
      }
    },
    copies: ({ slot, modelId }) => scheduled.copies(slot, modelId),
    log: deps.log,
  });
  const ready = throughReadiness(scheduled, readiness);
  const prefetch = createLocalLightPrefetch({ cache: () => ready, log: deps.log, detach });
  // The served space tag goes through the one shared derivation the read side also uses, so the two cannot drift.
  const embedSpace = (modelId: ModelId): string => embedSpaceOf(modelId, resolveEmbedDtype(config.embedDtype));
  return {
    backend: {
      embed: createLocalLightEmbed(ready, embedSpace),
      rerank: createLocalLightRerank(ready, deps.log),
      imageEmbed: createLocalLightImageEmbed(ready, embedSpace),
      embedSole: createLocalLightEmbedSole(ready, embedSpace),
      imageEmbedSole: createLocalLightImageEmbedSole(ready, embedSpace),
    },
    prefetch,
    readiness,
    embedSpace,
    loadFailed: (modelId): boolean => scheduled.loadFailed(modelId),
    close,
    settle,
  };
}
export type { LocalLightBackend } from "./contract.ts";
