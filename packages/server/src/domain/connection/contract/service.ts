// domain/connection/contract/service — the typed API surface: ConnectionContext (the DI bundle) +
// ConnectionService. Under the inference program (§3.3) this domain is THE FRONT DOOR over `@orb/inference`:
// resolution EXECUTES in the runtime, and every verb here is either a thin delegation (resolve · availability ·
// capabilities · catalogs · diagnostics · providers) or the writer of this domain's three tables
// (`user_connections`, `connection_bindings`, `provider_rows` — producer-owned). Every
// cross-feature dep arrives as an injected op, wired at the composition root; connection sideways-imports no
// sibling runtime.

import type { CredentialHealth } from "@orb/contracts/credentials";
import type { VectorScope } from "@orb/contracts/embeddings";
import type { Principal } from "@orb/contracts/identity";
import type {
  AdminProviderView,
  BindingView,
  CapabilityExplanation,
  CatalogRefreshOutcome,
  ConnectionBinding,
  ConnectionDraftCheck,
  ConnectionView,
  EmbedSpaceChangePreview,
  ModelListing,
  ProviderAuth,
  ProviderAvailability,
  ProviderId,
  ResolveChatCapabilityParams,
  ResolvedConnectionView,
  RoutableTask,
  Task,
  TokenizeResult,
  UserConnection,
  Wire,
} from "@orb/contracts/inference";
import type { AccountCredits, EndpointInspection, VerifyAuthResult } from "@orb/contracts/providers";
import type { SettingsKvPort } from "@orb/contracts/settings";
import type { WordStatusResult } from "@orb/contracts/word-lists";
import type { Db } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import type { BindingStore, ConnectionStore, InferenceRuntime, ProviderStore, ResolveOutcome, SnapshotStore } from "@orb/inference";
import type { ConnectionBindingId, PluginId, UserConnectionId, UserCredentialId, UserId } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { AuditEntry, Logger } from "#foundation/observability";
import type { ScopedEgress } from "#infra/network";
import type { RequireAdmin } from "#src/ports/admin.needs.ts";
import type { EmitUserEvent } from "#src/ports/character.needs.ts";
import type { PreviewTargetMoveOp, RuleOwnedBy, SyncTargetGenerationsOp } from "#src/ports/connection.needs.ts";
import type { AgentConnectionCatalog, BuddyRoleStanding, JudgeBuddyModelOp, ReleaseBuddyRoleOp, TaskAvailabilityOp } from "#src/ports/connection.ts";
import type { OwnedCredentialProvider, RecordProbeOutcomeOp, RelabelCredentialOp } from "#src/ports/credentials.ts";
import type { ResolveChatRolePresetParams, ResolvePresetPreviewOp } from "#src/ports/preset.needs.ts";
import type {
  AgentConnectionCatalogParams,
  ApplyServerFixParams,
  CatalogModelsParams,
  CheckConnectionDraftParams,
  ConnectionCapabilitiesParams,
  ConnectionDiagnosticParams,
  ConnectionExplainParams,
  CreateAdminProviderParams,
  CreateConnectionParams,
  DraftCatalogModelsParams,
  DropPluginProvidersParams,
  GetConnectionParams,
  ListAdminProvidersParams,
  ListBindingsParams,
  ListConnectionsParams,
  PreviewEmbedSpaceChangeParams,
  ProvidersAvailableParams,
  RefreshCatalogParams,
  RegisterPluginProvidersParams,
  RemoveAdminProviderParams,
  RemoveConnectionParams,
  ResolveTaskParams,
  SetBindingParams,
  TokenizeWordsParams,
  UpdateAdminProviderParams,
  UpdateConnectionParams,
  UseForEverythingParams,
  WordStatusParams,
} from "./params.ts";
import type { ConnectionCapabilityView } from "./results.ts";

/** The DI bundle the connection verbs close over (wired at the entry composition root). */
export interface ConnectionContext {
  readonly db: Db;
  readonly now: Clock;
  /** The operator's log: a preset preview names each axis the planner refused there, with its reasons. */
  readonly logger: Logger;
  readonly newConnectionId: () => UserConnectionId;
  readonly newBindingId: () => ConnectionBindingId;
  /** THE runtime (`createInferenceRuntime`) — resolution, catalogs, diagnostics and the registry execute there. */
  readonly runtime: InferenceRuntime;
  /** Which of these Word lists names the owner's library holds. Bound to the word-lists domain. */
  readonly heldWordLists: (ownerId: UserId, names: readonly string[]) => Promise<ReadonlySet<string>>;
  /** The params the owner's Chat-role turn sends outside any one room. Bound to the preset domain. */
  readonly resolveChatRolePresetParams: ResolveChatRolePresetParams;
  /** The owner's own stop strings, which every turn they host joins onto the preset's. Bound to the settings domain. */
  readonly resolveHostStops: (userId: UserId) => Promise<readonly string[]>;
  readonly audit: (entry: AuditEntry, at: number) => Promise<void>;
  /** The provider the caller's credential row was saved for, or undefined when it is not theirs. Bound to the credentials
   *  domain (only it reads its table). */
  readonly ownedCredentialProvider: OwnedCredentialProvider;
  /** Rename the caller's key from `from` to `to` when it still carries `from`. Bound to the credentials domain. */
  readonly relabelCredential: RelabelCredentialOp;
  /** Does any user's saved key, across every owner, still name this provider id? Bound to the credentials domain. Only
   *  the admin provider create asks, and only the yes or no leaves the credentials table. */
  readonly providerKeysHeld: (providerId: ProviderId) => Promise<boolean>;
  /** Is this rule the caller's (its author)? Bound to the automation domain. */
  readonly ruleOwnedBy: RuleOwnedBy;
  /** The tasks this plugin routes through its own grant (`pluginGrantTasks` of its declared capabilities),
   *  or `null` when the plugin is not the caller's or does not exist (collapsed). Bound to the plugin row. */
  readonly pluginGrantTasksOf: (pluginId: PluginId, userId: UserId) => Promise<readonly RoutableTask[] | null>;
  /** Whether this user may hold the buddy role now: the instance switch and their hatched buddy principal. Bound to
   *  the settings and sessions domains, read fresh per call. */
  readonly buddyRoleStanding: (userId: UserId) => Promise<BuddyRoleStanding>;
  /** The F12 write-time admission read (infra/network, over the published allowlist); a hostname is resolved. */
  readonly endpointAdmission: ScopedEgress["resolvedEndpointAdmission"];
  /** Whether a base URL names the owner's own loopback or private-network server (infra/network); a name the operator did not admit by name is resolved. */
  readonly localEndpoint: ScopedEgress["localEndpoint"];
  /** The ROW half of a probe (credentials domain): revoke / strike / clear + the throttle window. */
  readonly recordProbeOutcome: RecordProbeOutcomeOp;
  /** The embed-space trigger (§10-4): the caller's embed / imageEmbed space MAY have changed. Syncs the owner's stored
   *  targets against it, awaited by the write: a target that moves queues their rebuild, one that matches does not, and
   *  an encoder that does not make its stated width, or does not answer the probe, moves nothing and is returned for
   *  the write to undo and refuse. */
  readonly syncEmbedTargets: SyncTargetGenerationsOp;
  /** Prove a prospective encoder without changing the stored target. */
  readonly previewTargetMove: PreviewTargetMoveOp<AbortSignal>;
  /** How many vectors the owner has stored per scope (the embeddings domain's count), for the change preview. */
  readonly countOwnedVectors: (ownerId: UserId) => Promise<Readonly<Record<VectorScope, number>>>;
  /** The per-user freshness plane (`connectionsChanged`) — injected, never a sideways reach at the bus
   *  (D38, the house injected-emit pattern — refinery's `RefineryContext` precedent). Every persisting verb
   *  (`create` · `update` · `remove` · `setBinding` · `useForEverything`) calls it with the acting owner AFTER
   *  its durable write commits; the admin provider writes (`createAdminProvider` · `updateAdminProvider` · `removeAdminProvider`) call it for every enabled user, which is what makes a second tab/device's Connections pane reconcile at all
   *  (docs/work/0121). Fire-and-forget, `void`-returning and non-throwing by construction. */
  readonly emitUserEvent: EmitUserEvent;
  /** Every enabled account's id, for the admin provider writes: an admin row is deployment-wide, so each user's picker
   *  hears of it, not only the owners of a connection on it. Injected from the admin domain, which owns the account
   *  list; it takes the acting admin and is that domain's own admin-gated read. */
  readonly listEnabledUserIds: (admin: Principal) => Promise<readonly UserId[]>;
  /** The admin kernel's gate (`domain/admin` guard), injected: the admin provider verbs' layer-2 check, whose
   *  answer is the acting admin a created row records as its origin. */
  readonly requireAdmin: RequireAdmin;
}

export type ConnectionAssemblyContext = DbAssemblyInput<ConnectionContext>;

/** Connection rows and the runtime door. Only explicit wire projections omit executor credentials. */
export interface ConnectionService {
  /** Run a target-changing read only after this owner's binding/row probe has landed or been undone. */
  readonly withStableEmbeddingBinding: <T>(ownerId: UserId, read: () => Promise<T>) => Promise<T>;
  // ── delegations to the runtime (the turn path, the composer's pre-send gate, the pane's readouts)
  /** Trusted server resolution retains its credential; client reads use the credential-free projection. */
  readonly resolve: <T extends Task>(params: ResolveTaskParams<T>) => Promise<ResolveOutcome<T>>;
  readonly availability: TaskAvailabilityOp<AbortSignal>;
  /** The caller's OWN chat connection end-to-end, credential-free (`ResolvedConnectionView`). */
  readonly resolveChatCapability: (params: ResolveChatCapabilityParams & { readonly signal: AbortSignal }) => Promise<ResolvedConnectionView>;
  /** What the preset readout previews on the caller's own connection: the route a send would take, every offered route
   *  asked. */
  readonly resolvePresetPreview: ResolvePresetPreviewOp<AbortSignal>;
  readonly capabilities: (params: ConnectionCapabilitiesParams) => Promise<ConnectionCapabilityView>;
  /** The resolver's own per-fact record for one task: what a turn sends and which source decided each value. */
  readonly explain: (params: ConnectionExplainParams) => Promise<CapabilityExplanation>;
  /** Each word's tokens on the targeted connection's server, cached per (server, model, word). */
  readonly tokenizeWords: (params: TokenizeWordsParams) => Promise<TokenizeResult>;
  /** What a turn on the caller's Chat connection does with each word-list entry (D358), and which connection that is;
   *  no connection when the Chat role has no model. */
  readonly wordStatus: (params: WordStatusParams) => Promise<WordStatusResult>;

  // ── the user's rows
  readonly list: (params: ListConnectionsParams) => Promise<readonly ConnectionView[]>;
  readonly get: (params: GetConnectionParams) => Promise<ConnectionView>;
  readonly create: (params: CreateConnectionParams) => Promise<ConnectionView>;
  readonly update: (params: UpdateConnectionParams) => Promise<ConnectionView>;
  /** Saves on the connection the fix a refused turn offered: tightens what it states, never loosens it. */
  readonly applyServerFix: (params: ApplyServerFixParams) => Promise<ConnectionView>;
  readonly remove: (params: RemoveConnectionParams) => Promise<void>;

  // ── Model roles (`connection_bindings`)
  readonly listBindings: (params: ListBindingsParams) => Promise<readonly BindingView[]>;
  readonly setBinding: (params: SetBindingParams) => Promise<ConnectionBinding>;
  readonly useForEverything: (params: UseForEverythingParams) => Promise<readonly ConnectionBinding[]>;
  /** Delete the user's buddy role binding row, so a deleted buddy leaves none behind (D362). The buddy domain's delete
   *  calls it; nothing else does. */
  readonly releaseBuddyRole: ReleaseBuddyRoleOp;
  /** Judge a row for the buddy role as {@link ConnectionService.setBinding} would, writing nothing: the buddy's hatch
   *  asks it before it provisions the buddy the binding needs. */
  readonly judgeBuddyModel: JudgeBuddyModelOp;
  /** Would this pending change move the caller to a new embedding generation, and how much would it rebuild?
   *  Read-only: the pane asks before writing, so the user can confirm an index rebuild. */
  readonly previewEmbedSpaceChange: (params: PreviewEmbedSpaceChangeParams) => Promise<EmbedSpaceChangePreview>;

  // ── catalogs
  readonly catalogModels: (params: CatalogModelsParams) => Promise<ModelListing>;
  readonly draftCatalogModels: (params: DraftCatalogModelsParams) => Promise<ModelListing>;
  readonly refreshCatalog: (params: RefreshCatalogParams) => Promise<CatalogRefreshOutcome>;

  // ── diagnostics (every one against ONE of the caller's rows)
  readonly probe: (params: ConnectionDiagnosticParams) => Promise<CredentialHealth>;
  readonly accountCredits: (params: ConnectionDiagnosticParams) => Promise<AccountCredits>;
  readonly verifyAuth: (params: ConnectionDiagnosticParams) => Promise<VerifyAuthResult>;
  readonly inspectEndpoint: (params: ConnectionDiagnosticParams) => Promise<EndpointInspection>;

  // ── providers (the registry: built-ins ∪ `provider_rows`)
  readonly providersAvailable: (params: ProvidersAvailableParams) => Promise<readonly ProviderAvailability[]>;
  readonly registerPluginProviders: (params: RegisterPluginProvidersParams) => Promise<void>;
  readonly dropPluginProviders: (params: DropPluginProvidersParams) => Promise<void>;

  // ── admin provider rows (deployment-wide definitions; every verb gates on `requireAdmin`)
  readonly listAdminProviders: (params: ListAdminProvidersParams) => Promise<readonly AdminProviderView[]>;
  readonly createAdminProvider: (params: CreateAdminProviderParams) => Promise<AdminProviderView>;
  readonly updateAdminProvider: (params: UpdateAdminProviderParams) => Promise<AdminProviderView>;
  /** Connections on a removed row stay, reading `no-connection` with the list's "Provider unavailable" state. */
  readonly removeAdminProvider: (params: RemoveAdminProviderParams) => Promise<void>;

  // ── what an agent acting for the caller may know (each reads no network and no credential)
  /** Judge an agent's draft of a new connection by the create door's own rules that read no network. */
  readonly checkDraft: (params: CheckConnectionDraftParams) => Promise<ConnectionDraftCheck>;
  /** The providers the caller may use and the caller's connections, with nothing secret or dialed. */
  readonly agentCatalog: (params: AgentConnectionCatalogParams) => Promise<AgentConnectionCatalog>;
}

/** A provider definition's routes and its sign-in, the pair a key's runtime directory scope is read from. */
export interface ClaimedProviderSignIn {
  readonly routes: readonly { readonly wire: Wire }[];
  readonly auth: ProviderAuth;
}

/** Runtime persistence ports; the snapshot adapter delegates storage to the settings owner. */
export interface ConnectionPorts {
  readonly connections: ConnectionStore;
  readonly bindings: BindingStore;
  readonly providerStore: ProviderStore;
  readonly snapshotStore: SnapshotStore;
  /** The leading route's wire and the sign-in of the definition an owner claimed for a plugin provider id, served or
   *  tombstoned; the registry serves only enabled installs, so the credentials domain reads a disabled plugin
   *  provider's sign-in here. */
  readonly claimedProviderSignIn: (providerId: ProviderId, ownerId: UserId) => Promise<ClaimedProviderSignIn | undefined>;
  /** The owner's connections that sign in with one key: the rows whose endpoint lists the credentials domain releases
   *  when that key is replaced or removed. */
  readonly connectionsOnCredential: (ownerId: UserId, credentialId: UserCredentialId) => Promise<readonly UserConnection[]>;
}

export interface ConnectionPortsDeps {
  readonly db: Db;
  readonly now: Clock;
  readonly catalogSettings: SettingsKvPort;
}

/** What the domain's `WorkloadContribution` factory needs from the composition root (`refresh-model-catalog`). */
export interface ConnectionWorkloadDeps {
  readonly connection: Pick<ConnectionService, "refreshCatalog">;
}
