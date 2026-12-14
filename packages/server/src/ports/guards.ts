// The guards domain's own ops, which sibling domains receive injected. Authorization is per-call on the Principal handed
// in: a guard never re-queries identity or caches a decision onto it.
import type {
  AgentAction,
  AgentVerdict,
  ChatAction,
  ChatResource,
  GlobalAction,
  GlobalResource,
  Principal,
  UserRole,
  UserRoleState,
} from "@orb/contracts/identity";
import type { UserId } from "@orb/kit/ids";

/** What `canAgent` decides over, read fresh per decision: the three switches and the grants the user approved. */
export interface AgentStanding {
  /** `users.enabled` on the agent row. */
  readonly agentEnabled: boolean;
  /** `users.enabled` on the row its `ownerUserId` names. */
  readonly ownerEnabled: boolean;
  /** `EffectiveAppConfig.buddyEnabled`. */
  readonly instanceEnabled: boolean;
  readonly grants: ReadonlySet<AgentAction>;
}

/** The one agent gate (D60): every agent action is decided here. Pure; the caller reads the standing. */
export type CanAgent = (standing: AgentStanding, action: AgentAction) => AgentVerdict;

/** The ONE privilege-decision primitive: throws `DomainForbiddenError` on deny, void on allow. The
 *  overload couples each action set to its resource kind so a mismatch is a compile error. */
export interface Can {
  (principal: Principal, action: GlobalAction, resource: GlobalResource): void;
  (principal: Principal, action: ChatAction, resource: ChatResource): void;
}

/** owner ∪ admin gate. Returns the gated userId (chainable) or throws. */
export type RequireAdmin = (principal: Principal) => UserId;

/** Owner-only gate. Returns the gated userId (chainable) or throws DomainForbiddenError. */
export type RequireOwner = (principal: Principal) => UserId;

/** Boolean form of the owner∪admin gate, for role-aware scoping where a throw would be control flow. */
export type IsAdmin = (principal: Principal) => boolean;

/** Boolean form of the OWNER-only gate — one rung narrower than {@link IsAdmin}, for a gate that must answer
 *  true/false rather than throw (the /api/_debug admission arm). */
export type IsOwner = (principal: Principal) => boolean;

/** Whether a stored role is the immutable bootstrap owner's: target validity, not the caller's privilege. */
export type IsBootstrapOwnerRole = (role: UserRoleState) => boolean;

/** Whether a requested role is the bootstrap owner's: input data, not the caller's authority. */
export type IsBootstrapOwnerRoleCode = (role: UserRole) => boolean;
