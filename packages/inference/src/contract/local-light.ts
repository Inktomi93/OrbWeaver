import type { RerankOnnx } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { ProviderBackend } from "./backend.ts";
import type { LoadTransformersKernel } from "./local-light-kernel.ts";
import type { InferenceDeps, InferenceLog, LocalLightModelCache, LocalLightModelSlot, LocalLightWorkerOptions } from "./runtime.ts";

export type { LocalLightModelCache } from "./runtime.ts";

export interface LocalLightBackendDeps {
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly log: InferenceDeps["log"];
  readonly superviseDetached: InferenceDeps["superviseDetached"];
  readonly config: NonNullable<InferenceDeps["localLight"]> | undefined;
  /** The inference Worker's environment, read when it starts. */
  readonly childEnv: InferenceDeps["env"]["childProcessEnv"];
}

export interface LocalLightBackend {
  readonly backend: ProviderBackend;
  readonly prefetch: LocalLightPrefetchHandle;
  readonly readiness: LocalLightReadinessHandle;
  /** THE ACTIVE local-light embedding space tag for a model id — the same string the embed results carry. */
  readonly embedSpace: (modelId: ModelId) => string;
  readonly loadFailed: LocalLightModelCache["loadFailed"];
  /** Stop the inference worker (bounded); a no-op for an injected cache or a worker never started. */
  readonly close: () => Promise<void>;
  readonly settle: () => Promise<void>;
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

export interface LocalLightPrefetchTarget {
  readonly slot: LocalLightModelSlot;
  readonly modelId: ModelId;
  /** The reranker's capability `rerank.onnx`, so the warm-up loads the files the first request will. */
  readonly onnx?: RerankOnnx | undefined;
}

export interface LocalLightPrefetchHandle {
  /** Schedule the walk (detached — boot never awaits it). Returns the drain: stops BEFORE the next slot. */
  readonly start: (targets: readonly LocalLightPrefetchTarget[]) => () => void;
}

/** `downloading`: the weights are not on disk and their download is running. `failed`: the last download failed, so the
 *  caller proceeds and meets the load's own error. */
const LOCAL_LIGHT_READINESS = ["ready", "downloading", "failed"] as const;
export type LocalLightReadiness = (typeof LOCAL_LIGHT_READINESS)[number];

export interface LocalLightReadinessHandle {
  /** Start a model's load if none has run, and answer without waiting for a download. A load from weights already on
   *  disk is awaited, because it takes seconds. */
  readonly check: (target: LocalLightPrefetchTarget) => Promise<LocalLightReadiness>;
  /** Start a model's load if none has run and wait for it, download included; a failed load rejects with its error. */
  readonly ready: (target: LocalLightPrefetchTarget) => Promise<void>;
}

export interface LocalLightReadinessDeps {
  readonly cache: () => Pick<LocalLightModelCache, "preload">;
  /** Whether a load of this target has finished on this machine before, so its files are whole on disk. A folder the
   *  lib created is no proof: a download that failed or was cut off leaves part of the model behind. */
  readonly completed: (target: LocalLightPrefetchTarget) => boolean;
  /** Record that a load of this target finished, for {@link LocalLightReadinessDeps.completed} to read. */
  readonly markCompleted: (target: LocalLightPrefetchTarget) => Promise<void>;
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
