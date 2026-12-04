// The non-chat task requests (embed / rerank / imageEmbed / summarize / structured / generateImage): the
// credential-free call shape from `@orb/contracts/role-clients` plus the dispatcher-bound
// `connection` + `signal`. RESULT shapes live in `@orb/contracts/providers`, not redeclared here.

import type { EmbeddingAccounting } from "@orb/contracts/embeddings";
import type { EndpointFeatures, GenerationUsage, ResolvedWarning, Task } from "@orb/contracts/inference";
import type { RolePresetParams } from "@orb/contracts/preset";
import type { RerankResult, SummarizeResult } from "@orb/contracts/providers";
import type {
  ImageEmbedInput,
  ImageInput,
  RerankCallOptions,
  RerankDocument,
  RerankQuery,
  ResponseFormat,
  RoleClients,
  RoleClientTask,
  SummarizeInput,
} from "@orb/contracts/role-clients";
import type { ModelId } from "@orb/kit/ids";
import type { GenerationObservationCallback } from "./chat.ts";
import type { GeneratedImage } from "./generation.ts";

import type { Resolved } from "./resolved.ts";

/** The base deadline of one remote embed request when its row states none. */
const DEFAULT_EMBED_REQUEST_TIMEOUT_MS = 120_000;

/** Cold in-process loading gets its own bound rather than a remote request deadline. */
export const LOCAL_ENCODER_PROBE_TIMEOUT_MS = 600_000;

export interface EmbeddingExecution {
  readonly widthProbeTimeoutMs: number;
  readonly seedVectors: boolean;
}

/** The deadline one remote embed request gets: the row's `requestTimeoutMs`, else the wire default. The openai-compat
 *  wire widens it for a large batch; a single short input gets exactly this. */
export function embedRequestTimeoutMs(features: Pick<EndpointFeatures, "requestTimeoutMs">): number {
  return features.requestTimeoutMs ?? DEFAULT_EMBED_REQUEST_TIMEOUT_MS;
}

/** The tasks that take a request through this file — every task but chat. */
type RoleTask = Exclude<Task, "chat">;

interface TaskRequestCommon<T extends RoleTask> {
  readonly connection: Resolved<T>;
  readonly signal: AbortSignal;
}

/** Text embedding. Empty/whitespace inputs filter to `null` in the result. */
export interface EmbedRequest extends TaskRequestCommon<"embed"> {
  readonly embeddingAccounting?: EmbeddingAccounting | undefined;
  readonly input: string | readonly string[];
  /** Output dimensionality an MRL model is asked for; the funnel decides it from the capability. */
  readonly dimensions?: number | undefined;
  readonly inputType?: "query" | "document" | undefined;
  readonly instruction?: string | undefined;
}

/** ONE embedding as an OpenAI-dialect response spells it: `number[]` under `encoding_format:"float"`, or a
 *  base64 string of packed little-endian float32s. `backends/wire/embedding-decode` is the one reader. */
export type WireEmbedding = number[] | string;

export interface RerankRequest extends TaskRequestCommon<"rerank"> {
  readonly embeddingAccounting?: EmbeddingAccounting | undefined;
  readonly query: RerankQuery;
  readonly instruction?: string | undefined;
  readonly documents: readonly RerankDocument[];
  readonly topN?: number | undefined;
}

export interface ImageEmbedRequest extends TaskRequestCommon<"imageEmbed"> {
  readonly embeddingAccounting?: EmbeddingAccounting | undefined;
  readonly input: ImageEmbedInput;
}

/** One summarization task — an independent (system, user) pair so a batch can vary prompts. */
export interface SummarizeRequestItem {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly images?: readonly ImageInput[] | undefined;
}

/** The per-item params a summarize/structured call carries: the role preset folded over the task posture (D304). The
 *  chat turn each item rides gates them against the model. The backend request names the output cap `maxTokens`. */
export type TaskSampling = Readonly<Omit<RolePresetParams, "maxOutputTokens">> & { readonly maxTokens?: number | undefined };

/** SUMMARIZE IS SUMMARIZATION — a prose task. Schema-constrained generation is the DISTINCT `structured`
 *  task (owner ruling); this request carries NO `responseFormat`, by type. */
export interface SummarizeRequest extends TaskRequestCommon<"summarize">, TaskSampling {
  readonly inputs: readonly SummarizeRequestItem[];
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** The room's character and user names, with their words, that a server's slop list must leave alone. Absent on a
   *  call that runs for no single room, which then sends no slop list. */
  readonly speakerNames?: readonly string[] | undefined;
}

/** The one-shot SCHEMA-CONSTRAINED primitive. Same batch shape as summarize; `responseFormat` REQUIRED. */
export interface StructuredRequest extends TaskRequestCommon<"structured">, TaskSampling {
  readonly inputs: readonly SummarizeRequestItem[];
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** The room's character and user names, with their words, that a server's slop list must leave alone. Absent on a
   *  call that runs for no single room, which then sends no slop list. */
  readonly speakerNames?: readonly string[] | undefined;
  readonly responseFormat: ResponseFormat;
}

interface ImageEditInput {
  readonly image?: Uint8Array | string | undefined;
  readonly mask?: Uint8Array | string | undefined;
  readonly references?: readonly (Uint8Array | string)[] | undefined;
}

export interface ImageGenerateRequest extends TaskRequestCommon<"generateImage"> {
  readonly prompt: string;
  readonly systemPrompt?: string | undefined;
  readonly n?: number | undefined;
  readonly negativePrompt?: string | undefined;
  readonly size?: { readonly width: number; readonly height: number } | undefined;
  /** The ratio a route may honour *instead of* a pixel size; absent ⇒ the route's default ratio. */
  readonly aspectRatio?: `${number}:${number}` | undefined;
  /** The sampler seed where a route accepts one; absent ⇒ the route chooses. */
  readonly seed?: number | undefined;
  /** Present ⇒ img2img/edit; stripped-with-warning by the belt when the capability lacks `image.edit`. */
  readonly edit?: ImageEditInput | undefined;
}

export interface ImageGenerateResult {
  readonly images: readonly GeneratedImage[];
  readonly model: ModelId;
  readonly usage: GenerationUsage;
  readonly warnings: readonly ResolvedWarning[];
}

/** The `RoleClients.summarize` call options as the SERVER sees them: the isomorphic vocabulary plus the
 *  caller's `AbortSignal`. */
export interface SummarizeCallOptions extends RolePresetParams {
  readonly onObservedResult?: GenerationObservationCallback | undefined;
  /** {@link SummarizeRequest.speakerNames}. */
  readonly speakerNames?: readonly string[] | undefined;
  readonly signal: AbortSignal;
}

export interface StructuredCallOptions extends SummarizeCallOptions {
  readonly responseFormat: ResponseFormat;
}

/** The bound `RoleClients` bundle `roleClientsFor(funder, actor?)` mints — the isomorphic contract bound to
 *  `AbortSignal`, plus the observation callback, and `resolved(task)` hands back the FULL `Resolved` (a
 *  `ResolvedTaskView` structurally), which stays inside the server. */
export interface RoleClientsWithSignal extends Omit<RoleClients<AbortSignal>, "rerank" | "summarize" | "structured" | "resolved"> {
  readonly rerank: (query: RerankQuery, documents: RerankDocument[], opts: RerankCallOptions<AbortSignal>) => Promise<RerankResult>;
  readonly summarize: (inputs: readonly SummarizeInput[], opts: SummarizeCallOptions) => Promise<SummarizeResult>;
  readonly structured: (inputs: readonly SummarizeInput[], opts: StructuredCallOptions) => Promise<SummarizeResult>;
  readonly resolved: (task: RoleClientTask, signal: AbortSignal) => Promise<Resolved | null>;
}
