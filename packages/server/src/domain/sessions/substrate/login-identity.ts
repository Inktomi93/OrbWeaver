// substrate/login-identity — an account's login identity, and whether two login identities are the same account's.
//
// SECURITY: a login identity is the key the account signs in by. An account bound to an SSO subject is that subject
// alone. Its handle mirrors a mutable IdP username claim that another person can hold later, so the handle never
// stands in for the subject. Every other account is its handle, compared by its D257 key: a case variant or a
// look-alike of a handle is that handle, as every handle writer already treats it. A subject never equals a handle,
// whatever its text, so an SSO account and a local account never match.

import type { LoginIdentity } from "@orb/contracts/session";
import { handleKey } from "@orb/kit/handle-key";
import type { ExternalId, Handle } from "@orb/kit/ids";

/** The login identity of an account row. */
export function loginIdentityOf(account: { readonly externalId: ExternalId | null; readonly handle: Handle }): LoginIdentity {
  return account.externalId === null ? { provider: "local", handle: account.handle } : { provider: "sso", subject: account.externalId };
}

/** Whether `a` and `b` name the same login: the same provider, and the same subject or the same handle key. */
export function sameLoginIdentity(a: LoginIdentity, b: LoginIdentity): boolean {
  switch (a.provider) {
    case "sso":
      return b.provider === "sso" && a.subject === b.subject;
    case "local":
      return b.provider === "local" && handleKey(a.handle) === handleKey(b.handle);
  }
}
