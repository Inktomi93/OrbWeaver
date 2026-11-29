// domain/buddy/contract/pane — what the pane's workspace and cap readouts read.

import type { TokenPricing } from "@orb/contracts/inference";
import type { BuddyBuildSpend } from "@orb/contracts/workloads";
import type { BuddyBranchId, ModelId, UserConnectionId, WorkloadId } from "@orb/kit/ids";

/** One file of a session's head snapshot: its path and its size in bytes. The contents stay in the buddy database. */
export interface BuddySessionFile {
  readonly path: string;
  readonly size: number;
}

/** A limit on a build's spend: tokens always, and money only on a connection that has a cost. */
export interface BuddySpendCaps {
  readonly tokenCap: number;
  /** `null` for no money limit: the build set none, or the connection has no cost to limit. */
  readonly usdCap: number | null;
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

/** A session's latest build against its caps. */
export interface BuddyBuildBudget {
  /** The workload row the build runs as: its state is read through the workloads doors. */
  readonly workloadId: WorkloadId;
  readonly sessionId: BuddyBranchId;
  readonly caps: BuddySpendCaps;
  /** From the build's own entries; `costUsd` is `null` on a connection with no cost. */
  readonly spend: BuddyBuildSpend;
}

/** What the pane reads beside the model picker and the caps: the house default caps, the bound connection's own
 *  pricing, and the named session's latest build against its caps. */
export interface BuddyBudgetView {
  /** The caps a build gets when its user sets none. The money cap is `null` on a connection with no cost. */
  readonly defaultCaps: BuddySpendCaps;
  /** `null` while the buddy role has no model. */
  readonly connection: BuddyBudgetConnection | null;
  /** `null` for a read not made against a session, or a session that has run no build. */
  readonly build: BuddyBuildBudget | null;
}
