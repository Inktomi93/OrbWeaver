import type { AgentAction, AgentVerdict, ChatAction, ChatResource, GlobalAction, GlobalResource, Principal } from "@orb/contracts/identity";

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
