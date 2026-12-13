// The non-chat task requests (embed / rerank / imageEmbed / summarize / structured / generateImage): the
// credential-free call shape from `@orb/contracts/role-clients` plus the dispatcher-bound
// `connection` + `signal`. RESULT shapes live in `@orb/contracts/providers`, not redeclared here.

import type { EmbeddingAccounting, EmbeddingBatchObservation, EmbeddingBatchSlot } from "@orb/contracts/embeddings";
import type { EmbedInputType, EndpointFeatures, ImageGenerationUsage, Task, WiresServing } from "@orb/contracts/inference";
import type { RolePresetParams } from "@orb/contracts/preset";
import type { RerankResult, SummarizeResult, SummarizeResultItem } from "@orb/contracts/providers";
import type {
  ImageEmbedInput,
  ImageInput,
  RerankCallOptions,
  RerankDocument,
  RerankQuery,
  ResponseFormat,
  RoleClients,
  RoleClientTask,
  SoleImageTextInput,
  SummarizeInput,
} from "@orb/contracts/role-clients";
import type { ModelId } from "@orb/kit/ids";
import type { NonBlankText } from "@orb/kit/strings";
import type { GenerationObservationCallback } from "./chat.ts";
import type { GeneratedImage } from "./generation.ts";

import type { Resolved, ResolvedOn } from "./resolved.ts";
import type { ReportedServedModel, ScrubbedWarning } from "./scrubbed.ts";
import type { WordedIntent } from "./words.ts";

// The base deadline of one remote embed request when its row states none.
const DEFAULT_EMBED_REQUEST_TIMEOUT_MS = 120_000;
// The base deadline of one image-generation request when its row states none: a local diffusion server takes minutes per image.
const DEFAULT_IMAGE_REQUEST_TIMEOUT_MS = 600_000;

/** Cold in-process loading gets its own bound rather than a remote request deadline. */
export const LOCAL_ENCODER_PROBE_TIMEOUT_MS = 600_000;

export interface EmbeddingExecution {
  readonly widthProbeTimeoutMs: number;
  readonly seedVectors: boolean;
}

/** The deadline one image-generation request gets: the row's `requestTimeoutMs`, else ten minutes. It does not reuse the
 *  embed default because one image can take minutes on a local server. */
export function imageRequestTimeoutMs(features: Pick<EndpointFeatures, "requestTimeoutMs">): number {
  return features.requestTimeoutMs ?? DEFAULT_IMAGE_REQUEST_TIMEOUT_MS;
}

/** The deadline one remote embed request gets: the row's `requestTimeoutMs`, else the wire default. The openai-compat
 *  wire widens it for a large batch; a single short input gets exactly this. */
export function embedRequestTimeoutMs(features: Pick<EndpointFeatures, "requestTimeoutMs">): number {
  return features.requestTimeoutMs ?? DEFAULT_EMBED_REQUEST_TIMEOUT_MS;
}

// The tasks that take a request through this file — every task but chat.
type RoleTask = Exclude<Task, "chat">;

interface TaskRequestCommon<T extends RoleTask, W extends WiresServing<T>> {
  /** The connection on a route of wire `W`: one wire's backend reads its own wire's address. */
  readonly connection: ResolvedOn<W, T>;
  readonly signal: AbortSignal;
}

/** A ledger place as a backend fills it: the batch's served model arrives scrubbed. */
interface BackendEmbeddingBatchSlot extends Omit<EmbeddingBatchSlot, "record"> {
  readonly record: (batch: ReportedServedModel<EmbeddingBatchObservation>) => void;
}

/** The embedding ledger as a backend writes it: every batch's served model arrives scrubbed. The server's
 *  {@link EmbeddingAccounting} is one, since it takes any string there. */
export interface BackendEmbeddingAccounting extends Omit<EmbeddingAccounting, "reserveBatch" | "recordBatch"> {
  readonly reserveBatch: () => BackendEmbeddingBatchSlot;
  readonly recordBatch: (batch: ReportedServedModel<EmbeddingBatchObservation>) => Promise<void>;
}

/** Text embedding. Empty/whitespace inputs filter to `null` in the result. */
export interface EmbedRequest<W extends WiresServing<"embed"> = WiresServing<"embed">> extends TaskRequestCommon<"embed", W> {
  readonly embeddingAccounting?: BackendEmbeddingAccounting | undefined;
  readonly input: string | readonly string[];
  /** Output dimensionality an MRL model is asked for; the funnel decides it from the capability. */
  readonly dimensions?: number | undefined;
  readonly inputType?: EmbedInputType | undefined;
  readonly instruction?: string | undefined;
}

/** One text that is not blank, embedded alone: the backend answers its one vector or refuses. */
export interface SoleEmbedRequest<W extends WiresServing<"embed"> = WiresServing<"embed">> extends Omit<EmbedRequest<W>, "input"> {
  readonly input: NonBlankText;
}

/** ONE embedding as an OpenAI-dialect response spells it: `number[]` under `encoding_format:"float"`, or a
 *  base64 string of packed little-endian float32s. `backends/wire/embedding-decode` is the one reader. */
export type WireEmbedding = number[] | string;

const RERANK_SIDES = ["query", "document"] as const;
/** The side of a rerank request a text sits on: the one query, or one of the documents. */
export type RerankSide = (typeof RERANK_SIDES)[number];

export interface RerankRequest<W extends WiresServing<"rerank"> = WiresServing<"rerank">> extends TaskRequestCommon<"rerank", W> {
  readonly embeddingAccounting?: BackendEmbeddingAccounting | undefined;
  readonly query: RerankQuery;
  readonly instruction?: string | undefined;
  readonly documents: readonly RerankDocument[];
  readonly topN?: number | undefined;
}

export interface ImageEmbedRequest<W extends WiresServing<"imageEmbed"> = WiresServing<"imageEmbed">> extends TaskRequestCommon<"imageEmbed", W> {
  readonly embeddingAccounting?: BackendEmbeddingAccounting | undefined;
  readonly input: ImageEmbedInput;
}

/** One text that is not blank, embedded alone into the image space. */
export interface SoleImageEmbedRequest<W extends WiresServing<"imageEmbed"> = WiresServing<"imageEmbed">> extends Omit<ImageEmbedRequest<W>, "input"> {
  readonly input: SoleImageTextInput;
}

// One summarization task — an independent (system, user) pair so a batch can vary prompts.
interface SummarizeRequestItem {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly images?: readonly ImageInput[] | undefined;
}

/** The per-item params a summarize/structured call carries: the role preset folded over the task posture (D304). The
 *  chat turn each item rides gates them against the model. The backend request names the output cap `maxTokens`. */
export type TaskSampling = Readonly<Omit<RolePresetParams, "maxOutputTokens">> & { readonly maxTokens?: number | undefined };

/** A prose summarization task. Schema-constrained generation is the distinct `structured` task, so this request carries
 *  no `responseFormat`, by type. */
export interface SummarizeRequest<W extends WiresServing<"summarize"> = WiresServing<"summarize">> extends TaskRequestCommon<"summarize", W>, TaskSampling {
  readonly inputs: readonly SummarizeRequestItem[];
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** The names, with their words, that a server's slop list must leave alone. Absent ⇒ the call states none, so it
   *  sends no slop list. */
  readonly slopAllowNames?: readonly string[] | undefined;
  /** {@link SummarizeCallOptions.words}. */
  readonly words?: WordedIntent | undefined;
}

/** The one-shot schema-constrained primitive: the batch shape of summarize, with a required `responseFormat`. */
export interface StructuredRequest<W extends WiresServing<"structured"> = WiresServing<"structured">> extends TaskRequestCommon<"structured", W>, TaskSampling {
  readonly inputs: readonly SummarizeRequestItem[];
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** {@link SummarizeRequest.slopAllowNames}. */
  readonly slopAllowNames?: readonly string[] | undefined;
  /** {@link SummarizeCallOptions.words}. */
  readonly words?: WordedIntent | undefined;
  readonly responseFormat: ResponseFormat;
}

interface ImageEditInput {
  readonly image?: Uint8Array | string | undefined;
  readonly mask?: Uint8Array | string | undefined;
  readonly references?: readonly (Uint8Array | string)[] | undefined;
}

export interface ImageGenerateRequest<W extends WiresServing<"generateImage"> = WiresServing<"generateImage">> extends TaskRequestCommon<"generateImage", W> {
  readonly prompt: string;
  readonly n?: number | undefined;
  readonly negativePrompt?: string | undefined;
  readonly size?: { readonly width: number; readonly height: number } | undefined;
  /** The ratio a route may honour *instead of* a pixel size; absent ⇒ the route's default ratio. */
  readonly aspectRatio?: `${number}:${number}` | undefined;
  /** The sampler seed where a route accepts one; absent ⇒ the route chooses. */
  readonly seed?: number | undefined;
  /** Present ⇒ img2img/edit; stripped with a warning when the capability lacks `image.edit`. */
  readonly edit?: ImageEditInput | undefined;
}

export interface ImageGenerateResult {
  readonly images: readonly GeneratedImage[];
  readonly model: ModelId;
  readonly usage: ReportedServedModel<ImageGenerationUsage>;
  readonly warnings: readonly ScrubbedWarning[];
}

/** The `RoleClients.summarize` call options as the SERVER sees them: the isomorphic vocabulary plus the
 *  caller's `AbortSignal`. */
export interface SummarizeCallOptions extends RolePresetParams {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** {@link SummarizeRequest.slopAllowNames}. */
  readonly slopAllowNames?: readonly string[] | undefined;
  /** The one expansion of these params' word lists, minted with these names for the route probe that sized this call.
   *  The call reads no list again and takes its word knobs from it, so the probe and the send weigh one value. Absent,
   *  the call expands its own. */
  readonly words?: WordedIntent | undefined;
  readonly signal: AbortSignal;
}

export interface StructuredCallOptions extends SummarizeCallOptions {
  readonly responseFormat: ResponseFormat;
}

/** The bound `RoleClients` bundle `roleClientsFor` mints: the isomorphic contract bound to `AbortSignal`, plus the
 *  observation callback. `resolved(task)` hands back the full `Resolved`, which stays inside the server. */
export interface RoleClientsWithSignal extends Omit<RoleClients<AbortSignal>, "rerank" | "summarize" | "structured" | "resolved"> {
  readonly rerank: (query: RerankQuery, documents: RerankDocument[], opts: RerankCallOptions<AbortSignal>) => Promise<RerankResult>;
  readonly summarize: (inputs: readonly SummarizeInput[], opts: SummarizeCallOptions) => Promise<SummarizeResult>;
  readonly structured: (inputs: readonly SummarizeInput[], opts: StructuredCallOptions) => Promise<SummarizeResult>;
  readonly resolved: <T extends RoleClientTask>(task: T, signal: AbortSignal) => Promise<Resolved<T> | null>;
}

/** A one-input summarize or structured batch's reply: the item it answered with text, or `empty` for a blank reply.
 *  An empty reply carries the usage it spent; `usage` is null only for a batch that answered no item, which a role
 *  client never does for a one-input call (each input answers one item). */
export type SoleReply =
  | { readonly kind: "answered"; readonly item: SummarizeResultItem }
  | { readonly kind: "empty"; readonly usage: SummarizeResultItem["usage"] | null };
