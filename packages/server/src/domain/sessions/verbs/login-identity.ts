// verbs: loadLoginIdentity and matchRecordedAccount — the login identity a backup file records for its maker, and
// whether a file's recorded account is the caller's. Sessions owns the `users` read, so a domain that restores a
// backup reaches this through an injected op. The composition root passes the identity provider this box's sign-in
// verifies (`subjectIssuer`), because no `users` row stores one.
//
// SECURITY: account ids are random per install, so the same person holds a new id on a rebuilt box. A recorded
// account matches the caller by id first, then by login identity, and the order is the guard:
//   1. The recorded id is the caller's: a match, whatever the identity says, as a rename leaves the id in place.
//   2. A file with no identity matches by id only, so a file written before identities were recorded never moves.
//   3. The recorded id names another account on this box, of any kind: that account made the file, and an identity
//      the caller shares with it (a handle freed by a rename and taken again) never reassigns it.
//   4. Otherwise the recorded identity must be the caller's (`recordedLoginRefusal`).
// The file is untrusted and unsigned, so this decides which account a file is restored into, never who may read it:
// whoever holds a file already holds its contents.

import type { LoginIdentity, RecordedAccount, RecordedAccountMatch } from "@orb/contracts/session";
import type { UserId } from "@orb/kit/ids";
import type { SessionsContext, SessionsService } from "../contract/service.ts";
import { selectForProvisionById } from "../persistence/users.ts";
import { loginIdentityOf, recordedLoginRefusal } from "../substrate/login-identity.ts";

const MATCH: RecordedAccountMatch = { match: true };

export function createLoginIdentity(ctx: Pick<SessionsContext, "db">): Pick<SessionsService, "loadLoginIdentity" | "matchRecordedAccount"> {
  async function loadLoginIdentity(userId: UserId, subjectIssuer: string | null): Promise<LoginIdentity | null> {
    const row = await selectForProvisionById(ctx.db, userId);
    // An agent row (D60) never signs in, so it has no login identity to record or match.
    return row === undefined || row.kind !== "human" ? null : loginIdentityOf(row, subjectIssuer);
  }

  async function matchRecordedAccount(userId: UserId, recorded: RecordedAccount, subjectIssuer: string | null): Promise<RecordedAccountMatch> {
    if (recorded.userId === userId) {
      return MATCH;
    }
    if (recorded.identity === null) {
      return { match: false, refusal: "no-identity" };
    }
    if ((await selectForProvisionById(ctx.db, recorded.userId)) !== undefined) {
      return { match: false, refusal: "id-held" };
    }
    const caller = await loadLoginIdentity(userId, subjectIssuer);
    const refusal = caller === null ? "other-identity" : recordedLoginRefusal(caller, recorded.identity);
    return refusal === undefined ? MATCH : { match: false, refusal };
  }

  return { loadLoginIdentity, matchRecordedAccount };
}
