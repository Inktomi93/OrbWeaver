// The `can()` guard seam — the one place a privilege is decided: the global role ladder, the chat host, and the agent
// gate `canAgent` (D60). The
// comparisons themselves are `userRoleSatisfies` and `isHostRole` in `@orb/contracts/identity`, which every other
// reader of a role shares (invariant 6).
//
// Pure — no `Db`, no I/O. The decision is made over the immutable `Principal` + the resource data the
// caller passes in (chat passes the {@link ChatMembership} it loaded — admin never reads chat's db).
// Authorization is re-evaluated per call; the decision is never cached back onto the Principal.

import type { IsAdmin, IsOwner, RequireAdmin, RequireOwner } from "@orb/contracts/admin";
import type {
  AgentAction,
  AgentStanding,
  AgentVerdict,
  Can,
  CanAgent,
  ChatAction,
  ChatMembership,
  GlobalAction,
  Principal,
  ResourceRef,
  UserRole,
  UserRoleState,
} from "@orb/contracts/identity";
import { isHostRole, userRoleSatisfies } from "@orb/contracts/identity";
import { DomainForbiddenError } from "@orb/kit/errors";
import { participantRoleValue, userRoleValue } from "#primitives/role-data/decode";

/** Target validity for the immutable bootstrap owner, not a caller-privilege decision. */
export function isBootstrapOwnerRole(role: UserRoleState): boolean {
  return isBootstrapOwnerRoleCode(userRoleValue(role));
}

/** A requested role is input data, not the caller's authority or a resolved target record. */
export function isBootstrapOwnerRoleCode(role: UserRole): boolean {
  return userRoleSatisfies(role, "owner");
}

/** The GLOBAL-scope decision (the global-role axis). Throws on deny. */
function decideGlobal(principal: Principal, action: GlobalAction): void {
  if (!userRoleSatisfies(userRoleValue(principal.role), action)) {
    throw new DomainForbiddenError(`requires ${action} privilege`);
  }
}

/** The chat-scope decision — a pure verdict over the membership fed in. Exhaustive over `ChatAction`: a new
 *  action fails tsc at the `never`. */
function decideChat(action: ChatAction, membership: ChatMembership): void {
  switch (action) {
    case "read":
      // Present membership is established by chat's `loadMemberChat` before `can()` is reached. Any present
      // member reads in v1 — this is the seam where a future `observer` participant kind will deny.
      return;
    case "host": {
      if (!isHostRole(participantRoleValue(membership.role))) {
        throw new DomainForbiddenError("requires the room host");
      }
      return;
    }
    default: {
      const _exhaustive: never = action;
      throw new DomainForbiddenError(`unsupported chat action: ${String(_exhaustive)}`);
    }
  }
}

// The impl param types are the broad unions (the overloaded `Can` couples action↔resource-kind at every
// call site, so the `as` re-narrowing below is sound). Exhaustive over `resource.kind`.
export const can: Can = (principal: Principal, action: GlobalAction | ChatAction, resource: ResourceRef): void => {
  switch (resource.kind) {
    case "global":
      decideGlobal(principal, action as GlobalAction);
      return;
    case "chat":
      decideChat(action as ChatAction, resource.membership);
      return;
    default: {
      const _exhaustive: never = resource;
      throw new DomainForbiddenError(`unsupported resource: ${JSON.stringify(_exhaustive)}`);
    }
  }
};

export const requireAdmin: RequireAdmin = (principal) => {
  can(principal, "admin", { kind: "global" });
  return principal.userId;
};

export const requireOwner: RequireOwner = (principal) => {
  can(principal, "owner", { kind: "global" });
  return principal.userId;
};

// The boolean form of a GLOBAL gate — the same `can()` decision, caught into a verdict so a caller that
// must branch (rather than throw) can ask it. ONE catch serves both exported gates below: a second copy
// would be a second place the role ladder could be mis-spelled, which is what this file exists to prevent.
function allowsGlobal(principal: Principal, action: GlobalAction): boolean {
  // FAIL-CLOSED — the ONE `can()` kernel's refusal collapses to a boolean verdict for a role-aware caller; a denied
  // `can()` can never read as allowed, and any other throw rejects.
  try {
    can(principal, action, { kind: "global" });
    return true;
  } catch (error) {
    if (!(error instanceof DomainForbiddenError)) {
      throw error;
    }
    return false;
  }
}

/** owner ∪ admin, as a verdict — for role-aware SCOPING (workloads widens a listing for an admin). */
export const isAdmin: IsAdmin = (principal) => allowsGlobal(principal, "admin");

/**
 * OWNER-only, as a verdict. Its consumer is `entry/auth/seam.ts::debugGateAdmits` — the /api/_debug
 * admission arm, which cannot throw (it short-circuits a hono middleware's token check).
 *
 * WHY THAT DOOR IS OWNER AND NOT `isAdmin` (D17): behind it sit principal-BLIND whole-deployment reads —
 * any room's message content, every user's config rows, and the provider wire-capture ring (the literal
 * assembled prompt of every user's turn, plus the model's reply bytes under `WIRE_CAPTURE_REPLY`). D17 makes
 * `owner` the single box holder and `admin` DELEGATED in-app authority that cannot reach owner-only
 * resources, and it puts an actor's inference connections under the principal who configured them with no
 * owner credential inherited by another principal. Box diagnostics are the owner's, not a delegate's.
 */
export const isOwner: IsOwner = (principal) => allowsGlobal(principal, "owner");

const ALLOWED: AgentVerdict = { allowed: true };

type AgentDecision = (standing: AgentStanding, action: AgentAction) => AgentVerdict;

const needsGrant: AgentDecision = (standing, action) => (standing.grants.has(action) ? ALLOWED : { allowed: false, refusal: "not-granted" });

// One row per action, so an action added to the tuple fails tsc here until someone decides it (D60).
const AGENT_DECISIONS = {
  speak: needsGrant,
  "tool-propose": needsGrant,
  "workspace-write": needsGrant,
  build: needsGrant,
  "test-run": needsGrant,
  propose: needsGrant,
  settings: needsGrant,
} as const satisfies Record<AgentAction, AgentDecision>;

/**
 * The agent gate (D60, wall two). Each of the three switches refuses every action before its decision row runs.
 * @remarks An agent is never a {@link Principal}, so the decision runs over the standing the caller read for the agent
 * row, never over a session.
 */
export const canAgent: CanAgent = (standing, action) => {
  if (!standing.instanceEnabled) {
    return { allowed: false, refusal: "instance-off" };
  }
  if (!standing.ownerEnabled) {
    return { allowed: false, refusal: "owner-disabled" };
  }
  if (!standing.agentEnabled) {
    return { allowed: false, refusal: "agent-disabled" };
  }
  return AGENT_DECISIONS[action](standing, action);
};
