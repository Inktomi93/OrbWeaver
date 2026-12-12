// Lazy, memoized transformers.js/ONNX model loader and inference seam: the sole home of the `@huggingface/transformers`
// coupling, so the task files stay pure transforms.
//
// THE IMPORT IS DYNAMIC ON PURPOSE: `@huggingface/transformers` pulls `onnxruntime-node`, whose NAPI binding loads at
// import time. This module runs inside the local-light worker (`model-worker.ts`); deferring the import to the first model
// load keeps a thread that never runs a model from loading the binding at all.

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import type { DataType, DeviceType, Tensor } from "@huggingface/transformers";
import type { LocalLightDevice, LocalTextEncoding, RerankOnnx } from "@orb/contracts/inference";
import { LOCAL_LIGHT_DEVICES, LOCAL_TEXT_ENCODING, WIRE } from "@orb/contracts/inference";
import type { ImageInput } from "@orb/contracts/role-clients";
import { readBounded } from "@orb/kit/bounded-read";
import { toError } from "@orb/kit/error-message";
import { everyMember, isPlainObject } from "@orb/kit/guards";
import type { ModelId } from "@orb/kit/ids";
import { isDataType, resolveEmbedDtype } from "#src/contract/embed-dtype.ts";
import { ProviderError } from "#src/contract/errors.ts";
import type { LocalLightKernelModule } from "#src/contract/local-light-kernel.ts";
import { EMBED_WINDOWED_EVENT, RERANK_CLAMPED_EVENT } from "#src/contract/provider-events.ts";
import type { InferenceLog, LocalLightModelCache, LocalLightModelSlot } from "#src/contract/runtime.ts";
import { NO_PROVIDER_SECRETS, scrubbedCause, scrubbedError, scrubbedText } from "#src/contract/sanitize.ts";
import type { ScrubbedText } from "#src/contract/scrubbed.ts";
import { ownText } from "#src/contract/scrubbed.ts";
import type { ModelCacheConfig, PairTokenizer, StHead, TransformersModule } from "./contract.ts";
import { localLightCpuThreads, readsUnder } from "./cpu-budget.ts";
import { CACHE_DIR_NOT_CREATABLE_MESSAGE, HEAD_FILE_LIMIT_BYTES, LOCAL_LIGHT_ABORTED_MESSAGE } from "./local-light-copy.ts";
import { loadStHead, scoreHiddenStates } from "./st-head.ts";
import { encodeTextWindows } from "./text-windows.ts";

// Small on purpose — each ONNX session holds native (off-heap) memory.
const MODEL_CACHE_CAP = 4;
// The module loader caches the evaluated module, so a repeat call resolves the same namespace without a second load.
function loadTransformers(): Promise<TransformersModule> {
  return import("@huggingface/transformers");
}

function isKernelModule(value: unknown): value is LocalLightKernelModule {
  return (
    typeof value === "object" &&
    value !== null &&
    "loadTransformers" in value &&
    typeof value.loadTransformers === "function" &&
    "fetch" in value &&
    typeof value.fetch === "function"
  );
}

async function loadExecutionKernel(module: string | undefined): Promise<TransformersModule> {
  if (module === undefined) {
    return await loadTransformers();
  }
  // eslint-disable-next-line no-restricted-syntax -- Only the testkit sets this provider seam; production boot passes none. The import evaluates the module before the shape check runs, so the check refuses using a wrong module, not loading one.
  const execution: unknown = await import(module);
  if (!isKernelModule(execution)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`local-light: kernel execution module has no library loader` });
  }
  const kernel = await execution.loadTransformers(loadTransformers);
  kernel.env.fetch = execution.fetch;
  return kernel;
}

const CPU_DEVICE: DeviceType = "cpu";
// How a reranker whose capability names no `onnx` serving runs: the transformers.js export convention at fp32 (an offline
// box may hold only `onnx/model.onnx`).
const DEFAULT_RERANK_ONNX: RerankOnnx = { head: "sequence-classification", dtype: "fp32" };
// The boot's device list names every device the lib's own union does, so one the lib adds fails `tsc` here until it is listed.
everyMember<DeviceType>()(LOCAL_LIGHT_DEVICES);

// Unset, the CPU: the device the lib runs on everywhere. A name outside the vocabulary never gets here (the boot refuses it).
function resolveDevice(configured: LocalLightDevice | undefined): DeviceType {
  return configured ?? CPU_DEVICE;
}

function abortedError(): ProviderError {
  return new ProviderError({ kind: "aborted", retryable: false, message: ownText`${LOCAL_LIGHT_ABORTED_MESSAGE}` });
}

// In-process ONNX work can't be interrupted mid-run, so a request checks at task boundaries and stops WAITING on
// the model (see `abortableWait`) rather than stopping the model.
export function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw abortedError();
  }
}

function tensorRows(t: Tensor): Float32Array[] {
  const lastDim = t.dims.at(-1) ?? 0;
  if (lastDim === 0) {
    return [];
  }
  // The lib's `DataArray` union includes bigint-backed arrays; every model here emits floats, so a bigint
  // tensor is a wrong-model defect, not a case to widen for.
  const flat = t.data;
  // `DataArray` also admits a plain `any[]`; a model's output tensor is always a typed array.
  if (Array.isArray(flat) || flat instanceof BigInt64Array || flat instanceof BigUint64Array) {
    throw new ProviderError({
      kind: "server",
      retryable: false,
      message: ownText`local-light: a model produced an integer tensor where float embeddings/logits were expected`,
    });
  }
  const rows: Float32Array[] = [];
  for (let base = 0; base + lastDim <= flat.length; base += lastDim) {
    const row = new Float32Array(lastDim);
    for (let d = 0; d < lastDim; d += 1) {
      // The lib's typed-array union names `Float16Array`, which this program's lib set does not declare, so the
      // element reads as `any`; `Number` states that it is a number.
      row[d] = Number(flat[base + d] ?? 0);
    }
    rows.push(row);
  }
  return rows;
}

// The lib's processor and model calls are typed `any`; the named output map is checked here, where it enters.
function outputMap(value: unknown, modelId: ModelId, stage: "processor" | "model"): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new ProviderError({ kind: "server", retryable: false, message: ownText`local-light model "${modelId}" ${stage} returned no output map` });
  }
  return value;
}

function requireTensor(
  out: Record<string, unknown>,
  key: "logits" | "last_hidden_state" | "input_ids" | "text_embeddings" | "image_embeddings",
  modelId: ModelId,
  TensorCtor: TransformersModule["Tensor"],
): Tensor {
  const value = out[key];
  if (!(value instanceof TensorCtor)) {
    throw new ProviderError({ kind: "server", retryable: false, message: ownText`local-light model "${modelId}" produced no "${key}" output tensor` });
  }
  return value;
}

// Token cells (pairs × padded length) one rerank forward pass may hold. Activation memory grows with the batch and faster
// than linearly with length, so one padded batch of long pairs can take gigabytes.
const RERANK_BATCH_TOKENS = 2048;

// Document indexes grouped into forward passes under `RERANK_BATCH_TOKENS`, shortest first so a batch pads to a similar
// length. A pair longer than the budget runs alone, and so does every pair of a dynamically quantized file, whose
// activation scales come from the whole batch and would make a score depend on its neighbours.
function rerankBatches(pairLengths: readonly number[], dynamicQuantized = false): number[][] {
  const order = pairLengths.map((_, i) => i).sort((a, b) => (pairLengths[a] ?? 0) - (pairLengths[b] ?? 0));
  if (dynamicQuantized) {
    return order.map((index) => [index]);
  }
  const batches: number[][] = [];
  let current: number[] = [];
  for (const index of order) {
    // Sorted ascending, so this pair is the batch's longest and sets its padded length.
    const padded = pairLengths[index] ?? 0;
    if (current.length > 0 && (current.length + 1) * padded > RERANK_BATCH_TOKENS) {
      batches.push(current);
      current = [];
    }
    current.push(index);
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

function toImageSource(image: ImageInput): string | Blob {
  return typeof image === "string" ? image : new Blob([Uint8Array.from(image)]);
}

// The lib's getSession() can leave a detached loader promise that rejects unhandled when a model file is
// missing — a scoped listener converts that specific escape into a rejection of this load.
const TRANSFORMERS_LOADER_FRAMES = ["getModelFile", "getCoreModelFile", "loadResourceFile"];

function isTransformersLoaderEscape(err: unknown): boolean {
  if (!(err instanceof Error) || typeof err.stack !== "string") {
    return false;
  }
  const { stack } = err;
  return stack.includes("@huggingface/transformers") && TRANSFORMERS_LOADER_FRAMES.some((frame) => stack.includes(frame));
}

type OwnModelLoad = <T>(load: () => Promise<T>) => Promise<T>;

// One guard per model cache, and one cache per local-light worker, so the listener and its queue are that worker's.
// ASSUMES(single-replica): live in-process promise rejectors tied to THIS process's in-flight loads.
function createLoadBelt(): OwnModelLoad {
  const inFlightLoadRejectors: ((err: Error) => void)[] = [];
  let installed = false;
  const onRejection = (err: unknown): void => {
    if (isTransformersLoaderEscape(err)) {
      inFlightLoadRejectors.shift()?.(toError(err));
      return;
    }
    throw err;
  };
  const register = (reject: (err: Error) => void): (() => void) => {
    inFlightLoadRejectors.push(reject);
    if (!installed) {
      installed = true;
      process.on("unhandledRejection", onRejection);
    }
    return (): void => {
      const idx = inFlightLoadRejectors.indexOf(reject);
      if (idx >= 0) {
        inFlightLoadRejectors.splice(idx, 1);
      }
    };
  };
  return async <T>(load: () => Promise<T>): Promise<T> => {
    const { promise: orphanGuard, reject: rejectOrphan } = Promise.withResolvers<never>();
    const cleanup = register(rejectOrphan);
    try {
      return await Promise.race([load(), orphanGuard]);
    } finally {
      cleanup();
    }
  };
}

// On failure with a non-CPU device, retry once on CPU so a missing/broken CUDA EP never bricks embeddings.
async function loadWithCpuFallback<T>(own: OwnModelLoad, device: DeviceType, log: InferenceLog, build: (device: DeviceType) => Promise<T>): Promise<T> {
  try {
    return await own(() => build(device));
  } catch (err) {
    if (device === CPU_DEVICE) {
      throw err;
    }
    log.warn({ err: scrubbedText(String(err), NO_PROVIDER_SECRETS), device }, "local-light: model load failed on device; retrying on cpu");
    return await own(() => build(CPU_DEVICE));
  }
}

interface MemoEntry<T> {
  readonly promise: Promise<T>;
  refs: number;
  evictionPending: boolean;
  disposed: boolean;
}

// Keyed by `K`: a model id for the embedder and processor, the composite serving key for the reranker and tokenizer.
interface ModelMemo<T, K extends string> {
  (key: K): Promise<T>;
  withLease: <R>(key: K, use: (value: T) => Promise<R>) => Promise<R>;
  /** Whether the key's most recent load rejected, until a later load of it succeeds. */
  failed: (key: K) => boolean;
  /** Record that a loaded entry cannot serve (its outputs do not match its serving) and drop it, so the
   *  availability verdict says so and the next call loads afresh. */
  markFailed: (key: K) => void;
}

// The lease-counted single-flight memo every model slot below is built from.
function createMemo<T, K extends string>(
  load: (key: K) => Promise<T>,
  dispose: (value: T) => Promise<void>,
  detach: ModelCacheConfig["detach"],
  disposeName: string,
): ModelMemo<T, K> {
  const entries = new Map<K, MemoEntry<T>>();
  const failedIds = new Set<K>();
  const disposeEntry = (entry: MemoEntry<T>): void => {
    if (entry.disposed || !entry.evictionPending || entry.refs > 0) {
      return;
    }
    entry.disposed = true;
    detach(disposeName, async () => {
      await dispose(await entry.promise);
    });
  };
  const getEntry = (key: K): MemoEntry<T> => {
    const existing = entries.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = load(key);
    const entry: MemoEntry<T> = { promise: created, refs: 0, evictionPending: false, disposed: false };
    entries.set(key, entry);
    // The memo caches the RESOLVED model, never a rejection: a rejected entry evicts itself once settled, so the
    // next call retries the load, and every caller still receives the original rejection through `entry.promise`.
    void created.then(
      () => {
        failedIds.delete(key);
      },
      () => {
        failedIds.add(key);
        if (entries.get(key) === entry) {
          entries.delete(key);
        }
      },
    );
    if (entries.size > MODEL_CACHE_CAP) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) {
        const evicted = entries.get(oldest);
        entries.delete(oldest);
        if (evicted !== undefined) {
          evicted.evictionPending = true;
          disposeEntry(evicted);
        }
      }
    }
    return entry;
  };
  const withLease = async <R>(key: K, use: (value: T) => Promise<R>): Promise<R> => {
    const entry = getEntry(key);
    entry.refs += 1;
    try {
      return await use(await entry.promise);
    } finally {
      entry.refs -= 1;
      disposeEntry(entry);
    }
  };
  const failed = (key: K): boolean => failedIds.has(key);
  const markFailed = (key: K): void => {
    failedIds.add(key);
    const entry = entries.get(key);
    if (entry !== undefined) {
      entries.delete(key);
      entry.evictionPending = true;
      disposeEntry(entry);
    }
  };
  const memo = (key: K): Promise<T> => getEntry(key).promise;
  memo.withLease = withLease;
  memo.failed = failed;
  memo.markFailed = markFailed;
  return memo satisfies ModelMemo<T, K>;
}

// SECURITY: the resolved path goes to the log, never into the message. A `ProviderError.message` reaches the tRPC wire,
// and an absolute host path discloses the deployment layout and, under `/home/<user>/…`, the OS account. The caller keeps
// the actionable half (which env var to set), the operator keeps the diagnostic half on the log line `ensureCacheDir`
// writes beside the throw, and `cause` stays attached so an err-serializing logger further up loses nothing either.
function cacheDirError(cause: unknown): ProviderError {
  return new ProviderError({
    kind: "server",
    retryable: false,
    message: ownText`${CACHE_DIR_NOT_CREATABLE_MESSAGE}`,
    cause: scrubbedError(cause, NO_PROVIDER_SECRETS),
  });
}

// Creating the root up front turns the read-only-rootfs case into one typed failure. The path it failed on
// is operator-only and is logged here rather than carried on the error — see cacheDirError.
async function ensureCacheDir(dir: string, log: InferenceLog): Promise<void> {
  await mkdir(dir, { recursive: true }).catch((err: unknown) => {
    log.error({ err: scrubbedCause(err, NO_PROVIDER_SECRETS), cacheDir: dir }, "local-light: the model cache directory is not creatable");
    throw cacheDirError(err);
  });
}

// Cut one query/document pair to `maxTokens` real tokens: the query to at most half of what the special tokens leave, the
// document to the rest. The tokenizer's own truncation would instead cut the joined pair's tail, and at the model's full
// length rather than the served window. A cut decodes with special tokens kept: skipping them would delete every
// unknown-token piece (`[UNK]`) from the text, and the pair would under-fill its window. The batch call still passes
// `max_length`, so a re-encode that drifts by a token can never exceed the window.
function fitPairToWindow(tok: PairTokenizer, query: string, document: string, maxTokens: number): { query: string; document: string; budget: number } {
  const plain = { add_special_tokens: false };
  const specials = tok.encode("a", { text_pair: "b" }).length - tok.encode("a", plain).length - tok.encode("b", plain).length;
  const budget = Math.max(0, maxTokens - specials);
  const cut = (text: string, limit: number): string => {
    if (limit <= 0) {
      return "";
    }
    const ids = tok.encode(text, plain);
    return ids.length <= limit ? text : tok.decode(ids.slice(0, limit), { skip_special_tokens: false });
  };
  const fittedQuery = cut(query, Math.floor(budget / 2));
  return { query: fittedQuery, document: cut(document, budget - tok.encode(fittedQuery, plain).length), budget };
}

function tokenizerError(modelId: ModelId, cause: unknown): ProviderError {
  return new ProviderError({
    kind: "server",
    retryable: false,
    message: ownText`local-light reranker "${modelId}": tokenizing the pairs failed`,
    cause: scrubbedError(cause, NO_PROVIDER_SECRETS),
  });
}

// Run tokenizer work, surfacing a failure as a typed provider error naming the model.
function tokenizeBatch<T>(modelId: ModelId, run: () => T): T {
  try {
    return run();
  } catch (err) {
    throw tokenizerError(modelId, err);
  }
}

// The detail can quote a repo's file names and a preset's dtype, so it is scrubbed rather than proven own words.
function rerankLoadError(modelId: ModelId, detail: string): ProviderError {
  return new ProviderError({
    kind: "invalid",
    retryable: false,
    message: ownText`local-light reranker "${modelId}": ${scrubbedText(detail, NO_PROVIDER_SECRETS)}`,
  });
}

// The lib options a reranker's ONNX serving selects. An architecture the row names no file for is refused: serving
// another architecture's quantized kernels, or silently the fp32 file, is a different model on this box.
function rerankFileOptions(modelId: ModelId, onnx: RerankOnnx): { dtype: DataType; model_file_name?: string; revision?: string } {
  const { dtype } = onnx;
  if (!isDataType(dtype)) {
    throw rerankLoadError(modelId, `the dtype "${dtype}" is not one this backend loads`);
  }
  const revision = onnx.revision === undefined ? {} : { revision: onnx.revision };
  if (onnx.files === undefined) {
    return { dtype, ...revision };
  }
  const file = onnx.files[process.arch];
  if (file === undefined) {
    throw rerankLoadError(modelId, `no ONNX file is listed for this CPU architecture (${process.arch})`);
  }
  return { dtype, model_file_name: file, ...revision };
}

// A head file's downloaded body, bounded at `HEAD_FILE_LIMIT_BYTES`. One past the bound is refused, never cut, because a
// cut weight file parses as a different file. It drains through kit's bounded reader, not the HTTP door's capped text
// reader: the worker's import graph may reach no module door (policy `local-light-worker-no-door`).
async function readHeadFileBody(res: Response, label: ScrubbedText): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body === null) {
    return new Uint8Array(size);
  }
  const read = await readBounded(res.body, HEAD_FILE_LIMIT_BYTES + 1, (chunk) => {
    chunks.push(chunk);
    size += chunk.byteLength;
    return size;
  });
  if (read.tearDown !== null) {
    throw read.tearDown.error;
  }
  if (!read.whole) {
    throw new ProviderError({ kind: "server", retryable: false, message: ownText`${label}: the download ran past ${HEAD_FILE_LIMIT_BYTES} bytes` });
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// Read one file of a model repo through the lib's own cache layout (`<cacheDir>/<id>/[<revision>/]<file>`),
// downloading it at that revision when remote models are allowed. The head modules are files the lib never fetches.
async function readRepoFile(
  mod: TransformersModule,
  repo: { readonly modelId: ModelId; readonly revision: string | undefined },
  file: string,
  onCacheHit: (path: string) => void,
): Promise<Uint8Array> {
  const { modelId, revision } = repo;
  const cached = mod.env.cacheDir === null ? null : join(mod.env.cacheDir, modelId, ...(revision === undefined ? [] : [revision]), file);
  if (cached !== null && existsSync(cached)) {
    onCacheHit(cached);
    return await readFile(cached);
  }
  if (!mod.env.allowRemoteModels) {
    throw rerankLoadError(modelId, `${file} is not in the model cache and remote models are off`);
  }
  const url = `${mod.env.remoteHost}${mod.env.remotePathTemplate.replace("{model}", modelId).replace("{revision}", revision ?? "main")}${file}`;
  // The lib's own transport, so these files take the same path (and the same egress rules) as the weights do.
  const res: unknown = await mod.env.fetch(url);
  if (!(res instanceof Response)) {
    throw rerankLoadError(modelId, `${file} fetch returned no Response`);
  }
  if (!res.ok) {
    throw new ProviderError({
      kind: "server",
      retryable: true,
      message: ownText`local-light reranker "${modelId}": ${scrubbedText(file, NO_PROVIDER_SECRETS)} download failed (HTTP ${res.status})`,
    });
  }
  const bytes = await readHeadFileBody(res, ownText`local-light reranker "${modelId}": ${scrubbedText(file, NO_PROVIDER_SECRETS)}`);
  if (cached !== null) {
    // Write beside the target and rename over it, as the lib's own file cache does, so a crash mid-write can never
    // leave a half file that reads as cached.
    await mkdir(dirname(cached), { recursive: true });
    const partial = `${cached}.${String(process.pid)}.${randomUUID()}.part`;
    try {
      await writeFile(partial, bytes);
      await rename(partial, cached);
    } finally {
      // After a successful rename there is nothing at this path; after a failed write or rename this drops the stray.
      await rm(partial, { force: true });
    }
  }
  return bytes;
}

// Load a CrossEncoder head, repairing a damaged cache once: when a head built from cached files fails to parse or
// to fit, those files are deleted and fetched again before the load is reported failed.
async function loadHeadRepairing(
  mod: TransformersModule,
  repo: { readonly modelId: ModelId; readonly revision: string | undefined },
  log: InferenceLog,
): Promise<StHead> {
  const cachedFiles = new Set<string>();
  const read = (file: string): Promise<Uint8Array> => readRepoFile(mod, repo, file, (path) => cachedFiles.add(path));
  try {
    return await loadStHead(read);
  } catch (err) {
    if (cachedFiles.size === 0 || !mod.env.allowRemoteModels) {
      throw err;
    }
    log.warn(
      { modelId: repo.modelId, err: scrubbedText(String(err), NO_PROVIDER_SECRETS) },
      "local-light: a cached reranker head did not load; fetching its files again",
    );
    await Promise.all([...cachedFiles].map((path) => rm(path, { force: true })));
    return await loadStHead((file) => readRepoFile(mod, repo, file, () => undefined));
  }
}

type RerankModel = Awaited<ReturnType<TransformersModule["AutoModel"]["from_pretrained"]>>;

type LoadedReranker =
  | { readonly head: "sequence-classification"; readonly model: RerankModel }
  | { readonly head: "sentence-transformers"; readonly model: RerankModel; readonly scorer: StHead };

// Release an encoder its reranker can never use, then raise why. The memo disposes only a load that resolved, so this
// is the encoder's last owner. The caller needs the load's failure; a failed release is the operator's to read.
async function refuseEncoder(model: RerankModel, failure: unknown, modelId: ModelId, log: InferenceLog): Promise<never> {
  await model.dispose().catch((err: unknown) => {
    log.warn({ modelId, err: scrubbedText(String(err), NO_PROVIDER_SECRETS) }, "local-light: a refused reranker encoder did not dispose");
  });
  throw failure;
}

// One score per batch row, read the way the serving's head says. A missing or misshapen output throws.
function readScores(loaded: LoadedReranker, out: Record<string, unknown>, modelId: ModelId, TensorCtor: TransformersModule["Tensor"]): (number | undefined)[] {
  if (loaded.head === "sequence-classification") {
    return tensorRows(requireTensor(out, "logits", modelId, TensorCtor)).map((row) => row.at(-1));
  }
  const hidden = requireTensor(out, "last_hidden_state", modelId, TensorCtor);
  if (!(hidden.data instanceof Float32Array)) {
    throw new ProviderError({ kind: "server", retryable: false, message: ownText`local-light model "${modelId}" produced non-f32 hidden states` });
  }
  return scoreHiddenStates(loaded.scorer, hidden.data, hidden.dims);
}

function scoreCountError(modelId: ModelId, scored: number, pairs: number): ProviderError {
  return new ProviderError({
    kind: "server",
    retryable: false,
    message: ownText`local-light model "${modelId}" scored ${scored} of ${pairs} pairs in one pass`,
  });
}

// Each batch document with its own pass score. A pass that scores fewer or more rows than it was handed is refused:
// a document left without a score would rank at the bottom as if the model had judged it.
function placeScores(batch: readonly number[], scores: readonly (number | undefined)[], modelId: ModelId): (readonly [docIndex: number, score: number])[] {
  if (scores.length !== batch.length) {
    throw scoreCountError(modelId, scores.length, batch.length);
  }
  return batch.map((docIndex, row) => {
    const score = scores[row];
    if (score === undefined) {
      throw scoreCountError(modelId, scores.filter((s) => s !== undefined).length, batch.length);
    }
    return [docIndex, score] as const;
  });
}

interface RerankServingKey {
  readonly modelId: ModelId;
  readonly onnx: RerankOnnx;
}

// The memo key for one serving of one model: two servings of an id never share a loaded session.
function servingKey(modelId: ModelId, onnx: RerankOnnx): string {
  return `${modelId}\n${JSON.stringify(onnx)}`;
}

export function createModelCache(config: ModelCacheConfig): LocalLightModelCache {
  // Idle per-session pools must release CPUs instead of competing with the server and other cached models.
  const sessionOptions = {
    intraOpNumThreads: localLightCpuThreads(
      config.cpuHost?.affinity,
      config.cpuHost?.fsRoot === undefined ? undefined : readsUnder(config.cpuHost.fsRoot),
      config.cpuPercent,
    ),
    interOpNumThreads: 1,
    executionMode: "sequential" as const,
    extra: { session: { intra_op: { allow_spinning: "0" }, inter_op: { allow_spinning: "0" } } },
  };
  const device = resolveDevice(config.device);
  const embedDtype = resolveEmbedDtype(config.embedDtype);
  const cacheDir = config.cacheDir === undefined ? undefined : resolve(config.cacheDir);
  const configure = async (): Promise<TransformersModule> => {
    const mod = await loadExecutionKernel(config.kernelModule);
    if (config.allowRemoteModels !== undefined) {
      mod.env.allowRemoteModels = config.allowRemoteModels;
    }
    // SECURITY: local models on makes the lib read `<localModelPath>/<id>/` from this host's disk before the Hub, for
    // any id a plugin provider row names. Weights live in `cacheDir`, which the lib reads either way. An offline
    // deployment keeps it on, because the lib refuses to load with both sources off.
    mod.env.allowLocalModels = !mod.env.allowRemoteModels;
    if (cacheDir !== undefined) {
      await ensureCacheDir(cacheDir, config.log);
      mod.env.cacheDir = cacheDir;
    }
    return mod;
  };
  // Every caller awaits the ONE configuration: a caller that ran ahead of it would load with the lib's default
  // cache dir (inside node_modules). A failed configuration is dropped so the next load retries it.
  let configured: Promise<TransformersModule> | undefined;
  const transformers = (): Promise<TransformersModule> => {
    configured ??= configure().catch((err: unknown) => {
      configured = undefined;
      throw err;
    });
    return configured;
  };
  const { log } = config;
  const ownLoad = createLoadBelt();

  const jinaEmbedder = createMemo(
    async (id: ModelId) => {
      const { AutoModel } = await transformers();
      return await loadWithCpuFallback(ownLoad, device, log, (dev) =>
        AutoModel.from_pretrained(id, { device: dev, dtype: embedDtype, session_options: sessionOptions }),
      );
    },
    async (m) => {
      await m.dispose();
    },
    config.detach,
    "local-light.model.dispose:jina",
  );
  // Every reranker serving this cache has been asked for, by memo key; `loadFailed` reads them per model id.
  const servings = new Map<string, RerankServingKey>();
  const servingOf = (modelId: ModelId, onnx: RerankOnnx | undefined): string => {
    const resolved = onnx ?? DEFAULT_RERANK_ONNX;
    const key = servingKey(modelId, resolved);
    servings.set(key, { modelId, onnx: resolved });
    return key;
  };
  const servingFor = (key: string): RerankServingKey => {
    const serving = servings.get(key);
    if (serving === undefined) {
      throw new ProviderError({ kind: "server", retryable: false, message: ownText`local-light: a reranker load ran for an unregistered serving` });
    }
    return serving;
  };
  const reranker = createMemo(
    async (key): Promise<LoadedReranker> => {
      const { modelId: id, onnx } = servingFor(key);
      const files = rerankFileOptions(id, onnx);
      const mod = await transformers();
      const opts = { ...files, session_options: sessionOptions };
      if (onnx.head === "sequence-classification") {
        const model = await loadWithCpuFallback(ownLoad, device, log, (dev) =>
          mod.AutoModelForSequenceClassification.from_pretrained(id, { ...opts, device: dev }),
        );
        return { head: onnx.head, model };
      }
      // Settled, not `Promise.all`: a head that fails first must still wait for the encoder, or nothing owns its session.
      const [encoder, head] = await Promise.allSettled([
        loadWithCpuFallback(ownLoad, device, log, (dev) => mod.AutoModel.from_pretrained(id, { ...opts, device: dev })),
        loadHeadRepairing(mod, { modelId: id, revision: onnx.revision }, log),
      ]);
      if (encoder.status === "rejected") {
        throw encoder.reason;
      }
      const model = encoder.value;
      if (head.status === "rejected") {
        return await refuseEncoder(model, head.reason, id, log);
      }
      const scorer = head.value;
      // transformers' `PretrainedConfig` declares no `hidden_size`, though every encoder config carries one.
      const hiddenSize: unknown = "hidden_size" in model.config ? model.config.hidden_size : undefined;
      if (hiddenSize !== scorer.inputDim) {
        const refusal = rerankLoadError(id, `the encoder's hidden size ${String(hiddenSize)} does not feed the ${String(scorer.inputDim)}-wide scoring head`);
        return await refuseEncoder(model, refusal, id, log);
      }
      return { head: onnx.head, model, scorer };
    },
    async (loaded) => {
      await loaded.model.dispose();
    },
    config.detach,
    "local-light.model.dispose:reranker",
  );
  const tokenizer = createMemo(
    async (key) => {
      const { modelId, onnx } = servingFor(key);
      const { AutoTokenizer } = await transformers();
      return await AutoTokenizer.from_pretrained(modelId, onnx.revision === undefined ? {} : { revision: onnx.revision });
    },
    () => Promise.resolve(),
    config.detach,
    "local-light.model.dispose:tokenizer",
  );
  const processor = createMemo(
    async (id: ModelId) => {
      const { AutoProcessor } = await transformers();
      return await AutoProcessor.from_pretrained(id);
    },
    () => Promise.resolve(),
    config.detach,
    "local-light.model.dispose:processor",
  );
  const embedJinaTexts = async (modelId: ModelId, texts: readonly string[], encoding: LocalTextEncoding): Promise<Float32Array[]> =>
    processor.withLease(modelId, (proc) =>
      jinaEmbedder.withLease(modelId, async (model) => {
        const { Tensor: TensorCtor } = await transformers();
        const vectors: Float32Array[] = [];
        for (const [index, text] of texts.entries()) {
          const encoded = await encodeTextWindows(
            text,
            encoding,
            async (piece) => {
              const inputs = outputMap(await proc([piece], null, { padding: true, truncation: false }), modelId, "processor");
              const ids = requireTensor(inputs, "input_ids", modelId, TensorCtor);
              return { inputs, batch: ids.dims[0] ?? 0, length: ids.dims.length === 2 ? (ids.dims[1] ?? 0) : 0 };
            },
            async (inputs) => {
              const out = outputMap(await model(inputs), modelId, "model");
              const rows = tensorRows(requireTensor(out, "text_embeddings", modelId, TensorCtor));
              const vector = rows[0];
              if (rows.length !== 1 || vector === undefined) {
                throw new ProviderError({
                  kind: "server",
                  retryable: false,
                  message: ownText`local-light: a singleton text pass returned the wrong vector count`,
                });
              }
              return vector;
            },
          );
          if (encoded.windows > 1) {
            log.warn(
              { provider: true, wire: WIRE.localLight, event: EMBED_WINDOWED_EVENT, model: modelId, index, chars: text.length, windows: encoded.windows },
              EMBED_WINDOWED_EVENT,
            );
          }
          vectors.push(encoded.vector);
        }
        return vectors;
      }),
    );

  const slotLoaders: { readonly [K in LocalLightModelSlot]: (modelId: ModelId, onnx: RerankOnnx | undefined) => Promise<void> } = {
    rerank: async (modelId, onnx) => {
      const key = servingOf(modelId, onnx);
      await Promise.all([tokenizer(key), reranker(key)]);
    },
    embed: async (modelId) => {
      await Promise.all([processor(modelId), jinaEmbedder(modelId)]);
    },
  };

  const modelParts: readonly Pick<ModelMemo<unknown, ModelId>, "failed">[] = [jinaEmbedder, processor];
  const rerankFailed = (modelId: ModelId): boolean =>
    [...servings].some(([key, serving]) => serving.modelId === modelId && (reranker.failed(key) || tokenizer.failed(key)));

  return {
    async preload(slot, modelId, onnx): Promise<void> {
      await slotLoaders[slot](modelId, onnx);
    },
    loadFailed: (modelId): boolean => modelParts.some((part) => part.failed(modelId)) || rerankFailed(modelId),
    embedTexts(modelId, texts, _inputType, encoding = LOCAL_TEXT_ENCODING): Promise<Float32Array[]> {
      return texts.length === 0 ? Promise.resolve([]) : embedJinaTexts(modelId, texts, encoding);
    },
    async scorePairs(modelId, query, documents, serving): Promise<number[]> {
      if (documents.length === 0) {
        return [];
      }
      const key = servingOf(modelId, serving.onnx);
      const maxLength = serving.maxInputTokens;
      return await tokenizer.withLease(key, (tok) =>
        reranker.withLease(key, async (loaded) => {
          const { Tensor: TensorCtor } = await transformers();
          const pairs = tokenizeBatch(modelId, () => documents.map((doc) => fitPairToWindow(tok, query, doc, maxLength)));
          pairs.forEach((pair, index) => {
            const original = documents[index] ?? "";
            for (const [side, before, after] of [
              ["query", query, pair.query],
              ["document", original, pair.document],
            ] as const) {
              if (after.length !== before.length) {
                log.warn(
                  {
                    provider: true,
                    wire: WIRE.localLight,
                    event: RERANK_CLAMPED_EVENT,
                    model: modelId,
                    side,
                    index,
                    chars: before.length,
                    clampedToChars: after.length,
                    budget: pair.budget,
                  },
                  RERANK_CLAMPED_EVENT,
                );
              }
            }
          });
          const lengths = tokenizeBatch(modelId, () => pairs.map((pair) => Math.min(tok.encode(pair.query, { text_pair: pair.document }).length, maxLength)));
          const scores = new Array<number>(documents.length).fill(0);
          for (const batch of rerankBatches(lengths, serving.onnx?.dynamicQuantized === true)) {
            const inputs = tokenizeBatch(modelId, () =>
              tok(
                batch.map((i) => pairs[i]?.query ?? ""),
                { text_pair: batch.map((i) => pairs[i]?.document ?? ""), padding: true, truncation: true, max_length: maxLength },
              ),
            );
            const out = outputMap(await loaded.model(inputs), modelId, "model");
            let placed: (readonly [docIndex: number, score: number])[];
            try {
              placed = placeScores(batch, readScores(loaded, out, modelId, TensorCtor), modelId);
            } catch (err) {
              // The session loaded but cannot serve: report it unavailable rather than failing every rerank silently.
              reranker.markFailed(key);
              throw err;
            }
            for (const [docIndex, score] of placed) {
              scores[docIndex] = score;
            }
          }
          return scores;
        }),
      );
    },
    async embedImages(modelId, images): Promise<Float32Array[]> {
      if (images.length === 0) {
        return [];
      }
      return await processor.withLease(modelId, (proc) =>
        jinaEmbedder.withLease(modelId, async (model) => {
          const { RawImage, Tensor: TensorCtor } = await transformers();
          const vectors: Float32Array[] = [];
          for (const image of images) {
            const raw = await RawImage.read(toImageSource(image));
            const inputs = outputMap(await proc(null, [raw]), modelId, "processor");
            const out = outputMap(await model(inputs), modelId, "model");
            vectors.push(...tensorRows(requireTensor(out, "image_embeddings", modelId, TensorCtor)));
          }
          return vectors;
        }),
      );
    },
    embedClipTexts(modelId, texts, _inputType, encoding = LOCAL_TEXT_ENCODING): Promise<Float32Array[]> {
      return texts.length === 0 ? Promise.resolve([]) : embedJinaTexts(modelId, texts, encoding);
    },
  };
}
