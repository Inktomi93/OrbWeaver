// The one Principal constructor (D1, D40). Only the request seam and the frozen-host bridge may import it
// (policy `mint-importers-principal`); the caller owns admission and where the role came from.
import type { Principal } from "@orb/contracts/identity";

/** Brand already-resolved identity fields as the caller's Principal. */
export function mintPrincipal(fields: Pick<Principal, keyof Principal>): Principal {
  // Frozen: TypeScript lets a holder alias the value through a mutable-field type, and a write there would re-point it.
  return Object.freeze({ ...fields }) as Principal;
}
