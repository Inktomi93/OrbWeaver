// The language-model seam's call shapes: the fetch wrapper's context, the prompt plan and the result fold's context.

import type { LanguageModelV4Prompt, SharedV4ProviderOptions } from "@ai-sdk/provider";
import type { RequestIds, TokenLogprob } from "@orb/contracts/chat";
import type {
  BilledAs,
  BuddyStepRef,
  CostUsage,
  EchoSpelling,
  EndpointFeatures,
  GenerationCapability,
  PromptCacheTtl,
  ProviderGenerationId,
  ProviderId,
  ResponseCache,
  RouteKey,
  TokenDetails,
  TokenUsage,
  Wire,
} from "@orb/contracts/inference";
import type { IntentEffortLevel } from "@orb/contracts/preset";
import type { ChatId, ModelId, UserConnectionId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { MeasuredCost } from "#backends/wire";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import type { WireCaptureSink } from "#src/contract/backend.ts";
import type { ChatHistoryMessage, OutboundMedia } from "#src/contract/chat.ts";
import type { ProviderScrubSet } from "#src/contract/errors.ts";
import type { RateLimitSnapshot } from "#src/contract/events.ts";
import type { CallApi } from "#src/contract/http.ts";
import type { FlooredHistory } from "#src/contract/role-floor.ts";
import type { CacheMarkerRow } from "#src/contract/wire.ts";

/** A translator's one way to read a reply body whole: bounded like every success read, and a body the connection cut off
 *  reads as the status the server answered, so a billed 2xx is never retried as a transport fault. */
export type ReadReplyBody = (res: Response, limit?: number) => Promise<string>;

/** A reply translation: the reply in, the reply the SDK reads out, reading any body through `readBody`. */
export type TranslateResponse = (res: Response, readBody: ReadReplyBody) => Promise<Response>;

/** The per-call context the wrapper closes over. Built per call, so the capture and the shaping see this turn's
 *  connection, model and chat id. */
export interface WrapFetchArgs {
  readonly fetch: typeof fetch;
  readonly secrets: ProviderScrubSet;
  readonly label: ScrubbedText;
  /** The route's upstream-echo row; `null` when it echoes nothing, so no body field asks for one. */
  readonly upstreamEcho: EchoSpelling | null;
  /** The openrouter transport's body shaper, and a native chat route's translation (`ollama-native.ts`); the
   *  openai-compatible transport shapes in `transformRequestBody`. */
  readonly shapeBody?: ((body: Record<string, unknown>) => Record<string, unknown>) | undefined;
  /** A reply as the SDK reads it: a native chat route's translation (`ollama-native.ts`) or a row's response map
   *  (`openai-compat/response-map.ts`), applied AFTER the reply tap so the capture holds the bytes the server sent. */
  readonly translateResponse?: TranslateResponse | undefined;
  /** The clock a reply cut off after a rate limit reads that answer's `retry-after` against. */
  readonly now: Clock;
  /** The most of a successful JSON reply read whole ({@link replyBodyLimitOf}); `SUCCESS_BODY_LIMIT` when unset. */
  readonly successLimit?: number | undefined;
  readonly capture?:
    | {
        readonly sink: WireCaptureSink;
        readonly chatId: ChatId | undefined;
        /** The buddy build step this send belongs to, stamped on the capture entry; `undefined` on a chat turn. */
        readonly buddyStep: BuddyStepRef | undefined;
        readonly api: CallApi;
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
  /** Wire index → the row's wire `name` field, as a history row states it (`ChatHistoryMessage.name`, set by chat assembly's `applyNamesBehavior`). */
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

export interface BuildPromptArgs {
  readonly systemPrompt: { readonly static: string; readonly dynamic: string };
  readonly history: FlooredHistory;
  /** The `providerOptions` key the wire's converter reads per message (`openaiCompatible` / `openrouter` /
   *  `anthropic`) and a builder for a row's options from its `wireMeta` — the anthropic wire forwards a system row's
   *  `clearAt`; the openai-compat wires forward nothing. */
  readonly rowOptions?: ((row: ChatHistoryMessage) => SharedV4ProviderOptions | undefined) | undefined;
  /** Deliver the static prefix and the dynamic half as TWO leading system rows (an Anthropic route: the static
   *  row takes the cache breakpoint, the per-turn half stays outside it). Both stay in the system region, where
   *  the prompt order put them. */
  readonly splitSystem?: boolean | undefined;
  /** Keep an assistant row's file parts in the prompt: only a converter that reads them (Google's) asks. Every other
   *  converter drops them, so the plan lifts them into {@link WirePlan.assistantMedia} for `body.ts` instead. */
  readonly includeAssistantMedia?: boolean | undefined;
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
  /** Whether the plan put tools on the wire: the result's tool channel is `[]` or the calls when it did, `null` when not. */
  readonly toolsRode: boolean;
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
  readonly warnings: readonly ScrubbedWarning[];
  /** Boundary-normalized facts where the SDK loses reportedness (native GenerateContent) or misses billed rows
   *  (Anthropic's per-iteration usage). */
  readonly tokenUsage?: TokenUsage;
  /** The estimate a runner priced itself because no single route price covers the turn (Anthropic's iterations on
   *  several models); it stands in for the `estimated` arm, never for a measured cost. */
  readonly estimatedCost?: CostUsage;
  readonly servedModel?: ScrubbedText | null;
  readonly tokenDetails?: TokenDetails | null;
  /** The reply's token logprobs the raw frames carried (`backends/wire/logprobs.ts`); absent when the turn asked for none
   *  or the route sent none. */
  readonly logprobs?: readonly TokenLogprob[] | undefined;
}
