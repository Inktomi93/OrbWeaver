// The text-embed task on the openai-compat wire: an `EmbeddingModelV4.doEmbed` per POST, with each control kept as code
// keyed off the resolved capability:
//   • The window guard is client-side: every input is clamped to `capability.embedding.maxInputTokens`
//     (discounted by `safeTokenWindow`, since the estimate's error is proportional) and the engine is asked for
//     nothing, because a `truncate_prompt_tokens` knob turns an over-window input into an unbounded hang. A clamp
//     is logged, since a silently shortened embed changes what a vector means.
//   • The transport batch is bounded by tokens as well as items: `features.embedBatch.maxTokens` caps
//     a POST; the deadline scales with the tokens it carries at `floorTokensPerSec`. A model's own
//     `maxBatchInputs` caps the item count below the wire's.
//   • `dimensions` rides only for a model that honours it (`mrl`, decided in `packages/inference/src/resolve/embed.ts`);
//     `fitToDim` cuts a longer MRL vector and refuses every other width mismatch. No error text decides a retry.
//   • `input_type` rides for a model whose capability says it takes one (`takesInputType`), spelled with that model's
//     own words for query and document (`inputTypes`, else `query` and `document`).
//   • the ChatML scaffold when the capability says `promptScaffold: "chatml"`; the query and document instructions
//     when `instructionAware`.
// Empty inputs filter to `null` (the `EmbedResult` contract); vectors land L2-normalized (the same primitive
// local-light uses — the local↔hosted swap needs byte-identical norms).

import type { EmbeddingModelV4, EmbeddingModelV4Result } from "@ai-sdk/provider";
import type { EmbeddingBatchObservation } from "@orb/contracts/embeddings";
import type { EmbeddingCapability } from "@orb/contracts/inference";
import type { EmbedResult, SoleEmbedResult } from "@orb/contracts/providers";
import type { ModelId } from "@orb/kit/ids";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { estimateTokens } from "@orb/kit/tokens";
import { z } from "zod";
import {
  EMBED_CLAMPED_EVENT,
  forEachConcurrent,
  logTaskWarnings,
  providerErrorOf,
  providerLogger,
  requestDeadline,
  resolvedScrubSet,
  responseCacheOf,
  scrubbedText,
  speaksResponseReplay,
} from "#backends/http";
import { replyPriceOf, reportedCostOf } from "#backends/language-model";
import type { EmbedClamp } from "#backends/wire";
import {
  clampEmbedInput,
  DEFAULT_INPUT_TYPES,
  embeddingCostOf,
  embeddingCountRefusal,
  embeddingPrompt,
  embeddingReplyShape,
  fitToDim,
  INPUT_TYPE_KEY,
  soleOf,
} from "#backends/wire";
import type { EmbedRequest, ReportedServedModel, Resolved, ScrubbedText, SoleEmbedRequest } from "#contract";
import { embedRequestTimeoutMs, ownText, ProviderError } from "#contract";
import type { VectorFit } from "#src/contract/wire.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import type { EmbedDeps, ModelCall } from "./contract.ts";
import { EMBED_API, embeddingModelFor } from "./model.ts";

// An embed that names no side is a document, as the native Google embed reads it.
const DOCUMENT_INPUT = "document" satisfies NonNullable<EmbedRequest["inputType"]>;
const DEFAULT_CHUNK_ITEMS = 128;
const MS_PER_SEC = 1000;
const embeddingResponseSchema = z.object(embeddingReplyShape).strip();

interface KeptInput {
  readonly index: number;
  readonly prompt: string;
  readonly tokens: number;
}

function requireEmbedding(connection: Resolved, label: ScrubbedText): EmbeddingCapability {
  if (connection.capability.kind !== "embedding") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${label}: the connection's model is a ${connection.capability.kind} model, not an embedding model`,
    });
  }
  return connection.capability.embedding;
}

type ClampWarn = (index: number, clamp: EmbedClamp) => void;

// One input's prompt: clamped to the window, then scaffolded. Only a non-blank text reaches it.
function keepInput(at: { readonly index: number; readonly text: string }, req: EmbedRequest, capability: EmbeddingCapability, warn: ClampWarn): KeptInput {
  const { index, text } = at;
  const clamped = clampEmbedInput(text, capability, (clamp) => warn(index, clamp));
  const prompt = embeddingPrompt(clamped, req, capability);
  return { index, prompt, tokens: estimateTokens(prompt) };
}

function selectInputs(inputs: readonly string[], req: EmbedRequest, capability: EmbeddingCapability, warn: ClampWarn): KeptInput[] {
  const kept: KeptInput[] = [];
  for (let i = 0; i < inputs.length; i += 1) {
    const text = inputs[i] ?? "";
    if (text.trim().length > 0) {
      kept.push(keepInput({ index: i, text }, req, capability, warn));
    }
  }
  return kept;
}

// Pack the kept inputs into POSTs bounded by BOTH the item count and the token ceiling. An input that alone
// exceeds the ceiling still gets its own POST: it is already window-clamped, refusing it would drop content.
function packBatches(kept: readonly KeptInput[], maxItems: number, maxTokens: number | undefined): KeptInput[][] {
  const batches: KeptInput[][] = [];
  let current: KeptInput[] = [];
  let tokens = 0;
  for (const item of kept) {
    const overTokens = maxTokens !== undefined && tokens + item.tokens > maxTokens;
    if (current.length > 0 && (current.length >= maxItems || overTokens)) {
      batches.push(current);
      current = [];
      tokens = 0;
    }
    current.push(item);
    tokens += item.tokens;
  }
  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

interface EmbedOnceArgs {
  readonly model: EmbeddingModelV4;
  readonly values: readonly string[];
  readonly dimensions: number | undefined;
  readonly signal: AbortSignal;
}

// The width rides the V4 call option, which every transport's embedding model reads, never a provider-options key: the
// compatible SDK reads its options under a spelling of the provider id and warns on a hyphenated one.
function embedOnce(args: EmbedOnceArgs): Promise<EmbeddingModelV4Result> {
  return Promise.resolve(
    args.model.doEmbed({ values: [...args.values], abortSignal: args.signal, ...(args.dimensions === undefined ? {} : { dimensions: args.dimensions }) }),
  );
}

function postDeadlineMs(tokens: number, baseMs: number, floorTokensPerSec: number | undefined): number {
  return floorTokensPerSec === undefined ? baseMs : Math.max(baseMs, Math.ceil((tokens / floorTokensPerSec) * MS_PER_SEC));
}

interface PostRun {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly req: EmbedRequest;
  readonly model: EmbeddingModelV4;
  readonly label: ScrubbedText;
  readonly dimensions: number | undefined;
  readonly fit: VectorFit;
}

interface BatchRun extends PostRun {
  readonly vectors: (Float32Array<ArrayBuffer> | null)[];
}

function batchObservationOf(req: EmbedRequest, result: EmbeddingModelV4Result, inputCount: number, at: number): ReportedServedModel<EmbeddingBatchObservation> {
  const parsed = embeddingResponseSchema.safeParse(result.response?.body);
  const responseCache = speaksResponseReplay(req.connection) ? responseCacheOf(result.response?.headers, resolvedScrubSet(req.connection)) : undefined;
  const usage = {
    promptTokens: parsed.success ? (parsed.data.usage?.prompt_tokens ?? null) : null,
    totalTokens: parsed.success ? (parsed.data.usage?.total_tokens ?? null) : null,
  };
  const price = replyPriceOf(reportedCostOf(parsed.success ? parsed.data.usage : undefined), responseCache);
  const served = parsed.success ? (parsed.data.model ?? null) : null;
  return {
    inputCount,
    inputModalities: ["text"],
    servedModel: served === null ? null : scrubbedText(served, resolvedScrubSet(req.connection)),
    usage,
    tokenDetails: null,
    cost: embeddingCostOf({ promptTokens: usage.promptTokens, requestUnits: 1, pricing: req.connection.features.pricing, measured: price, textOnly: true, at }),
  };
}

// ONE POST: the deadline sized by the batch's tokens, the reply's observation recorded; the vectors it holds are the
// caller's to count and fit.
async function postBatch(run: PostRun, batch: readonly KeptInput[]): Promise<EmbeddingModelV4Result["embeddings"]> {
  const { req, model, label } = run;
  const { features } = req.connection;
  const tokens = batch.reduce((sum, item) => sum + item.tokens, 0);
  const post = requestDeadline(
    req.signal,
    postDeadlineMs(tokens, embedRequestTimeoutMs(features), features.embedBatch?.floorTokensPerSec),
    run.scheduleTimeout,
  );
  // Reserved before the send: concurrent workers' answers land in provider order, but the ledger follows send order.
  const ledgerSlot = req.embeddingAccounting?.reserveBatch();
  try {
    const result = await embedOnce({
      model,
      values: batch.map((item) => item.prompt),
      dimensions: run.dimensions,
      signal: post.signal,
    }).catch((err: unknown) => {
      throw providerErrorOf(err, label, req.connection, run.now);
    });
    const observation = batchObservationOf(req, result, batch.length, run.now());
    ledgerSlot?.record(observation);
    return result.embeddings;
  } finally {
    ledgerSlot?.release();
    post.dispose();
  }
}

// ONE POST of a batch: the count asserted, every vector fitted into its slot.
async function runBatch(run: BatchRun, batch: readonly KeptInput[]): Promise<void> {
  const embeddings = await postBatch(run, batch);
  if (embeddings.length !== batch.length) {
    throw embeddingCountRefusal(run.label, batch.length, embeddings.length);
  }
  for (const [j, vec] of embeddings.entries()) {
    const slot = batch[j];
    if (slot !== undefined) {
      run.vectors[slot.index] = fitToDim(vec, run.fit, run.label);
    }
  }
}

export async function runOpenAiCompatEmbed(req: EmbedRequest<"openai-compat">, deps: EmbedDeps): Promise<EmbedResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} embed (${connection.model})`;
  const capability = requireEmbedding(connection, label);
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const inputs: readonly string[] = typeof req.input === "string" ? [req.input] : req.input;
  const kept = selectInputs(inputs, req, capability, clampWarning(log, connection.model));
  const vectors: (Float32Array<ArrayBuffer> | null)[] = new Array<Float32Array<ArrayBuffer> | null>(inputs.length).fill(null);
  if (kept.length === 0) {
    return { vectors, model: connection.model };
  }
  try {
    const { post, call, maxItems } = await prepareRun({ req, deps, label, capability });
    const run: BatchRun = { ...post, vectors };
    const batches = packBatches(kept, maxItems, connection.features.embedBatch?.maxTokens);
    await forEachConcurrent(batches.length, connection.features.concurrency.embed, async (i) => {
      const batch = batches[i];
      if (batch !== undefined) {
        await runBatch(run, batch);
      }
    });
    logTaskWarnings(log, connection.model, call.warnings);
    return { vectors, model: connection.model };
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  }
}

/** One text that is not blank, embedded alone: its one POST is parsed down to the one vector the reply must hold. */
export async function runOpenAiCompatEmbedSole(req: SoleEmbedRequest<"openai-compat">, deps: EmbedDeps): Promise<SoleEmbedResult> {
  const { connection } = req;
  const label = ownText`${connection.providerId} embed (${connection.model})`;
  const capability = requireEmbedding(connection, label);
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const kept = keepInput({ index: 0, text: req.input }, req, capability, clampWarning(log, connection.model));
  try {
    const { post, call } = await prepareRun({ req, deps, label, capability });
    const embeddings = await postBatch(post, [kept]);
    const vector = fitToDim(
      soleOf(embeddings, (got) => embeddingCountRefusal(label, 1, got)),
      post.fit,
      label,
    );
    logTaskWarnings(log, connection.model, call.warnings);
    return { vectors: [vector], model: connection.model };
  } catch (err) {
    throw providerErrorOf(err, label, connection, deps.now);
  }
}

function clampWarning(log: ReturnType<typeof providerLogger>, model: ModelId): ClampWarn {
  return (index, clamp) => log.emit("warn", ownText`${EMBED_CLAMPED_EVENT}`, { model, index, ...clamp });
}

interface PrepareArgs {
  readonly req: EmbedRequest<"openai-compat">;
  readonly deps: EmbedDeps;
  readonly label: ScrubbedText;
  readonly capability: EmbeddingCapability;
}

// The model call and the batch run both paths build over one request.
async function prepareRun(args: PrepareArgs): Promise<{ readonly post: PostRun; readonly call: ModelCall; readonly maxItems: number }> {
  const { req, deps, label, capability } = args;
  const { connection } = req;
  const call: ModelCall = {
    connection,
    deps: deps.transport,
    label,
    api: EMBED_API,
    plan: null,
    chatBody: NO_CHAT_BODY,
    foldSameRole: false,
    replyImages: false,
    warnings: [],
    ...(capability.takesInputType === true
      ? { extraBody: { [INPUT_TYPE_KEY]: (capability.inputTypes ?? DEFAULT_INPUT_TYPES)[req.inputType ?? DOCUMENT_INPUT] } }
      : {}),
  };
  const model = embeddingModelFor(call);
  const maxPerCall = (await Promise.resolve(model.maxEmbeddingsPerCall)) ?? DEFAULT_CHUNK_ITEMS;
  const maxItems = Math.min(maxPerCall, DEFAULT_CHUNK_ITEMS, capability.maxBatchInputs ?? DEFAULT_CHUNK_ITEMS);
  const post: PostRun = {
    scheduleTimeout: deps.scheduleTimeout,
    now: deps.now,
    req,
    model,
    label,
    dimensions: req.dimensions,
    fit: { dims: req.dimensions ?? capability.dims, mrl: capability.mrl },
  };
  return { post, call, maxItems };
}
