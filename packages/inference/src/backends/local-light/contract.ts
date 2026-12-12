import type { Backend } from "#src/contract/backend.ts";
import type { LocalLightLifetime, LocalLightLoadPriority, LocalLightPrefetchTarget } from "#src/contract/backend-lifetimes.ts";
import { ProviderError } from "#src/contract/errors.ts";
import type { LoadTransformersKernel } from "#src/contract/local-light-kernel.ts";
import type { InferenceDeps, InferenceLog, LocalLightModelCache, LocalLightWorkerOptions } from "#src/contract/runtime.ts";
import { ownText } from "#src/contract/scrubbed.ts";
import { INFERENCE_QUEUE_FULL_MESSAGE } from "./local-light-copy.ts";

/** Calls the scheduler and the worker each hold, queued or running, before new ones are refused: room for overlapping seeds, a stop for a flood. */
export const LOCAL_LIGHT_MAX_PENDING = 64;

/** The refusal of a call the pending bound turned away. Nothing is wrong with the model, so a load it refused is not a
 *  failed load: the readiness door forgets it and the next call starts afresh. */
export class QueueFullRefusal extends ProviderError {
  constructor() {
    super({ kind: "server", retryable: true, message: ownText`${INFERENCE_QUEUE_FULL_MESSAGE}` });
  }
}

/** The worker pool's roles: `shared` runs every call, `query` runs only interactive query embeds when the host keeps one. */
const LOCAL_LIGHT_WORKER_ROLES = ["shared", "query"] as const;
export type LocalLightWorkerRole = (typeof LOCAL_LIGHT_WORKER_ROLES)[number];

export interface LocalLightBackendDeps {
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly log: InferenceDeps["log"];
  readonly superviseDetached: InferenceDeps["superviseDetached"];
  readonly config: NonNullable<InferenceDeps["localLight"]> | undefined;
  /** The inference Worker's environment, read when it starts. */
  readonly childEnv: InferenceDeps["env"]["childProcessEnv"];
}

export interface LocalLightBackend extends LocalLightLifetime {
  readonly backend: Backend<"local-light">;
  readonly loadFailed: LocalLightModelCache["loadFailed"];
}

export interface ModelCacheConfig extends LocalLightWorkerOptions {
  readonly log: InferenceLog;
  /** Owned fire-and-forget for a model disposal. */
  readonly detach: (name: string, fn: () => Promise<void>) => void;
}

/** The tokenizer surface the pair fit needs; the lib's tokenizer satisfies it. */
export interface PairTokenizer {
  readonly encode: (text: string, options?: { text_pair?: string | null; add_special_tokens?: boolean }) => number[];
  readonly decode: (ids: number[], options: { skip_special_tokens: boolean }) => string;
}

export interface LocalLightReadinessDeps {
  /** Load the target's model on the scheduler at `priority`. */
  readonly load: (target: LocalLightPrefetchTarget, priority: LocalLightLoadPriority) => Promise<void>;
  /** Move the target's load, while it is still queued behind background calls, to query priority. */
  readonly hasten: (target: LocalLightPrefetchTarget) => void;
  /** Whether a load of this target has finished on this machine before, so its files are whole on disk. A folder the
   *  lib created is no proof: a download that failed or was cut off leaves part of the model behind. */
  readonly completed: (target: LocalLightPrefetchTarget) => boolean;
  /** Record that a load of this target finished, for {@link LocalLightReadinessDeps.completed} to read. */
  readonly markCompleted: (target: LocalLightPrefetchTarget) => Promise<void>;
  /** Wait until every worker that serves the target holds its model; never rejects. A warm-up waits for it, a load does not. */
  readonly copies: (target: LocalLightPrefetchTarget) => Promise<void>;
  readonly log: InferenceLog;
}

export interface LocalLightPrefetchDeps {
  readonly cache: () => Pick<LocalLightModelCache, "preload">;
  readonly log: InferenceLog;
  readonly detach: (name: string, fn: () => Promise<void>) => void;
}

export interface StHead {
  /** The hidden size the head reads: the encoder's `hidden_size` must equal it. */
  readonly inputDim: number;
  readonly dense: DenseLayer;
  readonly normWeight: Float32Array;
  readonly normBias: Float32Array;
  readonly score: DenseLayer;
}

export interface WorkerModelCache extends LocalLightModelCache {
  /** The pool's `query` worker as a cache, or `undefined` when the host runs every call on the shared worker. */
  readonly query: LocalLightModelCache | undefined;
  /** Stop the worker and reject its pending calls, waiting a bounded time for it to exit. Every later call is
   *  refused as `aborted`: close runs at shutdown, and a worker started after it would be torn down mid-run. */
  readonly close: () => Promise<void>;
  /** Join actual worker exit, including workers lost to an error before their exit event arrives. */
  readonly settle: () => Promise<void>;
}

export type TransformersModule = Awaited<ReturnType<LoadTransformersKernel>>;

export interface DenseLayer {
  readonly weight: Float32Array;
  readonly bias: Float32Array | undefined;
  readonly inDim: number;
  readonly outDim: number;
  readonly activation: (x: number) => number;
}
