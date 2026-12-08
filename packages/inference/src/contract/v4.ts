import type {
  LanguageModelV4FinishReason,
  LanguageModelV4Prompt,
  LanguageModelV4Usage,
  SharedV4ProviderMetadata,
  SharedV4ProviderOptions,
  SharedV4Warning,
} from "@ai-sdk/provider";
import type { ChatReasoningPart, ChatSource, ProviderExecutedItem, RequestIds, TextSignature, TokenLogprob } from "@orb/contracts/chat";
import type {
  BilledAs,
  BuddyStepRef,
  CostUsage,
  EchoSpelling,
  EndpointFeatures,
  GenerationCapability,
  PricedCostDetails,
  PromptCacheTtl,
  ProviderGenerationId,
  ProviderId,
  ResolvedWarning,
  ResponseCache,
  RouteKey,
  TokenDetails,
  TokenUsage,
  Wire,
} from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import type { ChatId, ModelId, UserConnectionId } from "@orb/kit/ids";
import type { WireCaptureSink } from "./backend.ts";
import type { ChatHistoryMessage, OutboundMedia, ToolCallInput } from "./chat.ts";
import type { ProviderScrubSet } from "./errors.ts";
import type { RateLimitSnapshot } from "./events.ts";
import type { GeneratedImage } from "./generation.ts";
import type { ResponseMap } from "./resolved.ts";
import type { CacheMarkerRow } from "./wire.ts";

/** The per-call context the wrapper closes over. Built PER CALL (a transport instance is cheap), so the
 *  capture and the shaping see this turn's connection, model and chat id. */
export interface WrapFetchArgs {
  readonly fetch: typeof fetch;
  readonly secrets: ProviderScrubSet;
  readonly label: string;
  readonly responseMap: ResponseMap | undefined;
  readonly reasoningKeys: readonly string[] | undefined;
  /** The route's upstream-echo row; `null` when it echoes nothing, so no body field asks for one. */
  readonly upstreamEcho: EchoSpelling | null;
  /** The openrouter transport's body shaper, and a native chat route's translation (`ollama-native.ts`); the
   *  openai-compatible transport shapes in `transformRequestBody`. */
  readonly shapeBody?: ((body: Record<string, unknown>) => Record<string, unknown>) | undefined;
  /** A native chat route's reply as the SDK reads it (`ollama-native.ts`), applied AFTER the reply tap so the
   *  capture holds the bytes the server sent, on a success and a failure alike. */
  readonly translateResponse?: ((res: Response) => Promise<Response>) | undefined;
  readonly capture?:
    | {
        readonly sink: WireCaptureSink;
        readonly chatId: ChatId | undefined;
        /** The buddy build step this send belongs to, stamped on the capture entry; `undefined` on a chat turn. */
        readonly buddyStep: BuddyStepRef | undefined;
        readonly api: string;
        readonly wire: Wire;
        readonly providerId: ProviderId;
        readonly model: ModelId;
        /** Tap the RESPONSE BODY too. Off by default and independently gated: the request capture
         *  is the operator's prompt, while the reply is the model's prose, which the recorder's outcome arm
         *  deliberately never keeps. A caller that does not ask gets the request-and-headers entry only. */
        readonly reply: boolean;
      }
    | undefined;
}

/** The prompt plus everything the SDK converters cannot carry, indexed by WIRE-ARRAY position. */
export interface WirePlan {
  readonly prompt: LanguageModelV4Prompt;
  /** Wire index → the participant label the view-builder stamped on that row. */
  readonly names: ReadonlyMap<number, string>;
  /** Wire index → the media parts of an ASSISTANT row (dropped by both converters — re-attached by the hook). */
  readonly assistantMedia: ReadonlyMap<number, readonly OutboundMedia[]>;
  /** Wire index → the row's cache-breakpoint eligibility inputs (role + tool-exchange + token estimate source). */
  readonly rows: readonly CacheMarkerRow[];
  /** True when at least one history `tool-result` carried `isError` — the OpenAI-shaped wires have no slot. */
  readonly toolResultErrorDropped: boolean;
  /** True when the delivered array ends on an assistant row — the prefill pair's second condition. */
  readonly endsOnAssistant: boolean;
}

declare const flooredHistoryBrand: unique symbol;

/** A history the role-floor step made legal for its route. Only `roleFloorTurnOf` mints one, so a backend cannot lay
 *  out a prompt from a history the step never saw. */
export type FlooredHistory = readonly ChatHistoryMessage[] & { readonly [flooredHistoryBrand]: true };

export interface BuildPromptArgs {
  readonly systemPrompt: { readonly static: string; readonly dynamic: string };
  readonly history: FlooredHistory;
  /** The `providerOptions` key the wire's converter reads per message (`openaiCompatible` / `openrouter` /
   *  `anthropic`) and a builder for a row's options from its `wireMeta` — the anthropic wire forwards
   *  `clearAt`/`effort`; the openai-compat wires forward nothing. */
  readonly rowOptions?: ((row: ChatHistoryMessage) => SharedV4ProviderOptions | undefined) | undefined;
  /** Deliver the static prefix and the dynamic half as TWO leading system rows (an Anthropic route: the static
   *  row takes the cache breakpoint, the per-turn half stays outside it). Both stay in the system region, where
   *  the prompt order put them. */
  readonly splitSystem?: boolean | undefined;
  /** Keep an assistant row's file parts in the prompt: only a converter that reads them (Google's) asks. Every other
   *  converter drops them, so the plan lifts them into {@link WirePlan.assistantMedia} for `body.ts` instead. */
  readonly includeAssistantMedia?: boolean | undefined;
}

/** A wire-reported cost WITH its breakdown — what `costProvenance: "measured"` records. */
export interface MeasuredCost {
  readonly costUsd: number;
  readonly costDetails: PricedCostDetails;
}

export interface ResultContext {
  readonly responseCache?: ResponseCache | undefined;
  readonly model: ModelId;
  /** The wire whose builder narrows the vendor bag (`backends/wire/provider-metadata.ts`). */
  readonly wire: Wire;
  /** The route the turn ran on: every provider-owned item the turn received is stamped with its origin. */
  readonly route: RouteKey;
  /** The connection the turn ran on: an encrypted reasoning item is stamped with it, since only its key can read it back. */
  readonly connectionId: UserConnectionId;
  /** The `providerMetadata` key THIS wire's SDK files vendor bags under. A compatible SDK resolves it from the
   *  caller's `providerOptions` key, never from the registry id, so reading it back under the id misses every
   *  hyphenated row. Each runner passes the same derivation it wrote `providerOptions` with. */
  readonly providerMetadataKey: string;
  readonly generation: GenerationCapability;
  readonly maxOutputTokens: number | undefined;
  readonly startedAt: number;
  readonly firstDeltaAt: number | undefined;
  readonly now: number;
  /** The wire-reported cost + breakdown, when the transport read one (OpenRouter's usage accounting). */
  readonly measuredCost: MeasuredCost | null;
  /** The row's shipped pricing — the `estimated` arm when nothing was measured. */
  readonly pricing: EndpointFeatures["pricing"];
  /** The retention the turn's cache marks were sent with (the resolved cache policy's prefix TTL), which picks the
   *  write rate an estimate charges; `null` when none was sent. */
  readonly cacheWriteTtl: PromptCacheTtl | null;
  /** How the vendor says it ran the turn where that moves the rate (fast mode, a pinned region); absent on a wire that
   *  reports neither. */
  readonly billedAs?: BilledAs;
  readonly generationId: ProviderGenerationId | null;
  /** What the wire carried for effort (`ChatResult.appliedEffort`) — read off the built options by the transport. */
  readonly appliedEffort: IntentEffortLevel | null;
  /** The response's rate-limit headers, parsed by the transport (`backends/http/rate-limit-headers.ts`). */
  readonly rateLimit: RateLimitSnapshot | null;
  /** The answering response's request-id headers (`backends/http/request-ids.ts`). */
  readonly requestIds: RequestIds | null;
  readonly warnings: readonly ResolvedWarning[];
  /** Boundary-normalized facts where the SDK loses reportedness (native GenerateContent) or misses billed rows
   *  (Anthropic's per-iteration usage). */
  readonly tokenUsage?: TokenUsage;
  /** The estimate a runner priced itself because no single route price covers the turn (Anthropic's iterations on
   *  several models); it stands in for the `estimated` arm, never for a measured cost. */
  readonly estimatedCost?: CostUsage;
  readonly servedModel?: string | null;
  readonly tokenDetails?: TokenDetails | null;
  /** The reply's token logprobs the raw frames carried (`packages/inference/src/backends/wire/logprobs.ts`); absent when the turn asked for
   *  none or the route sent none. */
  readonly logprobs?: readonly TokenLogprob[] | undefined;
}

/** One tool call the output cap cut mid-arguments: its wire id, and its tool when the stream named one. */
export interface CutToolCall {
  readonly id: string;
  readonly name: string | undefined;
}

export interface StreamDrain {
  readonly reply: string;
  readonly textSignatures: readonly TextSignature[];
  /** Every source the wire cited, in arrival order, one entry per citation statement and never deduplicated.
   *  ALWAYS present, like {@link textSignatures}: an empty list is "this wire cited nothing", which is a fact
   *  the fold holds and no reader has to distinguish from an absent field. */
  readonly sources: readonly ChatSource[];
  readonly reasoning: string;
  /** One entry per reasoning BLOCK the provider opened, in stream order, carrying that block's text and the
   *  wire-opaque provenance the next leg must replay (§A1). Empty when the wire surfaced no reasoning. */
  readonly reasoningParts: readonly ChatReasoningPart[];
  readonly toolCalls: readonly ToolCallInput[];
  /** The calls the output cap cut before their terminal part, in the order the stream opened them: a `length` finish
   *  only, where they are dropped from {@link toolCalls} and the turn says so. `name` is absent for an id the stream
   *  sent argument bytes for without opening it. */
  readonly cutToolCalls: readonly CutToolCall[];
  /** The tools the provider ran inside this turn, calls and results in stream order; empty when it ran none. */
  readonly providerItems: readonly ProviderExecutedItem[];
  readonly images: readonly GeneratedImage[];
  readonly finish: LanguageModelV4FinishReason;
  readonly usage: LanguageModelV4Usage | undefined;
  readonly providerMetadata: SharedV4ProviderMetadata | undefined;
  readonly responseId: ProviderGenerationId | undefined;
  readonly servedModel?: string | undefined;
  readonly warnings: readonly SharedV4Warning[];
}

export interface DrainCallbacks {
  readonly onPart?: (() => void) | undefined;
  readonly onRaw?: ((value: unknown) => void) | undefined;
  /** Whether a text delta is words the wire already read off a raw frame for another channel (a vendor refusal the SDK
   *  also streams as text). A claimed delta reaches neither the reply nor {@link DrainCallbacks.onText}. */
  readonly claimsText?: ((text: string) => boolean) | undefined;
  readonly onText?: ((text: string) => void) | undefined;
  readonly onReasoning?: ((text: string) => void) | undefined;
  /** Each reasoning part's provider metadata, for a wire that witnesses the fields its SDK files there. */
  readonly onReasoningMetadata?: ((metadata: SharedV4ProviderMetadata | undefined) => void) | undefined;
  readonly onImage?: ((image: GeneratedImage) => void) | undefined;
  /** The service's own words from a stream error part's payload, scrubbed and sanitized by the wire that knows its
   *  shape; absent or `undefined` ⇒ the failure names the error part only. */
  readonly errorWords?: ((payload: unknown) => string | undefined) | undefined;
  readonly label: string;
}
