// The `local-light` wire's sealed backend (D39 — the keyless "any box" tier, in-process transformers.js/ONNX on
// its own worker thread). Serves ONLY embed / imageEmbed / rerank (the other methods are ABSENT — the
// dispatcher's typed refusal). The prefetch handle rides beside the backend for the composition root.

import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ModelId } from "@orb/kit/ids";
import type { LocalLightBackend, LocalLightBackendDeps, LocalLightModelCache } from "#src/contract/local-light.ts";
import { localLightEmbedSpaceTag, resolveEmbedDtype } from "./model-cache.ts";
import { createLocalLightPrefetch } from "./prefetch.ts";
import { createLocalLightReadiness } from "./readiness.ts";
import { createScheduledCache } from "./scheduled-cache.ts";
import { createLocalLightEmbed, createLocalLightImageEmbed, createLocalLightRerank } from "./tasks.ts";
import { createWorkerModelCache } from "./worker-cache.ts";

function isModelCache(value: unknown): value is LocalLightModelCache {
  return value !== null && typeof value === "object" && "embedTexts" in value && "preload" in value;
}

export function createLocalLightBackend(deps: LocalLightBackendDeps): LocalLightBackend {
  const config = deps.config ?? {};
  const detach = (name: string, fn: () => Promise<void>): void => deps.superviseDetached(name, {}, fn);
  let cache: LocalLightModelCache;
  let close = (): Promise<void> => Promise.resolve();
  let settle = (): Promise<void> => Promise.resolve();
  if (isModelCache(config.cache)) {
    cache = config.cache;
  } else {
    const workerCache = createWorkerModelCache({
      ...config,
      scheduleTimeout: deps.scheduleTimeout,
      log: deps.log,
      childEnv: deps.childEnv,
    });
    cache = workerCache;
    close = workerCache.close;
    settle = workerCache.settle;
  }
  cache = createScheduledCache(cache);
  const prefetch = createLocalLightPrefetch({ cache: () => cache, log: deps.log, detach });
  // The lib keeps a model's files under `<cacheDir>/<model id>/`. With no cache directory configured the files' place is
  // the lib's own, so a load is treated as on disk and awaited, the way every request waited before readiness existed.
  const cacheDir = config.cacheDir === undefined ? undefined : resolve(config.cacheDir);
  const readiness = createLocalLightReadiness({
    cache: () => cache,
    onDisk: (modelId) => cacheDir === undefined || existsSync(join(cacheDir, modelId)),
    log: deps.log,
  });
  const embedSpace = (modelId: ModelId): string => localLightEmbedSpaceTag(modelId, resolveEmbedDtype(config.embedDtype));
  return {
    backend: {
      wire: "local-light",
      embed: createLocalLightEmbed(cache, embedSpace),
      rerank: createLocalLightRerank(cache),
      imageEmbed: createLocalLightImageEmbed(cache, embedSpace),
    },
    prefetch,
    readiness,
    embedSpace,
    loadFailed: (modelId): boolean => cache.loadFailed(modelId),
    close,
    settle,
  };
}

export type { LocalLightBackend, LocalLightBackendDeps } from "#src/contract/local-light.ts";
