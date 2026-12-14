// The `local-light` wire's sealed backend (D39): the keyless tier, in-process transformers.js/ONNX on its own worker
// thread. It serves only embed, imageEmbed and rerank; every other method is absent from `Backend<"local-light">`, so a
// call to one fails `tsc`. The prefetch handle rides beside the backend for the composition root.

import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { localLightQueryWorkerSchema } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import { embedSpaceOf } from "@orb/kit/ids";
import type { LocalLightLoadPriority, LocalLightPrefetchTarget, LocalLightReadinessHandle } from "#src/contract/backend-lifetimes.ts";
import { LOCAL_LIGHT_LOAD_PRIORITY } from "#src/contract/backend-lifetimes.ts";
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

// A text embed marked as a person's query, and every rerank, loads its model at the priority its call runs at
// (`scheduled-cache.ts`); every other call is background.
const loadPriorityOf = (inputType: Parameters<LocalLightModelCache["embedTexts"]>[2]): LocalLightLoadPriority =>
  inputType === "query" ? LOCAL_LIGHT_LOAD_PRIORITY.query : LOCAL_LIGHT_LOAD_PRIORITY.background;

// Every model call waits for its model's load through the readiness door before it runs, so a load a background job
// starts is the same one a search's check reports as downloading, never a second load the door cannot see. A text embed
// and a rerank hand the scheduler their wait, so a query's call can queue behind its load before the load ends.
// A call made for a caller's `signal` is dropped from the queue, unrun, when that caller stopped waiting before its turn.
function throughReadiness(cache: ReturnType<typeof createScheduledCache>, readiness: LocalLightReadinessHandle, signal: AbortSignal): LocalLightModelCache {
  return {
    embedTexts: (modelId, texts, inputType, encoding): Promise<Float32Array[]> =>
      cache.embedTexts({ modelId, texts, inputType, encoding, signal, loaded: readiness.ready({ slot: "embed", modelId }, loadPriorityOf(inputType)) }),
    embedClipTexts: (modelId, texts, inputType, encoding): Promise<Float32Array[]> =>
      cache.embedClipTexts({ modelId, texts, inputType, encoding, signal, loaded: readiness.ready({ slot: "embed", modelId }, loadPriorityOf(inputType)) }),
    embedImages: async (modelId, images): Promise<Float32Array[]> => {
      await readiness.ready({ slot: "embed", modelId }, LOCAL_LIGHT_LOAD_PRIORITY.background);
      return await cache.embedImages(modelId, images, signal);
    },
    scorePairs: (modelId, query, documents, serving): Promise<number[]> =>
      cache.scorePairs({
        modelId,
        query,
        documents,
        serving,
        signal,
        loaded: readiness.ready({ slot: "rerank", modelId, onnx: serving.onnx }, LOCAL_LIGHT_LOAD_PRIORITY.query),
      }),
    preload: (slot, modelId, onnx): Promise<void> => readiness.ready({ slot, modelId, onnx }, LOCAL_LIGHT_LOAD_PRIORITY.background),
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
    load: (target, priority) => scheduled.load(target, priority),
    hasten: (target) => scheduled.hasten(target),
    completed: (target) => cacheDir === undefined || existsSync(markerOf(cacheDir, target)),
    markCompleted: async (target) => {
      if (cacheDir !== undefined) {
        await writeFile(markerOf(cacheDir, target), "");
      }
    },
    copies: ({ slot, modelId }) => scheduled.copies(slot, modelId),
    log: deps.log,
  });
  const readyFor = (signal: AbortSignal): LocalLightModelCache => throughReadiness(scheduled, readiness, signal);
  // The boot prefetch preloads models for no caller, so nothing can stop waiting on its calls.
  const prefetch = createLocalLightPrefetch({ cache: () => readyFor(new AbortController().signal), log: deps.log, detach });
  // The served space tag goes through the one shared derivation the read side also uses, so the two cannot drift.
  const embedSpace = (modelId: ModelId): string => embedSpaceOf(modelId, resolveEmbedDtype(config.embedDtype));
  return {
    backend: {
      embed: createLocalLightEmbed(readyFor, embedSpace),
      rerank: createLocalLightRerank(readyFor, deps.log),
      imageEmbed: createLocalLightImageEmbed(readyFor, embedSpace),
      embedSole: createLocalLightEmbedSole(readyFor, embedSpace),
      imageEmbedSole: createLocalLightImageEmbedSole(readyFor, embedSpace),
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
