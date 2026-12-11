import type { GoogleEmbeddingModelOptions } from "@ai-sdk/google";
import type { EmbeddingModelV4, EmbeddingModelV4Result } from "@ai-sdk/provider";
import type { EmbeddingCapability, ResolvedWarning } from "@orb/contracts/inference";
import { canEmbedImages } from "@orb/contracts/inference";
import type { EmbedResult, ImageEmbedResult, SoleEmbedResult } from "@orb/contracts/providers";
import type { ImageInput } from "@orb/contracts/role-clients";
import { clampToTokenBudget, estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { EMBED_CLAMPED_EVENT, logTaskWarnings, providerErrorOf, providerLogger, turnAbortSignal } from "#backends/http";
import { embeddingCostOf, embeddingPrompt, fitToDim, soleOf } from "#backends/wire";
import type { EmbedRequest, ImageEmbedRequest, SoleEmbedRequest, SoleImageEmbedRequest } from "#contract";
import { embedRequestTimeoutMs, mediaPart, ProviderError } from "#contract";
import { googleModelId } from "#src/contract/google-model.ts";
import { BASE64, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { imageNormalizerFor, toImageUrl } from "#src/plan/media.ts";
import type { GoogleBackendDeps } from "./contract.ts";
import { googleProviderFor } from "./model.ts";
import { googleEmbedUsageOf } from "./usage.ts";

const INPUT_RESERVE_TOKENS = 64;
const IMAGE_URL_MIMES: ReadonlyMap<string, string> = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["webp", "image/webp"],
  ["gif", "image/gif"],
]);
type EmbeddingParts = NonNullable<NonNullable<GoogleEmbeddingModelOptions["content"]>[number]>;
interface EmbeddingInput {
  readonly text: string;
  readonly parts?: EmbeddingParts;
}

async function imageParts(image: ImageInput, deps: GoogleBackendDeps): Promise<EmbeddingParts> {
  const normalize = imageNormalizerFor(deps.imageToPng);
  const file = mediaPart({ kind: "image", url: await toImageUrl(image, normalize) });
  if (file.data.type === "url") {
    const extension = file.data.url.pathname.split(".").at(-1)?.toLowerCase() ?? "";
    const mimeType = IMAGE_URL_MIMES.get(extension);
    if (mimeType === undefined) {
      throw new ProviderError({ kind: "invalid", retryable: false, message: "Google image embedding requires a typed image URL, bytes or a data URL" });
    }
    return [{ fileData: { fileUri: file.data.url.toString(), mimeType } }];
  }
  return [
    { inlineData: { mimeType: file.mediaType, data: typeof file.data.data === "string" ? file.data.data : Buffer.from(file.data.data).toString(BASE64) } },
  ];
}

interface KeptInput {
  readonly index: number;
  readonly text: string;
  readonly parts: EmbeddingParts | undefined;
}

// One input's prompt: clamped to the window, then scaffolded unless it already carries image parts.
function keptInput(args: {
  readonly req: EmbedRequest;
  readonly input: EmbeddingInput;
  readonly index: number;
  readonly deps: GoogleBackendDeps;
  readonly capability: EmbeddingCapability;
}): KeptInput {
  const { req, input, index, deps, capability } = args;
  const log = providerLogger(deps.log, req.connection.wire, req.connection.providerId);
  const text = clampToTokenBudget(input.text, safeTokenWindow(capability.maxInputTokens) - INPUT_RESERVE_TOKENS);
  if (text.length !== input.text.length) {
    log.emit("warn", EMBED_CLAMPED_EVENT, { model: req.connection.model, index, chars: input.text.length, clampedToChars: text.length });
  }
  return { index, text: input.parts === undefined ? embeddingPrompt(text, req, capability) : text, parts: input.parts };
}

function keptInputs(req: EmbedRequest, inputs: readonly (EmbeddingInput | null)[], deps: GoogleBackendDeps, capability: EmbeddingCapability): KeptInput[] {
  return inputs.flatMap((input, index) => (input === null ? [] : [keptInput({ req, input, index, deps, capability })]));
}

interface BatchContext {
  readonly scheduleTimeout: GoogleBackendDeps["scheduleTimeout"];
  readonly now: GoogleBackendDeps["now"];
  readonly vectors: (Float32Array<ArrayBuffer> | null)[];
  readonly dimension: number;
  readonly capability: EmbeddingCapability;
  readonly label: string;
}
// A vector at the width the space is sized at: an MRL model's answer must be the width asked for, any other is fitted or refused.
function fitVector(vector: readonly number[], context: Pick<BatchContext, "dimension" | "capability" | "label">): Float32Array<ArrayBuffer> {
  const { dimension, capability, label } = context;
  if (capability.mrl && vector.length !== dimension) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${label}: embedding width ${vector.length} differs from requested ${dimension}`,
      width: { stated: dimension, measured: vector.length },
    });
  }
  return fitToDim(vector, { dims: dimension, mrl: capability.mrl }, label);
}

function countRefusal(label: string): ProviderError {
  return new ProviderError({ kind: "invalid", retryable: false, message: `${label}: embedding count does not match input count` });
}

function storeBatch(batch: readonly KeptInput[], embeddings: readonly number[][], context: BatchContext): void {
  if (embeddings.length !== batch.length) {
    throw countRefusal(context.label);
  }
  for (const [index, vector] of embeddings.entries()) {
    const input = batch[index];
    if (input !== undefined) {
      context.vectors[input.index] = fitVector(vector, context);
    }
  }
}

async function observeGoogleBatch(req: EmbedRequest, batch: readonly KeptInput[], result: EmbeddingModelV4Result, at: number): Promise<void> {
  const { promptTokens: count, tokenDetails } = googleEmbedUsageOf(result.response?.body);
  const textOnly = batch.every((input) => input.parts === undefined);
  // `gemini-embedding-001` answers with no usage at all, so its charge is priced from the text it was sent. The count
  // stays unreported: the estimate prices the call and is never recorded as the vendor's count.
  const pricedTokens = count ?? (textOnly ? batch.reduce((sum, input) => sum + estimateTokens(input.text), 0) : null);
  await req.embeddingAccounting?.recordBatch({
    inputCount: batch.length,
    inputModalities: textOnly ? ["text"] : ["image", ...(batch.some((input) => input.text.length > 0) ? ["text" as const] : [])],
    servedModel: null,
    usage: { promptTokens: count, totalTokens: null },
    tokenDetails,
    cost: embeddingCostOf({ promptTokens: pricedTokens, requestUnits: 1, pricing: req.connection.features.pricing, measured: null, textOnly, at }),
  });
}

function embedOptions(req: EmbedRequest, capability: EmbeddingCapability, dimension: number): GoogleEmbeddingModelOptions {
  return {
    ...(capability.mrl ? ({ outputDimensionality: dimension } satisfies Partial<GoogleEmbeddingModelOptions>) : {}),
    ...(capability.retrievalTaskType === true
      ? ({ taskType: req.inputType === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" } satisfies Partial<GoogleEmbeddingModelOptions>)
      : {}),
  } satisfies GoogleEmbeddingModelOptions;
}

// ONE doEmbed of a batch with its observation recorded; the vectors it holds are the caller's to count and fit.
async function postBatch(args: {
  readonly model: EmbeddingModelV4;
  readonly req: EmbedRequest;
  readonly batch: readonly KeptInput[];
  readonly options: GoogleEmbeddingModelOptions;
  readonly now: GoogleBackendDeps["now"];
  readonly scheduleTimeout: GoogleBackendDeps["scheduleTimeout"];
}): Promise<EmbeddingModelV4Result["embeddings"]> {
  const { model, req, batch, options } = args;
  const idle = turnAbortSignal(req.signal, embedRequestTimeoutMs(req.connection.features), args.scheduleTimeout);
  const content = batch.some((input) => input.parts !== undefined) ? { content: batch.map((input) => input.parts ?? null) } : {};
  try {
    const result = await model.doEmbed({
      values: batch.map((input) => input.text),
      abortSignal: idle.signal,
      providerOptions: { [PROVIDER_OPTIONS_KEY.google]: { ...options, ...content } },
    });
    await observeGoogleBatch(req, batch, result, args.now());
    return result.embeddings;
  } finally {
    idle.dispose();
  }
}

async function runBatches(model: EmbeddingModelV4, req: EmbedRequest, kept: readonly KeptInput[], context: BatchContext): Promise<void> {
  const { capability, dimension } = context;
  const limit = (await Promise.resolve(model.maxEmbeddingsPerCall)) ?? kept.length;
  const options = embedOptions(req, capability, dimension);
  for (let start = 0; start < kept.length; start += limit) {
    const batch = kept.slice(start, start + limit);
    const embeddings = await postBatch({ model, req, batch, options, now: context.now, scheduleTimeout: context.scheduleTimeout });
    storeBatch(batch, embeddings, context);
  }
}

async function embedInputs(
  req: EmbedRequest<"google-generative-ai">,
  inputs: readonly (EmbeddingInput | null)[],
  deps: GoogleBackendDeps,
): Promise<EmbedResult> {
  const { connection } = req;
  if (connection.capability.kind !== "embedding") {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google embedding requires an embedding model" });
  }
  const capability = connection.capability.embedding;
  const label = `${connection.providerId} embed (${connection.model})`;
  const dimension = req.dimensions ?? capability.dims;
  const vectors: (Float32Array<ArrayBuffer> | null)[] = new Array<Float32Array<ArrayBuffer> | null>(inputs.length).fill(null);
  const kept = keptInputs(req, inputs, deps, capability);
  if (kept.length === 0) {
    return { vectors, model: connection.model };
  }
  try {
    const warnings: ResolvedWarning[] = [];
    const model = googleProviderFor({ connection, deps, label, api: "embed", warnings }).embedding(googleModelId(connection.model));
    await runBatches(model, req, kept, { vectors, dimension, capability, label, scheduleTimeout: deps.scheduleTimeout, now: deps.now });
    logTaskWarnings(providerLogger(deps.log, connection.wire, connection.providerId), connection.model, warnings);
    return { vectors, model: connection.model };
  } catch (err) {
    throw providerErrorOf(err, label, connection);
  }
}

/** One text that is not blank, embedded alone: its one doEmbed is parsed down to the one vector the reply must hold. */
export async function runGoogleEmbedSole(req: SoleEmbedRequest<"google-generative-ai">, deps: GoogleBackendDeps): Promise<SoleEmbedResult> {
  const { connection } = req;
  if (connection.capability.kind !== "embedding") {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google embedding requires an embedding model" });
  }
  const capability = connection.capability.embedding;
  const label = `${connection.providerId} embed (${connection.model})`;
  const dimension = req.dimensions ?? capability.dims;
  const kept = keptInput({ req, input: { text: req.input }, index: 0, deps, capability });
  try {
    const warnings: ResolvedWarning[] = [];
    const model = googleProviderFor({ connection, deps, label, api: "embed", warnings }).embedding(googleModelId(connection.model));
    const embeddings = await postBatch({
      model,
      req,
      batch: [kept],
      options: embedOptions(req, capability, dimension),
      now: deps.now,
      scheduleTimeout: deps.scheduleTimeout,
    });
    const vector = fitVector(
      soleOf(embeddings, () => countRefusal(label)),
      { dimension, capability, label },
    );
    logTaskWarnings(providerLogger(deps.log, connection.wire, connection.providerId), connection.model, warnings);
    return { vectors: [vector], model: connection.model };
  } catch (err) {
    throw providerErrorOf(err, label, connection);
  }
}

export function runGoogleEmbed(req: EmbedRequest<"google-generative-ai">, deps: GoogleBackendDeps): Promise<EmbedResult> {
  const input = typeof req.input === "string" ? [req.input] : req.input;
  return embedInputs(
    req,
    input.map((text) => (text.trim().length === 0 ? null : { text })),
    deps,
  );
}

// An image-space embed asks a model that embeds images, whichever input it carries.
function requireImageEmbedding(req: ImageEmbedRequest<"google-generative-ai"> | SoleImageEmbedRequest<"google-generative-ai">): void {
  if (req.connection.capability.kind !== "embedding" || !canEmbedImages(req.connection.capability.embedding)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google connection does not support image embedding" });
  }
}

/** One text that is not blank, embedded alone into the image space; it rides the text task, the same vector space. */
export async function runGoogleImageEmbedSole(req: SoleImageEmbedRequest<"google-generative-ai">, deps: GoogleBackendDeps): Promise<SoleEmbedResult> {
  requireImageEmbedding(req);
  const { input } = req;
  return await runGoogleEmbedSole(
    {
      connection: { ...req.connection, task: "embed" as const },
      input: input.input,
      inputType: "query",
      instruction: input.instruction,
      signal: req.signal,
      embeddingAccounting: req.embeddingAccounting,
    },
    deps,
  );
}

export async function runGoogleImageEmbed(req: ImageEmbedRequest<"google-generative-ai">, deps: GoogleBackendDeps): Promise<ImageEmbedResult> {
  requireImageEmbedding(req);
  const input = req.input;
  const connection = { ...req.connection, task: "embed" as const };
  if (input.kind === "text") {
    return runGoogleEmbed(
      { connection, input: input.input, inputType: "query", instruction: input.instruction, signal: req.signal, embeddingAccounting: req.embeddingAccounting },
      deps,
    );
  }
  const inputs: EmbeddingInput[] =
    input.kind === "image"
      ? await Promise.all((Array.isArray(input.input) ? input.input : [input.input]).map(async (image) => ({ text: "", parts: await imageParts(image, deps) })))
      : await Promise.all(
          (Array.isArray(input.input) ? input.input : [input.input]).map(async (pair) => ({ text: pair.text, parts: await imageParts(pair.image, deps) })),
        );
  return embedInputs({ connection, input: [], inputType: "document", signal: req.signal, embeddingAccounting: req.embeddingAccounting }, inputs, deps);
}
