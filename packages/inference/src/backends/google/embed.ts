import type { GoogleEmbeddingModelOptions } from "@ai-sdk/google";
import type { EmbeddingModelV4, EmbeddingModelV4Result } from "@ai-sdk/provider";
import type { EmbeddingCapability, ResolvedWarning } from "@orb/contracts/inference";
import { canEmbedImages } from "@orb/contracts/inference";
import type { EmbedResult, ImageEmbedResult } from "@orb/contracts/providers";
import type { ImageInput } from "@orb/contracts/role-clients";
import { clampToTokenBudget, estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { z } from "zod";
import type { EmbedRequest, GoogleBackendDeps, ImageEmbedRequest } from "#contract";
import { embedRequestTimeoutMs, mediaPart, ProviderError } from "#contract";
import { BASE64, PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";
import { imageNormalizerFor, toImageUrl } from "#src/plan/media.ts";
import { providerErrorFromHttp } from "../http/error-classify.ts";
import { turnAbortSignal } from "../http/idle-timeout.ts";
import { EMBED_CLAMPED_EVENT, logTaskWarnings, providerLogger } from "../http/provider-log.ts";
import { resolvedScrubSet } from "../http/sanitize.ts";
import { embeddingCostOf } from "../wire/embedding-cost.ts";
import { embeddingPrompt, fitToDim } from "../wire/embedding-input.ts";
import { googleModelId, googleProviderFor } from "./model.ts";
import { googleEmbedTokenDetailsOf } from "./usage.ts";

const INPUT_RESERVE_TOKENS = 64;
// GenerateContent embedContent/batchEmbedContents raw response, not the Interactions usage shape.
// The installed SDK leaves usage undefined but retains this actual API response in response.body.
const embeddingResponseUsageSchema = z
  .object({
    usageMetadata: z.object({ promptTokenCount: z.number().int().nonnegative().optional() }).strip().optional(),
  })
  .strip();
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
  if (file.data.type === "data") {
    return [
      { inlineData: { mimeType: file.mediaType, data: typeof file.data.data === "string" ? file.data.data : Buffer.from(file.data.data).toString(BASE64) } },
    ];
  }
  throw new ProviderError({ kind: "invalid", retryable: false, message: "Google embedding requires image bytes or a URL" });
}

interface KeptInput {
  readonly index: number;
  readonly text: string;
  readonly parts: EmbeddingParts | undefined;
}

function keptInputs(req: EmbedRequest, inputs: readonly (EmbeddingInput | null)[], deps: GoogleBackendDeps, capability: EmbeddingCapability): KeptInput[] {
  const log = providerLogger(deps.log, req.connection.wire, req.connection.providerId);
  return inputs.flatMap((input, index) => {
    if (input === null) {
      return [];
    }
    const text = clampToTokenBudget(input.text, safeTokenWindow(capability.maxInputTokens) - INPUT_RESERVE_TOKENS);
    if (text.length !== input.text.length) {
      log.emit("warn", EMBED_CLAMPED_EVENT, { model: req.connection.model, index, chars: input.text.length, clampedToChars: text.length });
    }
    return [{ index, text: input.parts === undefined ? embeddingPrompt(text, req, capability) : text, parts: input.parts }];
  });
}

interface BatchContext {
  readonly scheduleTimeout: GoogleBackendDeps["scheduleTimeout"];
  readonly now: GoogleBackendDeps["now"];
  readonly vectors: (Float32Array<ArrayBuffer> | null)[];
  readonly dimension: number;
  readonly capability: EmbeddingCapability;
  readonly label: string;
}
function storeBatch(batch: readonly KeptInput[], embeddings: readonly number[][], context: BatchContext): void {
  const { vectors, dimension, capability, label } = context;
  if (embeddings.length !== batch.length) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${label}: embedding count does not match input count` });
  }
  for (const [index, vector] of embeddings.entries()) {
    if (capability.mrl && vector.length !== dimension) {
      throw new ProviderError({
        kind: "invalid",
        retryable: false,
        message: `${label}: embedding width ${vector.length} differs from requested ${dimension}`,
        width: { stated: dimension, measured: vector.length },
      });
    }
    const input = batch[index];
    if (input !== undefined) {
      vectors[input.index] = fitToDim(vector, { dims: dimension, mrl: capability.mrl }, label);
    }
  }
}

async function observeGoogleBatch(req: EmbedRequest, batch: readonly KeptInput[], result: EmbeddingModelV4Result, at: number): Promise<void> {
  const parsed = embeddingResponseUsageSchema.safeParse(result.response?.body);
  const count = parsed.success ? (parsed.data.usageMetadata?.promptTokenCount ?? null) : null;
  const textOnly = batch.every((input) => input.parts === undefined);
  // `gemini-embedding-001` answers with no usage at all, so its charge is priced from the text it was sent. The count
  // stays unreported: the estimate prices the call and is never recorded as the vendor's count.
  const pricedTokens = count ?? (textOnly ? batch.reduce((sum, input) => sum + estimateTokens(input.text), 0) : null);
  await req.embeddingAccounting?.recordBatch({
    inputCount: batch.length,
    inputModalities: textOnly ? ["text"] : ["image", ...(batch.some((input) => input.text.length > 0) ? ["text" as const] : [])],
    servedModel: null,
    usage: { promptTokens: count, totalTokens: null },
    tokenDetails: googleEmbedTokenDetailsOf(result.response?.body),
    cost: embeddingCostOf({ promptTokens: pricedTokens, requestUnits: 1, pricing: req.connection.features.pricing, measured: null, textOnly, at }),
  });
}

async function runBatches(model: EmbeddingModelV4, req: EmbedRequest, kept: readonly KeptInput[], context: BatchContext): Promise<void> {
  const { capability, dimension } = context;
  const limit = (await Promise.resolve(model.maxEmbeddingsPerCall)) ?? kept.length;
  const options = {
    ...(capability.mrl ? ({ outputDimensionality: dimension } satisfies Partial<GoogleEmbeddingModelOptions>) : {}),
    ...(capability.retrievalTaskType === true
      ? ({ taskType: req.inputType === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT" } satisfies Partial<GoogleEmbeddingModelOptions>)
      : {}),
  } satisfies GoogleEmbeddingModelOptions;
  for (let start = 0; start < kept.length; start += limit) {
    const batch = kept.slice(start, start + limit);
    const idle = turnAbortSignal(req.signal, embedRequestTimeoutMs(req.connection.features), context.scheduleTimeout);
    const content = batch.some((input) => input.parts !== undefined) ? { content: batch.map((input) => input.parts ?? null) } : {};
    try {
      const result = await model.doEmbed({
        values: batch.map((input) => input.text),
        abortSignal: idle.signal,
        providerOptions: { [PROVIDER_OPTIONS_KEY.google]: { ...options, ...content } },
      });
      await observeGoogleBatch(req, batch, result, context.now());
      storeBatch(batch, result.embeddings, context);
    } finally {
      idle.dispose();
    }
  }
}

async function embedInputs(req: EmbedRequest, inputs: readonly (EmbeddingInput | null)[], deps: GoogleBackendDeps): Promise<EmbedResult> {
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
    throw err instanceof ProviderError ? err : providerErrorFromHttp(err, label, { secrets: resolvedScrubSet(connection), wire: connection.wire });
  }
}

export function runGoogleEmbed(req: EmbedRequest, deps: GoogleBackendDeps): Promise<EmbedResult> {
  const input = typeof req.input === "string" ? [req.input] : req.input;
  return embedInputs(
    req,
    input.map((text) => (text.trim().length === 0 ? null : { text })),
    deps,
  );
}

export async function runGoogleImageEmbed(req: ImageEmbedRequest, deps: GoogleBackendDeps): Promise<ImageEmbedResult> {
  if (req.connection.capability.kind !== "embedding" || !canEmbedImages(req.connection.capability.embedding)) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: "Google connection does not support image embedding" });
  }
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
