import type { Principal } from "@orb/contracts/identity";
import type {
  BehavedAs,
  CachePolicyContext,
  Capability,
  CapabilityExplanation,
  CapabilityFacts,
  CatalogRefreshOutcome,
  EmbeddingCapability,
  EmbedInputType,
  FactsReach,
  ModelCatalogEntry,
  ModelKind,
  ModelRetirement,
  OwnServerFeature,
  PassageCounter,
  ProviderAvailability,
  ProviderId,
  RouteKey,
  SendAvailability,
  Task,
  TokenizeResult,
  UserConnection,
} from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import type { WordEntry, WordStatus } from "@orb/contracts/word-lists";
import type { UserCredentialId, UserId } from "@orb/kit/ids";
import type { ProviderExecutor, WireCaptureControl } from "./backend.ts";
import type { AgentSdkLifetime, LocalLightLifetime } from "./backend-lifetimes.ts";
import type { SynthesizedCapability } from "./capability.ts";
import type { ProviderDiagnostics } from "./diagnostics.ts";
import type { ProviderRegistry } from "./registry.ts";
import type { ResolvedEmbedKnobs } from "./resolve.ts";
import type { EmbeddingExecution } from "./roles.ts";
import type { BindRoleClients, CatalogDraft, WordedIntentOp } from "./runtime.ts";
import type { ScrubbedListing } from "./scrubbed.ts";
import type { ResolveArgs, ResolveOutcome } from "./task-resolution.ts";

/** What an embed request asks beside its input, which the embed knobs resolve against the encoder's capability. */
export interface EmbedOptions {
  readonly inputType?: EmbedInputType | undefined;
  readonly instruction?: string | undefined;
}

/** A row's capability answer: its read, or the state of a row whose HTTP route names no server URL, which has no
 *  capability to read until its provider row names one. */
export type CapabilityAnswer = ({ readonly state: "read" } & CapabilityRead) | { readonly state: "no-server-url" };

interface CapabilityRead extends SynthesizedCapability {
  /** Every leaf of `capability` with the attempts that decided it. */
  readonly facts: CapabilityFacts;
  readonly cacheContext: CachePolicyContext;
  /** The route the read resolved on: where the editor reads and writes the connection's route-scoped statements. */
  readonly route: RouteKey;
  /** The same evidence fold with this row's declaration omitted. */
  readonly baseline: Capability;
  /** The tasks this row may serve (`connectionTasks`), so the pane's requirement badges and the Model-roles
   *  slots read one object. */
  readonly tasks: readonly Task[];
  /** The built-in row the connection reads its server facts from, and whether the user picked it or detection named it;
   *  absent when the row reads as itself. The editor names it and lists that row's quirks. */
  readonly behavedAs?: BehavedAs | undefined;
  /** The own-server features the connection can use (`ownServerFeaturesOffered`), so the editor offers exactly those. */
  readonly ownServerFeatures: readonly OwnServerFeature[];
}

/** How far a model-tasks read reaches. Only a `held` read takes the cold-read policy, because a list or full read warms
 *  the facts that would otherwise stand in for it: `coldAs` is the kind it answers while a warm could still change it,
 *  and `listWhenCold` fetches the server's model list when nothing held or declared says what the model is. */
export type ModelTasksRead =
  | { readonly reach: "held"; readonly coldAs?: ModelKind | undefined; readonly listWhenCold?: boolean | undefined }
  | { readonly reach: Exclude<FactsReach, "held">; readonly coldAs?: never; readonly listWhenCold?: never };

export interface InferenceRuntime {
  readonly resolve: <T extends Task>(args: ResolveArgs<T>) => Promise<ResolveOutcome<T>>;
  readonly availability: (args: ResolveArgs) => Promise<SendAvailability>;
  /** The availability verdict's no-I/O half for a row that already resolved: a local-light model whose latest
   *  load failed reads `model-load-failed`. The Connections readout asks it without probing endpoints. */
  readonly loadVerdict: (resolved: ResolveOutcome["resolved"]) => SendAvailability;
  /** The kind a saved row's model is, as the resolver reads it: the row's declaration, its server's or catalog's
   *  stated kind (warmed first), the curated rows, else `generation`. An abort ends this caller's wait on the warm as a
   *  cancelled resolution. */
  readonly modelKind: (connection: UserConnection, signal: AbortSignal) => Promise<ModelKind>;
  /** Tasks whose actual capability requirements this model meets, read as far as {@link ModelTasksRead} reaches. A `held`
   *  read never opens credentials, for a read that lists rows or previews a change. */
  readonly modelTasks: (connection: UserConnection, read: ModelTasksRead) => Promise<readonly Task[]>;
  /** The shutdown the held model list announces for a saved row's model, `undefined` when none is announced or no list is
   *  held. Reads the mirrors a `held` {@link modelTasks} read reads: nothing is dialed. */
  readonly modelRetirement: (connection: UserConnection) => Promise<ModelRetirement | undefined>;
  readonly executor: ProviderExecutor;
  /** A chat turn's word lists expanded once, for its turn-route door and its send ({@link WordedIntentOp}). */
  readonly wordedIntent: WordedIntentOp;
  /** Which turns the wire-capture sink sees, armed per connection or route. Present only on a runtime built with
   *  `captureWireScoped`; the server-wide switch has no control because it captures everything. */
  readonly wireCapture: WireCaptureControl | undefined;
  readonly embeddingExecution: (connection: Pick<ResolveOutcome["resolved"], "wire" | "features">) => EmbeddingExecution;
  readonly capabilities: {
    /** provider row + declared overrides + catalog row → one descriptor, for a connection the principal owns
     *  (the credential is resolved so an endpoint's own `/v1/models` window can be read), read as far as `reach`
     *  goes: the add flow's read right after a save is a `list` read, so nothing loads or wakes a local model. */
    readonly for: (args: {
      readonly connectionId: UserConnection["id"];
      readonly principal: Principal;
      readonly signal: AbortSignal;
      readonly reach: FactsReach;
    }) => Promise<CapabilityAnswer>;
    /** The resolver's own record for one task: the final capability plus, per fact, every source it tried in
     *  order with the value that source left and which one won. The SAME resolve a turn takes, not a second
     *  derivation — the fold and its post-synthesis floors feed the record as they run. */
    readonly explain: (args: {
      readonly connectionId: UserConnection["id"];
      readonly task: Task;
      readonly principal: Principal;
      readonly signal: AbortSignal;
    }) => Promise<CapabilityExplanation>;
  };
  readonly funnel: {
    readonly embed: (opts: EmbedOptions, capability: EmbeddingCapability) => ResolvedEmbedKnobs;
  };
  readonly roleClientsFor: BindRoleClients;
  readonly catalogs: {
    /** What a provider can list, for a connection being authored or a saved row read through the same draft
     *  (`packages/inference/src/catalog/listing.ts` owns the strategy arms). A failed or empty list is `listed: false`
     *  with its reason — the pane's typed-id fallback; a credential the caller does not hold is a thrown refusal. */
    readonly models: (draft: CatalogDraft) => Promise<ScrubbedListing>;
    /** A `builtin` provider's closed model set (the curated rows), or `null` for a `url` provider, whose list
     *  can lag the provider and so admits a typed id. The write seam refuses an id outside a closed set. */
    readonly builtin: (providerId: ProviderId, viewer: UserId) => readonly ModelCatalogEntry[] | null;
    /** Force a live re-fetch of a provider's mirror (the OpenRouter enrichment; every owner's daemon catalog needs
     *  that owner's key and refreshes on its next `models` read). Says whether the fetch answered whole, in part or
     *  not at all, or that the strategy has no process-wide mirror and only dropped what it held. An operator path
     *  with no principal, so it reaches deployment-wide rows only — never a plugin row. */
    readonly refresh: (providerId: ProviderId) => Promise<CatalogRefreshOutcome>;
    /** Forget the daemon catalog one owner's key listed, in memory and in the persisted snapshot (D372). The credentials
     *  domain's runtime-scope release calls it on every replace or remove of an agent-sdk key, whether or not the key's
     *  runtime directory is shared, so the key's next read asks its new secret. */
    readonly releaseAgentSdkCatalog: (ownerId: UserId, credentialId: UserCredentialId) => Promise<void>;
    /** Forget what one connection's server last advertised, in memory and in the persisted snapshot, so its
     *  next resolve dials the server again — the hook a save or an endpoint inspection runs, because a server
     *  restarted without its projector or `--jinja` keeps its earlier facts until something asks again. */
    readonly invalidateEndpoint: (connection: UserConnection) => Promise<void>;
    /** What each word tokenizes to on a resolved connection's server, through the same cache a turn reads (the
     *  logit-bias editor's live display). A row with no tokenize endpoint answers `available: false`, no words. */
    readonly tokenize: (resolved: ResolveOutcome["resolved"], words: readonly string[], signal: AbortSignal) => Promise<TokenizeResult>;
    /** What a turn on a resolved chat connection does with each word-list entry (D358), the turn's own rules read ahead
     *  on the route a turn sending `intent` with those entries beside its own words is sent on, and whether the row's
     *  antislop proxy takes the slop list. Like {@link InferenceRuntime.catalogs.tokenize} it never starts a stopped model
     *  behind a proxy: a word it cannot tokenize for that reason reads as not tokenized. */
    readonly wordStatus: (
      resolved: ResolveOutcome<"chat">["resolved"],
      /** The Chat-role preset's params, and the owner's own stop strings, which every turn they host joins onto them. */
      turn: { readonly intent: UserIntent; readonly stops: readonly string[] },
      entries: readonly WordEntry[],
      signal: AbortSignal,
    ) => Promise<{ readonly antislop: boolean; readonly entries: readonly WordStatus[] }>;
    /** An uncached passage counter for the resolved model under its count plan: the route's tokenize endpoint, or the
     *  labelled estimate with each cause the route cannot measure. Every count names its mechanism.
     *  @param use - `turn` only for a call that is itself about to send this model a generation request: it counts at
     *  the model's server even when a proxy has stopped it, since the turn starts it anyway. `preview` (a read with no
     *  turn behind it) counts only while the proxy says the model is loaded, so a stopped one fails the count. */
    readonly passageCounter: (resolved: ResolveOutcome["resolved"], use: "turn" | "preview") => PassageCounter<AbortSignal>;
  };
  readonly diagnostics: ProviderDiagnostics;
  readonly providers: {
    readonly registry: ProviderRegistry;
    /** What the picker may offer `principal` — every row it may use with its wire's build state (an agent-sdk row
     *  renders disabled with `runtime-missing`). A row on an unbuilt wire is LISTED, never hidden;
     *  a plugin row none of the principal's enabled installs contributes is absent (D147). */
    readonly available: (principal: Principal) => readonly ProviderAvailability[];
    readonly createAdmin: ProviderRegistry["createAdmin"];
    readonly updateAdmin: ProviderRegistry["updateAdmin"];
    readonly drop: ProviderRegistry["drop"];
    readonly registerPlugin: ProviderRegistry["registerPlugin"];
    readonly dropPlugin: ProviderRegistry["dropPlugin"];
  };
  /** The in-process tier's handles for the composition root: the boot prefetch (`start` with the slots that
   *  actually resolved), the readiness a search asks before it embeds, the active embed-space tag, and the
   *  bounded close of its inference worker that shutdown runs. */
  readonly localLight: LocalLightLifetime;
  readonly agentSdk: AgentSdkLifetime;
}
