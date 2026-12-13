// @orb/contracts/admin — the global-role guard shapes the guards domain implements and sibling domains receive as
// injected ops. Authorization is per-call on the Principal handed in: the guard never re-queries identity or caches a
// decision onto it.

import type { UserId } from "@orb/kit/ids";
import type { Principal, UserRole, UserRoleState } from "#identity";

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

/** The process restart the composition root owns (`entry/lifecycle.ts`), injected because a domain may neither close
 *  the app nor end the process. */
export interface ServerRestartPort {
  /** True when the launcher that respawns on the restart exit code started this process (`@orb/kit/supervisor`). */
  readonly supervised: boolean;
  /** Closes the app and exits with the restart code on a later tick, so the caller's answer is sent first. Never throws. */
  readonly restart: () => void;
}

/** A restart refused because no launcher would respawn this process. */
export const RESTART_UNSUPERVISED_OP_CODE = "restart_unsupervised";

/** A restart refused because the caller confirmed against another process instance. */
export const RESTART_INSTANCE_CHANGED_OP_CODE = "restart_instance_changed";
