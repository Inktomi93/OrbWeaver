// domain/buddy/contract/pane — what the pane's workspace and budget readouts read.

import type { BuddyWorkspaceBudget } from "@orb/contracts/buddy";
import type { TokenPricing } from "@orb/contracts/inference";
import type { BuddyBuildSpend } from "@orb/contracts/workloads";
import type { BuddyBranchId, ModelId, UserConnectionId, WorkloadId } from "@orb/kit/ids";

/** One file of a session's head snapshot: its path and its size in bytes. The contents stay in the buddy database. */
export interface BuddySessionFile {
  readonly path: string;
  readonly size: number;
}

/** The model the buddy role is bound to, with what the connection itself states about its price. */
export interface BuddyBudgetConnection {
  readonly connectionId: UserConnectionId;
  readonly model: ModelId;
  /** Whether the connection has a cost. A local or no-cost connection counts tokens and shows no money. */
  readonly metered: boolean;
  /** The connection's own per-million-token rates, or `null` when it states none or has no cost. They say nothing of
   *  any vendor's terms. */
  readonly pricing: TokenPricing | null;
}

/** One model step of a build, with its own reported spend. */
export interface BuddyTurnSpend {
  readonly seq: number;
  /** `costUsd` is `null` on a connection with no cost. */
  readonly spend: BuddyBuildSpend;
}

/** A session's latest build: what it has spent so far, and each step's share. */
export interface BuddyBuildBudget {
  /** The workload row the build began as: its state is read through the workloads doors. */
  readonly workloadId: WorkloadId;
  readonly sessionId: BuddyBranchId;
  /** From the build's own entries; `costUsd` is `null` on a connection with no cost. */
  readonly spend: BuddyBuildSpend;
  readonly turns: readonly BuddyTurnSpend[];
}

/** What the pane reads beside the model picker: the bound connection's own pricing, the named session's workspace limit
 *  against what its model calls have spent, and the session's latest build. A chat turn draws on no limit. */
export interface BuddyBudgetView {
  /** `null` while the buddy role has no model. */
  readonly connection: BuddyBudgetConnection | null;
  /** `null` for a read not made against a session. */
  readonly workspace: BuddyWorkspaceBudget | null;
  /** `null` for a read not made against a session, or a session that has run no build. */
  readonly build: BuddyBuildBudget | null;
}
