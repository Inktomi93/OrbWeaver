// domain/buddy/contract/params — every verb's params. A verb takes only its caller: the buddy's user is the only
// user any buddy verb acts for (D60), so no verb carries a target user id.

import type { AgentAction, Principal } from "@orb/contracts/identity";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { BuddyForkSource, BuddyMergeResolutions } from "./fork.ts";

export interface HatchBuddyParams {
  readonly principal: Principal;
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

export interface RunBuddyWorkbenchParams extends BuddySessionParams {
  readonly script: string;
}

export interface BuddySendParams extends BuddySessionParams {
  /** The user's message to the buddy. */
  readonly text: string;
}

export interface BuddyContextParams {
  readonly principal: Principal;
  /** The session whose fill the view reads; absent reads the size alone. */
  readonly sessionId?: BuddyBranchId;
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

export interface MergeBuddyUpstreamParams extends BuddySessionParams {
  /** Absent: merge only when no file changed on both sides. */
  readonly resolutions?: BuddyMergeResolutions;
}
