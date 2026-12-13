// domain/buddy/contract/params — every verb's params. A verb takes only its caller: the buddy's user is the only
// user any buddy verb acts for (D60), so no verb carries a target user id. A build run takes its workload row's owner,
// which the queue stamped from the caller who started it.

import type { BuddyHatchForm, BuddyHatchLock, BuddyHatchMirrorRow, BuddyLimit, BuddyOwnSheetRow, BuddyPet, BuddyProposalKind } from "@orb/contracts/buddy";
import type { AgentAction, Principal, RequestPrincipal } from "@orb/contracts/identity";
import type { ModelDeltaSink } from "@orb/contracts/inference";
import type { BUDDY_BUILD_WORKLOAD_KIND, ReportProgress, WorkloadParamsByKind } from "@orb/contracts/workloads";
import type { AssetId, BuddyBranchId, BuddyDraftId, BuddyMemoryId, BuddySnapshotId, UserId, WorkloadId } from "@orb/kit/ids";
import type { IanaTimeZone } from "@orb/kit/time";
import type { BuddyApprovalPin, BuddyForkSource, BuddyMergeFrom, BuddyMergeResolutions, BuddyProposalsPin } from "./fork.ts";

export interface HatchBuddyParams {
  readonly principal: Principal;
  /** The model the buddy is born with, the actions it may take, and the choices that apply at the first hatch only: a
   *  later hatch replaces the grants and keeps the companion it finds. */
  readonly form: BuddyHatchForm;
  /** The caller's cancel: the soul generation stops with it and the canned soul the hatch wrote stays. */
  readonly signal: AbortSignal;
}

export interface SetBuddyOnParams {
  readonly principal: Principal;
  readonly on: boolean;
}

/** One of the caller's facts. */
export interface BuddyMemoryParams {
  readonly principal: Principal;
  readonly memoryId: BuddyMemoryId;
}

/** The hatch run's identity lock drafted from the user's brief. */
export interface DraftBuddyHatchLockParams {
  readonly principal: RequestPrincipal;
  readonly brief: string;
  readonly signal: AbortSignal;
}

/** Start a hatch run from the lock the user approved; `symmetric` lets a mirror row be mirrored instead of drawn. */
export interface StartBuddyHatchParams {
  readonly principal: Principal;
  readonly lock: BuddyHatchLock;
  readonly symmetric: boolean;
}

/** A hatch step that only reads or writes the caller's run. */
export interface BuddyHatchParams {
  readonly principal: Principal;
}

/** A hatch step that calls the caller's image model. */
export interface DrawBuddyHatchParams {
  /** The draw spends the caller's own image connection, so it takes the request's Principal. */
  readonly principal: RequestPrincipal;
  readonly signal: AbortSignal;
}

/** Approve the canonical image the user was shown. */
export interface ApproveBuddyHatchParams {
  readonly principal: Principal;
  readonly canonicalAssetId: AssetId;
}

/** Draw one row of the run, or draw it again. */
export interface DrawBuddyHatchRowParams {
  /** The row edit spends the caller's own image connection, so it takes the request's Principal. */
  readonly principal: RequestPrincipal;
  readonly row: BuddyOwnSheetRow;
  readonly signal: AbortSignal;
}

/** Mirror a row from its counterpart instead of drawing it. */
export interface MirrorBuddyHatchRowParams {
  readonly principal: Principal;
  readonly row: BuddyHatchMirrorRow;
}

/** Dress the hatched buddy in another pet: a bundled creature, or a sheet the caller owns. */
export interface SetBuddyPetParams {
  readonly principal: Principal;
  readonly pet: BuddyPet;
}

export interface SetBuddyMemoryOnParams {
  readonly principal: Principal;
  readonly on: boolean;
}

export interface SetBuddyGrantsParams {
  readonly principal: Principal;
  /** The whole approved set; an action left out is revoked. */
  readonly actions: readonly AgentAction[];
}

export interface DeleteBuddyParams {
  readonly principal: Principal;
}

export interface StartBuddySessionParams {
  readonly principal: Principal;
  readonly name: string;
}

export interface ListBuddySessionsParams {
  readonly principal: Principal;
}

export interface BuddySessionParams {
  readonly principal: Principal;
  readonly sessionId: BuddyBranchId;
}

/** The approval screen's read: a head with no `main.js` is compiled, so the caller's signal can stop it. */
export interface BuddyReviewSessionParams extends BuddySessionParams {
  readonly signal: AbortSignal;
}

export interface BuddyHistoryParams extends BuddySessionParams {
  /** The snapshot the page starts at, as the previous page's `next` names it; the session's head when absent. */
  readonly from?: BuddySnapshotId;
}

export interface BuddySnapshotDiffParams extends BuddySessionParams {
  readonly snapshotId: BuddySnapshotId;
  /** The snapshot to compare against; the snapshot's parent (nothing, for a root) when absent. */
  readonly against?: BuddySnapshotId;
}

export interface RestoreBuddySnapshotParams extends BuddySessionParams {
  /** The snapshot whose files the session's workspace returns to. */
  readonly snapshotId: BuddySnapshotId;
}

export interface RunBuddyWorkbenchParams extends BuddySessionParams {
  readonly script: string;
}

export interface BuddySendParams extends BuddySessionParams {
  /** The user's message to the buddy, or `null` to continue where the session's last build stopped. */
  readonly text: string | null;
}

export interface SetBuddyLimitParams extends BuddySessionParams {
  /** The session's workspace limit, or `null` to clear it. */
  readonly limit: BuddyLimit | null;
}

export interface BuddyChatParams {
  readonly principal: Principal;
  /** The user's message to the buddy in the chat area. */
  readonly text: string;
  /** The caller's cancel: the turn ends with it instead of running every round for a request nobody reads. */
  readonly signal: AbortSignal;
}

/** One build's trace read: the build row's workload id, and how many records to return. */
export interface BuddyTraceParams {
  readonly principal: Principal;
  readonly workloadId: WorkloadId;
  readonly limit?: number | undefined;
}

/** The caller's own hatch trace: the fires their hatches raised, newest first. The principal IS the scope. */
export interface BuddyHatchTraceParams {
  readonly principal: Principal;
  readonly limit?: number | undefined;
}

/** One run of a build, as the `buddy-build` workload hands it over. */
export interface BuddyBuildRunParams {
  /** The workload row the build runs as; a rerun after a restart carries the same id. */
  readonly workloadId: WorkloadId;
  /** The build's user: the row's owner. */
  readonly ownerUserId: UserId;
  readonly params: WorkloadParamsByKind[typeof BUDDY_BUILD_WORKLOAD_KIND];
  readonly report: ReportProgress;
  readonly signal: AbortSignal;
  /** One increment of a step's model output, live to the Den and never stored: the step's own entry lands when the
   *  call returns and a reconnect reads that. */
  readonly emitStream: ModelDeltaSink;
}

export interface BuddyContextParams {
  readonly principal: Principal;
  /** The session whose fill the view reads; absent reads the size alone. */
  readonly sessionId?: BuddyBranchId;
}

/** The pane's cap readout: resolving the buddy's connection is the caller's request, so its signal can stop it. */
export interface BuddyBudgetParams extends BuddyContextParams {
  readonly signal: AbortSignal;
}

export interface SetBuddyContextSizeParams {
  readonly principal: Principal;
  /** Tokens, or `null` for the assigned model's window. */
  readonly tokens: number | null;
}

export interface ForkBuddyPluginParams {
  readonly principal: Principal;
  /** The new session's name. */
  readonly name: string;
  readonly source: BuddyForkSource;
}

export interface InstallBuddySessionParams extends BuddySessionParams {
  /** The head and bundle the caller approved on the session's approval screen. */
  readonly pin: BuddyApprovalPin;
  /** The caller chose Install and enable: the plugin also starts, on the reach the screen showed. */
  readonly enable: boolean;
  /** The caller's cancel: a head compiled for the install stops with it. */
  readonly signal: AbortSignal;
}

export interface DiscardBuddyProposalsParams extends BuddySessionParams {
  /** The snapshot and item digests the caller's approval screen showed. */
  readonly pin: BuddyProposalsPin;
  /** The proposal file paths to turn down: one for a card tap. */
  readonly items: readonly string[];
  /** The caller's cancel: a pinned bundle compiled to check the digest stops with it. */
  readonly signal: AbortSignal;
}

export interface ApplyBuddyProposalsParams extends DiscardBuddyProposalsParams {
  /** The item paths to apply: every pinned item for approve-all, one for a card tap. */
  readonly items: readonly string[];
  /** The approving browser's zone, which a created rule's clock follows, as the rule editor's save stamps it. */
  readonly timeZone: IanaTimeZone;
}

export interface WriteBuddyDraftParams {
  /** The buddy's user, whose buddy drafted it in chat. */
  readonly principal: Principal;
  readonly kind: BuddyProposalKind;
  /** The draft as the tool received it; the kind's parse decides whether it is stored. */
  readonly value: unknown;
}

export interface ApplyBuddyDraftsParams {
  readonly principal: Principal;
  /** The drafts to apply: every waiting one for approve-all, one for a card tap. */
  readonly draftIds: readonly BuddyDraftId[];
  readonly timeZone: IanaTimeZone;
}

export interface DiscardBuddyDraftsParams {
  readonly principal: Principal;
  /** The drafts the user turns down: each is the caller's own and waiting. */
  readonly draftIds: readonly BuddyDraftId[];
}

export interface MergeBuddyUpstreamParams extends BuddySessionParams {
  /** Absent: `source`. */
  readonly from?: BuddyMergeFrom;
  /** Absent: merge only when no file changed on both sides. */
  readonly resolutions?: BuddyMergeResolutions;
}
