// The composition root's KEYSTONE. `createServices` builds the infra handles (SecretBox/CAS/variant cache/image
// adapter), the in-process event bus, and the ONE `@orb/inference` runtime (`createInferenceRuntime` over the
// server-wired ports — inference program §11), then delegates each domain cluster to its sibling
// `entry/compose/*` seam builder (each takes an explicit deps object — the buildChatService precedent). Returns
// the `Services` bundle transport reads + the boot handles the lifecycle supervises/probes/wires.
//
// THERE IS NO BOOT-GLOBAL ROLE-CLIENTS BUNDLE (§8.5b, verify9 H3): every side call resolves through
// `roleClientsFor(funderUserId)` — the runtime's per-funder fold over `connection_bindings`. Room turns and
// their side calls pass the frozen host funder (D19); non-room background work passes its explicit owner.
// Neither path falls back to the box owner. `roleClientsFor` is the one
// binder every seam receives; it reads the funder's real `Principal` off `users.role` (D135 clause G).
//
// Determinism: `now` and the process seams (timers, PRNGs, id source, nonce) are required deps; compose never
// reads the ambient process, and every id minter binds `deps.idSource`. Compose order: guards → sessions →
// settings → runtime → credentials → connection → assets-character → search-discovery → admin → imagery → databank → chat → world-info → automation/plugin →
// portability/runner. settings' effective-config cache is warmed before the runtime (it publishes the F12
// private-endpoint allowlist and sources the agent-sdk fan-out cap).
//
// LANDING A NEW DOMAIN IS ONE CHANGE ACROSS SIX SITES — the first two are the only ones `tsc` forces:
// the `Services` type + its build here, the domain's own `entry/compose/<name>.ts` seam, the tRPC router
// registration, the domain's `DOMAIN_SPECIFIC_ALLOWED_ROOT_FILES` row if it carries a non-template root file
// (`tests/server/layout.suite.test.ts`), its schema module named for it
// (`tests/db/schema/module-structure.suite.test.ts`), and a cross-tenant
// probe for every new procedure.
//
// TWO STANDING HAZARDS AT THIS SEAM, both silent:
//   • A STUBBED op rots. A predicate wired here as `() => Promise.resolve(false)` "until domain X exists"
//     stays false after X lands — every verb-level test still passes (they inject their own fake), and only
//     a composed-real integration test through `createServices` proves the seam. Wiring a new domain
//     therefore SWEEPS this file for stub ops naming it. The same shape one level down: an injected-op
//     mapping that copies request fields one-by-one silently DROPS a field the op's request type gained,
//     and an optional field cannot red an explicit copy — widen the mapping in the same change.
//   • An injected op that reads TENANT-SCOPED data must either take the caller and gate inside, or be
//     WRAPPED here with the gate before any read (the `extractQuiet` precedent — a leak-free
//     `DomainNotFoundError` first). An op whose params cannot carry a caller can never check membership,
//     so every future caller silently inherits an unfenced read.
//
// THREE late-bind / forward-ref threads this keystone owns (each breaks a genuine construction cycle; the
// pattern is documented at each holder below): `materializeBackgroundOp` (rebound once assets is live),
// `embedReindex` (bound once workloads exists), `resolveViewerVisibility` (getter threaded into imagery
// before chat composes; the real const into automation after).

import { resolve } from "node:path";
import type { ServerRestartPort } from "@orb/contracts/admin";
import type { IsMemoryEnabledOp } from "@orb/contracts/chat";
import type { ExtractorVersions } from "@orb/contracts/extraction";
import type { AuthModeSource, GlobalAction, Principal } from "@orb/contracts/identity";
import { AUTH_MODE_KEY } from "@orb/contracts/identity";
import type { BindingActor } from "@orb/contracts/inference";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { PortabilityRegistry } from "@orb/contracts/portability";
import type { ImportCardScripts } from "@orb/contracts/regex";
import { CATALOG_SETTINGS_PREFIX, mintBackgroundEntryId } from "@orb/contracts/settings";
import type { MaterializeBackgroundOp } from "@orb/contracts/theme";
import { resolveUploadCaps } from "@orb/contracts/uploads";
import type { ImportWorldInfoPort } from "@orb/contracts/world-info";
import type { BuddyDatabaseHandle, DatabaseHandle } from "@orb/db/wiring";
import { readSeedWordList, SEED_MANIFEST } from "@orb/default-content";
import type { InferenceDeps, InferenceRuntime, OwnSpanAttrs, RoleClientsWithSignal, WireCaptureControl } from "@orb/inference";
import { claudeRuntimeScopeOf, createInferenceRuntime, toChatRequest } from "@orb/inference";
import { createBinding } from "@orb/kit/binding";
import type { AdmittedFunder, AssetId, IdSource, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import type { RandomSource } from "@orb/kit/macro";
import type { Clock, TimerScheduler } from "@orb/kit/time";
import { packShowcaseBundle, readShowcaseManifest, readShowcaseSource, SHOWCASE_PLUGIN_SLUGS } from "@orb/showcase-plugins";
import type { WorkbenchMounts } from "@orb/workbench";
import { createEnabledUserIds } from "#domain/admin";
import type { AssetsService } from "#domain/assets";
import {
  createAssetEmbeddingReads,
  createImportAvatarStore,
  createImportOwnedAsset,
  createStoreGeneratedImage,
  createStoreInlineReplyImage,
} from "#domain/assets";
import type { AutomationOps, AutomationService } from "#domain/automation";
import { createAutomationTeachingContributions, createRuleOwnedBy, startAutomationWatcher } from "#domain/automation";
import {
  createBuddyBackup,
  createBuddyRoleStanding,
  createBuddyService,
  createRecordHatchFire,
  readBuddyTrace,
  readHatchTrace,
  recordBuddyTrace,
} from "#domain/buddy";
import { createCharacterImportOps, createFindSeedCharacter } from "#domain/character";
import type { ChatAssemblyContext, MemoryRecallRecorder, SignupInviteOps } from "#domain/chat";
import {
  createChatBus,
  createChatPublication,
  createLoadConsentingHostUserId,
  createMemoryRecallRecorder,
  createResolveChatUserMacroDefs,
  createResolveViewerVisibility,
  createWiredChatGuards,
  isCharacterSeated,
  loadMembersPictureCharacters,
  loadPresentJoinedAt,
} from "#domain/chat";
import type { ConnectionAssemblyContext } from "#domain/connection";
import { createConnectionPorts, createConnectionService, createSessionEntryWriter } from "#domain/connection";
import {
  createCredentialHealthThrottle,
  createCredentialsService,
  createDocumentUploadStore,
  createOwnedCredentialProvider,
  createProviderKeysHeld,
} from "#domain/credentials";
import type { DatabankIngest } from "#domain/databank";
import { createGatherDatabankForTurn } from "#domain/databank";
import type { EmbeddingReindexTriggers, EmbeddingsIndexer, EmbeddingsService } from "#domain/embeddings";
import { createRecordUsage, createResolveEmbeddingConnection, createVectorSweepOps } from "#domain/embeddings";
import type { ExportService } from "#domain/export";
import { createExportService } from "#domain/export";
import { can, canAgent, createGuardsService, isAdmin, isOwner, requireAdmin, requireOwner } from "#domain/guards";
import { createImageryPortability, createImageryTeachingContributions } from "#domain/imagery";
import type { ExportCurrentCard } from "#domain/import";
import { buildImportContext, cardPngIdentity, createInstallerCharacterImport, serializeImportCard } from "#domain/import";
import { createRecordAndPublishNotification } from "#domain/notifications";
import { createSeedPersonaWithCompletion } from "#domain/persona";
import type { DistributedPluginApplier, ExamplePluginSeeder } from "#domain/plugin";
import {
  createDistributedPluginApplier,
  createPluginGrantTasksOf,
  createPluginMacroRegistry,
  createPluginSeedOps,
  createShowcaseVersionReader,
} from "#domain/plugin";
import {
  buildRolePresetParams,
  createCopyPresetToUser,
  createLoadOptionalPreset,
  createPresetReadable,
  createPresetsNamingWordList,
  createRenameWordListInPresets,
} from "#domain/preset";
import { createResolveStructuredBinding } from "#domain/refinery";
import { createSeedRosterPreset } from "#domain/roster-preset";
import type { RpgAssemblyContext, RpgTraceRecorder } from "#domain/rpg";
import { createExportRpgGame, createRpgEventBus, createRpgTraceRecorder } from "#domain/rpg";
import { createFieldIndexCache, withRetrievalDegrade } from "#domain/search";
import type { SessionsContext, SessionsRolePolicy, SessionsService } from "#domain/sessions";
import { createResolveUserEnabled, createSessionsRolePolicy, createSessionsService } from "#domain/sessions";
import type { DefaultBackgroundSeeder, SettingsAssemblyContext, SettingsServiceDeps, UserContentSeeder } from "#domain/settings";
import {
  createEffectiveConfigCache,
  createJoinerSettingsStatement,
  createReadSeededKeys,
  createSettingsAssemblyContext,
  createSettingsComposedOps,
  createSettingsKvPort,
  createSettingsService,
  recordSeededItemKeys,
} from "#domain/settings";
import type { CertificateController, RelayController, ShareFacts, ShareGraphOptions } from "#domain/share";
import { createEnableShareSeating, createShareService } from "#domain/share";
import { createSpendLedgerBackup, createStatsBatchWiring } from "#domain/stats";
import type { TagAssemblyContext } from "#domain/tag";
import { createImportedCardTag, createReadAttachedEntity, createTagService } from "#domain/tag";
import { createToolUseService, createToolUseTeachingContributions } from "#domain/tool-use";
import type { WordListsAssemblyContext } from "#domain/word-lists";
import { createWordListsService } from "#domain/word-lists";
import type { WorkloadContributions, WorkloadProgressBus } from "#domain/workloads";
import { createWorkloadProgressBus } from "#domain/workloads";
import { createAttachOwnedBooksByName, createImportStandaloneLorebooks } from "#domain/world-info";
import { APP_NAME, APP_URL } from "#foundation/config";
import type { Env } from "#foundation/env/record";
import { allowedHostsInput, installKind, publicAddresses } from "#foundation/env/record";
import type { AuditWiring, Logger, ObservabilityRings, SpanAttrs, WireCaptureSpill } from "#foundation/observability";
import {
  addSpanEvent,
  buddyTurnOutcome,
  createBugReportDiagnosticsRead,
  createWireCaptureSpill,
  isWireCaptureEnabled,
  isWireCaptureScoped,
  isWireReplyCaptureEnabled,
  recordTurnOutcome,
  recordWireCapture,
  securityEvent,
  span,
} from "#foundation/observability";
import { versionIdentity } from "#foundation/version";
import type { AuthConfig, ForwardJwtVerifier } from "#infra/auth";
import { createForwardJwtVerifier, createOperatorKeys, createPasswordHasher, subjectIssuerOf } from "#infra/auth";
import type { SecretBox } from "#infra/crypto";
import { createSecretBox } from "#infra/crypto";
import { createExtractText, EXTRACTOR_VERSIONS } from "#infra/extraction";
import { createImageAdapter } from "#infra/image";
import { createVideoPreparer } from "#infra/media";
import type { ScopedEgress, ScopedEgressOptions } from "#infra/network";
import { createScopedEgress } from "#infra/network";
import { createCas, createEnvFileEditor, createUserRuntimeDirs, createVariantCache } from "#infra/storage";
import type { BackgroundWork } from "#infra/tasks";
import { createBackgroundWork } from "#infra/tasks";
import { createScopedTimers } from "#infra/timers";
import type { ServiceJobs } from "#transport/jobs";
import type { ContextForRequest, LiveBuses, Services, SocketRegistry } from "#transport/trpc";
import { createContext, createLiveBuses, createPresenceRegistry, createSocketRegistry } from "#transport/trpc";
import { createBoxOwnerRead, createHostPrincipalResolver, createMultiHumanCapability } from "../auth/index.ts";
import { createMemoryModelWarmup, createSearchModelReadiness, createSearchModelWarmup } from "../boot/local-light-prefetch.ts";
import { createExamplePluginSeeder } from "../boot/seed-example-plugins.ts";
import { createLocalLightUserSeed } from "../boot/seed-local-light.ts";
import { createUserContentSeeder } from "../boot/seed-user-content.ts";
import type { CardFrameDeps } from "../http/index.ts";
import { createRateLimitGate } from "../rate-limit-gate.ts";
import { buildAdmin } from "./admin.ts";
import { buildAssetsCharacter } from "./assets-character.ts";
import type { AutomationPluginComposeDeps, AutomationPluginComposeResult } from "./automation-plugin.ts";
import { buildAutomationPlugin } from "./automation-plugin.ts";
import { createAutomationWatcherEnv } from "./automation-watcher.ts";
import { readAuthorMounts } from "./buddy-mounts.ts";
import { createBuddyExpertOps, createBuddyProposalOps } from "./buddy-proposal-ops.ts";
import type { ChatComposeResult } from "./chat.ts";
import { buildChatService, createSignupMinterCheck } from "./chat.ts";
import { createExportCurrentCard, createExportCurrentChats, createOwnedChatTitle } from "./current-export.ts";
import { buildDatabank } from "./databank.ts";
import type { EffectiveConfigWiring } from "./effective-config.ts";
import { createEffectiveConfigWiring } from "./effective-config.ts";
import { createDomainEventBus } from "./event-bus.ts";
import { buildImagery } from "./imagery.ts";
import { minter } from "./minter.ts";
import type { PortabilityRunnerComposeResult } from "./portability-runner.ts";
import { buildPortabilityRunner } from "./portability-runner.ts";
import { buildRefinery } from "./refinery.ts";
import { buildRegex } from "./regex.ts";
import { buildRosterPreset } from "./roster-preset.ts";
import type { RpgComposeResult } from "./rpg.ts";
import { buildRpg } from "./rpg.ts";
import type { SearchDiscoveryComposeResult } from "./search-discovery.ts";
import { buildSearchDiscovery } from "./search-discovery.ts";
import { buildServiceJobs } from "./service-jobs.ts";
import type { SessionsCrypto } from "./sessions-crypto.ts";
import { chatTurnEnds } from "./turn-ends.ts";
import { createUpstreamProbes } from "./update-check.ts";
import { buildWorkloadContributions } from "./workload-contributions.ts";
import { buildWorldInfo } from "./world-info.ts";

/** The runtime seams a composition root MAY override — the SDK `query` test seam, the D8 session store, a
 *  prebuilt local-light model cache and a wire-capture sink. Everything else the runtime needs is wired HERE
 *  from the domains; nothing about a provider, an engine or a posture is a boot dep any more (§4, F1/F2).
 *
 *  The provider TRANSPORT is not one of them: `InferenceDeps.sdkFetch` is always this graph's
 *  `egress.configuredEndpointFetch`, over the required `ServicesDeps.networkExecution.fetch`. `buildBackends`
 *  resolves it ONCE, synchronously, inside `createInferenceRuntime`, so a `vi.spyOn(globalThis, "fetch")`
 *  installed after `createServices` has returned can never reach it; a test root scripts that fetch instead. */
type InferenceSeams = Partial<Pick<InferenceDeps, "agentSdk" | "localLight" | "captureWire" | "span">>;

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
  readonly pluginExecution?: AutomationPluginComposeDeps["pluginExecution"];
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
  readonly monotonicNow: AutomationPluginComposeDeps["monotonicNow"];
  /** The process seams are required so a forgotten one fails to compile instead of reaching the real process;
   *  `createProcessSeams` (`./process-seams.ts`) is their one real source. */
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
  /** The share relay `share.*` drives (`entry/lifecycle.ts` builds it; a test passes {@link NO_SHARE_RELAY}). */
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

/** The share deps for a composition that runs no relay and no https listener (a seed script, a test graph): both read
 *  `off`, a stop has nothing to end, and a start that passes the preconditions throws rather than pretend one started. */
export const NO_SHARE_RELAY: ShareComposeDeps = {
  relay: {
    start: () => Promise.reject(new Error("compose: this composition runs no relay")),
    stop: (): void => undefined,
    status: () => ({ state: "off" }),
  },
  certificate: {
    enable: () => Promise.reject(new Error("compose: this composition serves no https listener")),
    disable: () => Promise.resolve(),
    status: () => ({ state: "off" }),
  },
  localSetupUrl: (): string => {
    throw new Error("compose: this composition serves no local origin");
  },
  appPort: (): number => {
    throw new Error("compose: this composition serves no local origin");
  },
  publicBind: false,
};

/** The restart port for a composition no supervisor started (a seed script, a test graph). `admin.restart` refuses as
 *  unsupervised before it reaches `restart`, which throws if anything ever does. */
export const UNSUPERVISED_RESTART: ServerRestartPort = {
  supervised: false,
  restart: (): void => {
    throw new Error("compose: nothing supervises this process, so nothing may restart it");
  },
};

/** What the composition root hands back: the transport `Services` bundle + the boot handles the lifecycle
 *  supervises/probes/wires. */
export interface ServicesResult extends AsyncDisposable {
  readonly startJobs: ServiceJobs["start"];
  readonly workloadEvents: WorkloadProgressBus;
  readonly liveBuses: LiveBuses;
  /** Hears each turn that ends in any room, completed or aborted, as the room's id and nothing else: the card-frame
   *  store drops that room's forming frames (D354). The firehose stays here; no member's content leaves it (D162). */
  readonly onChatTurnEnded: CardFrameDeps["onTurnEnded"];
  readonly egress: ScopedEgress;
  /** Absent without `FORWARD_AUTH_JWKS`: no operator keys means the signed path refuses every JWT. */
  readonly forwardJwtVerifier: ForwardJwtVerifier | undefined;
  readonly services: Services;
  /** The tRPC context over this graph's handles; the HTTP mount and any in-process caller bind their request facts to it. */
  readonly trpcContext: ContextForRequest;
  readonly multiHumanCapable: ReturnType<typeof createMultiHumanCapability>;
  readonly settleBackground: BackgroundWork["settle"];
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
  readonly settleImportMemory: PortabilityRunnerComposeResult["settleImportMemory"];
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
  /** The embed-space sweep started detached (`search-discovery.ts`), for a boot seed that must not wait on them. */
  readonly detachEmbedReindex: EmbeddingReindexTriggers["detachEmbedReindex"];
  /** Boot's re-index of every owner whose stored generation went stale without a user action, detached. */
  readonly detachStaleSpaceReindex: () => void;
  /** The memory-recall flight recorder's READ half. Always present (the recorder is unconditional);
   *  `lifecycle.ts` hands it to `createApp`, which registers `/api/_debug/memory/recalls` over it. */
  readonly recallRecorder: MemoryRecallRecorder;
  /** The REAL chat-side rpg-facing ops (getMembership/postNarratorMessage/setRpgPointer/resolveRpgRoster) —
   *  the deps `buildRpg` closes over. Surfaced so the composed-real extraction test builds its own `buildRpg`
   *  over the SAME real chat wiring with only the executor/connection faked (never a live model). */
  readonly chatRpgOps: ChatComposeResult["rpgChatOps"];
}

function pluginExecutionInputs(deps: ServicesDeps): Pick<AutomationPluginComposeDeps, "pluginExecution"> {
  return deps.pluginExecution === undefined ? {} : { pluginExecution: deps.pluginExecution };
}

// The outcome arm rides the request sink's gate, so the two wire-capture reads can never disagree.
function turnOutcomeRecorderOf(
  wireCaptureOn: boolean,
  rings: ServicesDeps["rings"],
  spill: WireCaptureSpill,
): Pick<Parameters<typeof buildChatService>[0], "recordTurnOutcome"> {
  return wireCaptureOn ? { recordTurnOutcome: (outcome): void => recordTurnOutcome(rings.turnOutcomes, outcome, spill) } : {};
}

function inferenceSpanOf(deps: ServicesDeps): InferenceDeps["span"] {
  return (
    deps.providerSeams?.span ??
    (<T, const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs> = Record<never, never>>(name: string, fn: () => Promise<T> | T, attrs?: Attrs): Promise<T> =>
      span<T, Attrs>(name, () => fn(), attrs))
  );
}

// The kernel's verdict for each global action, so a role-gated catalog row asks exactly what that action's doors ask.
const GLOBAL_ACTION_VERDICTS = { admin: isAdmin, owner: isOwner } as const satisfies Record<GlobalAction, typeof isAdmin>;

/** The host the local-light thread budget reads, only when the record names one; unset, the worker reads its own host. */
function localLightCpuHostOf(env: ServicesDeps["env"]): { readonly cpuHost?: { readonly affinity: number | undefined; readonly fsRoot: string | undefined } } {
  return env.LOCAL_LIGHT_CPU_COUNT === undefined && env.LOCAL_LIGHT_CGROUP_ROOT === undefined
    ? {}
    : { cpuHost: { affinity: env.LOCAL_LIGHT_CPU_COUNT, fsRoot: env.LOCAL_LIGHT_CGROUP_ROOT } };
}

/** Construct the full service graph + the boot handles. Async: the runtime loads the provider registry's
 *  runtime rows (`provider_rows`) before any consumer that resolves against it is built. */
export async function createServices(deps: ServicesDeps): Promise<ServicesResult> {
  await using construction = new AsyncDisposableStack();
  const resources = new AsyncDisposableStack();
  construction.defer(() => resources.disposeAsync());
  const wireSpill = createWireCaptureSpill(deps.wireCaptureDir ?? deps.env.DATA_LAYOUT.wireCapture, deps.logger);
  // Deferred first so it runs last: every turn has settled, so no wire-capture append outlives the graph.
  resources.defer(wireSpill.settle);
  const backgroundResources = new AsyncDisposableStack();
  construction.defer(() => backgroundResources.disposeAsync());
  // biome-ignore lint/nursery/useDisposables: resources adopts this owner through the moved graph stack; local using would close it before the graph starts.
  const timers: TimerScheduler = resources.use(createScopedTimers(deps.timers));
  // biome-ignore lint/nursery/useDisposables: resources adopts this owner through the moved graph stack; local using would close it before the graph starts.
  const rpgEvents = resources.use(createRpgEventBus());
  const workloadEvents = resources.use(createWorkloadProgressBus());
  const liveBuses = resources.use(createLiveBuses({ rpg: rpgEvents, workloads: workloadEvents }, deps.logger));
  // biome-ignore lint/nursery/useDisposables: resources adopts the cache through the moved graph stack; local using would close it before graph use.
  const fieldIndex = resources.use(createFieldIndexCache());
  // biome-ignore lint/nursery/useDisposables: resources adopts the throttle through the moved graph stack; local using would close it before graph use.
  const healthThrottle = resources.use(createCredentialHealthThrottle());
  const publishUserEvent = liveBuses.user.publishUserEvent;
  // biome-ignore lint/nursery/useDisposables: backgroundResources owns this settlement through the moved graph stack; the borrowed operation view must not close at return.
  const background: Omit<BackgroundWork, keyof AsyncDisposable> = backgroundResources.use(createBackgroundWork(deps.logger, deps.rings.traces));
  let chatLifetime: ChatComposeResult | undefined;
  let rpgLifetime: RpgComposeResult | undefined;
  let pluginLifetime: AutomationPluginComposeResult | undefined;
  let localLightLifetime: InferenceRuntime["localLight"] | undefined;
  let agentSdkLifetime: InferenceRuntime["agentSdk"] | undefined;
  let egressLifetime: ScopedEgress | undefined;
  let jobsLifetime: ServiceJobs | undefined;
  let stopAutomationWatcher: (() => void) | undefined;
  construction.defer(async () => {
    const results = await Promise.allSettled([
      jobsLifetime?.[Symbol.asyncDispose](),
      chatLifetime?.[Symbol.asyncDispose](),
      rpgLifetime?.[Symbol.asyncDispose](),
      pluginLifetime?.[Symbol.asyncDispose](),
      localLightLifetime?.close(),
      agentSdkLifetime?.settle(),
    ]);
    const failures: Error[] = [];
    for (const result of results) {
      if (result.status === "rejected") {
        failures.push(result.reason instanceof Error ? result.reason : new Error("service graph disposal failed", { cause: result.reason }));
      }
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, "service graph domain disposal failed");
    }
  });
  construction.defer(() => {
    using cancellation = new DisposableStack();
    cancellation.defer(() => egressLifetime?.cancel());
    cancellation.defer(() => agentSdkLifetime?.cancel());
    cancellation.defer(() => background.cancel());
    cancellation.defer(() => jobsLifetime?.cancel());
    cancellation.defer(() => liveBuses.chatOpen.setChatOpenTap(null));
    cancellation.defer(() => stopAutomationWatcher?.());
  });
  const egress = resources.use(
    createScopedEgress({
      ...deps.networkExecution,
      timers,
      buildConnector: deps.buildConnector,
      env: deps.env,
      log: deps.logger,
      traces: deps.rings.traces,
    }),
  );
  egressLifetime = egress;
  const operatorJwks = deps.env.FORWARD_AUTH_JWKS;
  const forwardJwtVerifier =
    operatorJwks === undefined
      ? undefined
      : createForwardJwtVerifier(resources.use(createOperatorKeys(operatorJwks, egress.configuredEndpointFetch)).keys, deps.logger);
  const {
    db,
    now,
    authConfig = { mode: deps.env.AUTH_MODE },
    rolePolicy = createSessionsRolePolicy(deps.env),
    idSource,
    newOpaqueId,
    userRuntimeDir = deps.env.USER_RUNTIME_DIR,
    importReportsDir = deps.env.DATA_LAYOUT.reports,
  } = deps;
  const authMode = authConfig.mode;
  // The one identity provider whose subjects this box's sign-in verifies. A login records its own token's issuer; this
  // one is recorded only by a bind that carries no token, the admin link and the pending-join confirm.
  const subjectIssuer = subjectIssuerOf(authMode, deps.env);
  const presence = createPresenceRegistry(now);
  const sockets = createSocketRegistry(now, newOpaqueId);

  const audit = deps.audit.log;
  const newUserId = (): UserId => idSource.userId();
  const { applyStatsDelta, bumpStatsCanonVersion, recordLedgerSpend } = createStatsBatchWiring(idSource, now);
  // biome-ignore lint/nursery/useDisposables: resources adopts this owner through the moved graph stack; local using would close it before the graph starts.
  const eventBus = resources.use(createDomainEventBus(background.supervise, newOpaqueId));

  // User seeds run after composition; a premature sweep must expose the ordering defect.
  const embedReindex = createBinding<Pick<SearchDiscoveryComposeResult, "detachEmbedReindex" | "detachStaleSpaceReindex">>(
    "compose: embed reindex invoked before search-discovery wiring",
  );

  // The per-user half of the local-light seed (§7.2/§5.3b). The boot SWEEP covers the accounts
  // alive at boot; this op is what covers every account minted afterwards, and it is threaded into both
  // user-minting domains (sessions below, admin further down) rather than called from one of them —
  // neither may import `domain/connection`.
  // A seed that newly binds the encoder starts that owner's embed sweeps through `embedReindex` (late-bound:
  // it derefs at call time, a mint, never during compose). The seed's task read derefs the runtime the same way.
  const runtimeBinding = createBinding<InferenceRuntime>("compose: inference runtime derefed before it was built");
  // The seed also warms the search models through the inference runtime, which composes after sessions.
  const searchWarmup = createBinding<(ownerId: UserId) => void>("compose: the search model warm-up invoked before the inference runtime wiring");
  const runtimeRef = runtimeBinding.read;
  const seedUserConnections = createLocalLightUserSeed({
    logger: deps.logger,
    idSource,
    db,
    now,
    onEmbedSpaceBound: (ownerId) => {
      embedReindex.read().detachEmbedReindex(ownerId);
      searchWarmup.read()(ownerId);
    },
    modelTasks: (row, read) => runtimeRef().modelTasks(row, read),
  });
  const sessions = createSessionsService({
    logger: deps.logger,
    audit,
    db,
    now,
    idSource,
    crypto: deps.sessionsCrypto,
    sessionSecret: deps.sessionSecret,
    seedUserConnections,
    rolePolicy,
    subjectIssuer,
  });
  // A connection write awaits the owner's target sync, and the pane's change preview asks the same move rule; both are
  // the embeddings domain's, which composes after the connection domain.
  let embedTargets: Pick<EmbeddingsService, "syncTargetGenerations" | "previewTargetMove"> = {
    syncTargetGenerations: () => Promise.reject(new Error("compose: syncTargetGenerations invoked before search-discovery wiring")),
    previewTargetMove: () => Promise.reject(new Error("compose: previewTargetMove invoked before search-discovery wiring")),
  };
  // chat's memory-enabled read for the search-discovery seam, which composes before chat. Bound once chat exists.
  const isMemoryEnabledBinding = createBinding<{ readonly isMemoryEnabled: IsMemoryEnabledOp }>("compose: isMemoryEnabled invoked before chat wiring");
  let emptyMemoryScope: ChatComposeResult["emptyMemoryScope"] = () => Promise.reject(new Error("compose: emptyMemoryScope invoked before chat wiring"));
  // The connection pane's embedder-change preview counts the embeddings domain's rows, which compose after it.
  let countOwnedVectors: ConnectionAssemblyContext["countOwnedVectors"] = () =>
    Promise.reject(new Error("compose: countOwnedVectors invoked before search-discovery wiring"));
  // The admin provider writes announce to every enabled user, whose list the admin domain owns and composes after connection.
  let listEnabledUserIds: ConnectionAssemblyContext["listEnabledUserIds"] = () =>
    Promise.reject(new Error("compose: listEnabledUserIds invoked before admin wiring"));
  // materializeBackground: built after `assets` + `effectiveConfig` exist (the assets-character
  // seam), but settings/character/chat compose BEFORE `assets`, so they deref this late-bound holder at request
  // time (the `spriteSheetOps` pattern). Invoked only when a user pastes an external background URL.
  let materializeBackgroundOp: MaterializeBackgroundOp<AbortSignal> = () => {
    throw new Error("compose: materializeBackground invoked before assets wiring");
  };
  const materializeBackground: MaterializeBackgroundOp<AbortSignal> = (principal, url, signal) => materializeBackgroundOp(principal, url, signal);
  // The initial settings reload runs before search-discovery; its trigger takes that warmed value as its
  // baseline, so boot must not treat it as an off-to-on transition or read an unbound trigger.
  let refreshAutoindex = (): void => undefined;
  // Turning memory on warms its models through the inference runtime, which composes after settings.
  let warmMemoryModels: SettingsServiceDeps["onMemoryTurnedOn"] = () => {
    throw new Error("compose: the memory model warm-up invoked before the inference runtime wiring");
  };
  const settingsDeps: SettingsServiceDeps = {
    // The root's auth snapshot decides the mode floor, so the floor and the auth seam agree on the mode.
    effectiveConfig: createEffectiveConfigCache(db, { ...deps.env, [AUTH_MODE_KEY]: authMode }, deps.logger),
    onEffectiveConfigChanged: () => refreshAutoindex(),
    db,
    now,
    audit,
    requireAdmin,
    requireOwner,
    newThemeId: minter(ID_PREFIX.theme, idSource),
    emitUserEvent: publishUserEvent,
    materializeBackground,
    newBackgroundEntryId: () => mintBackgroundEntryId(newOpaqueId()),
    versionIdentity,
    // The manual update check's one GET. Wired here (never imported by the domain) so the egress belt stays
    // on this side of the tier line, exactly like `materializeBackground` above it.
    probeUpstream: createUpstreamProbes({ localVersion: () => versionIdentity().version, now, fetchImpl: egress.safeFetch }),
    publishPrivateEndpointAllowlist: egress.publishPrivateEndpointAllowlist,
    onMemoryTurnedOn: (ownerId) => warmMemoryModels(ownerId),
  };
  // The workload contribution registry is assembled LAST (it spans every owning domain, chat included) but
  // the workloads SERVICE is built mid-graph and needs it as its params validator — so the service holds this
  // late-bound thunk, dereferenced per verb call after the registry has been assembled.
  const workloadBinding = createBinding<WorkloadContributions>("compose: workload contributions derefed before the registry was assembled");
  const getWorkloadContributions = workloadBinding.read;
  const settingsCtx: SettingsAssemblyContext = createSettingsAssemblyContext(settingsDeps);
  const settings = createSettingsService(settingsCtx);
  const rateLimit = createRateLimitGate({
    logger: deps.logger,
    db,
    now,
    resolveRateLimits: () => settings.getEffectiveConfig().rateLimits,
    windowMs: deps.env.RATE_LIMIT_WINDOW_MS,
  });
  const multiHumanCapable = createMultiHumanCapability(authMode, () => settings.getEffectiveConfig());

  // Warm the resolved-config cache from the stored override so the sync getEffectiveConfig() returns the
  // floor⊕override config before the runtime reads it. The settings domain's reload also publishes the F12
  // private-endpoint allowlist onto the egress guard (`settingsDeps.publishPrivateEndpointAllowlist`), here
  // and after every AppSettings write, so an owner's save reaches the next dial.
  const effectiveConfig = createEffectiveConfigWiring(settings);
  await effectiveConfig.reload();

  // Built before the runtime so the hosted image arms get the real GIF→first-frame-PNG wire-normalize
  // transform (MA-6) — the sharp adapter, wrapped inside the package so it never leaks in.
  const imageAdapter = createImageAdapter();
  // TASK-24: wire the provider wire-capture sink ONLY when the record enables capture. When off, no sink is
  // injected → the send boundaries never record → zero cost, zero retained bytes, prod-safe.
  const wireCaptureOn = isWireCaptureEnabled(deps.env);
  const wireReplyCaptureOn = wireCaptureOn && isWireReplyCaptureEnabled(deps.env);
  const secretBox = createSecretBox(deps.secretBoxKey);
  const cas = createCas(deps.casDir, deps.logger);
  const variants = createVariantCache(deps.variantDir);
  const extractorVersions: ExtractorVersions = { ...EXTRACTOR_VERSIONS, ...deps.extractorVersions };
  const extractText = createExtractText(deps.logger, extractorVersions);
  const passwordHasher = createPasswordHasher(deps.sessionSecret);
  const userRuntimeDirs = createUserRuntimeDirs(userRuntimeDir);

  const ports = createConnectionPorts({ db, now, catalogSettings: createSettingsKvPort(db, CATALOG_SETTINGS_PREFIX, now) });

  // The credentials domain composes BEFORE the runtime: the runtime resolves a connection's sealed secret
  // through it (`resolveCredential` by credentialId — `loadActiveCredential` is gone, §5.3), and reports a
  // derive-task auth failure back to it. `findProvider` is bound to the runtime's registry through a
  // late-bound holder because the registry exists only once the runtime does — a genuine construction cycle,
  // closed one line after `createInferenceRuntime` returns.
  const credentials = createCredentialsService({
    logger: deps.logger,
    healthThrottle,
    db,
    now,
    newCredentialId: minter(ID_PREFIX.userCredential, idSource),
    box: secretBox,
    findProvider: (providerId, viewer) => runtimeRef().providers.registry.get(providerId, viewer),
    audit,
    emitUserEvent: publishUserEvent,
    runtimeScopeOf: async (providerId, ownerId, credentialId) => {
      const row = runtimeRef().providers.registry.get(providerId, ownerId);
      const signIn = row ?? (await ports.claimedProviderSignIn(providerId, ownerId));
      return signIn === undefined ? undefined : claudeRuntimeScopeOf(signIn, credentialId);
    },
    releaseRuntimeScope: (ownerId, scope) => userRuntimeDirs.remove(ownerId, scope),
    releaseAgentSdkCatalog: (ownerId, credentialId) => runtimeRef().catalogs.releaseAgentSdkCatalog(ownerId, credentialId),
    releaseEndpointCatalogs: async (ownerId, credentialId) => {
      for (const connection of await ports.connectionsOnCredential(ownerId, credentialId)) {
        await runtimeRef().catalogs.invalidateEndpoint(connection);
      }
    },
  });

  // The Word lists library (D358): built before the runtime, whose turns read a preset's attached lists through it.
  const wordListsCtx: WordListsAssemblyContext = {
    db,
    now,
    newWordListId: minter(ID_PREFIX.wordList, idSource),
    audit,
    presetsNamingList: createPresetsNamingWordList(db),
    renameInPresets: createRenameWordListInPresets(db),
    emitUserEvent: publishUserEvent,
  };
  const wordLists = createWordListsService(wordListsCtx);
  const runtime = await createInferenceRuntime({
    random: deps.random,
    ids: idSource,
    ...(deps.providerSeams ?? {}),
    beginEmbeddingAccounting: createRecordUsage({
      db,
      now,
      newCallId: minter(ID_PREFIX.embeddingCall, idSource),
      newInvocationId: minter(ID_PREFIX.embeddingInvocation, idSource),
      applyStatsDelta,
    }),
    now,
    scheduleTimeout: timers.timeout,
    scheduleTimeoutUnref: timers.timeoutUnref,
    log: deps.logger,
    span: inferenceSpanOf(deps),
    superviseDetached: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(name: string, attrs: Attrs, operation: () => unknown): void =>
      background.supervise<Attrs>(`inference:${newOpaqueId()}`, name, attrs, operation),
    addSpanEvent: <const Attrs extends Readonly<Record<string, string | number | boolean>> & OwnSpanAttrs<Attrs>>(name: string, attrs: Attrs): void =>
      addSpanEvent<Attrs>(name, attrs),
    securityEvent: (kind, fields) => securityEvent(kind, { ...fields }, undefined, deps.logger),
    env: {
      // The runtime port reads an absent executable as `undefined`; the record states it as `null`.
      claudeExecutable: deps.env.CLAUDE_EXECUTABLE ?? undefined,
      hostEnvAllowlist: deps.hostEnvAllowlist,
      childProcessEnv: deps.childProcessEnv,
    },
    app: { name: APP_NAME, url: APP_URL },
    snapshotStore: ports.snapshotStore,
    documentUploads: createDocumentUploadStore(db, now, recordLedgerSpend),
    readWordLists: (ownerId, names) => wordLists.readByNames(ownerId, names),
    connections: ports.connections,
    bindings: ports.bindings,
    providerStore: ports.providerStore,
    resolveCredential: ({ credentialId, ownerId, providerId }) => credentials.resolve({ ownerId, credentialId, providerId }),
    // THE DERIVE-ROLE CREDENTIAL STRIKE-OUT — a DIRECT wire: the runtime carries the provider's own
    // `ProviderErrorKind` plus the credentialId the call authenticated with, which is exactly
    // `MaybeRevokeParams`; an adapter here could only re-derive a fact it was handed.
    onAuthFailed: credentials.maybeRevokeOnAuthFailed,
    onFactsChanged: (ownerId) => publishUserEvent(ownerId, { type: "connectionFactsChanged" }),
    // The sink stamps `at` from the injected clock (Spine-Testing §3) and forwards to the process ring.
    ...(wireCaptureOn ? { captureWire: (entry): void => recordWireCapture(deps.rings.wireCaptures, { ...entry, at: now() }, wireSpill) } : {}),
    // The reply tap lives at the SEND BOUNDARY (it owns the 64 KiB cap and the by-value scrub); compose only
    // carries the verdict. A second opt-in on purpose — see the recorder's header.
    captureWireReply: wireReplyCaptureOn,
    captureWireScoped: isWireCaptureScoped(deps.env),
    imageToPng: (bytes) => imageAdapter.transform(bytes, { format: "png" }),
    agentSdk: {
      // D8 `session_entries` write path — the sealed backend never touches @orb/db itself.
      sessionWriter: createSessionEntryWriter(db, minter(ID_PREFIX.sessionEntry, idSource)),
      ...(deps.providerSeams?.agentSdk ?? {}),
    },
    userRuntimeDir: (ownerId, scope) => userRuntimeDirs.dirFor(ownerId, scope),
    agentSdkCwd: () => userRuntimeDirs.spawnCwd(),
    agentSdkPlugin: () => userRuntimeDirs.spawnPlugin(),
    // Configured provider URLs use this graph's egress guard before its injected raw transport.
    // URL validation always runs; EGRESS_FIREWALL additionally gates scoped endpoint pins/admission
    // and the physical connector's hostname/address/port verdict. Untrusted or provider-returned URLs
    // use safeFetch's independent resolve→validate→pin policy, not this configured-endpoint door.
    sdkFetch: egress.configuredEndpointFetch,
    localLight: {
      // ABSOLUTE on purpose: transformers.js hands `env.cacheDir` straight to its FileCache, which path.joins
      // it per file and lets node's fs resolve the rest — so a cwd-relative value would follow whatever cwd
      // the process happens to have rather than the data root this knob names.
      cacheDir: resolve(deps.env.LOCAL_LIGHT_CACHE_DIR),
      cpuPercent: deps.env.LOCAL_LIGHT_CPU_PERCENT,
      device: deps.env.LOCAL_LIGHT_DEVICE,
      ...localLightCpuHostOf(deps.env),
      embedDtype: deps.env.LOCAL_LIGHT_EMBED_DTYPE,
      queryWorker: deps.env.LOCAL_LIGHT_QUERY_WORKER,
      ...(deps.providerSeams?.localLight ?? {}),
    },
  });
  localLightLifetime = runtime.localLight;
  agentSdkLifetime = runtime.agentSdk;
  resources.defer(() => runtime.localLight.settle());
  runtimeBinding.bind(runtime);
  const executor = runtime.executor;

  // The funder's REAL principal by userId (D135 clause G — READ off `users.role` through the one row→Principal
  // home, never stamped). The binder every seam receives: the runtime's per-funder fold over
  // `connection_bindings` (§7.1) under that user's own Principal. The resolver reads no `enabled` gate, so the spend
  // binder takes only an `AdmittedFunder`: the read that minted it already proved the account enabled.
  const resolveFunderPrincipal = createHostPrincipalResolver(sessions);
  const isBoxOwner = createBoxOwnerRead(sessions);
  const roleClientsFor = async (funder: AdmittedFunder, actor?: BindingActor): Promise<RoleClientsWithSignal> =>
    runtime.roleClientsFor(await resolveFunderPrincipal(funder), actor);
  const resolveEmbeddingConnection = createResolveEmbeddingConnection(runtime, resolveFunderPrincipal);
  const localModelReadiness = { logger: deps.logger, resolve: runtime.resolve, readiness: runtime.localLight.readiness, principalOf: resolveFunderPrincipal };
  const searchModelReadiness = createSearchModelReadiness(localModelReadiness);
  const ownerWarmupDeps = {
    ...localModelReadiness,
    isOwnerEnabled: createResolveUserEnabled(sessions),
    detach: (name: string, run: () => Promise<void>): void => background.supervise(`local-light:${newOpaqueId()}`, name, {}, run),
    signal: background.signal,
  };
  warmMemoryModels = createMemoryModelWarmup(ownerWarmupDeps);
  searchWarmup.bind(createSearchModelWarmup(ownerWarmupDeps));

  // WHICH preset each role reads (D304, 4483) — one home for every side-gen consumer, the buddy's build turns and the
  // connection domain's roomless chat preview. `preset` composes below (the search-discovery seam), so its `get` is a
  // request-time forward-ref (the `getPreset` precedent — derefed only when a read fires, never at boot).
  const { resolveUtilityPresetParams, resolveBuddyPresetParams, resolveChatRolePresetParams } = buildRolePresetParams({
    preset: { get: (args) => preset.get(args) },
    loadUserSettings: (userId) => settings.loadUserSettings(userId),
  });

  // The connection domain — selection's thin front door over the runtime (§3.3). The four ownership /
  // admission reads it needs are wired here rather than derived inside the domain: a credential row is the
  // credentials domain's, a rule row automation's, a plugin row plugin's, and the allowlist verdict lives on
  // the egress guard. Owner-scoped reads by construction (the id AND the owner are the predicate), except
  // `providerKeysHeld`, which answers the admin provider create yes or no across every owner's keys.
  const connectionCtx: ConnectionAssemblyContext = {
    db,
    now,
    logger: deps.logger,
    newConnectionId: minter(ID_PREFIX.userConnection, idSource),
    newBindingId: minter(ID_PREFIX.connectionBinding, idSource),
    runtime,
    heldWordLists: async (ownerId, names) => new Set((await wordLists.readByNames(ownerId, names)).map((list) => list.name)),
    resolveChatRolePresetParams,
    audit,
    ownedCredentialProvider: createOwnedCredentialProvider(db),
    relabelCredential: credentials.relabel,
    providerKeysHeld: createProviderKeysHeld(db),
    ruleOwnedBy: createRuleOwnedBy(db),
    pluginGrantTasksOf: createPluginGrantTasksOf(db),
    buddyRoleStanding: createBuddyRoleStanding({
      getEffectiveConfig: () => settings.getEffectiveConfig(),
      findAgentPrincipal: (ownerUserId) => sessions.findAgentPrincipal(ownerUserId),
      resolveUserEnabled: createResolveUserEnabled(sessions),
    }),
    endpointAdmission: egress.resolvedEndpointAdmission,
    localEndpoint: egress.localEndpoint,
    recordProbeOutcome: credentials.recordProbeOutcome,
    // The late-bound holder above, derefed at request time.
    countOwnedVectors: (ownerId) => countOwnedVectors(ownerId),
    syncEmbedTargets: (ownerId) => embedTargets.syncTargetGenerations(ownerId),
    previewTargetMove: (args) => embedTargets.previewTargetMove(args),
    emitUserEvent: publishUserEvent,
    listEnabledUserIds: (caller) => listEnabledUserIds(caller),
    requireAdmin,
  };
  const connection = createConnectionService(connectionCtx);

  // Built before character so character's by-name card-tag attach port wires to the real tag verb.
  const tagCtx: TagAssemblyContext = {
    db,
    now,
    newTagId: minter(ID_PREFIX.tag, idSource),
    readAttachedEntity: createReadAttachedEntity({
      characterName: (caller, id) => character.get({ principal: caller, characterId: id }),
      chatTitle: (caller, id) => chat.getChat({ principal: caller, chatId: id }),
      worldBookName: (caller, id) => worldInfo.getBook({ principal: caller, bookId: id }),
      personaName: (caller, id) => persona.get({ principal: caller, personaId: id }),
      presetName: (userId, id) => preset.get({ userId, id }),
    }),
    requireParticipant: createWiredChatGuards({ db, can }).requireParticipant,
    audit: (entry): Promise<void> => audit(entry, now()),
    emitUserEvent: publishUserEvent,
  };
  const tag = createTagService(tagCtx);

  // The one chat bus, built early (persona composes before buildChatService — chat needs persona.get for turn
  // assembly, a genuine cycle) and threaded into persona's write and
  // buildChatService.
  const chatBus = createChatBus({ db, logger: deps.logger, now, newEventId: minter(ID_PREFIX.chatEvent, idSource) });
  const {
    emitChecked: emitChatEventChecked,
    emit: emitChatEvent,
    prepareCreationEvent: prepareChatCreationEvent,
    emitLive: emitChatEventLive,
  } = createChatPublication({
    bus: chatBus,
    publish: liveBuses.chat.publishChatEvent,
    silenceRoomEntityFan: liveBuses.quiet.silenceRoomEntityFan,
  });

  // The chat's PRESENT host (role='host', leftSeq NULL) — the room authority a room picture runs as.
  const resolveConsentingHostUserId = createLoadConsentingHostUserId({ db, resolveUserEnabled: createResolveUserEnabled(sessions) });

  // ── assets + character + the two seeders (the assets-character seam). Threads the late-bound
  // materializeBackground holder + the request-time preset/persona forward-ref getters (both compose below).
  const assetsCharacter = buildAssetsCharacter({
    logger: deps.logger,
    env: deps.env,
    evictFieldIndex: fieldIndex.evict,
    emitUserEvent: liveBuses.user.publishUserEvent,
    fetchImpl: egress.safeFetch,
    idSource,
    db,
    resolveUserEnabled: createResolveUserEnabled(sessions),
    now,
    cas,
    variants,
    imageAdapter,
    emit: eventBus.emit,
    audit,
    tag,
    roleClientsFor,
    materializeBackground,
    maxImageBytes: () => effectiveConfig.getEffectiveConfig().maxImageBytes,
    imageVariantQuality: () => effectiveConfig.getEffectiveConfig().imageVariantQuality,
    settings,
    newBackgroundEntryId: settingsDeps.newBackgroundEntryId,
    getPreset: () => preset,
    getPersona: () => persona,
    getLorebookImport: () => worldInfoCompose.importWorldInfo,
    getCardExport: () => exportService,
    resolveUtilityPresetParams,
  });
  const { assets, character, galleryCtx, characterSeeder, personaSeeder, backgroundSeeder, characterOwned } = assetsCharacter;
  // Now that `assets` exists, rebind the real materializeBackground op (the holder above forwards to it).
  materializeBackgroundOp = assetsCharacter.materializeBackgroundOp;

  // ── the regex script LIBRARY (D121-E). Built before preset, admin and chat: the preset import door lifts a
  // SillyTavern preset's scripts through it, admin's export service needs its card RE-EMBED op and chat's context
  // needs its four-scope RESOLVE op.
  const regexCompose = buildRegex({ logger: deps.logger, emitUserEvent: liveBuses.user.publishUserEvent, db, now, audit, emitChatEventLive, idSource });

  // ── the derived-data cluster + persona/preset/stats/search/discovery/notifications/workloads (the
  // search-discovery seam). Produces `persona` + `preset` (forward-referenced above) and `workloads` +
  // `detachEmbedReindex` (bound onto the keystone's late-bound holder below).
  const searchDiscovery = buildSearchDiscovery({
    wordedIntent: runtime.wordedIntent,
    logger: deps.logger,
    traces: deps.rings.traces,
    fieldIndex,
    emitWorkloadEvent: workloadEvents.emitWorkloadEvent,
    abortWorkloadRun: workloadEvents.abortWorkloadRun,
    emitUserEvent: liveBuses.user.publishUserEvent,
    supervise: background.supervise,
    scheduleTimeout: timers.timeout,
    backgroundSignal: background.signal,
    idSource,
    db,
    now,
    audit,
    roleClientsFor,
    resolveEmbeddingConnection,
    searchModelReadiness,
    withStableEmbeddingBinding: connection.withStableEmbeddingBinding,
    eventBus,
    attachCardTagByName: tag.attachCardTagByName,
    resolveUtilityPresetParams,
    character,
    assets,
    settings,
    getEffectiveConfig: () => effectiveConfig.getEffectiveConfig(),
    emitChatEvent,
    emitChatEventLive,
    // preset's cross-feature read of the caller's own chat connection: the route `resolveEffective` projects the funnel
    // against, and the preset's carriage across that connection's offered routes, which the params deck renders from.
    resolvePresetPreview: (args) => connection.resolvePresetPreview(args),
    importPresetScripts: regexCompose.importPresetScripts,
    planPresetScripts: regexCompose.planPresetScripts,
    listPresetScriptKeys: regexCompose.listPresetScriptKeys,
    exportPresetScripts: regexCompose.exportPresetScripts,
    removeUnattachedScripts: regexCompose.removeUnattachedScripts,
    getContributions: getWorkloadContributions,
    isBoxOwner,
    isAccountEnabled: createResolveUserEnabled(sessions),
    isMemoryEnabled: (ownerId) => isMemoryEnabledBinding.read().isMemoryEnabled(ownerId),
    emptyMemoryScope: (ownerId) => emptyMemoryScope(ownerId),
  });
  const {
    embeddings,
    indexer,
    persona,
    resolvePersonasForParticipants,
    joinerPersonaStatement,
    presetCtx,
    preset,
    stats,
    search,
    discovery,
    notifications,
    workloads,
  } = searchDiscovery;
  // Bind the embed-space sweep enqueue now that `workloads` exists.
  embedReindex.bind(searchDiscovery);
  countOwnedVectors = searchDiscovery.embeddings.countOwnedVectors;
  embedTargets = searchDiscovery.embeddings;
  await searchDiscovery.embeddings.purgeDisallowedImages();
  refreshAutoindex = searchDiscovery.refreshAutoindex;

  // ── the refinery seam (R1) — the card-refinery pipeline over the summarize rung. Needs `character`
  // (the four injected ops) + the caller-scoped preset/prose resolvers; nothing composes on top of it.
  const { refinery, refineryWorkloads } = buildRefinery({
    logger: deps.logger,
    emitUserEvent: liveBuses.user.publishUserEvent,
    idSource,
    db,
    wordedIntent: runtime.wordedIntent,
    now,
    roleClientsFor,
    resolveStructuredBinding: createResolveStructuredBinding({ resolve: (input) => runtime.resolve(input), principalOf: resolveFunderPrincipal }),
    character,
    resolveUtilityPresetParams,
    loadUserSettings: settings.loadUserSettings,
  });

  // ── the ONE tool-use registry, the export service and admin user management (the admin seam).
  // Registrants and consumers share one process-lifetime registry (D48).
  const toolUse = createToolUseService({ can, clock: now });
  const exportService = createExportService({
    db,
    cas,
    imageTransform: imageAdapter.transform,
    // D121-E: the card RE-EMBED op (a card's regex scripts are library rows now, not a column).
    exportCardScripts: regexCompose.exportCardScripts,
    // R6 — the chat-anchored campaign READ the orb-native chat-bundle export carries. A standalone factory
    // (db only), so it wires here rather than waiting on the rpg compose seam below.
    exportRpgGame: createExportRpgGame({ db }),
    cardPngIdentity,
  });
  const admin = buildAdmin({
    emitUserEvent: liveBuses.user.publishUserEvent,
    guards: createGuardsService(),
    db,
    now,
    newUserId,
    hashPassword: passwordHasher.hash,
    seedUserConnections,
    audit,
    auditStatementAfterWrite: deps.audit.statementAfterWrite,
    sessions,
    // W7a — an admin revoke ends the streams those sessions opened, not just the cookies. The registry is
    // built above in this same function (transport state, entry-owned clock), so the port wires here.
    sockets: { evictSession: (sessionId) => sockets.evictSession(sessionId), evictUser: (userId) => sockets.evictUser(userId) },
    character,
    embeddings,
    roleClientsFor,
    serverRestart: deps.serverRestart,
    serverInstanceId: deps.serverInstanceId,
  });
  listEnabledUserIds = createEnabledUserIds(admin);

  // ── imagery (the imagery seam). `resolveViewerVisibility` is a late-bound forward-ref (chat composes below);
  // the getter derefs the const once it exists.
  const imagery = buildImagery({
    fetchImageBytes: egress.fetchImageBytes,
    idSource,
    db,
    now,
    connection,
    executor,
    assets,
    characterOwned,
    character,
    roleClientsFor,
    // D298: a room picture runs as the present host, loaded with its real role.
    resolveConsentingHostUserId,
    isCharacterSeated: (chatId, characterId) => isCharacterSeated(db, chatId, characterId),
    membersPictureCharacters: (chatId) => loadMembersPictureCharacters(db, chatId),
    loadPresentJoinedAt: (chatId, userId) => loadPresentJoinedAt(db, chatId, userId),
    resolveHostPrincipal: resolveFunderPrincipal,
    maxImageBytes: () => effectiveConfig.getEffectiveConfig().maxImageBytes,
    resolveViewerVisibility: (chatId, userId) => resolveViewerVisibility(chatId, userId),
    resolveUtilityPresetParams,
    // IMGMAC — the imagery mode templates' user-macro plane, from BOTH authoring homes. Late-bound for the
    // same reason `resolveViewerVisibility` is: chat and rpg both compose below, and this arrow is only
    // called at request time. Handed UNMERGED — the shadow policy is chat's law (`buildTurnUserMacros`).
    resolveUserMacroDefs: (chatId) => resolveChatUserMacroDefs(chatId),
    // ⑫ — the FOREIGN-inputs seam for the per-mode imagery prompt-template/caption overrides.
    loadUserSettings: settings.loadUserSettings,
    toolUse,
  });

  // The Data Bank's effective per-file cap: the upload verb and the profile import's preview both judge by it.
  const databankUploadBytes = (): number => resolveUploadCaps(settings.getEffectiveConfig()).databankUpload;
  // ── databank (the databank seam) — built BEFORE chat so `gatherDatabank` (DB6) can inject into the chat build.
  const { databank, databankIngest, databankPortability } = buildDatabank({
    logger: deps.logger,
    emitUserEvent: liveBuses.user.publishUserEvent,
    fetchWebDocument: egress.fetchWebDocument,
    idSource,
    db,
    now,
    audit,
    assetsStore: (args) => assets.store({ ...args, automationDepth: 0 }),
    maxUploadBytes: databankUploadBytes,
    loadAssetBytes: createAssetEmbeddingReads(assets).loadAssetBytes,
    embeddings,
    extractText,
    extractorVersions,
    roleClientsFor,
    search,
    workloads,
    loadUserSettings: settings.loadUserSettings,
    resolveUserEnabled: createResolveUserEnabled(sessions),
    emitChatEventLive,
  });

  // The host's REAL principal by userId — shared by chat compose and rpg's lite capability resolve (a game turn
  // runs as the host, D19).
  const resolveHostPrincipal = resolveFunderPrincipal;
  // The buddy's hatch and its restore ask the same two questions: whether a pet sheet is the account's own image, and
  // what the account's role reaches.
  const ownsImageAsset = async (ownerId: UserId, assetId: AssetId): Promise<boolean> => (await assets.resolveOwnedAssetRefs(ownerId, [assetId])).length === 1;
  const allowsGlobal = (principal: Principal, action: GlobalAction): boolean => GLOBAL_ACTION_VERDICTS[action](principal);
  // FORWARD-REF (D58): chat's turn hooks call rpg's `ChatRpgOps`, but rpg builds AFTER chat
  // (chat's `rpgChatOps` is rpg's dep). The delegate below forwards to a late-bound holder bound SYNCHRONOUSLY
  // once rpg composes, a few lines down (the agents-delegate precedent) — no request can run before then, so the
  // holder is always live at call time (a null read would be a compose-order bug, hence the throw).
  const rpgBinding = createBinding<NonNullable<ChatAssemblyContext["rpg"]>>("rpg ops accessed before the rpg seam composed (compose-order bug)");
  const rpgOps = rpgBinding.read;
  const rpgOpsDelegate: NonNullable<ChatAssemblyContext["rpg"]> = {
    planGameBirth: (chatId, params) => rpgOps().planGameBirth(chatId, params),
    gameBirthCommitted: (chatId) => rpgOps().gameBirthCommitted(chatId),
    resolvePresetOverride: (chatId) => rpgOps().resolvePresetOverride(chatId),
    resolveUserMacros: (chatId) => rpgOps().resolveUserMacros(chatId),
    gatherTurnContext: (args) => rpgOps().gatherTurnContext(args),
    markDicePreRollEligible: (turnId) => rpgOps().markDicePreRollEligible(turnId),
    onUserCommit: (claim, messageId) => rpgOps().onUserCommit(claim, messageId),
    onTurnCompleted: (params) => rpgOps().onTurnCompleted(params),
    onTurnAborted: (chatId, turnId, reason) => rpgOps().onTurnAborted(chatId, turnId, reason),
    cancelStateRounds: (chatId, principalUserId) => rpgOps().cancelStateRounds(chatId, principalUserId),
    resolveGmSeatHolderKind: (chatId) => rpgOps().resolveGmSeatHolderKind(chatId),
    resolveReasoningHostOnly: (chatId) => rpgOps().resolveReasoningHostOnly(chatId),
    forkGame: (args) => rpgOps().forkGame(args),
    handoffHealStatements: (args) => rpgOps().handoffHealStatements(args),
    handoffWouldCopyGmPreset: (chatId, nomineeUserId) => rpgOps().handoffWouldCopyGmPreset(chatId, nomineeUserId),
    handoffRekeyActors: (admission, cardCopies) => rpgOps().handoffRekeyActors(admission, cardCopies),
  };
  // The memory-recall flight recorder. Built UNCONDITIONALLY (unlike `rpgTrace`): the slice it retains
  // is produced by every recall anyway (it is the assembly trace's memory row), so the ring's only cost is
  // holding a bounded number of already-built objects — and an observability lens that first requires a
  // restart with a flag set does not answer "why did memory surface that".
  const recallRecorder = createMemoryRecallRecorder({ now });
  // The PLUGIN-MACRO registry — ONE process-wide instance, minted HERE rather than
  // inside the plugin plane because chat composes FIRST and both sides need the same object: chat reads it per
  // turn (`ChatContext.pluginMacros`), the plugin plane writes it at activation. Minting it at the shared root
  // is what keeps this out of the late-bind shape the S4 confirmed-act runner had to take.
  const pluginMacros = createPluginMacroRegistry(deps.logger, timers.timeout);
  const chatCompose = buildChatService({
    speakerRerankerDownloading: async (ownerId, signal) => (await searchModelReadiness.reranker({ ownerId, signal })) === "downloading",
    auditStatements: deps.audit,
    traces: deps.rings.traces,
    publishChatChanged: liveBuses.user.publishChatChanged,
    publishNotification: liveBuses.notifications.publishNotification,
    timers,
    backgroundSignal: background.signal,
    trackBackground: background.track,
    ...turnOutcomeRecorderOf(wireCaptureOn, deps.rings, wireSpill),
    random: deps.random,
    idSource,
    logger: deps.logger,
    resolveUtilityPresetParams,
    mediaProcessing: { frameCount: imageAdapter.frameCount, prepareVideo: createVideoPreparer(timers.timeoutUnref, deps.childProcessEnv) },
    toolUse,
    db,
    now,
    recallRecorder,
    // U6 §5.15 — the per-turn plugin-macro resolve, off the registry minted just above (the plugin plane below
    // registers into the SAME instance at activation).
    pluginMacros: pluginMacros.resolveForTurn,
    listPluginMacros: pluginMacros.listNames,
    emitChatEvent,
    emitChatEventChecked,
    openChatTurns: chatBus.openTurns,
    prepareChatCreationEvent,
    emitChatEventLive,
    holder: deps.holder ?? "replica-default",
    sessionSecret: deps.sessionSecret,
    resolveHostPrincipal,
    audit,
    can,
    roleClientsFor,
    connection,
    character,
    persona,
    resolvePersonasForParticipants,
    preset,
    settings,
    notifications,
    search,
    assets,
    materializeBackground,
    // §6.7: the inline-reply picture store. Built HERE rather than inside `buildChatService` because the
    // per-image byte cap is a boot dep, and it is the exact `materializeBackground` shape one line up — the
    // same egress + magic belts over a response-controlled URL, only the asset `kind` differs.
    storeInlineReplyImage: createStoreInlineReplyImage({
      logger: deps.logger,
      fetchImpl: egress.safeFetch,
      storeGenerated: createStoreGeneratedImage({
        store: (args) => assets.store(args),
        resolvePrincipal: resolveHostPrincipal,
        maxBytes: () => effectiveConfig.getEffectiveConfig().maxImageBytes,
      }),
      maxBytes: () => effectiveConfig.getEffectiveConfig().maxImageBytes,
    }),
    embeddings,
    resolveHandle: (handle) => sessions.resolveHandle(handle),
    resolveUserEnabled: createResolveUserEnabled(sessions),
    authMode,
    signup: {
      signupUserStatement: sessions.signupUserStatement,
      signupPersonaStatement: joinerPersonaStatement,
      signupPersonaPointersStatement: createJoinerSettingsStatement({ db }),
      minterMayMintSignup: createSignupMinterCheck(sessions, resolveHostPrincipal, isAdmin),
    },
    passageCounter: runtime.catalogs.passageCounter,
    runChatTurn: executor.runChatTurn,
    wordedIntent: runtime.wordedIntent,
    // The Anthropic prompt-cache depth FLOOR, read PER TURN off the resolved AppSettings tier (Settings ›
    // Admin › System tuning). A thunk, so an admin flip governs the next turn with no restart.
    promptCacheMinDepth: () => effectiveConfig.getEffectiveConfig().promptCacheMinDepth,
    readPresence: (userId) => Promise.resolve(presence.read(userId)),
    generatePicture: imagery.generatePicture,
    // The `{{databank}}` slot's in-turn retrieval, with the SAME space-refusal degrade the digest op carries
    // (`retrieval-degrade.ts` states the boundary). This arm is the one that was actually killing
    // turns: `search.documents` runs once per turn whether or not the room has documents, so an owner whose
    // vector space was mid-move could not send a message at all. `null` is databank's own ruled empty — the
    // byte-identical no-op an absent op produces — so a degraded gather assembles exactly like a bankless one.
    gatherDatabank: createGatherDatabankForTurn(databank.gatherRetrieval, withRetrievalDegrade),
    rpg: rpgOpsDelegate,
    resolveRegexSources: regexCompose.resolveRegexSources,
    // The FOREIGN S2 teaching contributions (D145's registry). tool-use's contribution attaches the turn
    // HOST's own plugin tools — the second door D146 governs, the first being automation's `run_tool` arm.
    // Automation's contribution (C1/S5) delivers the chat's standing ANALYSIS GUIDANCE — one verbatim,
    // macro-inert authors-note-register line whose read self-gates on enabled + author-is-the-turn-host
    // (a handoff or disable makes the very next turn read nothing). It takes only `db` — the read exists
    // before the automation service composes, which is why registering it here creates no ordering knot.
    // Assembled HERE, at the composition root, because that is the only place a contribution may be
    // registered: the `domain-teaching-contribution-compose-only` cruiser stanza makes the owning domain's
    // front door the sole legal importer, so no verb can reach the factory and call it inline.
    teaching: [
      ...createToolUseTeachingContributions({ listDrivableToolNames: (userId) => toolUse.listDrivableToolNames(userId) }),
      ...createAutomationTeachingContributions({ db }),
      ...createImageryTeachingContributions(),
    ],
  });
  chatLifetime = chatCompose;
  const { service: chat, emitBusEvent: emitChatBusEvent } = chatCompose;
  isMemoryEnabledBinding.bind(chatCompose);
  emptyMemoryScope = chatCompose.emptyMemoryScope;

  // The preset-ownership gate (fork-clones-the-game §3.2) — `forkGame` asks whether a source game's `gmPresetId`
  // is SAFE for the forker to carry (readable BY them). Off the preset front door `get` (the ONLY legal preset
  // import): it returns the preset for an owned row OR the shared system default, and throws `PresetNotFoundError`
  // for a preset the user can't read — the exact "foreign preset" the strip drops. Any OTHER error is a genuine
  // fault and RETHROWS (never swallowed into a false "not owned").
  const resolvePresetOwned = createPresetReadable(createLoadOptionalPreset((args) => preset.get(args)));

  // ── rpg (the rpg seam) — the LITE vertical. Built AFTER chat (its `rpgChatOps` are rpg's cross-feature deps);
  // its `ChatRpgOps` are bound back onto the forward-ref holder above so chat's turn hooks reach the live rpg
  // service. Registers rpg's 7 state tools into the ONE tool registry (the imagery precedent).
  // The rpg flight recorder. Built ONLY when tracing is enabled, and `undefined` otherwise: the emit
  // sites guard with `deps.trace?.(…)`, so an untraced deployment never even constructs an event object and
  // its turns are byte-identical. The knob is the root's record, so a test root turns it in its own parse.
  // THE cross-domain viewer-visibility op (the read-visibility D-entry): membership AND the D16 canon floor as
  // ONE answer for one human over one chat. Built ONCE here and injected into every non-chat consumer that
  // decides "may this human see this chat's CONTENT" — imagery's extractQuiet (via the late-bound getter
  // above), the automation plugin fan-out's delivery gate, the plugin membrane's canon read, and rpg's
  // member-facing reads. There is exactly ONE clamp home (chat's `resolveHistoryFloorSeq`, reached
  // only through this op). Declared BEFORE the rpg compose because rpg consumes it; it needs only `db`.
  const resolveViewerVisibility = createResolveViewerVisibility({ db });

  const rpgTrace = deps.env.RPG_TRACE === "on" ? createRpgTraceRecorder({ now }) : undefined;
  const rpgCompose = buildRpg({
    logger: deps.logger,
    emitRpgEvent: rpgEvents.publishRpgEvent,
    scheduleTimeout: timers.timeout,
    randomInt: deps.randomInt,
    idSource,
    db,
    now,
    ...(rpgTrace === undefined ? {} : { trace: rpgTrace.sink }),
    rpgChatOps: chatCompose.rpgChatOps,
    wordedIntent: runtime.wordedIntent,
    // The member-facing rpg reads' PROJECTION verdict (hidden-span posture + the D16 floor). The SAME
    // op every other non-chat consumer takes: one clamp home, one hidden-content verdict.
    resolveViewerVisibility,
    connection,
    executor,
    resolveHostPrincipal,
    resolvePresetOwned,
    // The GM-preset GIFT — the handoff copy offer's preset arm (preset owns the `presets` table; both owners
    // stay explicit params so no call site can drop one). Absent an offer this op is never called and the
    // built conditional heal stands.
    copyPresetToUser: createCopyPresetToUser({ db, now, newPresetId: minter(ID_PREFIX.preset, idSource) }),
    // R4 promotion's durable half — the two front doors the injected `promoteToCharacter` op mints through (a
    // character card + a chat roster seat, both under the room host). rpg reads neither table itself.
    character,
    chat: chatCompose.service,
    toolUse,
  });
  rpgLifetime = rpgCompose;
  rpgBinding.bind(rpgCompose.chatOps);
  const rpg = rpgCompose.service;
  // IMGMAC — the chat's authored user-macro DEFS from BOTH homes, for imagery's mode-template extraction (the
  // late-bound thunk threaded into `buildImagery` above). Pure wiring: it reads the two existing front doors
  // (chat's active-preset macro declaration + rpg's game macros) and hands them over UNMERGED, because the
  // preset↔game shadow (D345) is chat's policy and has exactly one home (`shadowPresetUserMacros`).
  const resolveChatUserMacroDefs = createResolveChatUserMacroDefs(
    (chatId) => chatCompose.rpgChatOps.resolvePromptUserMacros(chatId),
    (chatId) => rpgOpsDelegate.resolveUserMacros(chatId),
    (chatId) => chatCompose.rpgChatOps.resolvePromptPresetId(chatId),
  );

  // ── world-info + the import ports + the bulk importers + the OWNER-principal resolver (the world-info seam).
  const worldInfoCompose = buildWorldInfo({
    logger: deps.logger,
    emitUserEvent: liveBuses.user.publishUserEvent,
    idSource,
    db,
    now,
    audit,
    sessions,
    emitChatBusEvent,
    emitDomainEvent: eventBus.emit,
    emitChatEventLive,
    assets,
    character,
  });
  const { worldInfo, importWorldInfo, bulkImportChats, bulkImportPersonas, resolveOwnerPrincipal } = worldInfoCompose;
  // The import lookup's last step for a card or room the app wrote (D290), shared by every import door.
  const exportCurrentCard = createExportCurrentCard({ character, exportService, resolveOwnerPrincipal });
  const exportCurrentChats = createExportCurrentChats({ character, exportService, resolveOwnerPrincipal });
  const ownedChatTitle = createOwnedChatTitle({ chat, resolveOwnerPrincipal });

  // U8 seam 17 — the ONE per-installer character-import closure both plugin canon-write arms share.
  // It runs the SAME `importCharacter` funnel a file upload takes over the given bytes (the ContentChanged-
  // emitting path: importHash dedup, book/regex relink, `character.create`'s `contentChanged:true` emit). The
  // input form is the only difference between the arms: `character.ingest` serializes a guest JSON card (no
  // avatar); `character.ingestAsset` hands the funnel a PNG the installer owns, and a PNG carries its
  // EMBEDDED avatar through (`isPng` → `parseCardPng` → CAS-store the avatar), which is the whole point of the asset arm.
  // `pluginId` is PROVENANCE ONLY: neither `character.ingest` arm carries a filename (a guest JSON
  // card and a CAS-read PNG both arrive nameless), so `importCharacter` derived nothing and every hub-ingested
  // card read `characterProvenanceOf` as `authored`. It rides straight through to `ImportCardInput`,
  // which mints `importedFrom` from the plugin's OWN verified identity + the card's content hash — never from
  // guest-authored card content, which is unspoofable-or-bust the whole reason it lives at contracts
  // (`pluginImportedFrom`, `@orb/contracts/character`).
  // A plugin's ingest runs at its invocation's child depth, so the card's and its art's events carry that depth.
  const installerImportContext = (principal: Principal, automationDepth: number): ReturnType<typeof buildImportContext> =>
    buildImportContext({
      principal,
      characterOps: createCharacterImportOps(principal, character, automationDepth),
      storeAsset: createImportAvatarStore(principal, (args) => assets.store(args), automationDepth),
      attachCardTag: createImportedCardTag(principal.userId, (args) => tag.attachCardTagByName(args)),
      exportCurrentCard,
      importLorebook: (args) => importWorldInfo.importLorebook(args),
      hasPrimaryBook: (args) => importWorldInfo.hasPrimaryBook(args),
      linkCarriedBooks: (args) => importWorldInfo.linkCarriedBooks(args),
      importCardScripts: (args) => regexCompose.importCardScripts(args),
    });
  const runInstallerCharacterImport = createInstallerCharacterImport({ resolvePrincipal: resolveOwnerPrincipal, contextFor: installerImportContext });

  // 4505 — the one automation a hatch's own action can raise, joined back to the hatch at the fire. The buddy domain
  // owns both halves (the asset→hatch lookup and the record shape) and recovers its own query handle from the one
  // composition holds; this binding only names the root database, ring and clock the buddy's own trace wiring names.
  const recordHatchFire: AutomationOps["recordHatchFire"] = createRecordHatchFire({ db, rings: deps.rings, now, logger: deps.logger });

  // ── automation + plugin (the automation-plugin seam) — built LAST of the domain services (both close over
  // chat/world-info/imagery/notifications + resolveOwnerPrincipal; plugin reuses automation's op objects).
  const automationPlugin = await buildAutomationPlugin({
    backgroundSignal: background.signal,
    env: deps.env,
    logger: deps.logger,
    traces: deps.rings.traces,
    ...pluginExecutionInputs(deps),
    monotonicNow: deps.monotonicNow,
    timers,
    emitUserEvent: liveBuses.user.publishUserEvent,
    publishNotification: liveBuses.notifications.publishNotification,
    publishAutomationEvent: liveBuses.automation.publishAutomationEvent,
    egress,
    scheduleTimeout: timers.timeout,
    random: deps.random,
    newOpaqueId,
    idSource,
    db,
    now,
    connection,
    chatCompose,
    pluginMacros,
    resolveViewerVisibility,
    worldInfo,
    notifications,
    imagery,
    settings,
    assets,
    // The owner-scoped RAG verb the plugin `search.query` read rides (search over the installer's own corpus).
    search,
    toolUse,
    // The fan-out's RECIPIENT enumeration (D147 clause (d)) — the admin verb, so the list is read under the
    // acting admin's own authority and re-gated there rather than swept off `users` by a domain that may not
    // read it.
    admin,
    resolveOwnerPrincipal,
    // C5 — the owner-global lane's standing-authority read rides SESSIONS, the one domain that owns `users`.
    sessions,
    roleClientsFor,
    resolveUtilityPresetParams,
    // U8 seams 15/17 — the two canon-write ops the plugin membrane rides under the installer. databank's
    // own createFromText content-addresses + dedups + enqueues the ingest workload (the indexer).
    databankCreateFromText: databank.createFromText,
    // The guest JSON card serialized to bytes (no embedded avatar) through the shared funnel.
    ingestCharacterCard: ({ installerUserId, card, pluginId, automationDepth }) =>
      runInstallerCharacterImport(installerUserId, serializeImportCard(card), pluginId, automationDepth),
    // The remote-image "summon with art" arm. Read the PNG from the installer's OWN CAS through the
    // OWNER-GATED `readOwnedAssetBytes` (a foreign/absent id throws leak-free — `AssetNotFoundError` collapses
    // "not yours" and "absent", no existence oracle), then run the SAME funnel: a PNG carries its embedded
    // avatar, so the summoned character arrives WITH its art. Owner-scoped by construction (the read AND the
    // import both run under the installer's own resolved Principal).
    ingestCharacterAsset: createImportOwnedAsset({
      resolvePrincipal: resolveOwnerPrincipal,
      readOwnedAssetBytes: (principal, assetId) => assets.readOwnedAssetBytes(principal, assetId),
      importBytes: runInstallerCharacterImport,
    }),
    // 4505 — each fire row's hatch join, over the root database and trace ring (see the binding above).
    recordHatchFire,
  });

  pluginLifetime = automationPlugin;
  const { automation, plugin } = automationPlugin;

  // ── roster-preset (saved parties, D61 B6) — built AFTER chat AND after automation (moved below the
  // automation-plugin seam when B10's rules rider landed): `applyToChat` drives chat's own host-gated
  // verbs + chat's own `requireHost` guard, and the rules rider drives automation's own front-door
  // verbs, all through injected ops (one authority home per domain).
  const rosterPreset = buildRosterPreset({ db, now, audit, emitUserEvent: publishUserEvent, can, chat, automation, idSource });

  // ── portability + the workloads runner-env (the portability-runner seam) — built LAST.
  const { portability, importWorkloads, settleImportMemory } = buildPortabilityRunner({
    logger: deps.logger,
    quiet: liveBuses.quiet.withQuietBulkFanout,
    emitUserEvent: liveBuses.user.publishUserEvent,
    publishChatChanged: liveBuses.user.publishChatChanged,
    idSource,
    db,
    now,
    tagCtx,
    settingsCtx,
    presetCtx,
    worldInfoExportCtx: { db },
    importStandaloneLorebooks: createImportStandaloneLorebooks({
      db,
      now,
      newBookId: minter(ID_PREFIX.worldBook, idSource),
      newEntryId: minter(ID_PREFIX.worldEntry, idSource),
    }),
    // The ST world NAME-LINK attach (card `extensions.world` + charLore) — same ctx shape as the standalone
    // import; the id minters are unused by an attach but ride the one WorldInfoImportContext bundle.
    attachBooksByName: createAttachOwnedBooksByName({
      db,
      now,
      newBookId: minter(ID_PREFIX.worldBook, idSource),
      newEntryId: minter(ID_PREFIX.worldEntry, idSource),
    }),
    galleryCtx,
    spendLedgerPortability: createSpendLedgerBackup(db, idSource),
    // The buddy's backup halves mint the principal and read the instance switch the way a hatch does, and sessions
    // records and matches a part's maker (D362).
    buddyPortability: createBuddyBackup({
      db,
      buddyDb: deps.buddyDb,
      now,
      getEffectiveConfig: () => settings.getEffectiveConfig(),
      provisionAgentPrincipal: (ownerUserId) => sessions.provisionAgentPrincipal(ownerUserId),
      findAgentPrincipal: (ownerUserId) => sessions.findAgentPrincipal(ownerUserId),
      deleteAgentPrincipal: (ownerUserId) => sessions.deleteAgentPrincipal(ownerUserId),
      loadLoginIdentity: (userId) => sessions.loadLoginIdentity(userId),
      matchRecordedAccount: (userId, recorded) => sessions.matchRecordedAccount(userId, recorded),
      ownsImageAsset,
      readOwnedAssetBytes: assets.readOwnedAssetBytes,
      decodeRgba: imageAdapter.decodeRgba,
      resolvePrincipal: resolveHostPrincipal,
      allowsGlobal,
    }),
    imageryPortability: createImageryPortability({
      db,
      newCallId: minter(ID_PREFIX.imageryCall, idSource),
      newGenerationId: minter(ID_PREFIX.imageryGeneration, idSource),
      bumpStatsCanonVersion,
    }),
    databankCtx: databankPortability,
    importAttachedDocument: databank.importAttached,
    maxDatabankUploadBytes: databankUploadBytes,
    persona,
    exportService,
    exportCurrentCard,
    exportCurrentChats,
    ownedChatTitle,
    character,
    assets,
    attachCardTag: tag.attachCardTagByName,
    // R6 — the orb-native chat bundle's tag-overlay + rpg-campaign re-links.
    attachChatTag: tag.attachChatTagByName,
    importRpgGame: rpgCompose.importGame,
    importWorldInfo,
    importCardScripts: regexCompose.importCardScripts,
    importPresetScripts: regexCompose.importPresetScripts,
    planPresetScripts: regexCompose.planPresetScripts,
    importGlobalScripts: regexCompose.importGlobalScripts,
    exportRegexScripts: regexCompose.exportRegexScripts,
    importRegexScript: regexCompose.importRegexScript,
    wordLists,
    bulkImportChats,
    bulkImportPersonas,
    resolveOwnerPrincipal,
    isOwnerEnabled: createResolveUserEnabled(sessions),
    workloads,
    ...(deps.importStagingDir !== undefined ? { importStagingDir: deps.importStagingDir } : {}),
    ...(deps.stProfileDir !== undefined ? { stProfileDir: deps.stProfileDir } : {}),
    importReportsDir,
  });

  // The buddy's principal is minted and found by sessions, the one `users` writer; the instance switch is settings';
  // its gate is admin's `canAgent`; its `js` command runs on the plugin host's broker. A fork reads and installs
  // through the plugin domain's owner-scoped doors, and a showcase fork reads the shipped source and bundle. The
  // workbench mounts are files this build ships, so the first run reads them and every later run reuses that read.
  let authorMounts: Promise<WorkbenchMounts> | undefined;
  const buddy = createBuddyService({
    db,
    buddyDb: deps.buddyDb,
    now,
    idSource,
    getEffectiveConfig: () => settings.getEffectiveConfig(),
    provisionAgentPrincipal: (ownerUserId) => sessions.provisionAgentPrincipal(ownerUserId),
    findAgentPrincipal: (ownerUserId) => sessions.findAgentPrincipal(ownerUserId),
    deleteAgentPrincipal: (ownerUserId) => sessions.deleteAgentPrincipal(ownerUserId),
    setAgentPrincipalEnabled: (ownerUserId, enabled) => sessions.setAgentPrincipalEnabled(ownerUserId, enabled),
    scheduleTimeout: timers.timeout,
    superviseDetached: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(name: string, attrs: Attrs, operation: () => Promise<void>): void =>
      background.supervise<Attrs>(`buddy:${newOpaqueId()}`, name, attrs, operation),
    generatePicture: imagery.generatePicture,
    editImage: (params) => imagery.editImage(params),
    readOwnedAssetBytes: (principal, assetId) => assets.readOwnedAssetBytes(principal, assetId),
    storeAsset: (params) => assets.store(params),
    roleClientsFor: (ownerId) => roleClientsFor(ownerId),
    decodeRgba: imageAdapter.decodeRgba,
    encodePng: imageAdapter.encodePng,
    ownsImageAsset,
    readIdleMinutes: async (userId) => (await settings.loadUserSettings(userId)).buddy.idleMinutes,
    readReactionsOn: async (userId) => (await settings.loadUserSettings(userId)).buddy.reactions,
    resolveBuddyPresetParams,
    releaseBuddyRole: (ownerUserId) => connection.releaseBuddyRole(ownerUserId),
    judgeBuddyModel: (principal, connectionId) => connection.judgeBuddyModel(principal, connectionId),
    listOwnConnectionIds: async (principal) => (await connection.list({ principal })).map((row) => row.id),
    bindBuddyRole: async (principal, connectionId) => {
      await connection.setBinding({ principal, task: BUDDY_TASK, connectionId });
    },
    loadUserById: (userId) => sessions.loadUserById(userId),
    resolveUserEnabled: createResolveUserEnabled(sessions),
    canAgent,
    allowsGlobal,
    runScript: automationPlugin.runScript,
    logger: deps.logger,
    ownerBudgets: automationPlugin.ownerBudgets,
    readPluginBundle: (caller, pluginId) => automationPlugin.plugin.getBundle({ caller, pluginId }),
    readInstalledBundle: (caller, slug) => automationPlugin.plugin.getBundleBySlug({ caller, slug }),
    showcaseSlugs: SHOWCASE_PLUGIN_SLUGS,
    readShowcaseSource,
    readMounts: () => {
      authorMounts ??= readAuthorMounts({ showcaseSlugs: SHOWCASE_PLUGIN_SLUGS, readShowcaseSource });
      return authorMounts;
    },
    installPluginBundle: (caller, bundle) => automationPlugin.plugin.installOrUpgrade({ caller, bundle }),
    // The owner's approve-and-run, echoing exactly what the installed row declares, so the grant is never wider
    // than the bundle the approval screen showed.
    enableInstalledPlugin: async (caller, view) => {
      const result = await automationPlugin.plugin.setGrant({
        caller,
        pluginId: view.id,
        grant: view.declaredCapabilities,
        acknowledgedNetHosts: view.netHosts ?? [],
        acknowledgedProviderIds: view.providers.map((provider) => provider.id),
        acknowledgedMatchAutomationEvents: view.matchAutomationEvents,
        enable: true,
      });
      // `enable: true` always drives an activation (`wasEnabled || enable` in the verb), so a null outcome is the
      // plugin service breaking its own contract: fail loud rather than report a start that never ran.
      if (result.activation === null) {
        throw new Error("the plugin service answered no activation for an approve-and-run");
      }
      return result.activation.ok ? { ok: true, view: result.view } : { ok: false, error: result.activation.error };
    },
    reviewPluginBundle: (caller, bundle) => automationPlugin.plugin.reviewBundle({ caller, bundle }),
    emitNotification: createRecordAndPublishNotification((params) => notifications.record(params), liveBuses.notifications.publishNotification),
    trialPlugin: (input) => automationPlugin.plugin.trialRun(input),
    readPluginLog: (caller, slug) => automationPlugin.plugin.getLogBySlug({ caller, slug }),
    // The resolver answers for the task it was asked, so the buddy task's resolution is a buddy-task connection.
    resolveBuddyConnection: async (funder, signal) =>
      (await connection.resolve({ task: BUDDY_TASK, principal: await resolveFunderPrincipal(funder), signal, reach: "full" })).resolved,
    wordedIntent: runtime.wordedIntent,
    runChatTurn: async (input) => {
      const result = await executor.runChatTurn(toChatRequest(input));
      // A build has no chat, so the chat engine's two outcome call sites never run for it: the step's reply is recorded
      // here instead, under the SAME ref its request capture carries, so one step's request and answer join.
      // Capture off means no sink was wired anywhere, so this arm writes nothing at all.
      if (wireCaptureOn && input.buddyStep !== undefined) {
        recordTurnOutcome(deps.rings.turnOutcomes, buddyTurnOutcome({ step: input.buddyStep, at: now(), model: input.connection.model, result }), wireSpill);
      }
      return result;
    },
    startWorkload: (params) => workloads.start(params),
    purgeOwnerWorkloads: (ownerId, kind) => workloads.purgeOwnerWorkloads(ownerId, kind),
    // Live-only: the bus never records a `stream` frame, so a reconnect reads the run's durable progress instead.
    emitWorkloadStream: (workloadId, delta) => {
      workloadEvents.emitWorkloadEvent({ type: "stream", workloadId, at: now(), delta });
    },
    resolvePrincipal: resolveHostPrincipal,
    recordLedgerSpend: createStatsBatchWiring(idSource, now).recordLedgerSpend,
    // The buddy reaches connections only through these two views. Neither dials, looks a host name up or reads a key, so
    // no buddy path tests a connection or lists a server's models (docs/plans/buddy/design.md, The Orbweaver expert).
    checkConnectionDraft: (principal, draft) => connection.checkDraft({ principal, draft }),
    readConnectionCatalog: (principal) => connection.agentCatalog({ principal }),
    proposalOps: createBuddyProposalOps({ automation, settings, connection }),
    expertOps: createBuddyExpertOps({ automation, settings, chat: chatCompose.service }),
    // The build trace's two halves: the writer stamps from the root's clock (Spine-Testing §3), and the reader joins the
    // process-wide rings the root owns. Wired with the capture off, because a build's own records never need a provider
    // body — that is the arm 4442 exists for.
    recordTrace: (record) => recordBuddyTrace(deps.rings.buddyTrace, now(), record),
    readTrace: (input) => readBuddyTrace(deps.rings, input),
    readHatchTrace: (input) => readHatchTrace(deps.rings, input),
    agentTools: (names) => {
      const set = toolUse.resolveAgentTools("workspace", names);
      return {
        definitions: toolUse.toToolDefinitions(set),
        execute: async (call, exec) => {
          const [record] = await toolUse.executeToolCalls(set, [call], exec);
          if (record === undefined) {
            throw new Error(`tool-use: executeToolCalls returned no record for ${call.name}`);
          }
          return record;
        },
      };
    },
    chatTools: (withheld) => {
      const set = toolUse.resolveAgentTools(
        "chat",
        toolUse.listAgentToolNames("chat").filter((name) => !withheld.includes(name)),
      );
      return {
        definitions: toolUse.toToolDefinitions(set),
        execute: async (call, exec) => {
          const [record] = await toolUse.executeToolCalls(set, [call], exec);
          if (record === undefined) {
            throw new Error(`tool-use: executeToolCalls returned no record for ${call.name}`);
          }
          return record;
        },
      };
    },
  });
  buddy.registerAgentTools((def) => toolUse.registerAgentTool(def));
  buddy.registerChatTools((def) => toolUse.registerAgentTool(def));

  // Assemble the contribution registry + close the late-bound holder the workloads verbs deref.
  const workloadContributions = buildWorkloadContributions({
    idSource,
    db,
    now,
    cas,
    embeddings,
    discovery,
    connection,
    assets,
    databankIngest,
    importWorkloads,
    refineryWorkloads,
    buddyWorkload: buddy.workloadContribution,
    // The databank and memory sweeps' completion ops: one covered-owner set, per-owner receipts.
    ...createVectorSweepOps({
      embeddings,
      listCorpusOwners: searchDiscovery.listCorpusOwners,
      isAccountEnabled: createResolveUserEnabled(sessions),
      vacuousMemoryReceipt: searchDiscovery.vacuousMemoryReceipt,
    }),
    // The databank and memory sweeps settle on it the way the `index` sweep does.
    targetSnapshot: embeddings.targetSnapshot,
    backfillMemory: (args) => chatCompose.backfill.memory(args),
    estimateMemoryBackfill: (args) => chatCompose.backfill.estimateMemory(args),
    // The memory admission gate's read — one hop to the ONE memory-config merge, never a second settings read.
    isMemoryEnabled: chatCompose.isMemoryEnabled,
    backfillGroupCharacters: (args) => chatCompose.backfill.groupCharacters(args),
    loadUserSettings: settings.loadUserSettings,
    // The ONE per-user freshness plane the background passes fan `corpusRecomputed` on at their terminals
    // (event-bus coverage survey §2.5/F6) — shared by discovery's five analytics kinds AND embeddings'
    // `index` sweep, which is why it is wired once here rather than per domain seam.
    emitUserEvent: publishUserEvent,
    // The BULK arm's announce audience (`ownerId: null`), bound behind the search-discovery seam. Homed in
    // discovery's persistence beside the four per-kind enumerations it unions; embeddings receives it as an
    // injected op rather than reaching across the domain line for the same query.
    listCorpusOwners: searchDiscovery.listCorpusOwners,
  });

  workloadBinding.bind(workloadContributions);

  const settingsComposedOps = createSettingsComposedOps(settings);

  const share = resources.use(
    createShareService({
      logger: deps.logger,
      relay: deps.share.relay,
      certificate: deps.share.certificate,
      certificateSetting: settingsComposedOps.certificateSetting,
      saveCertificateSetting: settingsComposedOps.saveCertificateSetting,
      publicBind: deps.share.publicBind,
      appPort: deps.share.appPort,
      enableSeating: createEnableShareSeating({
        seating: () => settings.getEffectiveConfig(),
        getAppSettingsWithOverrides: (params) => settings.getAppSettingsWithOverrides(params),
        updateAppSettings: async (params) => {
          await settings.updateAppSettings(params);
        },
        getOwnerUserId: () => sessions.getOwnerUserId(),
        resolvePrincipal: resolveHostPrincipal,
      }),
      requireOwner,
      requireAdmin,
      authMode,
      authModeSource: deps.authModeSource,
      ownerFallbackExported: deps.ownerFallbackExported,
      install: installKind(deps.env),
      ownerNeedsPassword: () => sessions.ownerNeedsPassword(),
      localSetupUrl: deps.share.localSetupUrl,
      publicAddresses: publicAddresses(authMode, allowedHostsInput(deps.env)),
      liveSocketCount: (userId) => sockets.liveSocketCount(userId),
      audit,
      now,
      serverRestart: deps.serverRestart,
      setOwnerPassword: (principal, password) => admin.resetPassword({ principal, userId: principal.userId, password }),
      ownerPasswordSignsIn: async (principal, password) => (await sessions.authenticate(principal.handle, password)) === principal.userId,
      editEnvFile: createEnvFileEditor(deps.envFilePath),
    }),
  );

  const services: Services = {
    admin,
    assets,
    automation,
    buddy,
    character,
    chat,
    connection,
    credentials,
    databank,
    discovery,
    imagery,
    notifications,
    persona,
    plugin,
    preset,
    refinery,
    regex: regexCompose.regex,
    rosterPreset,
    rpg,
    search,
    settings,
    share,
    stats,
    tag,
    workloads,
    worldInfo,
    wordLists,
  };

  // The ONE user seed (D263) boot + the app first-request hook share: the manifest's items, gated by the
  // account's seed ledger. Built here, after the roster presets it creates and the two seeders it drives.
  const seedContentEnabled = deps.env.SEED_CONTENT === "on";
  const contentSeeder = createUserContentSeeder({
    logger: deps.logger,
    enabled: () => seedContentEnabled,
    manifest: SEED_MANIFEST,
    seededKeys: createReadSeededKeys(db),
    recordSeeded: (userId, keys) => recordSeededItemKeys(db, userId, keys),
    legacyLatches: settingsComposedOps.legacyLatches,
    seedCharacter: (principal, handle) => characterSeeder.seedCard(principal, handle),
    seedPersona: createSeedPersonaWithCompletion({
      ensureSeeded: (principal) => personaSeeder.ensureSeeded(principal),
      isSeeded: settingsComposedOps.personaSeeded,
    }),
    findCharacter: createFindSeedCharacter((args) => character.findByHandle(args)),
    createRosterPreset: createSeedRosterPreset((args) => rosterPreset.create(args)),
    readWordList: readSeedWordList,
    createWordList: (params) => wordLists.create(params),
  });

  // The ONE example-plugin seeder instance boot + the app first-request hook share. It drives the REAL plugin
  // verbs under the RECEIVING USER's own Principal — never a synthetic installer and never a second install
  // path: the bundle meets the same unzip hardening, manifest validation and CAS store a hand upload meets,
  // and `install`'s own `(owner, slug)` collision refusal is the seeder's layer-2 idempotency.
  const pluginSeedOps = createPluginSeedOps({
    install: (args) => services.plugin.install(args),
    setGrant: (args) => services.plugin.setGrant(args),
    upgrade: (args) => services.plugin.upgrade(args),
    list: (args) => services.plugin.list(args),
    applyDistributedPlugins: (args) => services.plugin.applyDistributedPlugins(args),
  });
  const examplePluginSeeder = createExamplePluginSeeder({
    logger: deps.logger,
    packBundle: deps.showcaseBundles ?? packShowcaseBundle,
    install: pluginSeedOps.install,
    requestConsent: pluginSeedOps.requestConsent,
    upgrade: pluginSeedOps.upgrade,
    bundledVersion: createShowcaseVersionReader(readShowcaseManifest),
    listHeld: pluginSeedOps.listHeld,
    isSeeded: settingsComposedOps.isExamplePluginSeeded,
    markSeeded: settingsComposedOps.markExamplePluginSeeded,
    readSeededVersions: settingsComposedOps.readSeededPluginVersions,
    writeSeededVersions: settingsComposedOps.writeSeededPluginVersions,
  });
  const distributedPluginApplier = createDistributedPluginApplier({
    logger: deps.logger,
    apply: pluginSeedOps.apply,
    isApplied: settingsComposedOps.isDistributedPluginApplied,
    markApplied: settingsComposedOps.markDistributedPluginApplied,
  });

  stopAutomationWatcher = startAutomationWatcher(
    createAutomationWatcherEnv({
      automation,
      eventBus,
      chatEvents: liveBuses.chat,
      supervise: background.supervise,
      newOpaqueId,
    }),
  ).stop;
  liveBuses.chatOpen.setChatOpenTap((chatId) => {
    background.supervise(`automation:chat-opened:${chatId}:${newOpaqueId()}`, "automation.handleEvent", { eventType: "chatOpened", chatId }, () =>
      automation.handleEvent({ type: "chatOpened", chatId }),
    );
  });

  // biome-ignore lint/nursery/useDisposables: jobsLifetime adopts this exact owner for graph cancellation and joins; local await using would stop it before startup.
  const jobs = buildServiceJobs({
    logger: deps.logger,
    traces: deps.rings.traces,
    db,
    now,
    contributions: workloadContributions,
    isBoxOwner,
    isAccountEnabled: createResolveUserEnabled(sessions),
    audit,
    services,
    ownerId: deps.ownerId ?? null,
    timers,
    newOpaqueId,
    progress: workloadEvents,
    track: background.track,
    supervise: background.supervise,
  });
  jobsLifetime = jobs;

  const bugReportDiagnostics = createBugReportDiagnosticsRead(deps.env, deps.rings.logs);
  const trpcContext: ContextForRequest = (request) =>
    createContext({
      ...request,
      logger: deps.logger,
      traces: deps.rings.traces,
      liveBuses,
      services,
      rateLimit,
      presence,
      sockets,
      multiHumanCapable: multiHumanCapable(),
      bugReportDiagnostics,
      serverInstanceId: deps.serverInstanceId,
    });

  const lifetime = construction.move();
  return {
    startJobs: jobs.start,
    workloadEvents,
    liveBuses,
    onChatTurnEnded: chatTurnEnds(liveBuses.chat),
    egress,
    forwardJwtVerifier,
    [Symbol.asyncDispose]: () => lifetime.disposeAsync(),
    settleBackground: background.settle,
    supervise: background.supervise,
    newOpaqueId,
    services,
    trpcContext,
    multiHumanCapable,
    automation,
    sockets,
    sessions,
    embeddings,
    indexer,
    assets,
    exportService,
    portability,
    settleImportMemory,
    importWorldInfo,
    importCardScripts: regexCompose.importCardScripts,
    exportCurrentCard,
    workloadContributions,
    databankIngest,
    runtime,
    auditFailures: deps.audit.failures,
    childProcessEnv: deps.childProcessEnv,
    effectiveConfig,
    secretBox,
    contentSeeder,
    backgroundSeeder,
    examplePluginSeeder,
    distributedPluginApplier,
    rpgTrace,
    recallRecorder,
    chatRpgOps: chatCompose.rpgChatOps,
    signupInvites: chatCompose.signupInvites,
    seedUserConnections,
    detachEmbedReindex: (scope): void => {
      embedReindex.read().detachEmbedReindex(scope);
    },
    detachStaleSpaceReindex: (): void => {
      embedReindex.read().detachStaleSpaceReindex();
    },
    wireCaptureOn,
    wireCaptureScope: runtime.wireCapture,
  };
}
