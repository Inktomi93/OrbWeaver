// substrate/login-identity — an account's login identity, and why a recorded login identity is not that account's.
//
// SECURITY: a login identity is the key the account signs in by. An account bound to an SSO subject is that subject
// as its identity provider issued it. Its handle mirrors a mutable IdP username claim that another person can hold
// later, so the handle never stands in for the subject. The issuer is the one the account recorded when its subject
// was bound (`users.external_issuer`), so a box that moves to another provider never relabels an old subject. A
// subject matches only the same subject from the same issuer. An account whose subject no provider verified cannot
// tell whose subject it holds and matches no SSO identity. A recorded identity with no issuer matches the subject
// alone, and only an account that recorded its issuer (D362). Every other account is its handle, compared by its D257
// key: a case variant or a look-alike of a handle is that handle, as every handle writer already treats it. A subject
// never equals a handle, whatever its text.

import type { LoginIdentity, RecordedAccountRefusal } from "@orb/contracts/session";
import { handleKey } from "@orb/kit/handle-key";
import type { ExternalId, Handle } from "@orb/kit/ids";

/** The login identity of an account row; `externalIssuer` is the issuer the row recorded, null when unverified. */
export function loginIdentityOf(account: {
  readonly externalId: ExternalId | null;
  readonly externalIssuer: string | null;
  readonly handle: Handle;
}): LoginIdentity {
  if (account.externalId === null) {
    return { provider: "local", handle: account.handle };
  }
  return account.externalIssuer === null
    ? { provider: "sso", subject: account.externalId }
    : { provider: "sso", issuer: account.externalIssuer, subject: account.externalId };
}

/** Why `recorded` is not the login of `account`, or `undefined` when it is. */
export function recordedLoginRefusal(account: LoginIdentity, recorded: LoginIdentity): RecordedAccountRefusal | undefined {
  switch (account.provider) {
    case "sso":
      if (recorded.provider === "local") {
        return "made-by-local-account";
      }
      if (recorded.subject !== account.subject) {
        return "other-identity";
      }
      if (account.issuer === undefined) {
        return "issuer-unknown";
      }
      return recorded.issuer === undefined || recorded.issuer === account.issuer ? undefined : "other-issuer";
    case "local":
      if (recorded.provider === "sso") {
        return "made-by-sso-account";
      }
      return handleKey(recorded.handle) === handleKey(account.handle) ? undefined : "other-identity";
  }
}
