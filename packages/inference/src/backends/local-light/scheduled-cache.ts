// One native call runs at a time. Queries precede queued indexing batches; an active call finishes first.

import type { LocalTextEncoding } from "@orb/contracts/inference";
import { toError } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import { ProviderError } from "#contract";
import type { LocalLightModelCache } from "#src/contract/runtime.ts";
import { LOCAL_LIGHT_MAX_PENDING } from "./contract.ts";
import { INFERENCE_QUEUE_FULL_MESSAGE } from "./local-light-copy.ts";

const MAX_TEXT_BATCH = 4;
const MAX_PADDED_CHARACTERS = 8192;
const MAX_LENGTH_RATIO = 2;

interface TextItem {
  readonly text: string;
  readonly resolve: (vector: Float32Array) => void;
  readonly reject: (error: Error) => void;
}

interface TextGroup {
  readonly modelId: ModelId;
  readonly method: "embedTexts" | "embedClipTexts";
  readonly items: TextItem[];
  readonly encoding: LocalTextEncoding | undefined;
}

// A text batch settles its own callers, so the scheduler's outcome for it has no reader.
const SETTLED_BY_BATCH = { resolve: (): void => undefined, reject: (): void => undefined };

function textBatches(items: readonly TextItem[]): TextItem[][] {
  const batches: TextItem[][] = [];
  for (const item of items.toSorted((a, b) => a.text.length - b.text.length)) {
    const batch = batches.at(-1);
    const first = batch?.[0];
    if (
      batch === undefined ||
      first === undefined ||
      batch.length >= MAX_TEXT_BATCH ||
      item.text.length > Math.max(1, first.text.length) * MAX_LENGTH_RATIO ||
      item.text.length * (batch.length + 1) > MAX_PADDED_CHARACTERS
    ) {
      batches.push([item]);
    } else {
      batch.push(item);
    }
  }
  return batches;
}

// Its own catch is the only failure path: nothing awaits the batch's promise, so a throw before the `try` would leave the batch's callers hanging.
async function settleTextBatch(cache: LocalLightModelCache, group: TextGroup, batch: readonly TextItem[]): Promise<void> {
  try {
    const texts = batch.map((item) => item.text);
    const vectors = await (group.method === "embedTexts"
      ? cache.embedTexts(group.modelId, texts, undefined, group.encoding)
      : cache.embedClipTexts(group.modelId, texts, group.encoding));
    if (vectors.length !== batch.length) {
      throw new ProviderError({ kind: "server", retryable: false, message: "local-light: the text batch returned the wrong vector count" });
    }
    for (const [index, item] of batch.entries()) {
      const vector = vectors[index];
      if (vector !== undefined) {
        item.resolve(vector);
      }
    }
  } catch (error) {
    const failure = toError(error);
    for (const item of batch) {
      item.reject(failure);
    }
  }
}

/** Preserve the cache API while bounding native work and combining concurrent text inputs. */
export function createScheduledCache(cache: LocalLightModelCache): LocalLightModelCache {
  const queries: (() => void)[] = [];
  const background: (() => void)[] = [];
  let running = false;
  let pending = 0;
  const groups = new Map<string, TextGroup>();

  function drain(): void {
    if (running) {
      return;
    }
    const next = queries.shift() ?? background.shift();
    if (next !== undefined) {
      running = true;
      next();
    }
  }

  function advance(): void {
    running = false;
    drain();
  }

  // Starts `run` in its turn and hands its outcome to `result`; a caller that settles its own callers passes no promise on.
  function schedule<T>(run: () => Promise<T>, isQuery: boolean, result: Pick<PromiseWithResolvers<T>, "resolve" | "reject">): void {
    (isQuery ? queries : background).push(() => {
      void Promise.resolve()
        .then(run)
        .then(
          (value) => {
            result.resolve(value);
            advance();
          },
          (error: unknown) => {
            result.reject(toError(error));
            advance();
          },
        );
    });
    drain();
  }

  function enqueue<T>(run: () => Promise<T>, isQuery = false): Promise<T> {
    const result = Promise.withResolvers<T>();
    schedule(run, isQuery, result);
    return result.promise;
  }

  function admit<T>(run: () => Promise<T>): Promise<T> {
    if (pending >= LOCAL_LIGHT_MAX_PENDING) {
      return Promise.reject(new ProviderError({ kind: "server", retryable: true, message: INFERENCE_QUEUE_FULL_MESSAGE }));
    }
    pending += 1;
    return run().finally(() => {
      pending -= 1;
    });
  }

  function text(
    method: TextGroup["method"],
    modelId: ModelId,
    texts: readonly string[],
    options: { readonly isQuery: boolean; readonly encoding: LocalTextEncoding | undefined },
  ): Promise<Float32Array[]> {
    const { isQuery, encoding } = options;
    return admit(() => {
      const key = `${method}:${modelId}:${isQuery}:${JSON.stringify(encoding)}`;
      let group = groups.get(key);
      if (group === undefined) {
        group = { method, modelId, items: [], encoding };
        groups.set(key, group);
        const captured = group;
        queueMicrotask(() => {
          groups.delete(key);
          for (const batch of textBatches(captured.items)) {
            schedule(() => settleTextBatch(cache, captured, batch), isQuery, SETTLED_BY_BATCH);
          }
        });
      }
      return Promise.all(
        texts.map((input) => {
          const result = Promise.withResolvers<Float32Array>();
          group.items.push({ text: input, resolve: result.resolve, reject: result.reject });
          return result.promise;
        }),
      );
    });
  }

  return {
    embedTexts: (modelId, texts, inputType, encoding) => text("embedTexts", modelId, texts, { isQuery: inputType === "query", encoding }),
    embedClipTexts: (modelId, texts, encoding) => text("embedClipTexts", modelId, texts, { isQuery: false, encoding }),
    embedImages: (modelId, images) => admit(() => enqueue(() => cache.embedImages(modelId, images))),
    scorePairs: (modelId, query, documents, serving) => admit(() => enqueue(() => cache.scorePairs(modelId, query, documents, serving))),
    preload: (slot, modelId, onnx) => admit(() => enqueue(() => cache.preload(slot, modelId, onnx))),
    loadFailed: cache.loadFailed,
  };
}
