// Operator recovery of the owner's local password, run from a shell on the box (`entry/reset-owner-password.ts`).
// SECURITY: no Principal exists here and none is minted. The caller already holds the database and the session pepper,
// which together hold every credential, so this grants it nothing new. The new hash, its audit row and the revoke of
// every owner session commit in one batch: a password that someone else learned stops working everywhere at once.

import { batchLed } from "@orb/db/query";
import { databaseForOwner, statementForOwner } from "@orb/db/wiring-owner";
import type { Handle, UserId } from "@orb/kit/ids";
import type { ResetOwnerPasswordContext, ResetOwnerPasswordParams } from "../contract/boot.ts";
import { revokeAllForUserStatement } from "../persistence/sessions.ts";
import { selectBootstrapOwner, setOwnerPasswordStatement } from "../persistence/users.ts";

const RESET_OWNER_PASSWORD = "sessions.resetOwnerPassword";

/** Build the reset: set `passwordHash` on the owner row and sign the owner out everywhere. Resolves to the owner, or
 *  `null` when the box has no owner row yet. */
export function createResetOwnerPassword(
  deps: ResetOwnerPasswordParams,
): (passwordHash: string) => Promise<{ readonly id: UserId; readonly handle: Handle } | null> {
  const ctx: ResetOwnerPasswordContext = { ...deps, db: databaseForOwner(deps.db) };
  return async (passwordHash) => {
    const owner = await selectBootstrapOwner(ctx.db);
    if (owner === undefined) {
      return null;
    }
    const at = ctx.now();
    const entry = { actorUserId: owner.id, action: RESET_OWNER_PASSWORD, entityType: "user", entityId: owner.id };
    // The audit insert is statement 2: its `changes()` guard reads the password write, never the revoke tail.
    const [written] = await ctx.db.batch(
      batchLed(setOwnerPasswordStatement(ctx.db, owner.id, passwordHash), [
        statementForOwner(ctx.auditStatementAfterWrite(entry, at)),
        revokeAllForUserStatement(ctx.db, owner.id, at),
      ]),
    );
    return written.length === 0 ? null : { id: owner.id, handle: owner.handle };
  };
}
