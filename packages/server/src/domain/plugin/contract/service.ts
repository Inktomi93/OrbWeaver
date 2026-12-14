// domain/plugin/contract/service — the typed API surface: the infra seam TYPE the domain declares for the
// sandbox runtime (`PluginHostPort` — `domain/plugin` imports only types from `#infra/plugin-host`; the runtime is wired
// upward at compose), the resident-instance registry the lifecycle owns, the DI bundle (`PluginContext`), and
// the `PluginService` surface including inline `runSnippet`. Every cross-tier value is a declared type here; the
// runtime is assembled at the composition root (one-directional flow: transport → domain/plugin →
// infra/plugin-host → nothing).

import type { StoredAsset } from "@orb/contracts/assets";
import type { Principal } from "@orb/contracts/identity";
import type { ProviderDef } from "@orb/contracts/inference";
import type {
  DistributedPluginView,
  ListPluginRecipients,
  ListPluginUserHandles,
  PluginBridge,
  PluginBundleAssetView,
  PluginBundleReview,
  PluginCapability,
  PluginCommandView,
  PluginDisplayTransformView,
  PluginFanoutResult,
  PluginFrameBody,
  PluginInstance,
  PluginInstanceCreateData,
  PluginLogView,
  PluginMacroView,
  PluginReachWidening,
  PluginSurfaceState,
  PluginSurfaceView,
  PluginToastLevel,
  PluginUiOutcome,
  PluginView,
  ReadPluginBundleBytes,
  ReadPublishedPluginBundle,
  ResolvePluginChatAuthority,
  SnippetResult,
} from "@orb/contracts/plugin";
import type { Db } from "@orb/db";
import type { AssetId, ChatId, PluginId, UserId } from "@orb/kit/ids";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import type { Logger } from "#foundation/observability";
import type { PluginGitSource, ScopedEgress } from "#infra/network";
import type { ProcessPluginHost } from "#infra/plugin-host";
import type { ReapAssetsOp } from "#src/ports/assets.ts";
import type { PluginTrialOutcome } from "#src/ports/plugin.needs.ts";
import type {
  PluginBelts,
  PluginHostOps,
  PluginIdentity,
  PluginInvocationWork,
  PluginInvokeHandler,
  PluginRegistrationHandle,
  SnippetGate,
  UiHostCallGate,
} from "./ops.ts";
import type {
  ApplyDistributedPluginsParams,
  CheckForUpdatesParams,
  GetBundleBySlugParams,
  GetBundleParams,
  GetFrameAssetParams,
  GetFrameBodyParams,
  GetLogBySlugParams,
  GetPluginLogParams,
  GetSurfaceStateParams,
  GetUiBundleParams,
  InstallForAllUsersParams,
  InstallFromGitParams,
  InstallFromUrlParams,
  InstallOrUpgradeParams,
  InstallPluginParams,
  InvokeUiActionParams,
  InvokeUiCommandParams,
  ListBundleAssetsParams,
  ListCommandsParams,
  ListDisplayTransformsParams,
  ListDistributedPluginsParams,
  ListMacrosParams,
  ListPluginsParams,
  ListSurfacesParams,
  PreviewFromGitParams,
  PreviewFromUrlParams,
  PreviewStoredUpgradeParams,
  ReportUiCrashParams,
  ReviewBundleParams,
  RunSnippetParams,
  SetPluginEnabledParams,
  SetPluginGrantParams,
  TransformForDisplayParams,
  TrialRunParams,
  UiHostCallParams,
  UninstallForAllUsersParams,
  UninstallPluginParams,
  UpgradeFromShowcaseParams,
  UpgradeFromStoredGitParams,
  UpgradeFromStoredUrlParams,
  UpgradePluginParams,
} from "./params.ts";
import type {
  DistributedPluginApplication,
  PluginBundleBytes,
  PluginBundleFiles,
  PluginDisplayTransformResult,
  PluginFrameAsset,
  PluginGitPreview,
  PluginStoredUpgradePreview,
  PluginUiHostCallResult,
  PluginUpdateCheck,
  PluginUrlPreview,
} from "./results.ts";

/** The input to `createInstance`: the guest source + its durable re-reader + the confirmed grants + the
 *  authority-agnostic membrane BRIDGE the domain built (per-installer: `substrate/bridge.ts` closes global-vars over the installer
 *  and passes chat ops through) + the activation-run chat scope + the optional budget override. The domain
 *  gated the invocation-chat-context (`can(installer,"read",chat)`) + folded host-authority into `grants` /
 *  `chat.canWrite` BEFORE this call — infra is authority-blind (a plugin can never exceed its installer).
 *  `chat` is `null` for an installed plugin's registration-only `main.js`; set for a snippet run. Constructed
 *  ONCE at the trust boundary, never guest-supplied. The durable `main.js` re-reader is required here: every
 *  domain activation is an installed plugin, which the host wakes cold from it. */
export interface CreateInstanceInput
  extends PluginInstanceCreateData,
    Required<Pick<Parameters<ProcessPluginHost["createInstance"]>[0], "reloadMainJs" | "owner">>,
    Pick<Parameters<ProcessPluginHost["createInstance"]>[0], "readsOnly"> {
  readonly bridge: PluginBridge;
}

/** The outcome of an activation run: a healthy resident instance, OR a contained activation failure
 *  (a `main.js` throw, an unserved `orb.host(2)`, a budget blow) surfaced as data — NEVER a partial activation
 *  (registrations from a failed run are discarded). `log` carries the activation-run host.log lines (the
 *  `last_error` context + the log ring's first fill). */
export type CreateInstanceOutcome =
  | { readonly ok: true; readonly instance: PluginInstance }
  | { readonly ok: false; readonly error: string; readonly log: readonly PluginLogView[] };

/** The infra seam the sandbox runtime implements (`infra/plugin-host`'s front door). `domain/plugin`
 *  DRIVES it; the port never sees a DB row. TYPED here; the createInstance/invoke bodies (host-fn wiring
 *  over the `Sandbox`) live in infra. */
export interface PluginHostPort {
  /** Boot a guest instance, install the realm, run `main.js` under the invocation budget, collect its
   *  registrations. Activation failure is contained → `ok:false` (the host process is never fatal). */
  readonly createInstance: (input: CreateInstanceInput) => Promise<CreateInstanceOutcome>;
  /** Invoke a collected guest handler (a tool/transform/event callback) with JSON-encoded args under the
   *  per-invocation budget. `chat` sets the handler's invocation-chat scope (a resident tool runs in the
   *  chat it was called from — the domain resolves read/host authority before threading it; `null` = no scope).
   *  `phase` `display` is a query's call, whose host calls may only read. `cascadeDepth` is how many cascade levels
   *  deep the call runs; only a delivery a plugin's own command caused passes one, and every other call runs at 0. */
  readonly invoke: ProcessPluginHost["invoke"];
  /** Run an inline snippet: a FRESH transient instance, run once as the caller under the 5 s wall, then
   *  disposed — no residency. The fixed capability profile + the admitted chat scope are the domain's; the port
   *  returns the drained log + a contained `error` (a snippet crash is data, never a resident-crash counter).
   *
   *  A RUN THAT NEVER STARTED IS A THROW, not a result: the port holds its own PROCESS-wide concurrent-snippet
   *  admission (a snippet mints the same 32 MiB guest context an activation does, and {@link SnippetGate} bounds
   *  one USER, not the process), and refuses over it with a CONFLICT-class error — retryable the moment a slot
   *  frees, exactly like the per-user ceiling. Every field of `SnippetResult` describes a run that DID happen,
   *  so a refusal has no honest spelling in it. */
  readonly runSnippet: ProcessPluginHost["runSnippet"];
  /** A snapshot COPY of the instance's RUNTIME host.log ring: the activation drain, every later invocation's,
   *  AND whatever a floated continuation logged between invocations (picked up on this read), oldest-
   *  first, bounded and evicted from the front by the port. IN-MEMORY and per resident instance
   *  (`ASSUMES(single-replica)`) — a restart or a deactivate→activate cycle resets it. It is a recent-activity
   *  view for the owner, NOT an audit log of record: derive nothing security-load-bearing from what it contains
   *  or from what it is missing. */
  readonly readLog: ProcessPluginHost["readLog"];
  /** Log a failure the instance's guest caused, per call, on that instance's server-log window: a guest picks how often
   *  it fails, so a line it can repeat goes here and never straight to the logger. */
  readonly logFailure: ProcessPluginHost["logFailure"];
  /** Whether a rejection is the host ending the invocation, which a caller's cancel never excuses (D347). */
  readonly isInvocationEnded: ProcessPluginHost["isInvocationEnded"];
  /** Whether a rejection is the host refusing a call it could not serve. */
  readonly isHostUnavailable: ProcessPluginHost["isHostUnavailable"];
  /** Tear down the instance (disposes the guest context + all realm handles). Idempotent-safe. */
  readonly dispose: ProcessPluginHost["dispose"];
}

/** What activation needs off the row (owner is `caller`) — never the whole DB row (the port never sees one).
 *  Homed here (not `activation/activate.ts`) so the verb factories import the seam type from a type home. */
export interface ActivateInput {
  readonly caller: Principal;
  readonly pluginId: PluginId;
  readonly bundleAssetId: AssetId;
  readonly grants: readonly PluginCapability[];
  /** The declared reach this activation must WITHHOLD — what a standing re-consent asks for and the owner has not
   *  answered. Activation subtracts it from the re-validated manifest (`consentedNetHosts`, `consentedProviders`,
   *  and the automation opt-in), so reach can only ever be NARROWER than the manifest and never wider: it is still
   *  DERIVED from the validated bundle, never caller-supplied. Required, not optional, on purpose — a new
   *  activation site must state its consent fact rather than inherit full reach by forgetting a field. */
  readonly withheld: UnansweredReach;
}

/** The reach a pending re-consent asks for beyond what the owner answered: the widening fields other than
 *  capabilities, whose unanswered half the grant already holds. Persisted on the row as the `widened_*` columns. */
export type UnansweredReach = Omit<PluginReachWidening, "capabilities">;

/** Activation result — success (resident + enabled), or a contained failure whose detail is on the errored row. */
export type ActivateOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** What a re-consent answered: the row as it now stands, and the activation THIS call drove (`null` when it drove
 *  none, i.e. the row was off and the caller did not ask to enable it). The outcome is the one typed answer to "did
 *  it start, and if not why"; the row's status and `lastError` are that outcome's persistence, not a second source. */
export interface SetGrantResult {
  readonly view: PluginView;
  readonly activation: ActivateOutcome | null;
}

/** The activation factories the lifecycle verbs (upgrade/setEnabled/uninstall) drive — built once per service
 *  over the shared registry and injected (the imagery verb-to-verb dep pattern). */
export interface ActivationDeps {
  readonly activate: (input: ActivateInput) => Promise<ActivateOutcome>;
  readonly deactivate: (pluginId: PluginId) => Promise<void>;
}

/** The connection domain owns provider persistence and the validated runtime registry. Plugin lifecycle only
 * declares when one installed plugin's manifest contributions become authoritative or cease to be so. */
export interface PluginProviderLifecycle {
  readonly activate: (rows: readonly ProviderDef[], origin: { readonly pluginId: PluginId; readonly pluginName: string }) => Promise<void>;
  readonly deactivate: (pluginId: PluginId) => Promise<void>;
}

/** The crash-policy surface the invocation loop drives (auto-disable posture). Homed here (not
 *  `activation/crash-policy.ts`) so the `activate` factory imports the seam type from the domain's type home —
 *  the factory `createCrashPolicy` stays in activation/, this is only its shape. */
export interface CrashPolicy {
  /** Record one guest-invocation crash: bump the counter + the detail; at the threshold auto-disable +
   *  deactivate + notify the installing OWNER (`recipientUserId` — the `plugin-disabled` NotificationEvent,
   *  ids-only, deep-links the owner's plugin surface). */
  readonly recordCrash: (args: { readonly pluginId: PluginId; readonly recipientUserId: UserId; readonly error: string }) => Promise<void>;
  /** A clean invocation resets the consecutive-crash counter. */
  readonly recordCleanRun: (pluginId: PluginId) => Promise<void>;
}

/** One resident enabled plugin: its live instance + the registrar handles (`deactivate`/`uninstall`
 *  `unregister`s each — no ghost registrations) + the crash-policy'd invoker. */
interface ResidentPlugin {
  readonly instance: PluginInstance;
  readonly handles: readonly PluginRegistrationHandle[];
  /** The per-plugin crash-counting invoker activation built (the SAME closure the registrars drive): a UI
   *  action re-enters the surface's `onAction` through THIS so a throwing handler bumps `consecutive_crashes`
   *  (3-strike auto-disable) exactly like a tool/transform/event handler does. */
  readonly invoke: PluginInvokeHandler;
  /** The invoker a query path uses: it logs a failure and never touches the crash counter, so a read writes no
   *  plugin state. A display transform re-enters through this. */
  readonly invokeForRead: PluginInvokeHandler;
}

/** The in-process resident-instance registry the lifecycle owns (`ASSUMES(single-replica)` — the enabled-index
 *  precedent). Created once per service; enable adds, disable/uninstall unregisters + disposes + removes. */
export type PluginRegistry = Map<PluginId, ResidentPlugin>;

/** The host.log lines of each plugin's LAST failed activation, so an errored plugin (which has no resident ring) still tells its
 *  owner what it logged before it stopped. Created once per service beside {@link PluginRegistry} (`ASSUMES(single-replica)`, a
 *  restart wipes it); the next activation attempt replaces the entry and a healthy one removes it. */
export type PluginFailedActivationLogs = Map<PluginId, readonly PluginLogView[]>;

/** The in-memory UI-surface STATE plane (`host.ui.setState` writes; `plugin.getSurfaceState` reads —
 *   U1). Minted ONCE per service at compose (the resident-registry / suggestion-store
 *  precedent), `ASSUMES(single-replica)`, respawn wipes. The FACTORY (`createPluginSurfaceStateStore`) lives in
 *  `substrate/surface-state.ts` (the SnippetGate/NotifyFloor convention: seam TYPE in contract, factory in
 *  substrate). Keyed by pluginId + surfaceId + the OPTIONAL chatId (the room dimension); cleared
 *  per-plugin on deactivate.
 *
 *  THE `chatId` AXIS IS A KEY, NOT A FILTER. `null` and a chat id name DIFFERENT rows, and neither falls back
 *  to the other: a plugin that publishes room-wide and a plugin that publishes per-room are making different
 *  statements ("this is my latest reading" vs "this is this room's reading"), and silently serving the shared
 *  row to a room-scoped read would make the second statement a lie the moment a plugin did both. A read that
 *  finds nothing returns `null`, which the anchored fan-out already treats as "stay silent" (§4.9). */
export interface PluginSurfaceStateStore {
  /** Replace the whole state for one surface (`chatId: null` = the plugin-wide row). THROWS over the 16 KiB
   *  serialized cap (a rejected guest promise upstream) rather than storing a truncated object the renderer
   *  would bind by path, and THROWS over the per-plugin key cap (see the factory). */
  readonly set: (pluginId: PluginId, surfaceId: string, chatId: ChatId | null, state: Record<string, unknown>) => void;
  /** The surface's published state for that exact key, or `null` when nothing has been published (the renderer
   *  binds `null` to each node's fallback; the room fan-out renders nothing at all). */
  readonly get: (pluginId: PluginId, surfaceId: string, chatId: ChatId | null) => Record<string, unknown> | null;
  /** Drop every surface's state for one plugin, ACROSS EVERY ROOM — the deactivate/uninstall sweep (no ghost
   *  state; a per-room row is still that plugin's row). */
  readonly clearForPlugin: (pluginId: PluginId) => void;
}

/** The in-memory per-plugin UI OUTBOX — where `host.ui.toast` and
 *  `host.ui.openDialog` land and where the two invoke verbs drain them onto the round-trip's outcome. The
 *  surface-state plane's sibling in every respect: minted ONCE per service at compose, `ASSUMES(single-replica)`,
 *  respawn wipes, cleared per-plugin on deactivate. FACTORY: `substrate/ui-outbox.ts` (the SnippetGate/NotifyFloor
 *  convention — seam TYPE here, factory in substrate).
 *
 *  The channel choice is the security property, not plumbing: because the ONLY way an item leaves this store is
 *  the outcome of a client-initiated `invokeUiAction`/`invokeUiCommand`, a plugin cannot raise a modal or a toast
 *  at a person who did not just act on it. A spontaneous open has no path to travel on. */
export interface PluginUiOutbox {
  /** Stamp the plugin's NAME as the attribution prefix, cap the body, claim the per-plugin toast cooldown, and
   *  queue it. THROWS when the cooldown refuses (→ a rejected guest promise: a plugin over its floor is told). */
  readonly pushToast: (plugin: PluginIdentity, level: PluginToastLevel, message: string) => void;
  /** Record an ask to open one of this plugin's `dialog` surfaces. LAST WRITE WINS; the id is resolved against
   *  the resident instance by the draining verb, never here. */
  readonly requestDialog: (pluginId: PluginId, surfaceId: string) => void;
  /** Take and clear everything queued for one plugin — called by the invoke verbs after the guest returns. */
  readonly drain: (pluginId: PluginId) => PluginUiOutcome;
  /** Drop one plugin's whole outbox — the deactivate/uninstall sweep (no ghost chrome outlives a disabled plugin). */
  readonly clearForPlugin: (pluginId: PluginId) => void;
}

/** The injected-op bundle every plugin verb closes over, assembled at the composition root. */
export interface PluginContext {
  readonly logger: Logger;
  /** The process background-work lifetime: a detached delivery has no caller, so shutdown is its one cancel. */
  readonly backgroundSignal: AbortSignal;
  readonly scheduleTimeout: ScheduleOp;
  readonly db: Db;
  readonly now: Clock;
  readonly newPluginId: () => PluginId;
  // NO `can` SEAM, and that is the design (D147). A plugin is USER-SCOPED: anyone installs for themselves,
  // every management verb loads its row through the owner-scoped `getById(db, caller.userId, pluginId)`, and
  // that load IS the whole authority decision. There is no global-role factor to consult, so injecting the
  // `can()` kernel here would be a seam nothing asks — and a tempting one to answer WRONG, because the
  // obvious "admins may manage any row" branch would run one user's untrusted guest bundle under another
  // user's identity (the bridge and the PL-C ceiling both close over the ENABLING caller). The admin-gated
  // SERVER-WIDE path is the separate `PluginDistributionDeps` fan-out: it publishes one bundle, then invokes
  // the ordinary install for each recipient under that recipient's Principal. Every copy lands disabled,
  // ungranted, and consent-pending; distribution grants no cross-owner management or data access (D147).
  /** The per-user CAS ops the bundle bytes ride: `store` (kind fixed `"plugin"`), the owner-gated `readBytes`
   *  (activation re-reads + re-parses — "re-validated on load"), and `reapOrphans` (uninstall reaps the bundle
   *  asset AFTER the row's FK reference is deleted — the RESTRICT/`reapIfOrphan` posture). */
  readonly assets: {
    readonly store: (caller: Principal, bytes: Uint8Array, mime: string) => Promise<StoredAsset>;
    readonly readBytes: ReadPluginBundleBytes;
    readonly reapOrphans: ReapAssetsOp;
  };
  /** Fetch a plugin bundle's bytes at a caller-supplied URL through the EGRESS GUARD (U8,
   *  seam 15 — the URL-install funnel). Wired at compose to `infra/network`'s `fetchPluginBundle`: `safeFetch`
   *  with the arbitrary-URL (`ANY_HOST`) posture — https-only, per-hop private-range/IP-literal denial (the SSRF
   *  wall), a redirect budget, and a byte cap that bounds the download BEFORE `parseBundle` ever sees it. NEVER a
   *  bare `fetch`. It THROWS on any refusal/non-2xx/network error (the domain never branches on why —
   *  the `fetchWebDocument`→`ScrapeFailedError` precedent — and asks infra only whether the firewall already recorded
   *  the block). `domain/plugin/context.ts` replaces this op with its guarded form when it builds
   *  the context, so every URL verb sees each throw collapsed to a single leak-free {@link PluginBundleFetchError}. */
  readonly fetchBundle: ScopedEgress["fetchPluginBundle"];
  /** Git I/O stays in outer tiers; the domain retains lifecycle and install policy. */
  readonly gitSource: Readonly<Pick<PluginGitSource, "clone" | "head">>;
  /** The SHOWCASE bundles this build ships — the SECOND byte source an update can come from, beside
   *  `fetchBundle`'s remembered URL. Injected rather than imported for the same reason every other byte source
   *  is: `@orb/showcase-plugins` reads its bundles off DISK (`node:fs`), and this op reaches those files through
   *  the injected port, never a filesystem import of its own. Wired at compose to
   *  that package's `packShowcaseBundle`/`readShowcaseManifest` — the SAME reader the boot seeder's
   *  `packBundle`/`bundledVersion` ops use, so an update offered here and an auto-upgrade at boot can never
   *  disagree about what ships.
   *
   *  `slugs` is the SYNC half, and it has to be: `toPluginView` is a pure projection and decides
   *  `updateSource: "showcase"` from it on every read. `bundle`/`version` answer `null` for a slug this build
   *  ships nothing for, which is the same absence the seeder's ops report. */
  readonly showcase: {
    readonly slugs: ReadonlySet<string>;
    readonly bundle: (slug: string) => Promise<Uint8Array | null>;
    readonly version: (slug: string) => Promise<string | null>;
  };
  readonly host: PluginHostPort;
  readonly ops: PluginHostOps;
  /** The UI-surface state plane — the read verb (`getSurfaceState`) reads it and
   *  deactivate/uninstall clears it. Written by the compose-side `ops.ui.setState` (the same store instance,
   *  shared by construction). Minted ONCE at compose (`createPluginSurfaceStateStore`). */
  readonly surfaceState: PluginSurfaceStateStore;
  /** The UI OUTBOX — the invoke verbs drain it onto their outcome and
   *  deactivate/uninstall clears it. Written by the compose-side `ops.ui.toast`/`ops.ui.openDialog` (the same
   *  store instance, shared by construction). Minted ONCE at compose (`createPluginUiOutbox`). */
  readonly uiOutbox: PluginUiOutbox;
  /** The snippet gate: resolve the caller's leak-free read/host authority for a chat. Caller-in-params
   *  (the injected-op-caller-gate rule); a foreign/unknown chat yields `{false,false}` — no existence oracle.
   *  Injected at compose (the domain never imports chat) — `loadPresentRole` under the caller. */
  readonly resolveChatAuthority: ResolvePluginChatAuthority;
  /** The process-wide capability BELTS every bridge closes over — the `notify` 60 s per-(plugin, chat)
   *  cooldown (02 §2), plus the separate `net.fetch`, `net.fetchAsset`, `llm.quiet`, and `search.query`
   *  hourly ceilings for egress and hosted credential spend.
   *  All are process-wide state, so all are minted ONCE at compose and shared by every activation, exactly
   *  like the resident registry; the bridge claims the relevant one before each guarded op. Bundled because
   *  positional floors would make the seam harder to read. */
  readonly belts: PluginBelts;
  /** The per-user concurrent-snippet ceiling — process-wide state, minted ONCE at compose
   *  (`createSnippetGate`) exactly like the notify floor. `runSnippet` claims a slot for the duration of the run.
   *  It is the ONLY belt on the member-reachable path that speaks in CONCURRENCY; the transport bucket speaks in
   *  requests-per-minute and cannot bound how many contexts one member pins at once. */
  readonly snippetGate: SnippetGate;
  /** The per-plugin CONCURRENCY belt on `plugin.uiHostCall` (U4) — process-wide state, minted ONCE at compose
   *  (`createUiHostCallGate`) exactly like the snippet gate and the notify floor. It mirrors the server guest's
   *  `HOST_CALLS_IN_FLIGHT_MAX`: the transport's rate bucket bounds calls per WINDOW and structurally cannot
   *  bound how many are RUNNING, which is what a re-rendering scripted surface can turn into a flood. */
  readonly uiHostCallGate: UiHostCallGate;
}

/** Activation binds every resident handler to the service's owned invocation lifetime. */
export interface PluginActivationContext extends PluginContext {
  readonly invocations: Pick<PluginInvocationWork, "run">;
}

/** Closing the process view unregisters residents without changing durable enablement or consent. */
export interface OwnedPluginService extends PluginService, AsyncDisposable {}

/** The deps the SERVER-WIDE DISTRIBUTION verbs close over — a SEPARATE bundle from {@link PluginContext},
 *  and that separation is the whole point (D147 clause (a)).
 *
 *  The per-row management verbs still have no `can` seam and must never grow one: their authority question is
 *  "is this row yours", the owner-scoped load answers it, and an "admins may manage any row" branch would run
 *  one user's untrusted guest bundle under another user's identity. Distribution asks a DIFFERENT question —
 *  "may this caller publish to the deployment" — which is a global-role question and has no per-row answer.
 *  So the gate arrives here, scoped to the two verbs that need it, instead of widening the context every verb
 *  shares. `requireAdmin` (not the general `can`) is what gets injected for the same reason: the narrowest
 *  seam that answers the one question.
 *
 *  WHY THE ADMIN VERB IS SAFE WHERE AN ADMIN ANY-ROW BRANCH IS NOT: publishing only MINTS disabled,
 *  zero-grant, consent-pending rows. It runs no guest code, spends no credential, and never touches an
 *  existing row's consent or status — the recipient's own enable is still the only act that executes
 *  anything, and it still runs as them. */
export interface PluginDistributionDeps {
  /** The global-admin gate (`domain/admin`'s `requireAdmin` — `can(caller,"admin",{kind:"global"})`), injected
   *  at compose because a domain may not sideways-import another. THROWS `DomainForbiddenError` on a
   *  non-admin, which is the right shape here and not a leak: the distribution set is deployment policy, not
   *  an owned entity, so there is no existence to oracle (the `admin.*` router posture). */
  readonly requireAdmin: (caller: Principal) => void;
  /** Every user a fan-out reaches, as a resolved `Principal` — minted at the ENTRY seam (only entry mints a
   *  Principal, the constitution) through the same row→Principal resolver the frozen-host bridge uses, so a
   *  recipient's role/enabled state is a ROW READ and never invented. Scoped to HUMAN accounts at compose: an
   *  agent row is not a person who can consent, and consent is the whole posture a distributed copy lands in.
   *
   *  It takes the ACTING admin because the enumeration itself is an admin read (`admin.listUsers`, which
   *  re-gates) — the recipient list is never obtained on nobody's authority. */
  readonly listRecipients: ListPluginRecipients;
  /** Every account's handle, so the distribute list can name its publisher. Admin-gated at compose for the same reason as {@link PluginDistributionDeps.listRecipients}: the enumeration is `admin.listUsers`. */
  readonly listUserHandles: ListPluginUserHandles;
  /** The PUBLISHED bundle's bytes by asset id. Deliberately NOT `ctx.assets.readBytes`: this read is
   *  cross-owner by construction (the bytes belong to the publishing admin; the recipient is someone else),
   *  and it is legitimate for exactly one reason — the id never comes from a caller, it comes from the
   *  distribution record an admin wrote. The recipient's own install then stores its OWN CAS copy (D21: no
   *  shared bytes), so nothing cross-owner survives the call. */
  readonly readPublishedBundle: ReadPublishedPluginBundle;
}

/** The two REAL per-user verbs a fan-out drives, passed as functions (the `ActivationDeps` verb-to-verb
 *  precedent) rather than the whole service, so the distribution path cannot reach a verb it has no business
 *  calling — notably `setEnabled`, which is the one act D147 clause (b) forbids performing for someone. */
export interface DistributionInstallDeps {
  readonly install: PluginService["install"];
  readonly setGrant: PluginService["setGrant"];
}

/** The plugin lifecycle surface, incl. `runSnippet` (the inline mode). */
export interface PluginService {
  /** Unzip+validate the bundle → grant ⊆ declared → store bytes in the CAS → `disabled` row. */
  readonly install: (params: InstallPluginParams) => Promise<PluginView>;
  /** Replace the bundle for an installed plugin (slug must match; downgrade refused; new caps ⇒ disabled). */
  readonly upgrade: (params: UpgradePluginParams) => Promise<PluginView>;
  readonly previewFromGit: (params: PreviewFromGitParams) => Promise<PluginGitPreview>;
  readonly installFromGit: (params: InstallFromGitParams) => Promise<PluginView>;
  readonly upgradeFromStoredGit: (params: UpgradeFromStoredGitParams) => Promise<PluginView>;
  /** Fetch a bundle at a URL through the egress guard and return its manifest plus exact-byte SHA-256 for the
   *  consent screen (U8, seam 15). Read-only; SELF-authority; a fetch failure is a leak-free
   *  {@link PluginBundleFetchError}, a bad zip a `ManifestInvalidError` — same funnel as a file install. */
  readonly previewFromUrl: (params: PreviewFromUrlParams) => Promise<PluginUrlPreview>;
  /** Fetch a bundle at a URL through the egress guard, require its SHA-256 to match the consented preview, then
   *  run it through the SAME funnel + consent as a file install (delegates to {@link install}). SELF-authority
   *  — mints the caller's own row. */
  readonly installFromUrl: (params: InstallFromUrlParams) => Promise<PluginView>;
  /** AUTO UPDATE-CHECK (U8 2b — the thing ST's loader does): for the caller's OWN `url`-origin plugins, re-fetch
   *  each remote bundle through the same egress guard and return exact-byte identity with a newer version.
   *  BATCH + SELF-scoped (no id); a
   *  file install is absent from the result (nothing to check), a fetch/parse failure is a leak-free
   *  `unreachable`. Read-only — nothing persists. */
  readonly checkForUpdates: (params: CheckForUpdatesParams) => Promise<readonly PluginUpdateCheck[]>;
  /** TRUE ONE-CLICK UPGRADE (U8 2b): re-fetch from the plugin's REMEMBERED `source_url` (re-paste-free) and run
   *  it through {@link upgrade} — the reach-widening→disabled wall applies, NEVER silent. Owner-scoped: a
   *  foreign pluginId is a leak-free NOT_FOUND checked BEFORE any fetch; a file (`upload`) install has no source
   *  and is a typed `PluginNoSourceUrlError`. */
  readonly upgradeFromStoredUrl: (params: UpgradeFromStoredUrlParams) => Promise<PluginView>;
  /** The review step before a stored-source upgrade: fetch the URL or clone the repository the row remembers,
   *  and return the version, the reach the new manifest widens and the identity the upgrade must echo.
   *  Owner-scoped before any egress; writes nothing. A row with neither source is a typed `PluginNoSourceUrlError`. */
  readonly previewStoredUpgrade: (params: PreviewStoredUpgradeParams) => Promise<PluginStoredUpgradePreview>;
  /** THE SEEDED-EXAMPLE TWIN: the same one-click upgrade, from the bundle this build SHIPS rather than a
   *  remembered URL — the only path a DIVERGED showcase install has, since the boot auto-upgrade passes those
   *  over on purpose. Owner-scoped identically (foreign pluginId ⇒ leak-free NOT_FOUND before anything is
   *  packed); a row this build ships no bundle for is a typed `PluginNotShowcaseError`; the re-consent wall applies
   *  because the bytes go through the SAME {@link upgrade}. */
  readonly upgradeFromShowcase: (params: UpgradeFromShowcaseParams) => Promise<PluginView>;
  /** RE-CONSENT: replace the confirmed capability subset (⊆ the PERSISTED manifest's declared set). The
   *  explicit act that lets an owner allow a newly-declared capability after an upgrade WITHOUT uninstalling.
   *  Never enables a disabled plugin on its own; a resident instance is restarted so the running grants match the
   *  row, and an `enable` call answers the activation it drove. */
  readonly setGrant: (params: SetPluginGrantParams) => Promise<SetGrantResult>;
  /** Activate (run `main.js`, register) or deactivate (dispose + deregister) — idempotent per target state. */
  readonly setEnabled: (params: SetPluginEnabledParams) => Promise<void>;
  /** Deactivate → delete the row (KV cascades) → reap the bundle asset. */
  readonly uninstall: (params: UninstallPluginParams) => Promise<void>;
  /** The caller's OWN installed plugins (fetchOwned), newest-installed first. */
  readonly list: (params: ListPluginsParams) => Promise<readonly PluginView[]>;
  /** ADMIN: publish a bundle to the deployment — record it, then fan out a real per-user install to every
   *  existing user (each disabled, zero-grant, consent-pending). Never enables anything for anyone. */
  readonly installForAllUsers: (params: InstallForAllUsersParams) => Promise<PluginFanoutResult>;
  /** ADMIN: withdraw a published plugin — drop the record, then fan out a real per-user uninstall, SKIPPING
   *  (and reporting) any recipient whose row diverged from the distributed version. */
  readonly uninstallForAllUsers: (params: UninstallForAllUsersParams) => Promise<PluginFanoutResult>;
  /** ADMIN: the published set. */
  readonly listDistributedPlugins: (params: ListDistributedPluginsParams) => Promise<readonly DistributedPluginView[]>;
  /** SELF: install every published plugin the caller does not already hold — the new-user half of the
   *  fan-out, driven once per user by the entry hook behind its onboarding latch. */
  readonly applyDistributedPlugins: (params: ApplyDistributedPluginsParams) => Promise<DistributedPluginApplication>;
  /** The host.log ring for an owned plugin — empty for a plugin with no resident instance. */
  readonly getLog: (params: GetPluginLogParams) => Promise<readonly PluginLogView[]>;
  /** The inline mode: run `code` once as the caller in `chatId` under the fixed capability profile ∩
   *  the caller's chat authority (read admits, host unlocks writes), disposed after. Refuses NOT_FOUND when the
   *  caller cannot read the chat (leak-free). */
  readonly runSnippet: (params: RunSnippetParams) => Promise<SnippetResult>;
  /** The caller's OWN enabled plugins' registered UI surfaces — owner-scoped, no
   *  foreign id (a plugin the caller does not own is never in the result). */
  readonly listSurfaces: (params: ListSurfacesParams) => Promise<readonly PluginSurfaceView[]>;
  /** One owned surface's published state (`null` if nothing published). Owner-scoped on `pluginId` (leak-free). */
  readonly getSurfaceState: (params: GetSurfaceStateParams) => Promise<PluginSurfaceState | null>;
  /** One owned plugin's BUNDLE-SHIPPED image map — `ui/assets/<name>` → the CAS id it was unpacked to
   *  (seam 11). Owner-scoped on `pluginId` (leak-free NOT_FOUND); the renderer resolves a node's declared
   *  bundle path through it and then rides the same owner-scoped blob resolve every `assetId` already rides. */
  readonly listBundleAssets: (params: ListBundleAssetsParams) => Promise<readonly PluginBundleAssetView[]>;
  /** One owned `frame`-tier surface's DOCUMENT BYTES. Owner-scoped on `pluginId`
   *  (leak-free NOT_FOUND) and re-gated per call on the row's live `ui.frame` grant. `null` for every other arm —
   *  disabled, no resident, unknown surface, wrong tier — so the doorway serves one identical miss. Its ONE
   *  caller is `entry/http/plugin-frame.ts`; nothing projects these bytes to a client. */
  readonly getFrameBody: (params: GetFrameBodyParams) => Promise<PluginFrameBody | null>;
  /** One current bundle image for an active frame. Identity comes from the minted handle, never the request. */
  readonly getFrameAsset: (params: GetFrameAssetParams) => Promise<PluginFrameAsset | null>;
  /** Re-enter a surface's `onAction` under the crash policy (owner-scoped, leak-free). Returns the drained UI
   *  OUTCOME (U5): the host-mediated toasts + at most one dialog-open the guest asked for while it ran. Any STATE
   *  the handler published still rides the `pluginSurfaceStateChanged` bus poke — the outcome carries chrome, not
   *  data. */
  readonly invokeUiAction: (params: InvokeUiActionParams) => Promise<PluginUiOutcome>;
  /** TIER C (U4). The client guest's ONE relay into the membrane: re-gated per call (owner scope → enabled →
   *  `fn ∈ UI_PROXYABLE_HOST_FUNCTIONS` → the STORED grant → membership on any claimed room → per-fn zod → the
   *  per-plugin in-flight belt), then run through the SAME `PluginBridge` a server guest's call rides. Returns
   *  the result as an INERT JSON string (the marshal law at a second boundary). */
  readonly uiHostCall: (params: UiHostCallParams) => Promise<PluginUiHostCallResult>;
  /** TIER C (U4). One owned plugin's `ui.js` source, re-parsed out of the stored bundle through the ONE unzip
   *  funnel; `null` when the plugin ships no client guest. Owner-scoped twice (the row AND the CAS read). */
  readonly getUiBundle: (params: GetUiBundleParams) => Promise<string | null>;
  /** One owned plugin's stored bundle entries, byte for byte, through the same hardened unzip the install funnel runs.
   *  Owner-scoped twice (the row AND the CAS read): a foreign or missing id is a leak-free `PluginNotFoundError`.
   *  Its caller is the buddy's fork import (D365). */
  readonly getBundle: (params: GetBundleParams) => Promise<PluginBundleFiles>;
  /** The caller's own install with this slug and its stored bundle entries, read as {@link getBundle} reads them;
   *  `null` when the caller holds none. Its callers are the buddy's approval pin and its merge from the install (D365). */
  readonly getBundleBySlug: (params: GetBundleBySlugParams) => Promise<PluginBundleFiles | null>;
  /** One owned plugin's stored bundle zip, as the install funnel admitted it, for its owner to share through any install
   *  source or the distribution (D147, D280). Owner-scoped twice like {@link getBundle}: a foreign or missing id is a
   *  leak-free `PluginNotFoundError`. A copy the distribution landed is its recipient's own row, so it counts as theirs. */
  readonly exportBundle: (params: GetBundleParams) => Promise<PluginBundleBytes>;
  /** Install bundle bytes the caller approved as their own plugin, or apply them as an update to the caller's row with
   *  the same manifest slug. A new row is {@link install} with the whole declared grant and lands off; an update is
   *  {@link upgrade}, and a widening it raises is answered through {@link setGrant} with the bundle's declared reach,
   *  keeping the row as on or off as it was. Its caller is the buddy's session install after the user approved the
   *  host-rendered screen of these bytes (D364, D365). */
  readonly installOrUpgrade: (params: InstallOrUpgradeParams) => Promise<PluginView>;
  /** Bundle bytes as the install funnel parses them, the caller's row with their slug and what they would widen on it.
   *  Writes nothing. Its caller is the buddy's approval screen (D364). */
  readonly reviewBundle: (params: ReviewBundleParams) => Promise<PluginBundleReview>;
  /** A buddy's dev run of bundle bytes for the caller: parse through the install funnel, activate a reads-only instance
   *  no registrar sees, run the one call, dispose it on every path. Writes no durable row and reaches no network
   *  (D364): the one state it may publish is the plugin's own in-memory surface plane, keyed to an id minted for the
   *  run and cleared on dispose. */
  readonly trialRun: (params: TrialRunParams) => Promise<PluginTrialOutcome>;
  /** The log of the caller's own plugin with this slug, as {@link getLog} reads it; `null` when the caller holds none. */
  readonly getLogBySlug: (params: GetLogBySlugParams) => Promise<readonly PluginLogView[] | null>;
  /** TIER C (U4, §4.9). The client half of the 3-strike crash policy: a terminated/failed client guest feeds
   *  the SAME `consecutive_crashes` counter a throwing server handler drives. Owner-scoped (leak-free), so the
   *  worst a caller can do with it is disable their own plugin — which `setEnabled` already lets them do. */
  readonly reportUiCrash: (params: ReportUiCrashParams) => Promise<void>;
  /** The caller's OWN enabled plugins' registered COMMANDS (U5) — owner-scoped, no foreign id, the
   *  `listSurfaces` posture exactly. Both the `/plugin` dispatcher and the command palette read it. */
  readonly listCommands: (params: ListCommandsParams) => Promise<readonly PluginCommandView[]>;
  /** The caller's OWN enabled plugins' registered MACROS — owner-scoped, no foreign id, the `listCommands`
   *  posture. The client composes them into the macro catalog beside the builtin, preset and game macros. */
  readonly listMacros: (params: ListMacrosParams) => Promise<readonly PluginMacroView[]>;
  /** Run one registered command under the crash policy (owner-scoped, leak-free) and return the drained UI
   *  outcome. `/plugin <slug> <name> <rest>`, the palette and the placed commands reach it. */
  readonly invokeUiCommand: (params: InvokeUiCommandParams) => Promise<PluginUiOutcome>;
  /** The caller's OWN enabled plugins' registered DISPLAY transforms (seam 14, U6) —
   *  owner-scoped, no foreign id. The per-row round-trip's BYTE-IDENTITY gate: an empty answer means the
   *  viewer's transcript makes no `transformForDisplay` calls at all. */
  readonly listDisplayTransforms: (params: ListDisplayTransformsParams) => Promise<readonly PluginDisplayTransformView[]>;
  /** Annotate ONE rendered row through the caller's own plugins' display transforms, in order, each under
   *  `PLUGIN_DISPLAY_TRANSFORM_DEADLINE_MS`. A transform that throws or overruns is SKIPPED (D53) — the row
   *  keeps the text it had, so this verb can never blank or block a message. The submitted text is reflected
   *  ONLY to this caller; nothing is persisted and no authority derives from it. */
  readonly transformForDisplay: (params: TransformForDisplayParams) => Promise<PluginDisplayTransformResult>;
}
