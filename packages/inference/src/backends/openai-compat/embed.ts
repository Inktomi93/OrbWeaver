// The text-embed task on the openai-compat wire — an `EmbeddingModelV4.doEmbed` per POST, with the measured
// controls the vLLM surface paid for kept as CODE keyed off the resolved capability:
//   • THE WINDOW GUARD IS CLIENT-SIDE: every input is clamped to `capability.embedding.maxInputTokens`
//     (discounted by `safeTokenWindow` — the estimate's error is proportional) and the engine is asked for
//     NOTHING; a `truncate_prompt_tokens` knob converts an over-window input into an unbounded hang. A clamp
//     is LOGGED — a silently shortened embed quietly changes what a vector means.
//   • THE TRANSPORT BATCH IS BOUNDED BY TOKENS AS WELL AS ITEMS: `features.embedBatch.maxTokens` caps
//     a POST; the deadline scales with the tokens it carries at `floorTokensPerSec`. A model's own
//     `maxBatchInputs` caps the item count below the wire's.
//   • `dimensions` rides only for a model that honours it (`mrl`, decided in `packages/inference/src/resolve/embed.ts`);
//     `fitToDim` cuts a longer MRL vector and refuses every other width mismatch. No error text decides a retry.
//   • `input_type` rides for a model whose capability says it takes one (`takesInputType`), spelled with that model's
//     own words for query and document (`inputTypes`, else `query` and `document`).
//   • the ChatML scaffold when the capability says `promptScaffold: "chatml"` (Qwen3-VL-Embedding); the
//     query/document instructions when `instructionAware`.
// Empty inputs filter to `null` (the `EmbedResult` contract); vectors land L2-normalized (the same primitive
// local-light uses — the local↔hosted swap needs byte-identical norms).

import type { OpenAICompatibleEmbeddingModelOptions } from "@ai-sdk/openai-compatible";
import type { EmbeddingModelV4, EmbeddingModelV4Result } from "@ai-sdk/provider";
import type { EmbeddingBatchObservation } from "@orb/contracts/embeddings";
import type { EmbeddingCapability } from "@orb/contracts/inference";
import type { EmbedResult } from "@orb/contracts/providers";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { clampToTokenBudget, estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { z } from "zod";
import type { EmbedRequest, Resolved } from "#contract";
import { embedRequestTimeoutMs, ProviderError } from "#contract";
import type { EmbedDeps, ModelCall } from "#src/contract/openai-backend.ts";
import type { VectorFit } from "#src/contract/wire.ts";
import { NO_CHAT_BODY } from "#src/plan/turns.ts";
import { deadlineSignal } from "../http/abort-flatten.ts";
import { providerErrorFromHttp } from "../http/error-classify.ts";
import { EMBED_CLAMPED_EVENT, logTaskWarnings, providerLogger } from "../http/provider-log.ts";
import { responseCacheOf, speaksResponseReplay } from "../http/response-cache.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { reportedCostOf } from "../v4/result.ts";
import { embeddingCostOf } from "../wire/embedding-cost.ts";
import { embeddingPrompt, fitToDim } from "../wire/embedding-input.ts";
import { EMBED_API, embeddingModelFor } from "./model.ts";

const INPUT_TYPE_KEY = "input_type";
// An embed that names no side is a document, as the native Google embed reads it.
const DOCUMENT_INPUT = "document" satisfies NonNullable<EmbedRequest["inputType"]>;
// The words of a model whose row states none.
const DEFAULT_INPUT_TYPES = { query: "query", document: "document" } satisfies NonNullable<EmbeddingCapability["inputTypes"]>;
const PROMPT_SCAFFOLD_RESERVE_TOKENS = 64;
const DEFAULT_CHUNK_ITEMS = 128;
const MS_PER_SEC = 1000;
const reportedCount = z.number().int().nonnegative().nullish().catch(null);
const embeddingResponseSchema = z
  .object({
    model: z.string().min(1).nullish().catch(null),
    usage: z.looseObject({ prompt_tokens: reportedCount, total_tokens: reportedCount }).nullish().catch(null),
  })
  .strip();

interface KeptInput {
  readonly index: number;
  readonly prompt: string;
  readonly tokens: number;
}

function requireEmbedding(connection: Resolved, label: string): EmbeddingCapability {
  if (connection.capability.kind !== "embedding") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${label}: the connection's model is a ${connection.capability.kind} model, not an embedding model`,
    });
  }
  return connection.capability.embedding;
}

function selectInputs(
  inputs: readonly string[],
  req: EmbedRequest,
  capability: EmbeddingCapability,
  warn: (index: number, chars: number, clamped: number, budget: number) => void,
): KeptInput[] {
  const budget = safeTokenWindow(capability.maxInputTokens) - PROMPT_SCAFFOLD_RESERVE_TOKENS;
  const kept: KeptInput[] = [];
  for (let i = 0; i < inputs.length; i += 1) {
    const text = inputs[i] ?? "";
    if (text.trim().length === 0) {
      continue;
    }
    const clamped = clampToTokenBudget(text, budget);
    if (clamped.length !== text.length) {
      warn(i, text.length, clamped.length, budget);
    }
    const prompt = embeddingPrompt(clamped, req, capability);
    kept.push({ index: i, prompt, tokens: estimateTokens(prompt) });
  }
  return kept;
}

/** Pack the kept inputs into POSTs bounded by BOTH the item count and the token ceiling. An input that alone
 *  exceeds the ceiling still gets its own POST: it is already window-clamped, refusing it would drop content. */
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
  readonly key: string;
  readonly signal: AbortSignal;
}

function embedOnce(args: EmbedOnceArgs): Promise<EmbeddingModelV4Result> {
  const options = (args.dimensions === undefined ? {} : { dimensions: args.dimensions }) satisfies OpenAICompatibleEmbeddingModelOptions;
  return Promise.resolve(args.model.doEmbed({ values: [...args.values], abortSignal: args.signal, providerOptions: { [args.key]: options } }));
}

function postDeadlineMs(tokens: number, baseMs: number, floorTokensPerSec: number | undefined): number {
  return floorTokensPerSec === undefined ? baseMs : Math.max(baseMs, Math.ceil((tokens / floorTokensPerSec) * MS_PER_SEC));
}

interface BatchRun {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly req: EmbedRequest;
  readonly model: EmbeddingModelV4;
  readonly label: string;
  readonly secrets: ReturnType<typeof resolvedScrubSet>;
  readonly dimensions: number | undefined;
  readonly fit: VectorFit;
  readonly vectors: (Float32Array<ArrayBuffer> | null)[];
}

function batchObservationOf(req: EmbedRequest, result: EmbeddingModelV4Result, inputCount: number, at: number): EmbeddingBatchObservation {
  const parsed = embeddingResponseSchema.safeParse(result.response?.body);
  const responseCache = speaksResponseReplay(req.connection) ? responseCacheOf(result.response?.headers, resolvedScrubSet(req.connection)) : undefined;
  const usage = {
    promptTokens: parsed.success ? (parsed.data.usage?.prompt_tokens ?? null) : null,
    totalTokens: parsed.success ? (parsed.data.usage?.total_tokens ?? null) : null,
  };
  const measured = reportedCostOf(parsed.success ? parsed.data.usage : undefined);
  const price = measured ?? (responseCache?.status === "hit" ? { costUsd: 0, costDetails: { totalUsd: 0 } } : null);
  return {
    inputCount,
    inputModalities: ["text"],
    servedModel: parsed.success ? (parsed.data.model ?? null) : null,
    usage,
    tokenDetails: null,
    cost: embeddingCostOf({ promptTokens: usage.promptTokens, requestUnits: 1, pricing: req.connection.features.pricing, measured: price, textOnly: true, at }),
  };
}

/** ONE POST: the deadline sized by the batch's tokens, the count asserted, every vector fitted into its slot. */
async function runBatch(run: BatchRun, batch: readonly KeptInput[]): Promise<void> {
  const { req, model, label, secrets } = run;
  const { features } = req.connection;
  const tokens = batch.reduce((sum, item) => sum + item.tokens, 0);
  const post = deadlineSignal(req.signal, postDeadlineMs(tokens, embedRequestTimeoutMs(features), features.embedBatch?.floorTokensPerSec), run.scheduleTimeout);
  // Reserved before the send: concurrent workers' answers land in provider order, but the ledger follows send order.
  const ledgerSlot = req.embeddingAccounting?.reserveBatch();
  try {
    const result = await embedOnce({
      model,
      values: batch.map((item) => item.prompt),
      dimensions: run.dimensions,
      key: req.connection.providerId,
      signal: post.signal,
    }).catch((err: unknown) => {
      throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, { secrets, wire: req.connection.wire });
    });
    const observation = batchObservationOf(req, result, batch.length, run.now());
    ledgerSlot?.record(observation);
    if (result.embeddings.length !== batch.length) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `${label}: embedding count does not match the inputs — expected ${batch.length}, got ${result.embeddings.length}`,
      });
    }
    for (const [j, vec] of result.embeddings.entries()) {
      const slot = batch[j];
      if (slot !== undefined) {
        run.vectors[slot.index] = fitToDim(vec, run.fit, label);
      }
    }
  } finally {
    ledgerSlot?.release();
    post.dispose();
  }
}

export async function runOpenAiCompatEmbed(req: EmbedRequest, deps: EmbedDeps): Promise<EmbedResult> {
  const { connection } = req;
  const label = `${connection.providerId} embed (${connection.model})`;
  const capability = requireEmbedding(connection, label);
  const log = providerLogger(deps.log, connection.wire, connection.providerId);
  const inputs: readonly string[] = typeof req.input === "string" ? [req.input] : req.input;
  const kept = selectInputs(inputs, req, capability, (index, chars, clampedToChars, budget) =>
    log.emit("warn", EMBED_CLAMPED_EVENT, { model: connection.model, index, chars, clampedToChars, budget }),
  );
  const vectors: (Float32Array<ArrayBuffer> | null)[] = new Array<Float32Array<ArrayBuffer> | null>(inputs.length).fill(null);
  if (kept.length === 0) {
    return { vectors, model: connection.model };
  }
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
  const batches = packBatches(kept, maxItems, connection.features.embedBatch?.maxTokens);
  const run: BatchRun = {
    scheduleTimeout: deps.scheduleTimeout,
    now: deps.now,
    req,
    model,
    label,
    secrets: resolvedScrubSet(connection),
    dimensions: req.dimensions,
    fit: { dims: req.dimensions ?? capability.dims, mrl: capability.mrl },
    vectors,
  };
  let next = 0;
  const worker = async (): Promise<void> => {
    for (let i = next; i < batches.length; i = next) {
      next += 1;
      const batch = batches[i];
      if (batch !== undefined) {
        await runBatch(run, batch);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(connection.features.concurrency?.embed ?? 1, batches.length) }, () => worker()));
  logTaskWarnings(log, connection.model, call.warnings);
  return { vectors, model: connection.model };
}
