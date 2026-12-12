// The local-light task implementations over the model cache: `embed` (the text encoder: empty inputs give `null`, an MRL
// cut then L2, the space tag as `model`), `rerank` (the ONNX cross-encoder: caller ids kept, the raw logit as score, text
// only) and `imageEmbed` (the joint image and text space).
// jina-clip has two encoders and no fused vector, so a `multimodal` pair embeds only with an explicit text fallback.

import type { EmbeddingAccounting } from "@orb/contracts/embeddings";
import type { Capability, LocalTextEncoding } from "@orb/contracts/inference";
import { unpricedCost } from "@orb/contracts/inference";

import type { EmbedResult, ImageEmbedResult, RerankResult, SoleEmbedResult, SoleImageEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput, ImageInput, RerankQuery } from "@orb/contracts/role-clients";
import { errorMessage } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import { clampToTokenBudget } from "@orb/kit/tokens";
import { NO_PROVIDER_SECRETS, providerLogger, RERANK_CLAMPED_EVENT, scrubbedCause, scrubbedText } from "#backends/http";
import { embeddingCountRefusal, fitToDim, soleOf } from "#backends/wire";
import type { EmbedRequest, ImageEmbedRequest, RerankRequest, RerankSide, SoleEmbedRequest, SoleImageEmbedRequest } from "#contract";
import { ownText, ProviderError } from "#contract";
import { abortableWait, requireActiveSignal } from "#src/contract/abort-wait.ts";
import type { InferenceLog, LocalLightModelCache } from "#src/contract/runtime.ts";
import type { VectorFit } from "#src/contract/wire.ts";
import { LOCAL_LIGHT_ABORTED_MESSAGE } from "./local-light-copy.ts";

// In-process ONNX work cannot be interrupted mid-run, so a request checks at task boundaries and stops WAITING on the
// model (`abortableWait`) rather than stopping the model.
const LOCAL_LIGHT_ABORTED = ownText`${LOCAL_LIGHT_ABORTED_MESSAGE}`;

interface KeptInput {
  readonly index: number;
  readonly text: string;
}

function textEncoding(capability: Capability): LocalTextEncoding {
  if (capability.kind !== "embedding" || capability.embedding.localTextEncoding === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`local-light: the embedding capability has no native text encoding recipe` });
  }
  return capability.embedding.localTextEncoding;
}

async function observeLocal(accounting: EmbeddingAccounting | undefined, inputCount: number, image: boolean): Promise<void> {
  if (inputCount === 0) {
    return;
  }
  await accounting?.recordBatch({
    inputCount,
    inputModalities: image ? ["image"] : ["text"],
    servedModel: null,
    usage: { promptTokens: null, totalTokens: null },
    tokenDetails: null,
    cost: unpricedCost("no-price"),
  });
}

function withInstruction(text: string, instruction: string | undefined): string {
  return instruction === undefined || instruction.length === 0 ? text : `${instruction} ${text}`;
}

function selectInputs(inputs: readonly string[], instruction: string | undefined): KeptInput[] {
  const kept: KeptInput[] = [];
  for (let i = 0; i < inputs.length; i += 1) {
    const text = inputs[i] ?? "";
    if (text.trim().length > 0) {
      kept.push({ index: i, text: withInstruction(text, instruction) });
    }
  }
  return kept;
}

// A model that answers other than one vector for one text is refused: no vector is read off a reply that is not the input's.
function soleVectorRefusal(modelId: ModelId): (got: number) => ProviderError {
  return (got) => embeddingCountRefusal(ownText`local-light embed (${modelId})`, 1, got);
}

// The width the connection's space is sized at: the request's width where it asks one, else the stated `dims`. `fitToDim`
// is the one rule for a vector that disagrees (Tier-3b-Providers.md, the embedding space width): only an MRL model's
// longer vector is cut, every other mismatch is refused, and a vector is never padded.
function vectorFit(capability: Capability, dimensions: number | undefined): VectorFit {
  if (capability.kind !== "embedding") {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`local-light: the connection's model is not an embedding model` });
  }
  return { dims: dimensions ?? capability.embedding.dims, mrl: capability.embedding.mrl };
}

function boundaryFailure(task: string, cause: unknown): ProviderError {
  return new ProviderError({
    kind: "server",
    retryable: false,
    message: scrubbedText(`local-light ${task}: ${errorMessage(cause)}`, NO_PROVIDER_SECRETS),
    cause: scrubbedCause(cause, NO_PROVIDER_SECRETS),
  });
}

// A fault out of the native model that is no typed refusal leaves as a typed, non-retryable one: the worker boundary
// turns it into a bare `Error`, so the message is its sanitized text and the original is the cause.
async function atBoundary<T>(task: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (cause) {
    if (cause instanceof ProviderError) {
      throw cause;
    }
    throw boundaryFailure(task, cause);
  }
}

function scatter(
  total: number,
  kept: readonly KeptInput[],
  raw: readonly Float32Array[],
  finalize: (vec: Float32Array) => Float32Array<ArrayBuffer>,
): (Float32Array<ArrayBuffer> | null)[] {
  const vectors: (Float32Array<ArrayBuffer> | null)[] = new Array<Float32Array<ArrayBuffer> | null>(total).fill(null);
  for (let j = 0; j < kept.length; j += 1) {
    const slot = kept[j];
    const vec = raw[j];
    if (slot !== undefined && vec !== undefined) {
      vectors[slot.index] = finalize(vec);
    }
  }
  return vectors;
}

/** The model cache for one call: the calls it makes are dropped from the queue, unrun, once `signal` is aborted. */
export type LocalLightCacheFor = (signal: AbortSignal) => LocalLightModelCache;

/** `spaceTag` maps the loaded repo id to the vector-space identity reported as `result.model`, dtype folded in. */
export function createLocalLightEmbed(cacheFor: LocalLightCacheFor, spaceTag: (modelId: ModelId) => string): (req: EmbedRequest) => Promise<EmbedResult> {
  return async (req) =>
    await atBoundary("embed", async () => {
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      const cache = cacheFor(req.signal);
      const modelId = req.connection.model;
      const inputs: readonly string[] = typeof req.input === "string" ? [req.input] : req.input;
      const kept = selectInputs(inputs, req.instruction);
      const raw =
        kept.length > 0
          ? await abortableWait(
              cache.embedTexts(
                modelId,
                kept.map((k) => k.text),
                req.inputType,
                textEncoding(req.connection.capability),
              ),
              req.signal,
              LOCAL_LIGHT_ABORTED,
            )
          : [];
      await observeLocal(req.embeddingAccounting, kept.length, false);
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      // A caller that asks for no width still writes into the connection's space, at the connection's stated width.
      const fit = vectorFit(req.connection.capability, req.dimensions);
      const label = ownText`local-light embed (${modelId})`;
      const vectors = scatter(inputs.length, kept, raw, (vec) => fitToDim(vec, fit, label));
      return { vectors, model: spaceTag(modelId) };
    });
}

/** One text that is not blank, embedded alone: the one vector its model answers, or a refusal. */
export function createLocalLightEmbedSole(
  cacheFor: LocalLightCacheFor,
  spaceTag: (modelId: ModelId) => string,
): (req: SoleEmbedRequest) => Promise<SoleEmbedResult> {
  return async (req) =>
    await atBoundary("embed", async () => {
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      const cache = cacheFor(req.signal);
      const modelId = req.connection.model;
      const raw = await abortableWait(
        cache.embedTexts(modelId, [withInstruction(req.input, req.instruction)], req.inputType, textEncoding(req.connection.capability)),
        req.signal,
        LOCAL_LIGHT_ABORTED,
      );
      await observeLocal(req.embeddingAccounting, 1, false);
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      const fit = vectorFit(req.connection.capability, req.dimensions);
      return { vectors: [fitToDim(soleOf(raw, soleVectorRefusal(modelId)), fit, ownText`local-light embed (${modelId})`)], model: spaceTag(modelId) };
    });
}

function rerankQueryText(query: RerankQuery): string {
  return (typeof query === "string" ? query : (query.text ?? "")).trim();
}

// A cheap first pass only: the worker cuts each pair to the window in the model's own tokens. This bound just keeps
// the tokenizer from encoding a huge input whole, so it is loose enough never to cut what the window could hold.
const PRETRIM_ESTIMATED_TOKENS_PER_WINDOW_TOKEN = 4;

// The loose first cut of one side, logged when it shortens the text.
function pretrimmerOf(req: RerankRequest, log: InferenceLog, budget: number): (text: string, side: RerankSide, index: number) => string {
  return (text, side, index) => {
    const clamped = clampToTokenBudget(text, budget);
    if (clamped.length !== text.length) {
      providerLogger(log, req.connection.wire, req.connection.providerId).emit("warn", ownText`${RERANK_CLAMPED_EVENT}`, {
        model: req.connection.model,
        side,
        index,
        chars: text.length,
        clampedToChars: clamped.length,
        budget,
      });
    }
    return clamped;
  };
}

export function createLocalLightRerank(cacheFor: LocalLightCacheFor, log: InferenceLog): (req: RerankRequest) => Promise<RerankResult> {
  return async (req) => await atBoundary("rerank", () => rerankDocuments(cacheFor(req.signal), log, req));
}

async function rerankDocuments(cache: LocalLightModelCache, log: InferenceLog, req: RerankRequest): Promise<RerankResult> {
  requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
  const modelId = req.connection.model;
  const baseQuery = rerankQueryText(req.query);
  if (baseQuery.length === 0) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`local-light rerank requires query text (the ONNX cross-encoder is text-only)`,
    });
  }
  const { capability } = req.connection;
  if (capability.kind !== "rerank") {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`local-light rerank: the model "${modelId}" is a ${capability.kind} model, not a reranker`,
    });
  }
  const query = req.instruction !== undefined && req.instruction.length > 0 ? `${req.instruction} ${baseQuery}` : baseQuery;
  const kept = req.documents.filter((doc) => (doc.text ?? "").trim().length > 0);
  if (kept.length === 0) {
    return { hits: [] };
  }
  const { maxInputTokens, onnx } = capability.rerank;
  const pretrimmed = pretrimmerOf(req, log, maxInputTokens * PRETRIM_ESTIMATED_TOKENS_PER_WINDOW_TOKEN);
  const scores = await abortableWait(
    cache.scorePairs(
      modelId,
      pretrimmed(query, "query", 0),
      kept.map((doc, index) => pretrimmed(doc.text ?? "", "document", index)),
      { maxInputTokens, onnx },
    ),
    req.signal,
    LOCAL_LIGHT_ABORTED,
  );
  requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
  // A score batch that does not match its documents is refused: a document left unscored would rank last as if judged.
  const scoreCountRefusal = (): ProviderError =>
    new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`local-light rerank: the model "${modelId}" returned ${scores.length} scores for ${kept.length} documents`,
    });
  if (scores.length !== kept.length) {
    throw scoreCountRefusal();
  }
  const hits = kept
    .map((doc, i) => {
      const score = scores[i];
      if (score === undefined) {
        throw scoreCountRefusal();
      }
      return { id: doc.id, score };
    })
    .sort((a, b) => b.score - a.score);
  return { hits: req.topN === undefined ? hits : hits.slice(0, Math.max(0, req.topN)) };
}

// Fits one raw vector into the space (`fitToDim`): L2 always, an MRL cut to the connection's stated width.
type Finalize = (vec: Float32Array) => Float32Array<ArrayBuffer>;
interface LocalEmbeddingCompletion {
  readonly finalize: Finalize;
  readonly accounting: EmbeddingAccounting | undefined;
  readonly capability: Capability;
}

async function embedImageSide(
  cache: LocalLightModelCache,
  modelId: ModelId,
  input: ImageInput | readonly ImageInput[],
  completion: LocalEmbeddingCompletion,
): Promise<(Float32Array<ArrayBuffer> | null)[]> {
  const images: readonly ImageInput[] = typeof input === "string" || input instanceof Uint8Array ? [input] : input;
  const raw = await cache.embedImages(modelId, images);
  await observeLocal(completion.accounting, images.length, true);
  if (raw.length !== images.length) {
    throw embeddingCountRefusal(ownText`local-light imageEmbed`, images.length, raw.length);
  }
  return raw.map((vec) => completion.finalize(vec));
}

// The texts of a clip text-tower embed, and the retrieval side they are for.
interface TextSide {
  readonly input: string | readonly string[];
  readonly inputType: EmbedRequest["inputType"];
}

async function embedTextSide(
  cache: LocalLightModelCache,
  modelId: ModelId,
  { input, inputType }: TextSide,
  completion: LocalEmbeddingCompletion,
): Promise<(Float32Array<ArrayBuffer> | null)[]> {
  const texts: readonly string[] = typeof input === "string" ? [input] : input;
  const kept = selectInputs(texts, undefined);
  if (kept.length === 0) {
    return new Array<Float32Array<ArrayBuffer> | null>(texts.length).fill(null);
  }
  const raw = await cache.embedClipTexts(
    modelId,
    kept.map((k) => k.text),
    inputType,
    textEncoding(completion.capability),
  );
  await observeLocal(completion.accounting, kept.length, false);
  return scatter(texts.length, kept, raw, completion.finalize);
}

function embedByKind(
  cache: LocalLightModelCache,
  modelId: ModelId,
  input: ImageEmbedInput,
  completion: LocalEmbeddingCompletion,
): Promise<(Float32Array<ArrayBuffer> | null)[]> {
  switch (input.kind) {
    case "image":
      return embedImageSide(cache, modelId, input.input, completion);
    // The text arm is the query side of a text-to-image search, as every other wire reads it; a caption is indexing.
    case "text":
      return embedTextSide(cache, modelId, { input: input.input, inputType: "query" }, completion);
    case "multimodal": {
      if (input.allowTextFallback === true) {
        const pairs = Array.isArray(input.input) ? input.input : [input.input];
        return embedTextSide(cache, modelId, { input: pairs.map((pair) => pair.text), inputType: "document" }, completion);
      }
      return Promise.reject(
        new ProviderError({
          kind: "invalid",
          retryable: false,
          message: ownText`local-light jina-clip does not support joint image+text PAIR embedding; use kind "image" or "text", or a natively-multimodal endpoint`,
        }),
      );
    }
    default:
      return input satisfies never;
  }
}

/** One text that is not blank, embedded alone into the image space through the clip text tower. */
export function createLocalLightImageEmbedSole(
  cacheFor: LocalLightCacheFor,
  spaceTag: (modelId: ModelId) => string,
): (req: SoleImageEmbedRequest) => Promise<SoleImageEmbedResult> {
  return async (req) =>
    await atBoundary("imageEmbed", async () => {
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      const cache = cacheFor(req.signal);
      const modelId = req.connection.model;
      const raw = await abortableWait(
        cache.embedClipTexts(modelId, [req.input.input], "query", textEncoding(req.connection.capability)),
        req.signal,
        LOCAL_LIGHT_ABORTED,
      );
      await observeLocal(req.embeddingAccounting, 1, false);
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      const vector = fitToDim(
        soleOf(raw, soleVectorRefusal(modelId)),
        vectorFit(req.connection.capability, undefined),
        ownText`local-light imageEmbed (${modelId})`,
      );
      return { vectors: [vector], model: spaceTag(modelId) };
    });
}

export function createLocalLightImageEmbed(
  cacheFor: LocalLightCacheFor,
  spaceTag: (modelId: ModelId) => string,
): (req: ImageEmbedRequest) => Promise<ImageEmbedResult> {
  return async (req) =>
    await atBoundary("imageEmbed", async () => {
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      const modelId = req.connection.model;
      // The image side writes into the same space as the text side, so the connection's stated width applies here too.
      const fit = vectorFit(req.connection.capability, undefined);
      const finalize: Finalize = (vec) => fitToDim(vec, fit, ownText`local-light imageEmbed (${modelId})`);
      const vectors = await abortableWait(
        embedByKind(cacheFor(req.signal), modelId, req.input, { finalize, accounting: req.embeddingAccounting, capability: req.connection.capability }),
        req.signal,
        LOCAL_LIGHT_ABORTED,
      );
      requireActiveSignal(req.signal, LOCAL_LIGHT_ABORTED);
      return { vectors, model: spaceTag(modelId) };
    });
}
