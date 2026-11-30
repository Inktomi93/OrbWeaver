// env record → AuthConfig builder + the small parse helpers (CSV, host-list). Mode resolvers + `resolve` take the
// `AuthConfig` explicitly; the composition root builds it once from its parsed env record.

import type { Env } from "#foundation/env/record";
import { parseOwnerFallbackTrustedPeers } from "#foundation/env/record";
import type { AuthConfig } from "./contract.ts";

/** Parse a comma-list env value into trimmed non-empty entries (CIDR strings, header names, …). */
function parseCsv(raw: string | undefined): string[] {
  if (raw === undefined) {
    return [];
  }
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// The owner-handle / owner-group env (`OWNER_HANDLES` / `OWNER_GROUP`) is NOT read here: the owner-ROLE
// decision (`determineRole`) is the RESOLUTION tier's (`domain/sessions/substrate/role-policy.ts`, 4c),
// not verification's. Verification only stamps the `defaultHandle` on the `via:"fallback"` identity; the
// seam mints the owner from that discriminant (Spine-Identity-and-Auth invariant 7).

/** Build the live `AuthConfig` from a parsed env record. */
export function authConfigFromEnv(record: Env): AuthConfig {
  return {
    mode: record.AUTH_MODE,
    fallback: record.AUTH_FALLBACK,
    defaultHandle: record.DEFAULT_USER_HANDLE,
    verifyForwardJwt: record.FORWARD_AUTH_VERIFY_JWT,
    ...(record.FORWARD_AUTH_USER_HEADER !== undefined ? { forwardUserHeader: record.FORWARD_AUTH_USER_HEADER } : {}),
    ...(record.FORWARD_AUTH_GROUPS_HEADER !== undefined ? { forwardGroupsHeader: record.FORWARD_AUTH_GROUPS_HEADER } : {}),
    ...(record.FORWARD_AUTH_UID_HEADER !== undefined ? { forwardUidHeader: record.FORWARD_AUTH_UID_HEADER } : {}),
    ...(record.FORWARD_AUTH_EMAIL_HEADER !== undefined ? { forwardEmailHeader: record.FORWARD_AUTH_EMAIL_HEADER } : {}),
    forwardTrustedProxies: record.FORWARD_AUTH_TRUSTED_PROXIES,
    // The parse is `foundation/env`'s, not a fourth CSV split: the ranges the boot warning names and the
    // ranges the peer gate matches must be the SAME list or the operator is reading a lie.
    fallbackTrustedPeers: parseOwnerFallbackTrustedPeers(record.AUTH_FALLBACK_TRUSTED_PEERS),
    ...(record.FORWARD_AUTH_JWT_ISSUER !== undefined ? { jwtIssuer: record.FORWARD_AUTH_JWT_ISSUER } : {}),
    ...(record.FORWARD_AUTH_JWT_AUDIENCE !== undefined ? { jwtAudience: record.FORWARD_AUTH_JWT_AUDIENCE } : {}),
  };
}

type SubjectIssuerEnv = Pick<Env, "OIDC_ISSUER" | "FORWARD_AUTH_VERIFY_JWT" | "FORWARD_AUTH_JWKS" | "FORWARD_AUTH_JWT_ISSUER">;

// SECURITY: the one provider whose tokens this box's sign-in verifies. A login records its own token's issuer beside its
// subject, and a pending-join confirm the issuer its callback's token carried, only while it equals this answer. This
// answer is recorded only by a bind that carries no token (the admin link) and by the boot backfill of subjects bound
// before issuers were stored. Only a verified token names an issuer: the
// unsigned forward-header path is the proxy's word and names none, and a box with the signed path closed (no key
// source) verifies nothing. The forward-header arm reads the same two facts the resolver's token-only switch reads.
const SUBJECT_ISSUER: Record<AuthConfig["mode"], (record: SubjectIssuerEnv) => string | null> = {
  "single-user": () => null,
  local: () => null,
  oidc: (record) => record.OIDC_ISSUER ?? null,
  "forward-header": (record) => (record.FORWARD_AUTH_VERIFY_JWT && record.FORWARD_AUTH_JWKS !== undefined ? (record.FORWARD_AUTH_JWT_ISSUER ?? null) : null),
};

/** The one identity provider whose subjects this box's sign-in mode stores, or `null` when it verifies none. */
export function subjectIssuerOf(mode: AuthConfig["mode"], record: SubjectIssuerEnv): string | null {
  return SUBJECT_ISSUER[mode](record);
}

/** The configured callback URLs, shared by owner-claim publication and OIDC route construction. */
export function oidcRedirectAllowlist(raw: string | undefined): readonly string[] {
  return parseCsv(raw);
}
