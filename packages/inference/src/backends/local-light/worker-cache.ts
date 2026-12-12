// The local-light worker pool: the model cache hosted on worker threads. onnxruntime-node runs every inference and
// session load synchronously on its calling thread, so an in-thread cache blocks the server's request loop for seconds
// per embed. The main thread never imports transformers.js; each worker loads its own copy of the weights.
// The pool has one worker per role (`LOCAL_LIGHT_WORKER_ROLES`). `shared` runs every call. `query` runs only interactive
// query embeds, so a search never waits behind an indexing call that is already inside the native model: such a call
// cannot be interrupted, only finished. The query worker holds a second copy of the encoder, measured at about 1.9 GiB
// more steady and 2.2 GiB more peak resident memory with the q8 encoder (`pnpm measure:local-light-query`); the owner
// approved that cost (deja:bf25abe9-2547-406e-bdac-86038ecedfb0). A host that cannot spare it sets
// `LOCAL_LIGHT_QUERY_WORKER=off`, and every call then runs on the shared worker, where a query still runs ahead of
// queued indexing batches.

import { Worker } from "node:worker_threads";
import { isHubModelId } from "@orb/contracts/inference";
import type { ImageInput } from "@orb/contracts/role-clients";
import { errorMessage } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import type { ScheduleOp } from "@orb/kit/time";
import { ProviderError } from "#src/contract/errors.ts";
import type { InferenceLog, LocalLightModelCache, LocalLightWorkerOptions } from "#src/contract/runtime.ts";
import { NO_PROVIDER_SECRETS, quotedFields, quotedText, scrubbedText } from "#src/contract/sanitize.ts";
import { ownText } from "#src/contract/scrubbed.ts";
import type { LocalLightBackendDeps, LocalLightWorkerRole, WorkerModelCache } from "./contract.ts";
import { LOCAL_LIGHT_MAX_PENDING } from "./contract.ts";
import { IMAGE_NOT_BYTES_MESSAGE, INFERENCE_QUEUE_FULL_MESSAGE, NOT_HUB_MODEL_ID_MESSAGE } from "./local-light-copy.ts";
import type {
  LocalLightHostMessage,
  LocalLightWorkerCall,
  LocalLightWorkerFailure,
  LocalLightWorkerMessage,
  LocalLightWorkerValue,
} from "./worker-contract.ts";

// How long `close` waits for the worker to exit: one embed or rerank run returns well inside it. A model load
// in progress can outlast it; the process exit then tears the worker down mid-run and aborts (exit 134).
const LOCAL_LIGHT_WORKER_CLOSE_MS = 10_000;

interface WorkerModelCacheConfig extends LocalLightWorkerOptions {
  readonly scheduleTimeout: ScheduleOp;
  readonly closeWaitMs?: number | undefined;
  readonly maxPending?: number | undefined;
  readonly log: InferenceLog;
  // The Worker's `process.env`, read each time a Worker starts.
  readonly childEnv: LocalLightBackendDeps["childEnv"];
  /** Whether the pool keeps a `query` worker beside the shared one. */
  readonly queryWorker: boolean;
}

export function toWorkerFailure(err: unknown): LocalLightWorkerFailure {
  if (err instanceof ProviderError) {
    return { kind: "provider", init: { ...err.carried(), message: err.message } };
  }
  return { kind: "error", message: errorMessage(err) };
}

function fromWorkerFailure(failure: LocalLightWorkerFailure): Error {
  return failure.kind === "provider" ? new ProviderError(failure.init) : new Error(failure.message);
}

function workerLostError(detail: string): ProviderError {
  // The detail can carry the worker's own exit text, so it is scrubbed rather than proven own words.
  return new ProviderError({
    kind: "server",
    retryable: true,
    message: ownText`local-light: the inference worker stopped (${scrubbedText(detail, NO_PROVIDER_SECRETS)})`,
  });
}

// SECURITY: a string image makes transformers.js fetch that URL or read that path inside the worker, where the
// egress firewall (installed per thread, on the server thread only) never sees it. Only bytes cross.
function requireImageBytes(image: ImageInput): Uint8Array {
  if (typeof image === "string") {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${IMAGE_NOT_BYTES_MESSAGE}` });
  }
  return image;
}

// SECURITY: transformers.js reads any id that is not a Hub `owner/repo` as a path on this host (`isHubModelId`).
// The connection verbs refuse such an id at write time, but a stored row is never re-judged on read, so every call
// is checked here too, before the worker starts or the id crosses to it.
function notHubModelIdError(): ProviderError {
  return new ProviderError({ kind: "invalid", retryable: false, message: ownText`${NOT_HUB_MODEL_ID_MESSAGE}` });
}

interface Pending {
  readonly modelId: ModelId;
  readonly resolve: (value: LocalLightWorkerValue) => void;
  readonly reject: (err: Error) => void;
}

interface Live {
  readonly role: LocalLightWorkerRole;
  readonly worker: Worker;
  readonly pending: Map<number, Pending>;
  // Set once the worker is lost, so a second exit signal settles nothing twice.
  ended: boolean;
  // Set by `close`: the worker's exit is expected, not a crash.
  closing: boolean;
  readonly exited: PromiseWithResolvers<void>;
  joining: boolean;
}

export function createWorkerModelCache(config: WorkerModelCacheConfig): WorkerModelCache {
  const { log } = config;
  // Every member, so one added to the options and not read here fails `tsc`; a spread would copy the host's callbacks across the thread.
  const options: Required<LocalLightWorkerOptions> = {
    kernelModule: config.kernelModule,
    cpuPercent: config.cpuPercent,
    cpuHost: config.cpuHost,
    device: config.device,
    embedDtype: config.embedDtype,
    cacheDir: config.cacheDir,
    allowRemoteModels: config.allowRemoteModels,
  };
  const maxPending = config.maxPending ?? LOCAL_LIGHT_MAX_PENDING;
  // Each role's failed loads: the query worker's failure leaves its queries on the shared worker, so it is no verdict on the model.
  const failedModels: Readonly<Record<LocalLightWorkerRole, Set<ModelId>>> = { shared: new Set(), query: new Set() };
  // The running worker of each role; a role starts its worker on its first call.
  const live = new Map<LocalLightWorkerRole, Live>();
  let closed = false;
  const workers = new Set<Live>();
  let settlement: Promise<void> | undefined;
  let nextId = 0;

  const settleAll = (state: Live, err: Error): void => {
    for (const pending of state.pending.values()) {
      pending.reject(err);
    }
    state.pending.clear();
  };

  const onMessage = (state: Live, message: LocalLightWorkerMessage): void => {
    if (message.type === "log") {
      // The worker's own log line, typed at its source; a structured clone carries no brand, so the host mints it again.
      log[message.level](quotedFields(message.fields, NO_PROVIDER_SECRETS), quotedText(message.message, NO_PROVIDER_SECRETS));
      return;
    }
    const pending = state.pending.get(message.id);
    if (pending === undefined) {
      return;
    }
    state.pending.delete(message.id);
    if (message.loadFailed) {
      failedModels[state.role].add(pending.modelId);
    } else {
      failedModels[state.role].delete(pending.modelId);
    }
    if (message.type === "reply") {
      pending.resolve(message);
    } else {
      pending.reject(fromWorkerFailure(message.failure));
    }
  };

  const lose = (state: Live, detail: string): void => {
    if (live.get(state.role) === state) {
      live.delete(state.role);
    }
    if (state.ended) {
      return;
    }
    state.ended = true;
    if (!state.closing) {
      log.error({ detail: scrubbedText(detail, NO_PROVIDER_SECRETS), pending: state.pending.size }, "local-light: the inference worker stopped unexpectedly");
    }
    settleAll(state, workerLostError(state.closing ? "closed" : detail));
  };

  const start = (role: LocalLightWorkerRole): Live => {
    const worker = new Worker(new URL("./model-worker.ts", import.meta.url), { workerData: options, env: config.childEnv() });
    // An idle worker must never hold the process open; shutdown closes it explicitly.
    worker.unref();
    const state: Live = { role, worker, pending: new Map(), ended: false, closing: false, exited: Promise.withResolvers<void>(), joining: false };
    workers.add(state);
    worker.on("message", (posted: unknown) => {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- law 1: a worker message is structured-cloned across the thread boundary from this host's own worker (UNSAFE_CAST_HOMES)
      onMessage(state, posted as LocalLightWorkerMessage);
    });
    worker.on("error", (err: Error) => {
      lose(state, err.message);
    });
    worker.on("exit", (code: number) => {
      lose(state, `exit code ${String(code)}`);
      state.exited.resolve();
      workers.delete(state);
    });
    return state;
  };

  function call(role: LocalLightWorkerRole, request: LocalLightWorkerCall): Promise<LocalLightWorkerValue> {
    if (!isHubModelId(request.modelId)) {
      return Promise.reject(notHubModelIdError());
    }
    if (closed) {
      return Promise.reject(
        new ProviderError({ kind: "aborted", retryable: false, message: ownText`local-light: the inference worker is closed for shutdown` }),
      );
    }
    const running = live.get(role);
    if (running !== undefined && running.pending.size >= maxPending) {
      return Promise.reject(new ProviderError({ kind: "server", retryable: true, message: ownText`${INFERENCE_QUEUE_FULL_MESSAGE}` }));
    }
    const state = running ?? start(role);
    live.set(role, state);
    const id = nextId;
    nextId += 1;
    const { promise, resolve, reject } = Promise.withResolvers<LocalLightWorkerValue>();
    state.pending.set(id, { modelId: request.modelId, resolve, reject });
    // A pending call holds the process open.
    state.worker.ref();
    const message: LocalLightHostMessage = { type: "call", id, call: request };
    state.worker.postMessage(message);
    return promise.finally(() => {
      if (state.pending.size === 0 && !state.joining) {
        state.worker.unref();
      }
    });
  }

  const vectors = async (
    role: LocalLightWorkerRole,
    request: Exclude<LocalLightWorkerCall, { readonly op: "scorePairs" | "preload" }>,
  ): Promise<Float32Array[]> => {
    const reply = await call(role, request);
    if (reply.op === "scorePairs" || reply.op === "preload" || reply.op !== request.op) {
      throw workerLostError("mismatched embedding reply");
    }
    return reply.value;
  };

  // Close one worker: ask it to exit and wait a bounded time for it.
  const closeWorker = async (state: Live): Promise<void> => {
    state.closing = true;
    const bound = Promise.withResolvers<"timeout">();
    const waitMs = config.closeWaitMs ?? LOCAL_LIGHT_WORKER_CLOSE_MS;
    const cancelTimer = config.scheduleTimeout(() => bound.resolve("timeout"), waitMs);
    const closeMessage: LocalLightHostMessage = { type: "close" };
    state.worker.postMessage(closeMessage);
    const outcome = await Promise.race([state.exited.promise.then(() => "exited" as const), bound.promise]);
    cancelTimer();
    if (outcome === "timeout") {
      if (!state.joining) {
        state.worker.unref();
      }
      log.warn({ role: state.role, waitedMs: waitMs }, "local-light: the inference worker is still inside a model call; shutdown continues without it");
    }
    settleAll(state, workerLostError("closed"));
  };

  const close = async (): Promise<void> => {
    closed = true;
    const running = [...live.values()];
    live.clear();
    await Promise.all(running.map(closeWorker));
  };

  // One role's view of the pool, as the cache the scheduler drives.
  const viewOf = (role: LocalLightWorkerRole): LocalLightModelCache => ({
    embedTexts: (modelId, texts, _inputType, encoding): Promise<Float32Array[]> =>
      texts.length === 0 ? Promise.resolve([]) : vectors(role, { op: "embedTexts", modelId, texts, encoding }),
    embedClipTexts: (modelId, texts, _inputType, encoding): Promise<Float32Array[]> =>
      texts.length === 0 ? Promise.resolve([]) : vectors(role, { op: "embedClipTexts", modelId, texts, encoding }),
    embedImages: async (modelId, images): Promise<Float32Array[]> =>
      images.length === 0 ? [] : await vectors(role, { op: "embedImages", modelId, images: images.map(requireImageBytes) }),
    scorePairs: async (modelId, query, documents, serving): Promise<number[]> => {
      if (documents.length === 0) {
        return [];
      }
      const reply = await call(role, { op: "scorePairs", modelId, query, documents, serving });
      if (reply.op !== "scorePairs") {
        throw workerLostError("mismatched rerank reply");
      }
      return reply.value;
    },
    preload: async (slot, modelId, onnx): Promise<void> => {
      const reply = await call(role, { op: "preload", modelId, slot, onnx });
      if (reply.op !== "preload") {
        throw workerLostError("mismatched preload reply");
      }
    },
    loadFailed: (modelId): boolean => failedModels[role].has(modelId),
  });

  return {
    ...viewOf("shared"),
    query: config.queryWorker ? viewOf("query") : undefined,
    // Never `terminate()`: stopping the thread while onnxruntime-node is inside a run makes its binding throw a
    // C++ exception nothing can catch, and that aborts the whole process. The worker exits itself instead.
    close,
    settle: (): Promise<void> => {
      settlement ??= (async (): Promise<void> => {
        closed = true;
        const held = [...workers];
        for (const state of held) {
          state.joining = true;
          state.worker.ref();
        }
        await using completion = new AsyncDisposableStack();
        completion.defer(async (): Promise<void> => {
          await Promise.all(held.map((state) => state.exited.promise));
        });
        await close();
      })();
      return settlement;
    },
  };
}
