// One native call runs at a time on each worker of the pool. Queries precede queued indexing batches; an active call
// finishes first, because native inference cannot be interrupted. With a `query` worker (`worker-cache.ts`) query embeds
// run on their own lane, beside the shared worker's call, so a search never waits for an indexing call to finish.
// The query worker loads its copy of an encoder after the shared worker's load has put the files on disk, so the weights
// download once. Until that copy is loaded a query runs on the shared worker, so a first query waits for one load, not two.
// A model load is queued at its caller's priority and can be moved ahead while it still waits, and a query's call queues
// behind its load at once and waits for it there, so a query's first load and its call both run ahead of queued indexing.
// Background text waits for its load before it queues, so a long download holds no slot under the pending bound.
// A rerank always serves a live read (a search, a turn's retrieval), so it queues as a query, behind its load at once. An
// image's own pixels are
// embedded only to index it, so `embedImages` stays background; an image search embeds its text through the clip tower.

import type { LocalTextEncoding } from "@orb/contracts/inference";
import { toError } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import { ownText, ProviderError } from "#contract";
import type { LocalLightLoadPriority, LocalLightPrefetchTarget } from "#src/contract/backend-lifetimes.ts";
import { LOCAL_LIGHT_LOAD_PRIORITY } from "#src/contract/backend-lifetimes.ts";
import type { InferenceLog, LocalLightModelCache, LocalLightModelSlot } from "#src/contract/runtime.ts";
import { NO_PROVIDER_SECRETS, scrubbedText } from "#src/contract/sanitize.ts";
import type { LocalLightReadinessDeps } from "./contract.ts";
import { LOCAL_LIGHT_MAX_PENDING, QueueFullRefusal } from "./contract.ts";
import type { LocalLightTextEmbedOp } from "./worker-contract.ts";

const MAX_TEXT_BATCH = 4;
const MAX_PADDED_CHARACTERS = 8192;
const MAX_LENGTH_RATIO = 2;

// A background call queues only once its load settled, so its batch has no load left to wait for.
const LOADED: Promise<Error | null> = Promise.resolve(null);

interface TextItem {
  readonly text: string;
  // The caller's own cancel: an item whose caller stopped waiting before its batch started is dropped unrun.
  readonly signal: AbortSignal;
  // The item's model load failure, or null once it loaded; awaited inside the batch's turn on the lane. A failure is a
  // value, so a load that fails before its batch runs is never an unhandled rejection.
  readonly loadFailure: Promise<Error | null>;
  readonly resolve: (vector: Float32Array) => void;
  readonly reject: (error: Error) => void;
}

interface TextGroup {
  readonly modelId: ModelId;
  readonly method: LocalLightTextEmbedOp;
  readonly items: TextItem[];
  readonly encoding: LocalTextEncoding | undefined;
}

// One worker's queue: at most one call running, queries before queued background calls.
interface Lane {
  readonly cache: LocalLightModelCache;
  readonly queries: (() => void)[];
  readonly background: (() => void)[];
  running: boolean;
}

// Native inference cannot be interrupted, so a caller that stopped waiting is dropped only while its call still queues.
const CALLER_STOPPED = ownText`local-light: the caller stopped waiting before its call ran`;
const callerStopped = (): ProviderError => new ProviderError({ kind: "aborted", retryable: false, message: CALLER_STOPPED });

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
async function settleTextBatch(cache: LocalLightModelCache, group: TextGroup, queued: readonly TextItem[]): Promise<void> {
  let batch = queued;
  try {
    const loadFailure = (await Promise.all(batch.map((item) => item.loadFailure))).find((each) => each !== null);
    if (loadFailure !== undefined) {
      throw loadFailure;
    }
    for (const item of batch.filter((each) => each.signal.aborted)) {
      item.reject(callerStopped());
    }
    batch = batch.filter((item) => !item.signal.aborted);
    if (batch.length === 0) {
      return;
    }
    const texts = batch.map((item) => item.text);
    const vectors = await (group.method === "embedTexts"
      ? cache.embedTexts(group.modelId, texts, undefined, group.encoding)
      : cache.embedClipTexts(group.modelId, texts, undefined, group.encoding));
    if (vectors.length !== batch.length) {
      throw new ProviderError({ kind: "server", retryable: false, message: ownText`local-light: the text batch returned the wrong vector count` });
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

function laneOf(cache: LocalLightModelCache): Lane {
  return { cache, queries: [], background: [], running: false };
}

function drain(lane: Lane): void {
  if (lane.running) {
    return;
  }
  const next = lane.queries.shift() ?? lane.background.shift();
  if (next !== undefined) {
    lane.running = true;
    next();
  }
}

// Starts `run` in its turn on `lane` and hands its outcome to `result`; a caller that settles its own callers passes no
// promise on. Returns the move of a call still queued as background to the end of the query queue; a started call stays.
function schedule<T>(
  lane: Lane,
  run: (cache: LocalLightModelCache) => Promise<T>,
  isQuery: boolean,
  result: Pick<PromiseWithResolvers<T>, "resolve" | "reject">,
): () => void {
  const advance = (): void => {
    lane.running = false;
    drain(lane);
  };
  const start = (): void => {
    void Promise.resolve(lane.cache)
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
  };
  (isQuery ? lane.queries : lane.background).push(start);
  drain(lane);
  return () => {
    const at = lane.background.indexOf(start);
    if (at !== -1) {
      lane.background.splice(at, 1);
      lane.queries.push(start);
    }
  };
}

function enqueue<T>(lane: Lane, run: (cache: LocalLightModelCache) => Promise<T>, priority: LocalLightLoadPriority): Promise<T> {
  const result = Promise.withResolvers<T>();
  schedule(lane, run, priority === LOCAL_LIGHT_LOAD_PRIORITY.query, result);
  return result.promise;
}

/** The pool's query worker as the scheduler drives it, and the log its failed load is reported to. */
interface ScheduledQueryWorker {
  readonly cache: LocalLightModelCache;
  readonly log: InferenceLog;
}

/** A text embed with the wait for its model's load: a query queues at once behind that load, any other call after it. */
interface ScheduledText {
  readonly modelId: ModelId;
  readonly texts: readonly string[];
  readonly inputType: Parameters<LocalLightModelCache["embedTexts"]>[2];
  readonly encoding: LocalTextEncoding | undefined;
  readonly signal: AbortSignal;
  readonly loaded: Promise<void>;
}
type ScheduledTextEmbed = (call: ScheduledText) => Promise<Float32Array[]>;

/** A rerank with the wait for its model's load: it queues at once behind that load, as a text query does. */
interface ScheduledRerank {
  readonly modelId: ModelId;
  readonly query: string;
  readonly documents: Parameters<LocalLightModelCache["scorePairs"]>[2];
  readonly serving: Parameters<LocalLightModelCache["scorePairs"]>[3];
  readonly signal: AbortSignal;
  readonly loaded: Promise<void>;
}

/** The scheduled cache, its model loads at a priority, and the wait for every worker's copy of a slot's model. */
// Its `load` runs on the shared worker, and an encoder then loads into the query worker.
interface ScheduledCache
  extends Omit<LocalLightModelCache, "preload" | "embedTexts" | "embedClipTexts" | "scorePairs" | "embedImages">,
    Pick<LocalLightReadinessDeps, "load" | "hasten"> {
  readonly embedTexts: ScheduledTextEmbed;
  readonly embedClipTexts: ScheduledTextEmbed;
  readonly scorePairs: (call: ScheduledRerank) => Promise<number[]>;
  readonly embedImages: (modelId: ModelId, images: Parameters<LocalLightModelCache["embedImages"]>[1], signal: AbortSignal) => Promise<Float32Array[]>;
  /** Settles once each worker that serves the slot holds the model, or has failed to load it; it never rejects. A
   *  preload settles at the shared worker's load, so a first query waits for one load only. */
  readonly copies: (slot: LocalLightModelSlot, modelId: ModelId) => Promise<void>;
}

/** Preserve the cache API while bounding native work and combining concurrent text inputs. `query`, when given, is the
 *  pool's query worker: an encoder preload also loads it, and query embeds run there once it holds the encoder. */
export function createScheduledCache(cache: LocalLightModelCache, query?: ScheduledQueryWorker): ScheduledCache {
  const shared = laneOf(cache);
  const queryLane = query === undefined ? undefined : laneOf(query.cache);
  // The encoders the query worker holds, and each load it has started, which never rejects.
  const queryHolds = new Set<ModelId>();
  const queryLoads = new Map<ModelId, Promise<void>>();
  let pending = 0;
  const groups = new Map<string, TextGroup>();
  // Each queued or running load's move to query priority, keyed by slot and model.
  const hastens = new Map<string, () => void>();
  const loadKeyOf = ({ slot, modelId }: LocalLightPrefetchTarget): string => `${slot}:${modelId}`;

  // Load the encoder into the query worker in the background. A failed load leaves its queries on the shared worker.
  function loadQueryCopy(lane: Lane, log: InferenceLog, modelId: ModelId): void {
    if (queryLoads.has(modelId)) {
      return;
    }
    queryLoads.set(
      modelId,
      enqueue(lane, (target) => target.preload("embed", modelId), LOCAL_LIGHT_LOAD_PRIORITY.background).then(
        () => {
          queryHolds.add(modelId);
        },
        (error: unknown) => {
          queryLoads.delete(modelId);
          log.warn(
            { modelId, err: scrubbedText(toError(error).message, NO_PROVIDER_SECRETS) },
            "local-light: the query worker could not load the encoder; queries run on the shared worker",
          );
        },
      ),
    );
  }

  function admit<T>(run: () => Promise<T>): Promise<T> {
    if (pending >= LOCAL_LIGHT_MAX_PENDING) {
      return Promise.reject(new QueueFullRefusal());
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
    options: {
      readonly isQuery: boolean;
      readonly encoding: LocalTextEncoding | undefined;
      readonly signal: AbortSignal;
      readonly loaded: Promise<void>;
    },
  ): Promise<Float32Array[]> {
    const { isQuery, encoding, signal, loaded } = options;
    if (!isQuery) {
      return loaded.then(() => queued(method, modelId, texts, { isQuery, encoding, signal, loadFailure: LOADED }));
    }
    // TRAP: a query's batch holds the lane while it awaits its load, which is sound only because the readiness door has
    // already queued that load at query priority or moved it there (`createLocalLightReadiness`), so the load is ahead of
    // this call on the same lane. A query call queued ahead of its own load would hold the lane the load needs, forever.
    return queued(method, modelId, texts, { isQuery, encoding, signal, loadFailure: loaded.then(() => null, toError) });
  }

  function queued(
    method: TextGroup["method"],
    modelId: ModelId,
    texts: readonly string[],
    options: {
      readonly isQuery: boolean;
      readonly encoding: LocalTextEncoding | undefined;
      readonly signal: AbortSignal;
      readonly loadFailure: Promise<Error | null>;
    },
  ): Promise<Float32Array[]> {
    const { isQuery, encoding, signal, loadFailure } = options;
    const lane = isQuery && queryLane !== undefined && queryHolds.has(modelId) ? queryLane : shared;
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
            schedule(lane, (target) => settleTextBatch(target, captured, batch), isQuery, SETTLED_BY_BATCH);
          }
        });
      }
      return Promise.all(
        texts.map((input) => {
          const result = Promise.withResolvers<Float32Array>();
          group.items.push({ text: input, signal, loadFailure, resolve: result.resolve, reject: result.reject });
          return result.promise;
        }),
      );
    });
  }

  return {
    embedTexts: ({ modelId, texts, inputType, encoding, signal, loaded }) =>
      text("embedTexts", modelId, texts, { isQuery: inputType === "query", encoding, signal, loaded }),
    embedClipTexts: ({ modelId, texts, inputType, encoding, signal, loaded }) =>
      text("embedClipTexts", modelId, texts, { isQuery: inputType === "query", encoding, signal, loaded }),
    embedImages: (modelId, images, signal) =>
      admit(() =>
        enqueue(
          shared,
          (target) => (signal.aborted ? Promise.reject(callerStopped()) : target.embedImages(modelId, images)),
          LOCAL_LIGHT_LOAD_PRIORITY.background,
        ),
      ),
    // TRAP: the call holds the lane while it awaits its load, sound for the reason a text query's batch is (`text` above):
    // the readiness door queued that load at query priority, or moved it there, before this call queued behind it. The
    // load's failure is a value, so a load that fails before the call's turn is never an unhandled rejection.
    scorePairs: ({ modelId, query: queryText, documents, serving, signal, loaded }): Promise<number[]> => {
      const loadFailure = loaded.then(() => null, toError);
      return admit(() =>
        enqueue(
          shared,
          async (target) => {
            const failure = await loadFailure;
            if (failure !== null) {
              throw failure;
            }
            if (signal.aborted) {
              throw callerStopped();
            }
            return await target.scorePairs(modelId, queryText, documents, serving);
          },
          LOCAL_LIGHT_LOAD_PRIORITY.query,
        ),
      );
    },
    // The query worker runs only text embeds, so only the encoder loads there too, and only after the shared worker's load
    // has the files on disk: two loads at once would download the same weights twice.
    load: (target, priority) =>
      admit(async () => {
        const { slot, modelId, onnx } = target;
        const key = loadKeyOf(target);
        const loaded = Promise.withResolvers<void>();
        hastens.set(
          key,
          schedule(shared, (worker) => worker.preload(slot, modelId, onnx), priority === LOCAL_LIGHT_LOAD_PRIORITY.query, loaded),
        );
        try {
          await loaded.promise;
        } finally {
          hastens.delete(key);
        }
        if (slot === "embed" && queryLane !== undefined && query !== undefined) {
          loadQueryCopy(queryLane, query.log, modelId);
        }
      }),
    hasten: (target) => hastens.get(loadKeyOf(target))?.(),
    loadFailed: cache.loadFailed,
    copies: async (slot, modelId): Promise<void> => {
      if (slot === "embed") {
        await queryLoads.get(modelId);
      }
    },
  };
}
