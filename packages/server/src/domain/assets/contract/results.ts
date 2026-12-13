import type { UserId } from "@orb/kit/ids";

// domain/assets/contract/results — verb result shapes that stay server-only. Ownership denial surfaces as
// undefined (→ 404) from getMetadata, not a typed error.

/** The blob-serve gate answer. undefined (not this shape) signals "not found / not yours". */
export interface AssetMetadata {
  readonly mime: string;
  /** The actual CAS owner; present only on roster-avatar exceptions (asset owned by a co-participant). */
  readonly ownerId?: UserId;
}
