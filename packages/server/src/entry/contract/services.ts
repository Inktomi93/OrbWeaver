// The composition root's contract: what a root supplies to build the service graph, and what the graph hands back.

import type {
  ClaimChatOp,
  DetachRpgPointer,
  GetMembership,
  GetPendingUserText,
  PermitsRoomHost,
  ResolveCanonWindow,
  ResolveNextTurnAskOp,
  ResolveRpgCardCorpus,
  ResolveRpgParticipants,
  SetRpgPointer,
} from "@orb/contracts/chat";
import type { ExtractorVersions } from "@orb/contracts/extraction";
import type { AuthModeSource } from "@orb/contracts/identity";
import type { PortabilityRegistry } from "@orb/contracts/portability";
import type { UserIntent } from "@orb/contracts/preset";
import type { ImportWorldInfoPort } from "@orb/contracts/world-info";
import type { BuddyDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import type { ChatSendAsk, InferenceDeps, InferenceRuntime, Resolved, WireCaptureControl } from "@orb/inference";
import type { ChatId, IdSource, UserId } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, TimerScheduler } from "@orb/kit/time";
import type { packShowcaseBundle } from "@orb/showcase-plugins";
import type { AssetsService } from "#domain/assets";
import type { AutomationService } from "#domain/automation";
import type {
  BeginGenerationObservation,
  ChatRoomInputs,
  MemoryRecallRecorder,
  PostNarratorMessage,
  ResolveChatPresetParamsOp,
  SignupInviteOps,
} from "#domain/chat";
import type { DatabankIngest } from "#domain/databank";
import type { EmbeddingReindexTriggers, EmbeddingsIndexer, EmbeddingsService } from "#domain/embeddings";
import type { ExportService } from "#domain/export";
import type { ExportCurrentCard, SettleImportMemory } from "#domain/import";
import type { DistributedPluginApplier, ExamplePluginSeeder } from "#domain/plugin";
import type { RpgAssemblyContext, RpgTraceRecorder } from "#domain/rpg";
import type { SessionsContext, SessionsRolePolicy, SessionsService } from "#domain/sessions";
import type { DefaultBackgroundSeeder, SettingsAssemblyContext, UserContentSeeder } from "#domain/settings";
import type { CertificateController, RelayController, ShareFacts, ShareGraphOptions } from "#domain/share";
import type { WorkloadContributions, WorkloadProgressBus } from "#domain/workloads";
import type { Env } from "#foundation/env/record";
import type { AuditWiring, DebugRoutesOptions, Logger, ObservabilityRings } from "#foundation/observability";
import type { AuthConfig, ForwardJwtVerifier } from "#infra/auth";
import type { SecretBox } from "#infra/crypto";
import type { ScopedEgress, ScopedEgressOptions } from "#infra/network";
import type { PluginHostSeamDeps } from "#infra/plugin-host";
import type { BackgroundWork } from "#infra/tasks";
import type { ServerRestartPort } from "#src/ports/admin.needs.ts";
import type { ImportCardScripts } from "#src/ports/regex.ts";
import type { ServiceJobs } from "#transport/jobs";
import type { ContextForRequest, LiveBuses, Services, SocketRegistry } from "#transport/trpc";
import type { createMultiHumanCapability } from "../auth/index.ts";
import type { SessionsCrypto } from "./sessions-crypto.ts";

/** The runtime seams a composition root MAY override — the SDK `query` test seam, the D8 session store, a
 *  prebuilt local-light model cache and a wire-capture sink. Everything else the runtime needs is wired HERE
 *  from the domains; nothing about a provider, an engine or a posture is a boot dep any more (§4, F1/F2).
 *
 *  The provider TRANSPORT is not one of them: `InferenceDeps.sdkFetch` is always this graph's
 *  `egress.configuredEndpointFetch`, over the required `ServicesDeps.networkExecution.fetch`. `buildBackends`
 *  resolves it ONCE, synchronously, inside `createInferenceRuntime`, so a `vi.spyOn(globalThis, "fetch")`
 *  installed after `createServices` has returned can never reach it; a test root scripts that fetch instead. */
export type InferenceSeams = Partial<Pick<InferenceDeps, "agentSdk" | "localLight" | "captureWire" | "span">>;

/**
 * What boot supplies to stand up the whole service graph. The env→config→runtime facts (the private-endpoint
 * allowlist, the agent-sdk fan-out cap, the local-light cache dir) are read from the resolved effective
 * config + the `env` record inside `createServices`, never passed in one by one.
 */
export interface ServicesDeps {
  /** This root's logger (`createProcessSeams` builds it from the record's `LOG_LEVEL`; a test root builds its own).
   *  Every line this graph writes outside a request goes through it, and the settings cache rebinds its level. */
  readonly logger: Logger;
  /** This root's log and request rings (`createProcessSeams` builds them and feeds `logger` into the log ring; a test root
   *  builds its own). The bug-report read serves them. */
  readonly rings: ObservabilityRings;
  /** This root's one audit wiring (`createAuditWiring` over its db, id source and logger, built beside the boot owner
   *  so the boot sessions write through it too). Every audit writer this graph builds uses it, so its failure window
   *  counts the whole root. */
  readonly audit: AuditWiring;
  /** The parsed env record (`createProcessSeams` reads the process's; a test root parses its own). Every knob this
   *  graph reads comes from here, so a root that sets a key in its record turns the same production read. */
  readonly env: Env;
  /** The agent-sdk child-env baseline, the process environment's present variables (`createProcessSeams`). */
  readonly hostEnvAllowlist: InferenceDeps["env"]["hostEnvAllowlist"];
  /** The environment every inheriting child takes: tar, ffmpeg, git and the in-process Workers (`createProcessSeams`). */
  readonly childProcessEnv: InferenceDeps["env"]["childProcessEnv"];
  /** Where this process's `AUTH_MODE` came from (`createProcessSeams`); the share panel names it. */
  readonly authModeSource: AuthModeSource;
  /** Whether this process's environment sets `AUTH_FALLBACK=owner` beyond the launcher's fill (`createProcessSeams`); the
   *  sign-in switch refuses it. */
  readonly ownerFallbackExported: boolean;
  /** The `.env` file the owner's in-app sign-in switch rewrites (`createProcessSeams`: the one this process loaded). */
  readonly envFilePath: string;
  readonly pluginExecution?: Pick<PluginHostSeamDeps, "spawn">;
  /** Reads a shipped showcase bundle's bytes for the example-plugin seeder; absent ⇒ the `@orb/showcase-plugins` pack.
   *  A test root withholds a bundle here to reach the seeder's missing-bundle retry. */
  readonly showcaseBundles?: typeof packShowcaseBundle;
  /** Versions laid over the shipped per-format extractor versions; the one merged table is both stamped onto documents
   *  and compared by the databank banner and re-extract sweep. A test root raises one format's version here to reach
   *  a sweep over documents an older extractor of that format stamped. */
  readonly extractorVersions?: Partial<ExtractorVersions>;
  /** The fetch and resolver every egress this graph builds uses (`systemFetch` and `systemResolver` from `createProcessSeams`). */
  readonly networkExecution: Pick<ScopedEgressOptions, "fetch" | "resolver">;
  /** The physical dial every egress this graph builds uses (`systemConnector` from `createProcessSeams`). */
  readonly buildConnector: ScopedEgressOptions["buildConnector"];
  /** The plugin broker's connect-deadline clock (`performance.now` from `createProcessSeams`). */
  readonly monotonicNow: PluginHostSeamDeps["monotonicNow"];
  /** The process seams are required so a forgotten one fails to compile instead of reaching the real process;
   *  `createProcessSeams` (`entry/compose/process-seams.ts`) is their one real source. */
  readonly timers: TimerScheduler;
  readonly userRuntimeDir?: string;
  readonly authConfig?: Pick<AuthConfig, "mode">;
  readonly rolePolicy?: SessionsRolePolicy;
  readonly random: RandomSource;
  readonly randomInt: RpgAssemblyContext["randomInt"];
  readonly idSource: IdSource;
  readonly newOpaqueId: IdSource["uuid"];
  /** This root's identity, minted once from its id source; the live transport publishes it so a client sees a restart. */
  readonly serverInstanceId: string;
  readonly db: DatabaseHandle;
  /** The buddy database (D363), opened and migrated beside the main one by its physical owner. */
  readonly buddyDb: BuddyDatabaseHandle;
  readonly now: Clock;
  /** The boot-time owner id. `undefined` in OIDC mode when no owner row exists yet (the first
   *  owner-policy OIDC login will create it). When absent, role-client binding is deferred and every
   *  provider call fails closed until the owner provisions. */
  readonly ownerId: UserId | undefined;
  readonly secretBoxKey: Buffer | null;
  readonly casDir: string;
  readonly variantDir: string;
  /** The staging root the upload route stages a zip under; absent ⇒ `DEFAULT_IMPORT_STAGING_DIR`
   *  (the same default the route resolves). */
  readonly importStagingDir?: string;
  /** Where an import writes its report; absent ⇒ the env data layout's `reports` slot. A test root passes its own
   *  directory so a report never lands in the checkout. */
  readonly importReportsDir?: string;
  /** The ST profile-directory snapshot `import-st`'s `importAll` reads; absent ⇒ repo-root `.st-data`. */
  readonly stProfileDir?: string;
  readonly sessionSecret: string | null;
  /** The sessions service's hasher and id-token cipher; the same instance the root's boot-owner step received. */
  readonly sessionsCrypto: SessionsCrypto;
  readonly providerSeams?: InferenceSeams;
  /** This replica's stable lock-holder tag — must match the boot reclaim's match key. */
  readonly holder?: string;
  /** Where both wire-capture arms spill; absent ⇒ the record's data layout `wireCapture` slot. A test root passes its
   *  own directory so a capture never lands in the checkout. */
  readonly wireCaptureDir?: string;
  /** The process restart `admin.restart` drives (`entry/lifecycle.ts` builds it; a test passes an unsupervised one). */
  readonly serverRestart: ServerRestartPort;
  /** The share relay `share.*` drives (`entry/lifecycle.ts` builds it; a test passes `NO_SHARE_RELAY`). */
  readonly share: ShareComposeDeps;
}

/** The lifecycle-owned half of the share service: the one relay controller, the one IP certificate controller, this
 *  machine's setup address, and the app listener's port and reach. */
export interface ShareComposeDeps {
  readonly relay: RelayController;
  readonly certificate: CertificateController;
  readonly localSetupUrl: ShareFacts["localSetupUrl"];
  readonly appPort: ShareGraphOptions["appPort"];
  /** True when the app listener admits connections from beyond loopback (`BindPosture.publicBind`). */
  readonly publicBind: boolean;
}

/** What the composition root hands back: the transport `Services` bundle + the boot handles the lifecycle
 *  supervises/probes/wires. */
export interface ServicesResult extends AsyncDisposable {
  readonly startJobs: ServiceJobs["start"];
  readonly workloadEvents: WorkloadProgressBus;
  readonly liveBuses: LiveBuses;
  /** Hears each turn that ends in any room, completed or aborted, as the room's id and nothing else: the card-frame
   *  store drops that room's forming frames (D354). The firehose stays here; no member's content leaves it (D162). */
  readonly onChatTurnEnded: TurnEndedFeed;
  readonly egress: ScopedEgress;
  /** Absent without `FORWARD_AUTH_JWKS`: no operator keys means the signed path refuses every JWT. */
  readonly forwardJwtVerifier: ForwardJwtVerifier | undefined;
  readonly services: Services;
  /** The tRPC context over this graph's handles; the HTTP mount and any in-process caller bind their request facts to it. */
  readonly trpcContext: ContextForRequest;
  readonly multiHumanCapable: ReturnType<typeof createMultiHumanCapability>;
  readonly settleBackground: BackgroundWork["settle"];
  /** Close the graph as its async dispose does, waiting on detached work for at most `detachedWaitMs`: the process's
   *  shutdown passes its own drain budget, so a hangup's shorter drain bounds this wait too. */
  readonly closeWithin: (detachedWaitMs: number) => Promise<void>;
  readonly supervise: BackgroundWork["supervise"];
  /** The root's opaque nonce, for the supervised work the HTTP app starts on this graph. */
  readonly newOpaqueId: IdSource["uuid"];
  /** The automation service (D46) — surfaced top-level so A5's watcher/dispatch subsystem subscribes to the
   *  buses through it (`createAutomationWatcherEnv` reads this handle). Also on the transport `Services` bundle
   *  (the `automation` router — the §A8 rule/budget/fire lifecycle surface). */
  readonly automation: AutomationService;
  /** The multiplexed-socket cells (SSE-1) — one per tab; composed here so its reap clock is the injected one. */
  readonly sockets: SocketRegistry;
  readonly sessions: SessionsService;
  readonly embeddings: EmbeddingsService;
  readonly indexer: EmbeddingsIndexer;
  readonly assets: AssetsService;
  readonly exportService: ExportService;
  readonly portability: PortabilityRegistry;
  readonly settleImportMemory: SettleImportMemory;
  readonly importWorldInfo: ImportWorldInfoPort;
  /** The card regex-script lift, for the HTTP card door (the same op every other import door threads). */
  readonly importCardScripts: ImportCardScripts;
  /** The import lookup's current-card step, for the HTTP card doors (the same op every other import door threads). */
  readonly exportCurrentCard: ExportCurrentCard;
  /** The kind-keyed workload contribution registry (the retired runner-env's replacement) — the worker
   *  driver dispatches through it. */
  readonly workloadContributions: WorkloadContributions;
  /** The databank ingest subsystem — surfaced so the seed script can run ONE document's ingest inline
   *  (the same op the `databank-ingest` contribution drives off the queue). */
  readonly databankIngest: DatabankIngest;
  /** The ONE inference runtime (§3.3) — surfaced for the boot's local-light prefetch plan and the composed-real
   *  int tests; every domain reaches it through its own injected ops, never this handle. */
  readonly runtime: InferenceRuntime;
  /** The root's suppressed audit failures, for its `/api/_debug/db/stats` read. */
  readonly auditFailures: AuditWiring["failures"];
  /** The root's inheriting-child environment, for the bug report's `git` child on the HTTP edge. */
  readonly childProcessEnv: ServicesDeps["childProcessEnv"];
  readonly effectiveConfig: EffectiveConfigWiring;
  readonly secretBox: SecretBox;
  /** The user seed (D263): walks the manifest for an account and seeds what its seed ledger lacks. Drives
   *  `characterSeeder` and `personaSeeder`; the boot owner step and the first-authed-request hook share it. */
  readonly contentSeeder: UserContentSeeder;
  /** The per-user SCENE-PLATE seeder (`domain/settings`) — boot + the first-authed-request hook run it. */
  readonly backgroundSeeder: DefaultBackgroundSeeder;
  /** Mirrors `characterSeeder`, for the two SHOWCASE PLUGIN examples. Independent of the three above (it
   *  attaches to nothing), and it seeds the rows INSTALLED-BUT-UNGRANTED — the user's first act is consent. */
  readonly examplePluginSeeder: ExamplePluginSeeder;
  /** The SERVER-WIDE published plugin set applied to a user (D147 clause (d)) — the new-user half of the admin
   *  fan-out, driven by the same first-authed-request hook and latched per user. Distinct from
   *  `examplePluginSeeder`: that ships with the build, this is whatever THIS deployment's admin published. */
  readonly distributedPluginApplier: DistributedPluginApplier;
  /** The rpg flight recorder's READ half, or `undefined` when tracing is off. `lifecycle.ts` hands it
   *  to `createApp`, which registers `/api/_debug/rpg/traces` only when it is present (the route's own
   *  `rpgTrace === undefined ⇒ not registered` contract, `foundation/observability/debug/routes.ts`). */
  readonly rpgTrace: RpgTraceRecorder | undefined;
  /** Whether THIS compose actually wired the provider wire-capture request sink (`WIRE_CAPTURE` in
   *  the record). `lifecycle.ts` hands it to `createApp`, which publishes it on
   *  `/api/_debug/wire/captures` as `enabled` so a reader can tell an off recorder from a quiet one. Surfaced
   *  because the decision lives HERE, so no downstream reader re-reads the knob. */
  readonly wireCaptureOn: boolean;
  /** The scoped capture's control when `WIRE_CAPTURE=scoped`, which the `/api/_debug/wire/capture` routes arm and
   *  disarm; `undefined` for the whole-server switch and for no capture. */
  readonly wireCaptureScope: WireCaptureControl | undefined;
  /** D259 — chat's signup-invite ops, for the local signup route. */
  readonly signupInvites: SignupInviteOps;
  /** The per-user local-light seed, surfaced for the signup route (it runs after the signup commit). */
  readonly seedUserConnections: SessionsContext["seedUserConnections"];
  /** The embed-space sweep started detached (`entry/compose/search-discovery.ts`), for a boot seed that must not wait on them. */
  readonly detachEmbedReindex: EmbeddingReindexTriggers["detachEmbedReindex"];
  /** Boot's re-index of every owner whose stored generation went stale without a user action, detached. */
  readonly detachStaleSpaceReindex: () => void;
  /** The memory-recall flight recorder's READ half. Always present (the recorder is unconditional);
   *  `lifecycle.ts` hands it to `createApp`, which registers `/api/_debug/memory/recalls` over it. */
  readonly recallRecorder: MemoryRecallRecorder;
  /** The REAL chat-side rpg-facing ops (getMembership/postNarratorMessage/setRpgPointer/resolveRpgRoster) —
   *  the deps `buildRpg` closes over. Surfaced so the composed-real extraction test builds its own `buildRpg`
   *  over the SAME real chat wiring with only the executor/connection faked (never a live model). */
  readonly chatRpgOps: ChatRpgOps;
}

/** The generic chat ops domain/rpg receives by injection, built over chat's own context (chat never learns rpg). */
export interface ChatRpgOps {
  readonly beginGenerationObservation: BeginGenerationObservation;
  readonly getMembership: GetMembership;
  /** The host gate the campaign import asks before it writes a game onto a claimed room. */
  readonly permitsRoomHost: PermitsRoomHost;
  readonly postNarratorMessage: PostNarratorMessage;
  readonly getPendingUserText: GetPendingUserText;
  /** The opaque pointer write — `createGame`, the `updateConfig` engaged toggle and the game fork call it. */
  readonly setRpgPointer: SetRpgPointer;
  /** The host's heal of a pointer whose game is gone; it claims the room with the host's admission. */
  readonly detachRpgPointer: DetachRpgPointer;
  /** The husk→real transition (R0), the chat service's own instance: every rpg host write claims its room. */
  readonly claimChat: ClaimChatOp;
  /** The roster projection — the tracker view's roster ∪ sheets source. */
  readonly resolveRpgParticipants: ResolveRpgParticipants;
  /** The room's next turn's ask, by the turn's own rule: the one door a pre-turn read of that turn's route asks
   *  through. */
  readonly resolveNextTurnAsk: ResolveNextTurnAskOp<Resolved<"chat">, ChatSendAsk>;
  /** The chat's PRESENT host userId (role='host', D19) when that host consents (present and enabled) — the
   *  human whose connection a member's game read judges. Resolved by ROLE, never join order (a handoff swaps
   *  roles in place — the first-joined human is NOT the host). `null` = a hostless room or a disabled host, so a
   *  member's read never resolves a disabled account's connection. */
  readonly resolveConsentingHostUserId: RpgAssemblyContext["resolveRoomFunder"];
  /** The DEEP canon-window read (crunchy-cluster §1.3) — the `resyncFromStory` host verb's story feed, sharing
   *  the engine's transcript projection (chat owns canon reads; rpg reads no chat table). */
  readonly resolveCanonWindow: ResolveCanonWindow;
  /** The BORN-STATE corpus read (the host `populateFromCharacter` round): one roster character's card prose
   *  + the room's opening line (chat owns the card + canon reads; rpg reads no table). */
  readonly resolveCardCorpus: ResolveRpgCardCorpus;
  /** The chat's ACTIVE-preset user macros (WAVE MU) — the same resolution the picks pane reads, so the GM
   *  console's shadow gloss names the exact defs a game macro would shadow (chat owns preset resolution for
   *  a chat; rpg re-deriving it would be a second home for the rule). */
  readonly resolvePromptUserMacros: RpgAssemblyContext["resolvePresetUserMacros"];
  /** The id of the preset `resolvePromptUserMacros` read, for imagery's macro source attribution. */
  readonly resolvePromptPresetId: ChatRoomInputs["resolvePromptPresetId"];
  /** The chat's GM-PRESET prose overrides (PROSE-1 S4) — what the two rpg HOST DOORS (`resyncFromStory`,
   *  `populateFromCharacter`) resolve their extraction prose through. Chat owns preset resolution AND the
   *  GM-voice redirect; rpg reads no preset table, and re-deriving either here would be a second home for
   *  both rules.
   *
   *  TWO ARMS, TWO INVOCATION CLASSES — that difference is why this is not a duplicate of the turn path and
   *  must not be "unified" with it. A post-commit state ROUND rides the CAPTURED view its own turn already
   *  resolved (`RpgTurnContext.prose`): it runs AFTER that turn's prompt was assembled, so a second
   *  resolution moment there could disagree with the very prompt it is extracting from — a divergence by
   *  construction, ruled out. A VERB DOOR has no first resolution to diverge from; the consenting human
   *  clicked a button and this IS the moment, exactly as `resolvePromptUserMacros` is for the picks pane. */
  readonly resolveChatPresetProse: ChatRoomInputs["resolveChatPresetProse"];
  /** The same ladder's generation params, the one home of the room's Max context: a send on the room's chat
   *  connection outside the turn applies it with `withPresetWindow`, so it runs the window the turn sends. */
  readonly resolveChatPresetParams: (...args: Parameters<ResolveChatPresetParamsOp>) => Promise<UserIntent>;
}

/** The boot surface: the SYNC getter hot paths inject + the boot reload that warms the cache. */
export interface EffectiveConfigWiring {
  readonly getEffectiveConfig: NonNullable<DebugRoutesOptions["effectiveConfig"]>;
  readonly reload: SettingsAssemblyContext["reloadEffectiveConfig"];
}

/** Hears each turn that ends in any room, as the room's id: the card-frame store drops that room's forming frames. */
export type TurnEndedFeed = (listener: (chatId: ChatId) => void) => () => void;
