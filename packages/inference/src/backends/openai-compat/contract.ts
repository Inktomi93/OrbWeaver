import type { JSONObject } from "@ai-sdk/provider";
import type { BuddyStepRef, CachePolicy, ImageDetail, PromptCacheFormat, ResolvedRouteFeatures, TokenizeApi, WordTokens } from "@orb/contracts/inference";
import type { ReasoningTagPair, ResponseCacheControl, ResponseCacheSettings } from "@orb/contracts/preset";
import type { ChatId, IdSource, InferenceTurnId, ModelId } from "@orb/kit/ids";
import type { JsonObject } from "@orb/kit/json";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { WirePlan, WrapFetchArgs } from "#backends/language-model";
import type { ScrubbedText, ScrubbedWarning } from "#contract";
import type { Backend, WireCaptureScope, WireCaptureSink } from "#src/contract/backend.ts";
import type { PlannedChatBody } from "#src/contract/compose.ts";
import type { ProviderScrubSet } from "#src/contract/errors.ts";
import type { CallApi, WitnessLog } from "#src/contract/http.ts";
import type { ConnectionTransport, ResolvedOn } from "#src/contract/resolved.ts";
import type { AddSpanEvent, InferenceDeps, InferenceLog, Reachability } from "#src/contract/runtime.ts";
import type { RunSideGen } from "#src/contract/side-gen.ts";
import type { NormalizeImageBytes } from "#src/contract/wire.ts";

export interface ShapeArgs {
  readonly cacheMarkers?: ReadonlyMap<number, JSONObject> | undefined;
  readonly cacheFormat?: PromptCacheFormat | undefined;
  readonly plan: WirePlan | null;
  readonly features: ResolvedRouteFeatures;
  readonly extras: Readonly<JsonObject> | null;
  readonly transport: ConnectionTransport | null;
  /** What the planned turn tells the body: the prefill stamp and the template switches. */
  readonly chatBody: PlannedChatBody;
  /** Fold consecutive plain same-role rows into one message of parts (`backends/openai-compat/body.ts`); set where the
   *  turn's role floor merges same-role runs. */
  readonly foldSameRole: boolean;
  readonly replyImages: boolean;
  readonly imageDetail?: ImageDetail | undefined;
  readonly warnings: ScrubbedWarning[];
}

export interface OpenAiCompatChatDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly random: RandomSource;
  readonly ids: IdSource;
  readonly log: InferenceLog;
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly transport: TransportDeps;
  readonly tokens: TokenLexicon;
  /** What this backend has already logged as unmodelled, so one route and key logs once however many turns repeat it.
   *  The backend owns it, so it lives and dies with the backend. */
  readonly loggedWitnesses: WitnessLog;
}

export interface DiagnosticsDeps {
  readonly fetch: typeof fetch;
  readonly now: Clock;
}

/** What the inspector's call needs beyond the diagnostics deps: the app identity the model factory sends. */
export interface InspectDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly fetch: typeof fetch;
  readonly now: Clock;
  readonly app: TransportDeps["app"];
}

export interface EmbedDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly log: InferenceLog;
  readonly transport: TransportDeps;
}

export interface ImageEmbedDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly transport: TransportDeps;
  readonly now: Clock;
  readonly normalize: NormalizeImageBytes;
  readonly log: InferenceLog;
}

export interface ImagesDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly transport: TransportDeps;
  readonly normalize: NormalizeImageBytes;
}

/** The slice of the runtime deps this backend closes over. */
export interface OpenAiCompatBackendDeps {
  /** The side-gen loop, injected at the composition root; this wire composes its parts. */
  readonly runSideGen: RunSideGen;
  readonly now: Clock;
  readonly random: RandomSource;
  readonly ids: IdSource;
  readonly scheduleTimeout: InferenceDeps["scheduleTimeout"];
  readonly log: InferenceDeps["log"];
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly fetch: typeof fetch;
  readonly captureWire?: InferenceDeps["captureWire"];
  readonly captureWireScope?: WireCaptureScope | undefined;
  readonly captureWireReply?: InferenceDeps["captureWireReply"];
  readonly app: InferenceDeps["app"];
  readonly imageToPng?: InferenceDeps["imageToPng"];
  /** Where the tokenize lookups persist, beside the endpoint facts. */
  readonly snapshotStore: InferenceDeps["snapshotStore"];
}

export interface OpenAiCompatBackend {
  readonly backend: Backend<"openai-compat">;
  /** The reachability probe the availability read consults for `auth: endpoint` rows. */
  readonly reachability: ReachabilityProber;
  /** The per-(server, model, word) tokenize cache: the turn's word-keyed logit bias and the editor's read. */
  readonly tokens: TokenLexicon;
}

/** The transport-level deps a backend hands the factory: the egress-guarded fetch, the capture sink, the app
 *  identity OpenRouter attributes traffic to. */
export interface TransportDeps {
  readonly fetch: typeof fetch;
  readonly now: Clock;
  readonly captureWire?: WireCaptureSink | undefined;
  readonly captureWireScope?: WireCaptureScope | undefined;
  /** Tap the reply bytes onto the capture entry too — the process-tier opt-in, off by default. */
  readonly captureWireReply?: boolean | undefined;
  readonly app: { readonly name: string; readonly url: string };
}

/** Everything one call needs the hooks to know. `plan` is null on the non-chat surfaces (no re-attach). */
export interface ModelCall {
  readonly cachePolicy?: CachePolicy | undefined;
  readonly cacheMarkers?: ReadonlyMap<number, JSONObject> | undefined;
  readonly responseCache?: ResponseCacheControl | undefined;
  readonly responseCacheSettings?: ResponseCacheSettings | undefined;
  readonly translateResponse?: WrapFetchArgs["translateResponse"];
  readonly imageDetail?: ImageDetail | undefined;
  readonly connection: ResolvedOn<"openai-compat">;
  readonly deps: TransportDeps;
  readonly label: ScrubbedText;
  readonly api: CallApi;
  readonly chatId?: ChatId | undefined;
  /** The buddy build step this call serves; every send copies it onto the capture entry. */
  readonly buddyStep?: BuddyStepRef | undefined;
  /** The turn this call serves, which a capture scope counts once however many sends the turn makes. */
  readonly turnId?: InferenceTurnId | undefined;
  readonly plan: WirePlan | null;
  /** {@link ShapeArgs.chatBody}; a call that is no chat turn passes `NO_CHAT_BODY`. */
  readonly chatBody: PlannedChatBody;
  /** Sees each native body as it goes out (after the user's body), so a turn records what was sent. */
  readonly onNativeBody?: ((body: Readonly<Record<string, unknown>>) => void) | undefined;
  /** {@link ShapeArgs.foldSameRole}. */
  readonly foldSameRole: boolean;
  readonly replyImages: boolean;
  readonly warnings: ScrubbedWarning[];
  /** Body-level fields the SDK does not model that this call must carry (the unmodelled sampler knobs, OR routing). */
  readonly extraBody?: Readonly<Record<string, unknown>> | undefined;
  /** The preset's inline-reasoning tag pair; drives the `extractReasoningMiddleware` wrap (see `think-tags.ts`). */
  readonly reasoningTags?: ReasoningTagPair | undefined;
}

export interface ReachabilityDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly fetch: typeof fetch;
  readonly now: Clock;
}

export interface ReachabilityProber {
  readonly probe: (target: ProbeTarget) => Promise<Reachability>;
  /** Whether the server says it is asleep right now. Never cached: a server is put to sleep from outside the app at
   *  any moment, and a sleeping vLLM queues a request without answering, so only a fresh read may send to it. A read
   *  that fails is `false` (the task then meets the server's own answer); a `signal` abort rejects. */
  readonly asleep: (target: SleepTarget, signal: AbortSignal) => Promise<boolean>;
  /** POST the row's wake path, then poll the sleep read until awake or the wake window closes. A `signal` abort
   *  rejects at once with an `aborted` error. */
  readonly wake: (target: SleepTarget, signal: AbortSignal) => Promise<boolean>;
}

export interface RerankDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly transport: TransportDeps;
  readonly now: Clock;
  readonly normalize: NormalizeImageBytes;
  readonly log: InferenceLog;
}

/** Where one connection's words are tokenized. */
export interface TokenTarget {
  readonly baseUrl: string;
  readonly model: ModelId;
  readonly api: TokenizeApi;
  readonly secret: string | null;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly secrets: ProviderScrubSet;
  /** How long one lookup request may take before the server reads as stuck. */
  readonly timeoutMs: number;
}

/** What a lookup asks: the items, the word each one names, and the abort signal. */
export interface TokenQuery<T> {
  readonly items: readonly T[];
  readonly wordOf: (item: T) => string;
  readonly signal: AbortSignal;
  readonly gate?: (() => Promise<string | undefined>) | undefined;
}

/** One looked-up item with its word's tokens, so a caller reads the answer beside what it asked for. */
export interface TokenAnswer<T> {
  readonly item: T;
  readonly tokens: WordTokens;
}

export interface TokenLexicon {
  /** One answer per requested item, in the order asked, a repeated word answered again; `wordOf` names the word each item asks for. Each word's tokens come from the cache where held; every missing word is asked once, in parallel, and cached. With
   *  `gate`, it runs before each word's request, and a reason it returns fails that word with it, undialled. */
  readonly lookup: <T>(target: TokenTarget, query: TokenQuery<T>) => Promise<readonly TokenAnswer<T>[]>;
  /** Forget one server's lookups in memory and in the store; with no base URL, every server's in
   *  memory only: the store enumerates nothing and refuses an empty prefix, so the all-servers
   *  store half belongs to the caller, which deletes the endpoint catalog prefix first. */
  readonly forget: (baseUrl: string | undefined) => Promise<void>;
}

export interface ProbeTarget {
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers: Readonly<Record<string, string>> | undefined;
  /** The connection's credential literals: each read carries the key, and a server may echo it back in its refusal. */
  readonly secrets: ProviderScrubSet;
  /** The row's declared sleep pair, which names the path to read and the key the reply states it under. */
  readonly sleep: ResolvedRouteFeatures["sleep"];
}

/** A row whose folded features name the sleep pair. */
export interface SleepTarget extends ProbeTarget {
  readonly sleep: NonNullable<ResolvedRouteFeatures["sleep"]>;
}
