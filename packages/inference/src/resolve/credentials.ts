import type { RevokedKeyCause } from "@orb/contracts/credentials";
import { CRED_REVOKED_REASONS, REVOKED_KEY_CAUSES } from "@orb/contracts/credentials";
import { z } from "zod";

const credRevokedReasonSchema = z.enum(CRED_REVOKED_REASONS);

/** The cause for a key revoked for `reason`. A stored reason this build cannot read, or none (a row that is not the
 *  caller's), names no cause it cannot prove: the row is `unavailable`. */
export function revokedKeyCause(reason: string | null): RevokedKeyCause | "unavailable" {
  const parsed = credRevokedReasonSchema.safeParse(reason);
  return parsed.success ? REVOKED_KEY_CAUSES[parsed.data] : "unavailable";
}
