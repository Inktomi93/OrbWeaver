// The local-light task implementations over the model cache: `embed` (the text encoder: empty inputs give `null`, an MRL
// cut then L2, the space tag as `model`), `rerank` (the ONNX cross-encoder: caller ids kept, the raw logit as score, text
// only) and `imageEmbed` (the joint image and text space).
// jina-clip has two encoders and no fused vector, so a `multimodal` pair embeds only with an explicit text fallback.

import type { EmbeddingAccounting } from "@orb/contracts/embeddings";
import type { Capability, LocalTextEncoding } from "@orb/contracts/inference";
import { unpricedCost } from "@orb/contracts/inference";

import type { EmbedResult, ImageEmbedResult, RerankResult, SoleEmbedResult, SoleImageEmbedResult } from "@orb/contracts/providers";
import type { ImageEmbedInput, ImageInput, RerankQuery } from "@orb/contracts/role-clients";
import type { ModelId } from "@orb/kit/ids";
import { clampToTokenBudget } from "@orb/kit/tokens";
import { soleOf } from "#backends/wire";
import type { EmbedRequest, ImageEmbedRequest, RerankRequest, SoleEmbedRequest, SoleImageEmbedRequest } from "#contract";
import { ProviderError } from "#contract";
import { abortableWait } from "#src/contract/abort-wait.ts";
import type { LocalLightModelCache } from "#src/contract/runtime.ts";
import { LOCAL_LIGHT_ABORTED_MESSAGE } from "./local-light-copy.ts";
import { normalizeVector, throwIfAborted } from "./model-cache.ts";

interface KeptInput {
  readonly index: number;
  readonly text: string;
}

function textEncoding(capability: Capability): LocalTextEncoding {
  if (capability.kind !== "embedding" || capability.embedding.localTextEncoding === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "local-light: the embedding capability has no native text encoding recipe" });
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
  return (got) =>
    new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `local-light: the model "${modelId}" returned ${String(got)} vectors for one text`,
    });
}

// A request for more dims than the model emits is refused: padding invents coordinates.
function finalizeVector(vec: Float32Array, dimensions: number | undefined, modelId: ModelId): Float32Array<ArrayBuffer> {
  if (dimensions === undefined || dimensions === vec.length) {
    return normalizeVector(vec);
  }
  if (dimensions > vec.length) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `local-light model "${modelId}" emits ${vec.length}-dim vectors; cannot expand to the requested ${dimensions}`,
      width: { stated: dimensions, measured: vec.length },
    });
  }
  return normalizeVector(vec.slice(0, dimensions));
}

// The width an MRL connection's vectors are cut to; `undefined` for a model whose vectors cannot be shortened.
function declaredMrlWidth(capability: Capability): number | undefined {
  return capability.kind === "embedding" && capability.embedding.mrl ? capability.embedding.dims : undefined;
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

/** `spaceTag` maps the loaded repo id to the vector-space identity reported as `result.model`, dtype folded in. */
export function createLocalLightEmbed(cache: LocalLightModelCache, spaceTag: (modelId: ModelId) => string): (req: EmbedRequest) => Promise<EmbedResult> {
  return async (req) => {
    throwIfAborted(req.signal);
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
            LOCAL_LIGHT_ABORTED_MESSAGE,
          )
        : [];
    await observeLocal(req.embeddingAccounting, kept.length, false);
    throwIfAborted(req.signal);
    // A caller that asks for no width still writes into the connection's space, so a declared MRL width applies.
    const dims = req.dimensions ?? declaredMrlWidth(req.connection.capability);
    const vectors = scatter(inputs.length, kept, raw, (vec) => finalizeVector(vec, dims, modelId));
    return { vectors, model: spaceTag(modelId) };
  };
}

/** One text that is not blank, embedded alone: the one vector its model answers, or a refusal. */
export function createLocalLightEmbedSole(
  cache: LocalLightModelCache,
  spaceTag: (modelId: ModelId) => string,
): (req: SoleEmbedRequest) => Promise<SoleEmbedResult> {
  return async (req) => {
    throwIfAborted(req.signal);
    const modelId = req.connection.model;
    const raw = await abortableWait(
      cache.embedTexts(modelId, [withInstruction(req.input, req.instruction)], req.inputType, textEncoding(req.connection.capability)),
      req.signal,
      LOCAL_LIGHT_ABORTED_MESSAGE,
    );
    await observeLocal(req.embeddingAccounting, 1, false);
    throwIfAborted(req.signal);
    const dims = req.dimensions ?? declaredMrlWidth(req.connection.capability);
    return { vectors: [finalizeVector(soleOf(raw, soleVectorRefusal(modelId)), dims, modelId)], model: spaceTag(modelId) };
  };
}

function rerankQueryText(query: RerankQuery): string {
  return (typeof query === "string" ? query : (query.text ?? "")).trim();
}

// A cheap first pass only: the worker cuts each pair to the window in the model's own tokens. This bound just keeps
// the tokenizer from encoding a huge input whole, so it is loose enough never to cut what the window could hold.
const PRETRIM_ESTIMATED_TOKENS_PER_WINDOW_TOKEN = 4;

export function createLocalLightRerank(cache: LocalLightModelCache): (req: RerankRequest) => Promise<RerankResult> {
  return async (req) => {
    throwIfAborted(req.signal);
    const modelId = req.connection.model;
    const baseQuery = rerankQueryText(req.query);
    if (baseQuery.length === 0) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: "local-light rerank requires query text (the ONNX cross-encoder is text-only)" });
    }
    const { capability } = req.connection;
    if (capability.kind !== "rerank") {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `local-light rerank: the model "${modelId}" is a ${capability.kind} model, not a reranker`,
      });
    }
    const query = req.instruction !== undefined && req.instruction.length > 0 ? `${req.instruction} ${baseQuery}` : baseQuery;
    const kept = req.documents.filter((doc) => (doc.text ?? "").trim().length > 0);
    if (kept.length === 0) {
      return { hits: [] };
    }
    const { maxInputTokens, onnx } = capability.rerank;
    const pretrim = (text: string): string => clampToTokenBudget(text, maxInputTokens * PRETRIM_ESTIMATED_TOKENS_PER_WINDOW_TOKEN);
    const scores = await abortableWait(
      cache.scorePairs(
        modelId,
        pretrim(query),
        kept.map((doc) => pretrim(doc.text ?? "")),
        { maxInputTokens, onnx },
      ),
      req.signal,
      LOCAL_LIGHT_ABORTED_MESSAGE,
    );
    throwIfAborted(req.signal);
    // A score batch that does not match its documents is refused: a document left unscored would rank last as if judged.
    const scoreCountRefusal = (): ProviderError =>
      new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `local-light rerank: the model "${modelId}" returned ${String(scores.length)} scores for ${String(kept.length)} documents`,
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
  };
}

// Shapes one raw vector into the space: L2 always, and an MRL cut to the connection's stated width.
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
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `local-light imageEmbed: the model returned a vector count that does not match the images — expected ${images.length}, got ${raw.length}`,
    });
  }
  return raw.map((vec) => completion.finalize(vec));
}

async function embedTextSide(
  cache: LocalLightModelCache,
  modelId: ModelId,
  input: string | readonly string[],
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
  if (input.kind === "image") {
    return embedImageSide(cache, modelId, input.input, completion);
  }
  if (input.kind === "text") {
    return embedTextSide(cache, modelId, input.input, completion);
  }
  if (input.allowTextFallback === true) {
    const pairs = Array.isArray(input.input) ? input.input : [input.input];
    return embedTextSide(
      cache,
      modelId,
      pairs.map((pair) => pair.text),
      completion,
    );
  }
  return Promise.reject(
    new ProviderError({
      kind: "invalid",
      retryable: false,
      message: 'local-light jina-clip does not support joint image+text PAIR embedding; use kind "image" or "text", or a natively-multimodal endpoint',
    }),
  );
}

/** One text that is not blank, embedded alone into the image space through the clip text tower. */
export function createLocalLightImageEmbedSole(
  cache: LocalLightModelCache,
  spaceTag: (modelId: ModelId) => string,
): (req: SoleImageEmbedRequest) => Promise<SoleImageEmbedResult> {
  return async (req) => {
    throwIfAborted(req.signal);
    const modelId = req.connection.model;
    const raw = await abortableWait(
      cache.embedClipTexts(modelId, [req.input.input], textEncoding(req.connection.capability)),
      req.signal,
      LOCAL_LIGHT_ABORTED_MESSAGE,
    );
    await observeLocal(req.embeddingAccounting, 1, false);
    throwIfAborted(req.signal);
    const vector = finalizeVector(soleOf(raw, soleVectorRefusal(modelId)), declaredMrlWidth(req.connection.capability), modelId);
    return { vectors: [vector], model: spaceTag(modelId) };
  };
}

export function createLocalLightImageEmbed(
  cache: LocalLightModelCache,
  spaceTag: (modelId: ModelId) => string,
): (req: ImageEmbedRequest) => Promise<ImageEmbedResult> {
  return async (req) => {
    throwIfAborted(req.signal);
    const modelId = req.connection.model;
    // The image side writes into the same space as the text side, so a declared shorter MRL width applies here too.
    const dims = declaredMrlWidth(req.connection.capability);
    const finalize: Finalize = (vec) => finalizeVector(vec, dims, modelId);
    const vectors = await abortableWait(
      embedByKind(cache, modelId, req.input, { finalize, accounting: req.embeddingAccounting, capability: req.connection.capability }),
      req.signal,
      LOCAL_LIGHT_ABORTED_MESSAGE,
    );
    throwIfAborted(req.signal);
    return { vectors, model: spaceTag(modelId) };
  };
}
