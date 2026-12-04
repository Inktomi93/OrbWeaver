import type {
  BuddyStepRef,
  CachePolicy,
  Dialect,
  EffortLevel,
  EndpointFeatures,
  ImageDetail,
  ModelCatalogEntry,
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
import type { WitnessLog } from "./http.ts";
import type { EndpointModel, InferenceDeps, InferenceLog, MirrorFetch } from "./runtime.ts";
import type { RunSideGen } from "./side-generation.ts";
import type { WirePlan, WrapFetchArgs } from "./v4.ts";
import type { NormalizeImageBytes } from "./wire.ts";

export interface ShapeArgs {
  readonly cacheMarkers?: ReadonlyMap<number, Record<string, unknown>> | undefined;
  readonly cacheFormat?: PromptCacheFormat | undefined;
  readonly plan: WirePlan | null;
  readonly features: EndpointFeatures;
  readonly extras: Readonly<JsonObject> | null;
  readonly transport: ConnectionTransport | null;
  /** `openai-compatible` merges every non-belt, non-colliding extras key; `openrouter` takes its two. */
  readonly dialect: Dialect;
  /** The capability half of the prefill decision (`acceptsAssistantPrefill`); the array half is the plan's. */
  readonly prefillAllowed: boolean;
  /** The authored chain of thought rule 5a stamps beside the `prefix` flag on the continue row; `undefined`
   *  stamps nothing, and a stated seed on a turn that stamps no continue row drops with the drop warning. */
  readonly prefillReasoning: string | undefined;
  /** Rule 9 runs: the admitted prefix action preserves block ends at the effective merging role floor. */
  readonly foldSameRole: boolean;
  readonly replyImages: boolean;
  /** What rule 5b tells the template's thinking switch (`templateThinkingFor`); `undefined` sends nothing. */
  readonly templateThinking: boolean | undefined;
  /** Rule 5c: `false` when the turn's reasoning carry resolved off; `undefined` sends nothing. */
  readonly templatePreserveReasoning: boolean | undefined;
  /** The model's reasoning is mandatory: it is never told off, so rule 5's interlock leaves thinking alone. */
  readonly reasoningMandatory: boolean;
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
  }) => Promise<MirrorFetch<ModelCatalogEntry[]>>;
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
  readonly log: InferenceLog;
  readonly transport: TransportDeps;
}

export interface ImageEmbedDeps {
  readonly fetch: typeof fetch;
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
  readonly cacheMarkers?: ReadonlyMap<number, Record<string, unknown>> | undefined;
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
  readonly prefillAllowed: boolean;
  /** {@link ShapeArgs.prefillReasoning}: the continue-row chain of thought; `undefined` stamps nothing. */
  readonly prefillReasoning?: string | undefined;
  /** The turn sends a beta-gated request field — the `prefix-flag` prefill stamp or a `strict: true` tool — so a
   *  row with `features.betaChatPath` builds this call against that route (see `model.ts`). */
  readonly requiresBetaRoute?: boolean;
  /** What body rule 5b tells the template's thinking switch; `undefined` leaves the server's default. */
  readonly templateThinking: boolean | undefined;
  /** What body rule 5c tells the template about replaying prior thinking; `undefined` sends nothing. */
  readonly templatePreserveReasoning: boolean | undefined;
  /** The effort the funnel resolved, for a route that spells effort in its own words rather than the V4 one (Ollama's
   *  native `think`, where `max` is not the OpenAI route's `xhigh`). */
  readonly reasoningEffort?: EffortLevel | undefined;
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

/** What `think` is spelled from: the effort the turn resolved, the levels the model's descriptor names (absent ⇒
 *  unstated; empty ⇒ on or off only), and whether body rule 5b switched the template's thinking on. */
export interface NativeThink {
  readonly effort?: EffortLevel | undefined;
  readonly levels?: readonly EffortLevel[] | undefined;
  readonly on?: boolean | undefined;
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
   *  `unreachable`, nothing is dialled and each word not held fails with that reason. */
  readonly lookup: (target: TokenTarget, words: readonly string[], signal: AbortSignal, unreachable?: string) => Promise<readonly WordTokens[]>;
  /** Forget one server's lookups (or every server's), in memory and in the store. */
  readonly forget: (baseUrl: string | undefined) => Promise<void>;
}

export interface ProbeTarget {
  readonly baseUrl: string;
  readonly secret: string | null;
  readonly headers: Readonly<Record<string, string>> | undefined;
  readonly sleepPath: string | undefined;
}

/** A row whose folded features name the sleep pair. */
export interface SleepTarget extends ProbeTarget {
  readonly sleepPath: string;
  readonly wakePath: string;
}
