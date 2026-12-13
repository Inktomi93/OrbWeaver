// The one RequestPrincipal constructor. Only the request seam may import it (policy `mint-importers-request-principal`),
// and `orb/principal-mint-site` limits its callers there to the request paths, each of which refuses a disabled account
// before it mints (Spine-Identity-and-Auth §1.8). `ownFunderOf` trusts that read.
import type { Principal, RequestPrincipal } from "@orb/contracts/identity";

/** Brand the identity fields a request path admitted as that request's Principal. */
export function mintRequestPrincipal(fields: Pick<Principal, keyof Principal>): RequestPrincipal {
  // Frozen: a write through a mutable-field alias would otherwise change which account `ownFunderOf` charges.
  const admitted = Object.freeze({ ...fields });
  return admitted as RequestPrincipal;
}
