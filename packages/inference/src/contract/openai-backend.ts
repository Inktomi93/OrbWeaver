import type { JSONObject } from "@ai-sdk/provider";
import type {
  BuddyStepRef,
  CachePolicy,
  DeclaredPath,
  Dialect,
  EndpointFeatures,
  ImageDetail,
  ModelCatalogEntry,
  ModelKind,
  PromptCacheFormat,
  ResolvedWarning,
  TokenizeApi,
  WordTokens,
} from "@orb/contracts/inference";
import type { ReasoningTagPair, ResponseCacheControl, ResponseCacheSettings } from "@orb/contracts/preset";
import type { ChatId } from "@orb/kit/ids";
import type { JsonObject } from "@orb/kit/json";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type {
  AddSpanEvent,
  ConnectionTransport,
  ProviderBackend,
  ProviderScrubSet,
  Reachability,
  Resolved,
  WireCaptureScope,
  WireCaptureSink,
} from "#contract";
import type { EndpointFetchArgs } from "./catalog.ts";
import type { PlannedChatBody } from "./compose.ts";
import type { WitnessLog } from "./http.ts";
import type { EndpointModel, InferenceDeps, InferenceLog, MirrorFetch } from "./runtime.ts";
import type { RunSideGen } from "./side-generation.ts";
import type { WirePlan, WrapFetchArgs } from "./v4.ts";
import type { NormalizeImageBytes } from "./wire.ts";

export interface ShapeArgs {
  readonly cacheMarkers?: ReadonlyMap<number, JSONObject> | undefined;
  readonly cacheFormat?: PromptCacheFormat | undefined;
  readonly plan: WirePlan | null;
  readonly features: EndpointFeatures;
  readonly extras: Readonly<JsonObject> | null;
  readonly transport: ConnectionTransport | null;
  /** `openai-compatible` merges every non-belt, non-colliding extras key; `openrouter` takes its two. */
  readonly dialect: Dialect;
  /** What the planned turn tells the body: the prefill stamp (rules 5 and 5a) and the template switches (5b-5d). */
  readonly chatBody: PlannedChatBody;
  /** Rule 9 runs: the admitted prefix action preserves block ends at the effective merging role floor. */
  readonly foldSameRole: boolean;
  readonly replyImages: boolean;
  readonly imageDetail?: ImageDetail | undefined;
  readonly warnings: ResolvedWarning[];
}

export interface OpenAiCompatChatDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly random: RandomSource;
  readonly log: InferenceLog;
  readonly addSpanEvent?: AddSpanEvent | undefined;
  readonly transport: TransportDeps;
  readonly tokens: TokenLexicon;
  /** What this backend has already logged as unmodelled, so one route and key logs once however many turns repeat it.
   *  The backend owns it, so it lives and dies with the backend. */
  readonly loggedWitnesses: WitnessLog;
}

export interface DiagnosticsDeps {
  /** The catalog's list fetchers, injected: the wire spells the endpoint and the catalog folds; a wire that imported
   *  the catalog would reach up into the shell. */
  readonly fetchEndpointModels: (args: EndpointFetchArgs) => Promise<EndpointModel[]>;
  readonly fetchOpenRouterCatalog: (args: {
    readonly fetch: typeof fetch;
    readonly baseUrl: string;
    readonly signal: AbortSignal;
    readonly warn: (message: string) => void;
  }) => Promise<MirrorFetch<ModelCatalogEntry[], ModelKind>>;
  readonly scheduleTimeout: ScheduleOp;
  readonly fetch: typeof fetch;
  readonly now: Clock;
  /** Where a listed row a reader cannot decode is reported; it never fails the list. */
  readonly log: InferenceLog;
}

/** What the inspector's call needs beyond the diagnostics deps: the app identity the model factory sends. */
export interface InspectDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly fetch: typeof fetch;
  readonly app: TransportDeps["app"];
}

export interface EmbedDeps {
  readonly scheduleTimeout: ScheduleOp;
  readonly now: Clock;
  readonly log: InferenceLog;
  readonly transport: TransportDeps;
}

export interface ImageEmbedDeps {
  readonly fetch: typeof fetch;
  readonly now: Clock;
  readonly normalize: NormalizeImageBytes;
}

export interface ImagesDeps {
  readonly transport: TransportDeps;
  readonly normalize: NormalizeImageBytes;
}

/** The slice of the runtime deps this backend closes over. */
export interface OpenAiCompatBackendDeps {
  /** The side-gen loop, injected at the composition root; this wire composes its parts. */
  readonly runSideGen: RunSideGen;
  readonly now: Clock;
  readonly random: RandomSource;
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
  /** The catalog's list fetchers, injected at the composition root. */
  readonly fetchEndpointModels: DiagnosticsDeps["fetchEndpointModels"];
  readonly fetchOpenRouterCatalog: DiagnosticsDeps["fetchOpenRouterCatalog"];
}

export interface OpenAiCompatBackend {
  readonly backend: ProviderBackend;
  /** The reachability probe the availability read consults for `auth: endpoint` rows (§4). */
  readonly reachability: ReachabilityProber;
  /** The per-(server, model, word) tokenize cache: the turn's word-keyed logit bias and the editor's read. */
  readonly tokens: TokenLexicon;
}

/** The transport-level deps a backend hands the factory: the egress-guarded fetch, the capture sink, the app
 *  identity OpenRouter attributes traffic to. */
export interface TransportDeps {
  readonly fetch: typeof fetch;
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
  readonly connection: Resolved;
  readonly deps: TransportDeps;
  readonly label: string;
  readonly api: string;
  readonly chatId?: ChatId | undefined;
  /** The buddy build step this call serves; every send copies it onto the capture entry. */
  readonly buddyStep?: BuddyStepRef | undefined;
  /** The turn this call serves, which a capture scope counts once however many sends the turn makes. */
  readonly turnId?: string | undefined;
  readonly plan: WirePlan | null;
  /** {@link ShapeArgs.chatBody}; a call that is no chat turn passes `NO_CHAT_BODY`. */
  readonly chatBody: PlannedChatBody;
  /** The turn sends a beta-gated request field — the `prefix-flag` prefill stamp or a `strict: true` tool — so a
   *  row with `features.betaChatPath` builds this call against that route (see `model.ts`). */
  readonly requiresBetaRoute?: boolean;
  /** Sees each native body as it goes out (after the user's body), so a turn records what was sent. */
  readonly onNativeBody?: ((body: Readonly<Record<string, unknown>>) => void) | undefined;
  /** Fold consecutive plain same-role rows into one message of parts (`body.ts` rule 9). */
  readonly foldSameRole: boolean;
  readonly replyImages: boolean;
  readonly warnings: ResolvedWarning[];
  /** Body-level fields the SDK does not model that this call must carry (the unmodelled sampler knobs, OR routing). */
  readonly extraBody?: Readonly<Record<string, unknown>> | undefined;
  /** The openrouter chat settings the SDK models at the MODEL level (ignored on the other transport). */
  readonly openRouterChat?: { readonly strict?: boolean | undefined; readonly parallelToolCalls?: boolean | undefined } | undefined;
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
  readonly fetch: typeof fetch;
  readonly now: Clock;
  readonly normalize: NormalizeImageBytes;
  readonly log: InferenceLog;
}

/** Where one connection's words are tokenized. */
export interface TokenTarget {
  readonly baseUrl: string;
  readonly model: string;
  readonly api: TokenizeApi;
  readonly secret: string | null;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly secrets: ProviderScrubSet;
}

export interface TokenLexicon {
  /** Each word's tokens, from the cache where held; every missing word is asked once, in parallel, and cached. With
   *  `gate`, it runs before each word's request, and a reason it returns fails that word with it, undialled. */
  readonly lookup: (
    target: TokenTarget,
    words: readonly string[],
    signal: AbortSignal,
    gate?: () => Promise<string | undefined>,
  ) => Promise<readonly WordTokens[]>;
  /** Forget one server's lookups (or every server's), in memory and in the store. */
  readonly forget: (baseUrl: string | undefined) => Promise<void>;
}

export interface ProbeTarget {
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly sleepPath: DeclaredPath | undefined;
}

/** A row whose folded features name the sleep pair. */
export interface SleepTarget extends ProbeTarget {
  readonly sleepPath: DeclaredPath;
  readonly wakePath: DeclaredPath;
}
