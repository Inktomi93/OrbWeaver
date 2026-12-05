// Explicit funder authority for runtime resolution; no credential or server service bag.

import type { AutomationRuleId, UserConnectionId, UserCredentialId, UserId } from "@orb/kit/ids";
import type { Principal } from "#identity";
import type { ResolvedCacheConnectionView } from "./cache-policy.ts";
import type { BindingActor, CapabilityTarget } from "./connection-ref.ts";
import type { ProviderId } from "./provider-id.ts";
import type { SendAvailability } from "./resolved.ts";
import type { Task } from "./tasks.ts";

/** How far a facts read reaches a server: `held` only the facts already held, in memory or in the persisted snapshot,
 *  and nothing is dialed (a read-only question asked before the user commits, such as the change preview: a host
 *  that does not answer must not hold it); `list` the model list and the reads that load no model, never a
 *  per-model probe (the add flow asks what a server states about a model it was just given, and a probe could load
 *  or wake that model); `full` every warm a turn runs. A fact never persisted degrades to the stated and curated
 *  facts on a `held` read. */
export const FACTS_REACHES = ["held", "list", "full"] as const;
export type FactsReach = (typeof FACTS_REACHES)[number];

/** `resolve` / `availability` — the runtime's fold for ONE task under the caller (the funder), optionally in the
 *  context of an actor (a rule, a plugin grant) or against an explicit row, reaching the server as far as `reach`. */

export type ResolveTaskParams = {
  readonly principal: Principal;
  readonly task: Task;
  readonly reach: FactsReach;
} & (
  | { readonly actor?: BindingActor | undefined; readonly connectionId?: undefined }
  | { readonly actor?: undefined; readonly connectionId: UserConnectionId }
);

/** `resolveChatCapability` — one of the caller's OWN connections as the chat funnel sees it, credential-free
 *  (the params panel, the rpg lite gate, the Connections pane's readout). Absent `target` is the chat role. */
export interface ResolveChatCapabilityParams {
  readonly principal: Principal;
  readonly target?: CapabilityTarget | undefined;
}

/** The caller's own connection for a role or a connection id, with the cache context. Takes the acting Principal
 *  and an optional target (owner-checked by the connection domain), and no caller-supplied user id, so the op
 *  can only answer for the caller's own connections. */
export type ResolveChatCapabilityOp<Signal> = (params: ResolveChatCapabilityParams & { readonly signal: Signal }) => Promise<ResolvedCacheConnectionView>;

/** Can the funder's task run under this fold, and if not, why. `Signal` stops a wait on a waking server; a type
 *  parameter because this package cannot name `AbortSignal`. */
export type TaskAvailabilityOp<Signal> = (params: ResolveTaskParams & { readonly signal: Signal }) => Promise<SendAvailability>;

/** The provider this user's credential row was saved for, or `undefined` when the row is not theirs or does not exist.
 *  Answered by the credentials producer, asked by connection admission: the key is sealed to that provider, so a
 *  connection on another provider could never open it. */
export type OwnedCredentialProvider = (ownerId: UserId, credentialId: UserCredentialId) => Promise<ProviderId | undefined>;

/** Is this automation rule authored by this user? Answered by automation, asked by connection bindings. */
export type RuleOwnedBy = (ruleId: AutomationRuleId, userId: UserId) => Promise<boolean>;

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
