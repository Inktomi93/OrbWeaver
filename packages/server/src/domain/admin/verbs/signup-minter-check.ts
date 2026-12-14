// A redeem rechecks both live admission and row-derived global authority; disabling the minter closes old invites.

import type { Principal } from "@orb/contracts/identity";
import type { LoadUserByIdOp } from "@orb/contracts/session";
import type { UserId } from "@orb/kit/ids";
import type { IsAdmin } from "#src/ports/admin.needs.ts";
import type { SignupMinterCheckOp } from "#src/ports/chat.needs.ts";

/** D259 — the minter re-check a signup redeem runs before its batch: the live row must be enabled, and its
 *  row-derived Principal (invariant 1) must pass the same global-admin `can()` the mint asked. */

export function createSignupMinterCheck(
  sessions: { readonly loadUserById: LoadUserByIdOp },
  resolvePrincipal: (userId: UserId) => Promise<Principal>,
  isAdmin: IsAdmin,
): SignupMinterCheckOp {
  return async (minterUserId): ReturnType<SignupMinterCheckOp> => {
    const row = await sessions.loadUserById(minterUserId);
    return row?.enabled === true && isAdmin(await resolvePrincipal(minterUserId));
  };
}
