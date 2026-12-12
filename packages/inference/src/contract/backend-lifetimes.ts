// What the package API hands the server to warm, check and stop the backends that own a process: the agent-sdk
// child and the local-light worker. A backend's other shapes stay in its own `contract.ts`.

import type { RerankOnnx } from "@orb/contracts/inference";
import type { ModelId } from "@orb/kit/ids";
import type { LocalLightModelSlot } from "./runtime.ts";

export interface AgentSdkLifetime {
  readonly cancel: () => void;
  readonly settle: () => Promise<void>;
}

export interface LocalLightPrefetchTarget {
  readonly slot: LocalLightModelSlot;
  readonly modelId: ModelId;
  /** The reranker's capability `rerank.onnx`, so the warm-up loads the files the first request will. */
  readonly onnx?: RerankOnnx | undefined;
}

export interface LocalLightPrefetchHandle {
  /** Schedule the walk (detached, so boot never awaits it). Returns the drain, which stops before the next slot. */
  readonly start: (targets: readonly LocalLightPrefetchTarget[]) => () => void;
}

/** Whose wait a model load serves. The shared worker runs a `query` load ahead of queued background calls, so a
 *  person's first search on a cold model waits for its load, never for the indexing queued before it. */
export const LOCAL_LIGHT_LOAD_PRIORITY = { query: "query", background: "background" } as const;
export type LocalLightLoadPriority = (typeof LOCAL_LIGHT_LOAD_PRIORITY)[keyof typeof LOCAL_LIGHT_LOAD_PRIORITY];

// `downloading`: the weights are not on disk and their download is running. `failed`: the last download failed, so the
// caller proceeds and meets the load's own error.
const LOCAL_LIGHT_READINESS = ["ready", "downloading", "failed"] as const;
export type LocalLightReadiness = (typeof LOCAL_LIGHT_READINESS)[number];

export interface LocalLightReadinessHandle {
  /** Start a model's load at `priority` if none has run, and answer without waiting for a download. A load from weights
   *  already on disk is awaited, because it takes seconds. A `query` caller moves a load still queued behind background
   *  calls ahead of them. */
  readonly check: (target: LocalLightPrefetchTarget, priority: LocalLightLoadPriority) => Promise<LocalLightReadiness>;
  /** Start a model's load at `priority` if none has run and wait for it, download included; a failed load rejects with
   *  its error. A `query` caller moves a queued load ahead as `check` does. */
  readonly ready: (target: LocalLightPrefetchTarget, priority: LocalLightLoadPriority) => Promise<void>;
  /** Load a model whose files a finished load left whole on disk into every worker that serves it, and wait for that.
   *  Starts nothing for a model that is not on disk, so a warm-up never downloads, and never rejects: a failed load is
   *  the next model call's to meet. */
  readonly warm: (target: LocalLightPrefetchTarget) => Promise<void>;
}

export interface LocalLightLifetime {
  readonly prefetch: LocalLightPrefetchHandle;
  readonly readiness: LocalLightReadinessHandle;
  /** The active embedding space tag for a model id: the same string the embed results carry. */
  readonly embedSpace: (modelId: ModelId) => string;
  /** Stop the inference worker (bounded); a no-op for an injected cache or a worker never started. */
  readonly close: () => Promise<void>;
  readonly settle: () => Promise<void>;
}
