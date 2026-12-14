// domain/buddy/contract/service — the typed surface. The buddy is a companion each user may hatch; its principal is
// a D60 agent `users` row owned by that user. Sessions owns the `users` table, so the mint, the find and the enabled
// read arrive as injected ops; the agent gate is admin's `canAgent`, injected like `can`.

import type { RulePresetView, RuleView } from "@orb/contracts/automation";
import type {
  BuddyCompanionView,
  BuddyDrawnPet,
  BuddyEvent,
  BuddyExample,
  BuddyFeedInput,
  BuddyGreeting,
  BuddyHatchLock,
  BuddyHatchPackResult,
  BuddyHatchRowDraw,
  BuddyHatchRunView,
  BuddyHatchTraceRead,
  BuddyIdleMinutes,
  BuddyMemoryView,
  BuddyProposalKind,
  BuddyProposalValues,
  BuddySettingsSection,
  BuddyToolName,
  BuddyTraceInput,
  BuddyTraceRead,
} from "@orb/contracts/buddy";
import type { ToolCallRecord } from "@orb/contracts/chat";
import type { AgentAction, GlobalAction, Principal, RequestPrincipal, ResolveUserEnabled } from "@orb/contracts/identity";
import type { GeneratedPicture, GeneratePicture, SizePresetName } from "@orb/contracts/imagery";
import type { BUDDY_TASK, ConnectionDraftCheck, ModelDelta } from "@orb/contracts/inference";
import type { PluginBundleReview, PluginLogView, PluginOwnerBudgets, PluginTrialCall, PluginView } from "@orb/contracts/plugin";
import type {
  DeleteAgentPrincipalOp,
  FindAgentPrincipalOp,
  LoadUserByIdOp,
  ProvisionAgentPrincipalOp,
  SetAgentPrincipalEnabledOp,
} from "@orb/contracts/session";
import type { GetEffectiveConfigOp } from "@orb/contracts/settings";
import type { WorkloadRef } from "@orb/contracts/workloads";
import type { BuddyDb, Db } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { BatchHandle, BuddyDatabaseHandle, DatabaseHandle, DbAssemblyInput } from "@orb/db/wiring";
import type { ChatResult, ChatToolDefinition, OwnSpanAttrs, Resolved, RoleClientsWithSignal, ToolCallInput, WordedIntentOp } from "@orb/inference";
import type { AdmittedFunder, AssetId, BuddyBranchId, BuddySnapshotId, IdSource, PluginId, UserConnectionId, UserId, WorkloadId } from "@orb/kit/ids";
import type { JsonValue } from "@orb/kit/json";
import type { Clock, IanaTimeZone, ScheduleOp } from "@orb/kit/time";
import type { WorkbenchMounts, WorkbenchRunResult } from "@orb/workbench";
import type { WorkloadContribution } from "#domain/workloads";
import type { Logger, SpanAttrs } from "#foundation/observability";
import type { ImageAdapter } from "#infra/image";
import type { ProcessPluginHost } from "#infra/plugin-host";
import type { ReadOwnedAssetBytes, StoreAsset } from "#src/ports/assets.ts";
import type { CheckRuleCondition } from "#src/ports/buddy.needs.ts";
import type { AgentConnectionCatalog, JudgeBuddyModelOp, ReleaseBuddyRoleOp } from "#src/ports/connection.ts";
import type { CanAgent } from "#src/ports/guards.ts";
import type { EmitNotification } from "#src/ports/notifications.ts";
import type { PluginTrialOutcome } from "#src/ports/plugin.needs.ts";
import type { ResolveBuddyPresetParams } from "#src/ports/preset.ts";
import type { RecordLedgerSpend } from "#src/ports/spend.ts";
import type { AgentToolArea, AgentToolExecutionData, AgentToolHandlerDefinition } from "#src/ports/tool-use.ts";
import type { PurgeOwnerWorkloadsOp, StartWorkloadOp } from "#src/ports/workloads.ts";
import type {
  BuddyApplied,
  BuddyApproval,
  BuddyDraftsReview,
  BuddyListedSession,
  BuddyProposalViews,
  BuddyUpstreamMerge,
  BuddyViewRefusal,
  WrittenBuddyDraft,
} from "./fork.ts";
import type { BuddyHistoryPage, BuddySnapshotFileDiff } from "./history.ts";
import type { BuddyContextView, BuddyTranscriptEntry, BuddyTurnInput } from "./loop.ts";
import type { BuddyBudgetView, BuddySessionFile } from "./pane.ts";
import type {
  ApplyBuddyDraftsParams,
  ApplyBuddyProposalsParams,
  ApproveBuddyHatchParams,
  BuddyBudgetParams,
  BuddyChatParams,
  BuddyContextParams,
  BuddyHatchParams,
  BuddyHatchTraceParams,
  BuddyHistoryParams,
  BuddyMemoryParams,
  BuddyReviewSessionParams,
  BuddySendParams,
  BuddySessionParams,
  BuddySnapshotDiffParams,
  BuddyTraceParams,
  DeleteBuddyParams,
  DiscardBuddyDraftsParams,
  DiscardBuddyProposalsParams,
  DraftBuddyHatchLockParams,
  DrawBuddyHatchParams,
  DrawBuddyHatchRowParams,
  ForkBuddyPluginParams,
  HatchBuddyParams,
  InstallBuddySessionParams,
  ListBuddySessionsParams,
  MergeBuddyUpstreamParams,
  MirrorBuddyHatchRowParams,
  RestoreBuddySnapshotParams,
  RunBuddyWorkbenchParams,
  SetBuddyContextSizeParams,
  SetBuddyGrantsParams,
  SetBuddyLimitParams,
  SetBuddyMemoryOnParams,
  SetBuddyOnParams,
  SetBuddyPetParams,
  StartBuddyHatchParams,
  StartBuddySessionParams,
  WriteBuddyDraftParams,
} from "./params.ts";
import type { BuddyHatchTraceReadInput, BuddyTraceRecordInput } from "./trace.ts";
import type { BuddySession } from "./workspace.ts";

/** What the approve-and-run door answered: the started plugin, or the activation error that kept it installed and
 *  off. The failure carries its own reason, so no caller reads the row's nullable `lastError` to find one. */
export type EnableInstalledPluginResult = { readonly ok: true; readonly view: PluginView } | { readonly ok: false; readonly error: string };

/** The DI bundle the verbs close over, wired at the composition root. */
export interface BuddyContext {
  readonly db: Db;
  /** The buddy database (D363): workspace content, keyed by the buddy's user and its agent principal. */
  readonly buddyDb: BuddyDb;
  readonly now: Clock;
  readonly idSource: Pick<IdSource, "typeId">;
  /** The instance switch lives here (`EffectiveAppConfig.buddyEnabled`), read fresh per call. */
  readonly getEffectiveConfig: GetEffectiveConfigOp;
  readonly provisionAgentPrincipal: ProvisionAgentPrincipalOp;
  readonly findAgentPrincipal: FindAgentPrincipalOp;
  readonly deleteAgentPrincipal: DeleteAgentPrincipalOp;
  readonly setAgentPrincipalEnabled: SetAgentPrincipalEnabledOp;
  /** Whether `ownerId` owns the image asset `assetId`, through the assets domain's owner-scoped read. */
  readonly ownsImageAsset: (ownerId: UserId, assetId: AssetId) => Promise<boolean>;
  /** Imagery's picture op, on its non-room arm: the caller funds, styles and owns the picture (D204). */
  readonly generatePicture: GeneratePicture<AbortSignal>;
  /** Imagery's edit of a picture the caller hands over as bytes, run as the caller on their image connection. */
  readonly editImage: (params: {
    readonly caller: RequestPrincipal;
    readonly source: { readonly bytes: Uint8Array };
    readonly instruction: string;
    readonly size: SizePresetName;
    readonly signal: AbortSignal;
  }) => Promise<GeneratedPicture>;
  /** The assets domain's owner-gated byte read: another user's asset throws its leak-free not-found. */
  readonly readOwnedAssetBytes: ReadOwnedAssetBytes;
  /** The assets domain's store, for the packed hatch sheet. */
  readonly storeAsset: StoreAsset;
  /** The caller's role clients; the hatch lock draft runs on their structured role, and its resolved provider says
   *  whether that call costs money. */
  readonly roleClientsFor: (funder: AdmittedFunder) => Promise<RoleClientsWithSignal>;
  readonly decodeRgba: ImageAdapter["decodeRgba"];
  readonly encodePng: ImageAdapter["encodePng"];
  /** Arm a one-shot timer on the injected scheduler; the answer disarms it. */
  readonly scheduleTimeout: ScheduleOp;
  /** Run work the caller does not wait for under the root's background supervision, which logs its failure and holds
   *  shutdown until it settles: a session's fact extraction. */
  readonly superviseDetached: <const Attrs extends SpanAttrs & OwnSpanAttrs<Attrs>>(name: string, attrs: Attrs, operation: () => Promise<void>) => void;
  /** The context size the user set for the familiar whose agent principal is `agentUserId`, `null` for the default. */
  readonly readContextTokens: (agentUserId: UserId) => Promise<number | null>;
  /** The user's idle timer, `buddy.idleMinutes`. */
  readonly readIdleMinutes: (userId: UserId) => Promise<BuddyIdleMinutes>;
  /** Whether the user lets the familiar say reaction lines, `buddy.reactions`. */
  readonly readReactionsOn: (userId: UserId) => Promise<boolean>;
  /** The preset a build's generation knobs come from (`buddy.preset`), projected to the role's fields; `undefined` runs
   *  the loop's own defaults. The loop folds it exactly as a chat turn folds a preset. */
  readonly resolveBuddyPresetParams: ResolveBuddyPresetParams;
  /** Drop the owner's buddy connection role binding. The connection domain owns `connection_bindings`. */
  readonly releaseBuddyRole: ReleaseBuddyRoleOp;
  /** The workloads domain's purge of one owner's rows of one kind: a deleted buddy's builds go with it (D362). */
  readonly purgeOwnerWorkloads: PurgeOwnerWorkloadsOp;
  /** One live model increment for a running build's workload row: a `stream` frame on the workloads bus, never
   *  recorded in its replay ring, so the Den paints a step while the model is still generating. */
  readonly emitWorkloadStream: (workloadId: WorkloadId, delta: ModelDelta) => void;
  /** The binding write's judge of the hatch form's model, asked before the hatch provisions anything. */
  readonly judgeBuddyModel: JudgeBuddyModelOp;
  /** The caller's own connections, for the hatch picker to judge one by one. */
  readonly listOwnConnectionIds: ListOwnConnectionIdsOp;
  /** The binding write for the buddy role, once the hatch has made the buddy it needs. */
  readonly bindBuddyRole: BindBuddyRoleOp;
  /** The orphan sweep's existence read: `null` for a user row that is gone. */
  readonly loadUserById: LoadUserByIdOp;
  /** Reads `users.enabled` for the agent row and for its owner. */
  readonly resolveUserEnabled: ResolveUserEnabled;
  readonly canAgent: CanAgent;
  /** Whether the authorization kernel allows the human `principal` the global `action`, asked fresh on each call. What
   *  the buddy sees of a role-gated catalog row follows this answer, the one the human's own doors read; the agent
   *  principal never gains a role of its own. */
  readonly allowsGlobal: (principal: Principal, action: GlobalAction) => boolean;
  /** The plugin host's guest-script run: no grants, no chat and no host bridge. */
  readonly runScript: ProcessPluginHost["runScript"];
  /** The server log a contained host fault of a workbench run reaches; the script itself sees only a refusal. */
  readonly logger: Logger;
  /** What one owner's plugin runs hold at the broker against their limits; the buddy asks for its own principal only. */
  readonly ownerBudgets: ProcessPluginHost["ownerBudgets"];
  /** One of the caller's installs: its slug, version and stored bundle entries. The plugin domain's owner-scoped read,
   *  so another user's id throws its leak-free NOT_FOUND. */
  readonly readPluginBundle: (
    caller: Principal,
    pluginId: PluginId,
  ) => Promise<{
    readonly slug: string;
    readonly version: string;
    readonly files: ReadonlyMap<string, Uint8Array>;
  }>;
  /** The caller's own install with `slug` and its stored bundle entries, or `null` when the caller holds none. The
   *  plugin domain's owner-scoped read, so another user's install with that slug is never read. */
  readonly readInstalledBundle: (
    caller: Principal,
    slug: string,
  ) => Promise<{
    readonly pluginId: PluginId;
    readonly slug: string;
    readonly name: string;
    readonly version: string;
    readonly files: ReadonlyMap<string, Uint8Array>;
  } | null>;
  /** The slugs of the plugins this build ships as showcases. */
  readonly showcaseSlugs: readonly string[];
  /** A shipped showcase plugin's authored files, or `null` for a slug this build does not ship. */
  readonly readShowcaseSource: (slug: string) => Promise<ReadonlyMap<string, Uint8Array> | null>;
  /** The workbench's read-only mounts: the SDK's declarations, its plugin-author skill set and the showcase sources. */
  readonly readMounts: () => Promise<WorkbenchMounts>;
  /** The plugin domain's dev run for the buddy's `run` (D364): bundle bytes activated once for `caller` in a reads-only
   *  instance on `owner`'s share of the Workers, then disposed. */
  readonly trialPlugin: (input: {
    readonly caller: Principal;
    readonly owner: UserId;
    readonly bundle: Uint8Array;
    readonly call: PluginTrialCall;
    readonly signal: AbortSignal;
  }) => Promise<PluginTrialOutcome>;
  /** The log of the caller's own installed plugin with `slug`, or `null` when the caller holds none. */
  readonly readPluginLog: (caller: Principal, slug: string) => Promise<readonly PluginLogView[] | null>;
  /** Install bundle bytes the caller approved as their plugin, or update the caller's row with its slug, through the
   *  plugin domain's install, upgrade and consent verbs. */
  readonly installPluginBundle: (caller: Principal, bundle: Uint8Array) => Promise<PluginView>;
  /** Turn on a plugin the caller just installed, through the plugin domain's own approve-and-run consent verb, granting
   *  exactly the reach `view` declares: the reach the approval screen showed. A plugin that does not start answers
   *  `ok: false` with the activation's own error, so the caller never reads the row's nullable `lastError` for a reason;
   *  the grant write stands and the row stays installed and off. */
  readonly enableInstalledPlugin: (caller: Principal, view: PluginView) => Promise<EnableInstalledPluginResult>;
  /** Bundle bytes as the plugin domain's install funnel reads them, and what they would widen on the caller's row. */
  readonly reviewPluginBundle: (caller: Principal, bundle: Uint8Array) => Promise<PluginBundleReview>;
  /** The notifications domain's durable write and live publish, for the end of a build. */
  readonly emitNotification: EmitNotification;
  /** The caller's buddy role connection, through the connection domain's resolve.
   *  @throws the runtime's `NoConnectionError` when the role has no model. */
  readonly resolveBuddyConnection: (funder: AdmittedFunder, signal: AbortSignal) => Promise<Resolved<typeof BUDDY_TASK>>;
  /** One loop step through the provider executor, which funds it as the buddy role (background spend). */
  readonly runChatTurn: (input: BuddyTurnInput) => Promise<ChatResult>;
  /** A familiar turn's word lists expanded once: the value its route is asked with and its request sends. */
  readonly wordedIntent: WordedIntentOp;
  /** The workspace loop's tools, resolved through the workspace area of the tool-use registry's agent partition (D366). */
  readonly agentTools: (names: readonly BuddyToolName[]) => BuddyToolOffer;
  /** Every tool in the chat area of the agent partition but the `withheld` names: what a chat turn offers. No workspace
   *  tool is among them. A withheld tool is not resolved, so the offer cannot run it. */
  readonly chatTools: (withheld: readonly string[]) => BuddyToolOffer<"chat">;
  /** The workloads domain's enqueue door, which a send starts its build through. */
  readonly startWorkload: StartWorkloadOp;
  /** A build's user as the principal its loop acts for: the run knows only the workload row's owner. */
  readonly resolvePrincipal: (userId: UserId) => Promise<Principal>;
  /** stats' spend-ledger write, in the caller's batch: a priced buddy call has no canon row of its own. */
  readonly recordLedgerSpend: RecordLedgerSpend<BatchStmt[], Db>;
  /** The connection domain's judgement of a drafted connection, by the create door's rules that read no network. */
  readonly checkConnectionDraft: (principal: Principal, draft: unknown) => Promise<ConnectionDraftCheck>;
  /** The connection domain's non-secret catalog for the caller: the providers it may use and its own connections. */
  readonly readConnectionCatalog: (principal: Principal) => Promise<AgentConnectionCatalog>;
  /** Each proposal kind's card view and apply, through the owning domain's own door for the approving user. */
  readonly proposalOps: BuddyProposalOps;
  /** The owning domains' reads the chat area's expert tools answer from. */
  readonly expertOps: BuddyExpertOps;
  /** The build trace's write half: one row per loop step, workbench command and refusal, stamped with the root's
   *  clock. Wired whether or not the wire capture is on — a build's own records never depend on a provider body. */
  readonly recordTrace: (record: BuddyTraceRecordInput) => void;
  /** The build trace's read half: one build's rows joined with the wire entries keyed by its steps. The
   *  composition root owns which rings this reads. */
  readonly readTrace: (input: BuddyTraceInput) => BuddyTraceRead;
  /** The hatch trace's read half: the fires this owner's hatches raised, newest first. The composition root
   *  owns which rings this reads. */
  readonly readHatchTrace: (input: BuddyHatchTraceReadInput) => BuddyHatchTraceRead;
}

/** One proposal kind's ops. `apply` runs as the user's own act through the door the user's own edit uses, so the
 *  owning domain's validation and gates apply unchanged; the buddy never calls it. */
export interface BuddyProposalOp<K extends BuddyProposalKind> {
  /** The card's view, or the reasons the item is refused at this review. */
  readonly view: (caller: Principal, value: BuddyProposalValues[K]) => Promise<BuddyProposalViews[K] | BuddyViewRefusal>;
  readonly apply: (caller: Principal, value: BuddyProposalValues[K], timeZone: IanaTimeZone) => Promise<void>;
}

/** One of the caller's rules as the hosted read finds it: the row, and the room it lives in (`null` for the
 *  owner-global lane). `chatTitle` is the room's own name, so a rule list can say WHERE a rule watches. */
export interface BuddyHostedRule {
  readonly rule: RuleView;
  readonly chatTitle: string | null;
}

/** What the expert tools read through the owning domains, for the human the buddy acts for. */
export interface BuddyExpertOps {
  /** The caller's stored value of one setting the buddy may propose. */
  readonly readSetting: (caller: Principal, section: BuddySettingsSection, key: string) => Promise<JsonValue>;
  /** Why the rule mint would refuse this condition in this scope, or `null` when it passes. */
  readonly checkCondition: CheckRuleCondition;
  /** Every rule the caller HOSTS — every hosted chat's rules and their owner-global lane — newest position last,
   *  each with the room it watches. Read through the doors the rules surface itself uses, as the caller. */
  readonly listRules: (caller: Principal) => Promise<readonly BuddyHostedRule[]>;
  /** The shipped rule preset catalogue, as the automation pane's own picker reads it. */
  readonly listRulePresets: () => readonly RulePresetView[];
}

/** One row per proposal kind; a kind added to `BUDDY_PROPOSAL_KINDS` fails `tsc` here until compose gives it ops. */
export type BuddyProposalOps = { readonly [K in BuddyProposalKind]: BuddyProposalOp<K> };

/** An area's resolved tools: their definitions for the model, and the registry's one execute path for a call, which
 *  takes only that area's context. */
export interface BuddyToolOffer<Area extends AgentToolArea = "workspace"> {
  readonly definitions: readonly ChatToolDefinition[];
  readonly execute: (
    call: ToolCallInput,
    exec: AgentToolExecutionData<Area> & { readonly signal: AbortSignal },
  ) => Promise<ToolCallRecord & { readonly result: string }>;
}

/** How compose registers the buddy's tools into one area of the tool-use registry's agent partition. */
export type RegisterAgentTool<Area extends AgentToolArea> = <A>(def: AgentToolHandlerDefinition<A, AbortSignal, Area>) => void;

/** What a chat turn answers: the buddy's last reply. The whole turn is on the chat record. */
export interface BuddyChatReply {
  readonly reply: string;
}

/** What a build asks of the buddy's memory, wired at the composition root: the facts its companion block recalls, and
 *  the extraction timer its end arms. */
/** One host event and the host record it came from. The same event and record are the same event, which reacts once. */
export interface HostEvent {
  readonly event: BuddyEvent;
  /** The host record's key: a workload, memory or snapshot id, or a send's instant. */
  readonly record: string;
  /** Host facts that tell this event apart for the familiar's model, such as the session's name. Never model text. */
  readonly detail?: string;
}

/** The familiar's own connection, for the events whose line its model writes, and the workspace the line is said in:
 *  its model call draws on that workspace's limit (D364). Without it the pool line stays. */
export interface ReactionModel {
  readonly resolved: Resolved<typeof BUDDY_TASK>;
  readonly signal: AbortSignal;
  readonly sessionId: BuddyBranchId;
}

/** Who says a reaction's line: the pool alone, or the familiar's model, which keeps the pool line when it cannot answer.
 *  The voice is required, so a caller that holds a model never drops its cancel by leaving the model out. */
export type ReactionVoice = { readonly source: "pool" } | ({ readonly source: "model" } & ReactionModel);
/** The voice of an event no model writes a line for. */
export const POOL_VOICE = { source: "pool" } as const satisfies ReactionVoice;

/** Apply a host event to a familiar and say its reaction line when one is due; the verbs that raise events receive it. */
export type RecordHostEvent = (
  owner: { readonly ownerUserId: UserId; readonly agentUserId: UserId },
  hostEvent: HostEvent,
  voice: ReactionVoice,
) => Promise<void>;

export interface BuddyBuildMemory {
  readonly recall: (ownerUserId: UserId, size: number) => Promise<readonly { readonly text: string }[]>;
  readonly scheduleExtraction: (owner: { readonly ownerUserId: UserId; readonly agentUserId: UserId }, sessionId: BuddyBranchId) => void;
}

/** The composition root's input: both databases arrive as wiring handles. */
export type BuddyAssemblyInput = Omit<DbAssemblyInput<BuddyContext>, "buddyDb" | "readContextTokens" | "recordLedgerSpend"> & {
  readonly buddyDb: BuddyDatabaseHandle;
  readonly recordLedgerSpend: RecordLedgerSpend<BatchHandle, DatabaseHandle>;
};

/** What the buddy is doing now, as the rail shows it. `working`: a build runs or is open. `asking`: a session's last
 *  entry other than a compaction is the buddy's structured ask, with no reply after it. `asleep`: the companion's sleep rule. Else `idle`. */
export const BUDDY_ACTIVITIES = ["idle", "working", "asking", "asleep"] as const;
export type BuddyActivity = (typeof BUDDY_ACTIVITIES)[number];

/** Whether the instance offers a buddy, whether the caller holds one, whether they have it turned on, and what it is doing. */
export interface BuddyStatus {
  /** The instance switch, so a client can tell an instance that offers no buddy from a user who has not hatched. */
  readonly enabled: boolean;
  /** Hatched while the instance switch is on. */
  readonly hatched: boolean;
  /** The user's own toggle; `false` for a buddy not hatched. */
  readonly on: boolean;
  /** `idle` for a buddy not hatched. */
  readonly activity: BuddyActivity;
}

export interface BuddyService {
  /** Opt the caller in: mint their buddy's agent principal, or keep the one they have. The caller is the only
   *  target, so no user reaches another user's buddy through this verb.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the instance switch is off; nothing is written. */
  readonly hatch: (params: HatchBuddyParams) => Promise<void>;
  /** The caller's own connections whose model can serve the buddy role, judged one by one by the hatch's own judge. A
   *  row that serves it but refuses background work is listed, so the picker can say why it cannot be picked yet.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the instance switch is off. */
  readonly hatchModels: (params: ListBuddySessionsParams) => Promise<readonly UserConnectionId[]>;
  /** Turn the caller's buddy on or off through its agent principal's own `users.enabled` (D60). Off, every buddy door
   *  but this one, `status` and `delete` refuses with `BUDDY_OP_CODES.off`, and a running build stops at its next step.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the switch is off, or `notHatched`. */
  readonly setOn: (params: SetBuddyOnParams) => Promise<void>;
  /** The companion as it reads now: mood, pose, sleep, stats, bond and the build waiting at its limit. */
  readonly companion: (params: ListBuddySessionsParams) => Promise<BuddyCompanionView>;
  /** What happened since the user's last activity. A read: it never stamps the visit. */
  readonly greet: (params: ListBuddySessionsParams) => Promise<BuddyGreeting>;
  /** Feed the buddy one food: its favourite draws `fed-favourite`, any other food `fed`. */
  readonly feed: (params: ListBuddySessionsParams & BuddyFeedInput) => Promise<void>;
  /** Play with the buddy's toy: the `played` host event. */
  readonly play: (params: ListBuddySessionsParams) => Promise<void>;
  /** Every fact, kept or waiting for the user: the one door that shows a waiting fact. */
  readonly listMemories: (params: ListBuddySessionsParams) => Promise<readonly BuddyMemoryView[]>;
  /** Keep a waiting fact, so recall may show it.
   *  @throws a `DomainNotFoundError` when the caller has no fact waiting under that id. */
  readonly keepMemory: (params: BuddyMemoryParams) => Promise<void>;
  /** Forget a fact, kept or waiting: its row is deleted.
   *  @throws a `DomainNotFoundError` when the caller has no fact under that id. */
  readonly forgetMemory: (params: BuddyMemoryParams) => Promise<void>;
  /** Dress the hatched buddy in another pet: a bundled creature, or a sheet the caller owns.
   *  @throws a `DomainNotFoundError` for a sheet that is not the caller's asset, and a `DomainOperationError` with
   *  `BUDDY_OP_CODES.notHatched` before the hatch. */
  readonly setPet: (params: SetBuddyPetParams) => Promise<void>;
  /** The sheets the caller has drawn, newest first, at most `BUDDY_DRAWN_PETS_MAX`: the user's own, never another's. Each
   *  carries its place in the order the caller drew them, which does not move when the oldest ones fall off the list.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the instance switch is off. */
  readonly drawnPets: (params: ListBuddySessionsParams) => Promise<readonly BuddyDrawnPet[]>;
  /** The caller's hatch run, or `null` before their first. */
  readonly hatchRun: (params: BuddyHatchParams) => Promise<BuddyHatchRunView | null>;
  /** Draft an identity lock from the user's brief on their structured role, for them to edit and approve.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.hatchNoDraft` when no model drafts one. */
  readonly draftHatchLock: (params: DraftBuddyHatchLockParams) => Promise<BuddyHatchLock>;
  /** Start a hatch run from an approved lock; the caller's earlier run and its rows go. */
  readonly startHatch: (params: StartBuddyHatchParams) => Promise<BuddyHatchRunView>;
  /** Draw the run's canonical image, or draw it again: the approval and every row go with the old one. */
  readonly drawHatchCanonical: (params: DrawBuddyHatchParams) => Promise<BuddyHatchRunView>;
  /** Approve the canonical image the caller was shown.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.hatchStale` when the run holds another one now. */
  readonly approveHatchCanonical: (params: ApproveBuddyHatchParams) => Promise<BuddyHatchRunView>;
  /** Draw one row as an edit of the approved canonical image, replacing that row alone, and say what is wrong with it.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.hatchNotApproved` before the approval. */
  readonly drawHatchRow: (params: DrawBuddyHatchRowParams) => Promise<BuddyHatchRowDraw>;
  /** Mirror a row from its drawn counterpart, on a symmetric design. */
  readonly mirrorHatchRow: (params: MirrorBuddyHatchRowParams) => Promise<BuddyHatchRunView>;
  /** Measure and pack every row to one sheet; a packed sheet joins the caller's drawings and a hatched familiar wears it.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.hatchIncomplete` while a row is missing. */
  readonly packHatch: (params: BuddyHatchParams) => Promise<BuddyHatchPackResult>;
  /** Let the buddy draw facts from the user's finished sessions, or stop it. Off makes no memory call and charges nothing. */
  readonly setMemoryOn: (params: SetBuddyMemoryOnParams) => Promise<void>;
  /** Replace the actions the caller approves for their buddy (D60: the user approves its grants and may change them).
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the switch is off, or `notHatched`. */
  readonly setGrants: (params: SetBuddyGrantsParams) => Promise<void>;
  /** The actions the caller has approved for their buddy, in `AGENT_ACTIONS` order.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` while the switch is off, or `notHatched`. */
  readonly grants: (params: ListBuddySessionsParams) => Promise<readonly AgentAction[]>;
  /** Run one bash script in the workbench for the caller's buddy. Each host command it reaches asks `canAgent` over a
   *  standing read fresh at that moment, so a switch turned off mid-run refuses the next command.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled` or `notHatched` before any Worker starts. */
  readonly runWorkbench: (params: RunBuddyWorkbenchParams) => Promise<WorkbenchRunResult>;
  /** Delete the caller's buddy: its agent principal and grants, then its workspace. Works while the switch is off, so a
   *  user can always remove what the buddy holds. A caller with no buddy is a no-op. */
  readonly delete: (params: DeleteBuddyParams) => Promise<void>;
  /** Start an empty session: a branch on a fresh empty root snapshot.
   *  @throws a `DomainConflictError` when another of the caller's sessions has the name. */
  readonly startSession: (params: StartBuddySessionParams) => Promise<BuddySession>;
  readonly listSessions: (params: ListBuddySessionsParams) => Promise<readonly BuddyListedSession[]>;
  /** The shipped showcase plugins a session can fork, each as the slug `forkPlugin` takes and its manifest's name. */
  readonly examples: (params: ListBuddySessionsParams) => Promise<readonly BuddyExample[]>;
  /** Whether the caller has a buddy they can use: hatched, and the instance switch on. Never refuses, so a surface asks
   *  it before it shows anything of the buddy (D362). */
  readonly status: (params: ListBuddySessionsParams) => Promise<BuddyStatus>;
  /** @throws a `DomainNotFoundError` for a session that is not the caller's. */
  readonly deleteSession: (params: BuddySessionParams) => Promise<void>;
  /** Start a session from a plugin: its root is an import snapshot of the source's files that records the source
   *  plugin and version. A showcase fork carries the authored source alone, so it installs once `build` has run.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.importRefused` when the source breaks the workspace rules,
   *  and a NOT_FOUND for an install that is not the caller's or a slug this build does not ship. */
  readonly forkPlugin: (params: ForkBuddyPluginParams) => Promise<BuddySession>;
  /** Merge the fork's upstream into the session: a file changed on one side merges by itself, and a file changed on
   *  both waits for the caller's choice. Writes nothing unless it answers `merged`.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.mergeStale` when the choices name an upstream that has
   *  changed, `notFork` for a session with no import, and `handOffBinary` or `importRefused`. */
  readonly mergeUpstream: (params: MergeBuddyUpstreamParams) => Promise<BuddyUpstreamMerge>;
  /** The approval screen of the session's head: the bundle as the install funnel reads it, the diff from its base and
   *  the buddy's last reply beside them, with the pin an approval names.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.notBundle` as {@link installSession} does. */
  readonly reviewSession: (params: BuddyReviewSessionParams) => Promise<BuddyApproval>;
  /** The caller's sessions whose head holds a plugin change they have not installed. Builds no bundle. */
  readonly listProposals: (params: ListBuddySessionsParams) => Promise<readonly BuddySession[]>;
  /** Install the reviewed head as the caller's plugin through the plugin domain's install and consent verbs. The
   *  caller's act, never the buddy's. It installs the pinned snapshot, which is immutable, so the bytes are the ones
   *  the screen showed. A head with no `main.js` of its own installs its build output, and only while that output is
   *  what its source compiles to now. With `enable`, the plugin also starts on the reach the installed bundle declares,
   *  read back from the install, never from the caller.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.approvalStale` when the head or its bundle is no longer the
   *  pinned one, and `notBundle` when the head holds nothing to install, its source does not compile, or its build
   *  output is missing or stale. With `enable`, `notEnabled` when the install landed but the plugin did not start; the
   *  install stands. */
  readonly installSession: (params: InstallBuddySessionParams) => Promise<PluginView>;
  /** Apply the named items of a reviewed session: approve-all names every pinned item, a card tap names one. Each
   *  item must still sit in the head with its pinned digest. Each kind's grant is re-read now, each file is parsed again
   *  from the pinned snapshot, which is immutable, and each applies through its kind's op as the caller's own act. An
   *  applied proposal file leaves the session in a snapshot the caller authors. A rule is created enabled, because
   *  this approval is the user's consent.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.approvalStale` for an item the pin does not name or whose
   *  digest moved, and `approvalRefused` when its kind's grant is gone or its file no longer parses, before any item
   *  applies. */
  readonly applyProposals: (params: ApplyBuddyProposalsParams) => Promise<BuddyApplied>;
  /** Turn down the named proposal files of a reviewed session: each must still sit in the head with its pinned digest,
   *  as for {@link BuddyService.applyProposals}, and nothing applies. The files leave the session in a snapshot the
   *  caller authors, so the buddy's next turn finds them gone. Needs no kind grant, since nothing is changed on the
   *  caller's behalf.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.approvalStale` for an item the pin does not name or whose
   *  digest moved, and `approvalRefused` for the session's plugin, which is installed or left, never turned down. */
  readonly discardProposals: (params: DiscardBuddyProposalsParams) => Promise<void>;
  /** Host op for a chat-area tool: store one draft only when its kind's grant holds and its kind's parse admits it.
   *  Never a user door; a refusal comes back as data for the tool to show the buddy. */
  readonly writeDraft: (params: WriteBuddyDraftParams) => Promise<WrittenBuddyDraft>;
  /** The caller's waiting chat-area drafts as cards, beside every stored draft that no longer parses. */
  readonly reviewDrafts: (params: ListBuddySessionsParams) => Promise<BuddyDraftsReview>;
  /** Apply the named drafts, as {@link BuddyService.applyProposals} applies files: each parsed again, each kind's
   *  grant re-read, each through its kind's op; an applied draft is deleted.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.approvalStale` for a draft that is no longer waiting, and
   *  `approvalRefused` as {@link BuddyService.applyProposals} does, before any draft applies. */
  readonly applyDrafts: (params: ApplyBuddyDraftsParams) => Promise<BuddyApplied>;
  /** Turn the named drafts down: each is deleted and nothing applies. A draft needs no grant to be discarded.
   *  @throws a `DomainNotFoundError` for a draft that is not the caller's or is no longer waiting, before any is deleted;
   *  a draft of another user answers as one that does not exist. */
  readonly discardDrafts: (params: DiscardBuddyDraftsParams) => Promise<void>;
  /** Remove buddy-database rows whose user or agent principal no longer exists in the main database. Boot runs it.
   *  @returns how many (owner, agent) pairs it purged. */
  readonly sweepOrphans: () => Promise<number>;
  /** Send the caller's message to their buddy on one of their sessions as a build: a `buddy-build` workload that runs
   *  the loop until the buddy replies with no tool call, the step limit, a cap or a run of failed checks. The build
   *  outlives the request; its row carries its progress and result.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled`, `notHatched`, `modelUnset` or `modelNoTools`
   *  before anything is queued, and a `DomainConflictError` while another of the caller's builds is active. */
  readonly send: (params: BuddySendParams) => Promise<WorkloadRef>;
  /** Set or clear the session's workspace limit (D364). When the session's last build stopped at the limit and the new
   *  one leaves room, the same build continues from its next step: the answer is its queued run, else `null`. */
  readonly setLimit: (params: SetBuddyLimitParams) => Promise<WorkloadRef | null>;
  /** Compact the session now, whatever its fill. The record keeps every entry; only what later steps send changes.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.nothingToCompact` when nothing follows the last compaction. */
  readonly compact: (params: BuddySessionParams) => Promise<void>;
  /** The caller's context size against the assigned model's window, and the session's fill when a session is named. */
  readonly context: (params: BuddyContextParams) => Promise<BuddyContextView>;
  /** Set the caller's context size, or return it to the model's window with `null`. */
  readonly setContextSize: (params: SetBuddyContextSizeParams) => Promise<void>;
  /** One chat-area turn: the buddy answers outside any workspace, with only the chat area's tools. Never refused by a
   *  workspace limit; charged to the spend ledger.
   *  @throws a `DomainOperationError` with `BUDDY_OP_CODES.disabled`, `notHatched`, `modelUnset` or `modelNoTools`. */
  readonly chat: (params: BuddyChatParams) => Promise<BuddyChatReply>;
  /** The chat area's record, in order. */
  readonly chatTranscript: (params: ListBuddySessionsParams) => Promise<readonly BuddyTranscriptEntry[]>;
  /** The session's record, in order: what the pane's console shows. */
  readonly transcript: (params: BuddySessionParams) => Promise<readonly BuddyTranscriptEntry[]>;
  /** The files of the session's head snapshot, by path, each with its size in bytes and no contents.
   *  @throws a `DomainNotFoundError` for a session that is not the caller's. */
  readonly sessionFiles: (params: BuddySessionParams) => Promise<readonly BuddySessionFile[]>;
  /** The session's snapshots as a git log: its own line from the head, newest first, a page at a time.
   *  @throws a `DomainNotFoundError` for a session that is not the caller's, or a `from` that is not on its line. */
  readonly sessionHistory: (params: BuddyHistoryParams) => Promise<BuddyHistoryPage>;
  /** The files two of the session's snapshots hold differently: the snapshot against its parent, or against `against`.
   *  @throws a `DomainNotFoundError` for a session that is not the caller's or a snapshot it does not reach. */
  readonly snapshotDiff: (params: BuddySnapshotDiffParams) => Promise<readonly BuddySnapshotFileDiff[]>;
  /** Return the session's workspace to a snapshot's files as a new snapshot the caller authors, so no history is lost.
   *  It changes files only: no grant, install or approval moves with it.
   *  @throws a `DomainConflictError` while a build runs in the session, a `DomainOperationError` with
   *  `BUDDY_OP_CODES.nothingToRestore` for the snapshot the session already holds, and a `DomainNotFoundError` as
   *  `snapshotDiff` does. */
  readonly restoreSnapshot: (params: RestoreBuddySnapshotParams) => Promise<{ readonly snapshotId: BuddySnapshotId }>;
  /** What the caller's buddy's test runs draw on at the broker (D349) against their limits: its principal's Workers in
   *  use and requests waiting against the most it may hold, and the CPU and wall limits one `js` or `run` ends at. */
  readonly testRunBudgets: (params: ListBuddySessionsParams) => Promise<PluginOwnerBudgets>;
  /** The house default caps, the buddy role's bound connection with its own pricing, and the named session's latest
   *  build against its caps. Never refuses for want of a model: the connection reads `null` until one is bound.
   *  @throws a `DomainNotFoundError` for a session that is not the caller's. */
  readonly budget: (params: BuddyBudgetParams) => Promise<BuddyBudgetView>;
  /** One build's trace: its loop steps, the commands it ran and every refusal it met, joined with the provider request
   *  and reply each step's wire entry carries. A build with the wire capture off answers its own records
   *  with every request arm `not-captured` — an absence, never an empty request. Synchronous by design: it reads the
   *  in-memory rings and touches no store.
   *  @throws a `DomainForbiddenError` for a caller without the `owner` global action (D17). */
  readonly trace: (params: BuddyTraceParams) => BuddyTraceRead;
  /** The caller's own hatch trace: every rule fire their hatches raised, newest first, each naming the
   *  hatch-written asset and the fire's terminal. Scoped by the caller's own id, because a hatch is any user's act.
   *  Synchronous by design: it reads the in-memory ring and touches no store. */
  readonly hatchTrace: (params: BuddyHatchTraceParams) => BuddyHatchTraceRead;
  /** Compose-time only: register the workspace area's tools on the registry's agent partition. The members are the
   *  registrations in `packages/server/src/domain/buddy/verbs/agent-tools.ts`. */
  readonly registerAgentTools: (register: RegisterAgentTool<"workspace">) => void;
  /** Compose-time: register the chat area's expert tools (D364), which answer from the live registries and never touch a
   *  workspace. */
  readonly registerChatTools: (register: RegisterAgentTool<"chat">) => void;
  /** Compose-time only: the `buddy-build` kind the workloads registry runs builds through. */
  readonly workloadContribution: WorkloadContribution<"buddy-build">;
}

/** The caller's own connection ids, every kind. Answered by connection, asked by the buddy's hatch picker, which judges
 *  each with {@link JudgeBuddyModelOp}. */
export type ListOwnConnectionIdsOp = (principal: Principal) => Promise<readonly UserConnectionId[]>;

/** Bind the caller's buddy role to a connection through the binding write. Answered by connection, asked by the
 *  buddy's hatch once the buddy exists. */
export type BindBuddyRoleOp = (principal: Principal, connectionId: UserConnectionId) => Promise<void>;
