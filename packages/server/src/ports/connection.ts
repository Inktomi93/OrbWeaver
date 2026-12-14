import type { Principal } from "@orb/contracts/identity";
import type { AgentConnectionEntry, AgentProviderEntry, ResolveTaskParams, SendAvailability } from "@orb/contracts/inference";
import type { UserConnectionId, UserId } from "@orb/kit/ids";

/** What an agent may read of the connection catalog: the providers its user may use, and the user's connections. */
export interface AgentConnectionCatalog {
  readonly providers: readonly AgentProviderEntry[];
  readonly connections: readonly AgentConnectionEntry[];
}

/** Can the funder's task run under this fold, and if not, why. `Signal` stops a wait on a waking server; a type
 *  parameter because this package cannot name `AbortSignal`. */
export type TaskAvailabilityOp<Signal> = (params: ResolveTaskParams & { readonly signal: Signal }) => Promise<SendAvailability>;

/** Delete this user's buddy role binding. Answered by connection, asked by the buddy's delete. */
export type ReleaseBuddyRoleOp = (userId: UserId) => Promise<void>;

/** Judge a connection for the buddy role by the binding write's own rules: the caller's own row, a model that serves
 *  the role (tool calls included), allows background work, and has a context window its connection or server states —
 *  a guessed one would size every step the familiar runs. Answered by connection, asked by the buddy's hatch
 *  before it provisions anything. */
export type JudgeBuddyModelOp = (principal: Principal, connectionId: UserConnectionId) => Promise<void>;

/** The caller's own connection ids, every kind. Answered by connection, asked by the buddy's hatch picker, which judges
 *  each with {@link JudgeBuddyModelOp}. */
export type ListOwnConnectionIdsOp = (principal: Principal) => Promise<readonly UserConnectionId[]>;

/** Bind the caller's buddy role to a connection through the binding write. Answered by connection, asked by the
 *  buddy's hatch once the buddy exists. */
export type BindBuddyRoleOp = (principal: Principal, connectionId: UserConnectionId) => Promise<void>;

/** Whether a user may hold the buddy role now: `ready` once they hatched a buddy while the instance switch is on, and
 *  `off` while they have their buddy turned off. */
const BUDDY_ROLE_STANDINGS = ["ready", "disabled", "not-hatched", "off"] as const;
export type BuddyRoleStanding = (typeof BUDDY_ROLE_STANDINGS)[number];
