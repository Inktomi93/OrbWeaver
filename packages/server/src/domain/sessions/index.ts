// domain/sessions — FRONT DOOR: the only legal external import. Import cross-boundary identity and session
// types directly from their canonical @orb/contracts homes.

export type { SeedOwnerParams } from "./contract/boot.ts";
// The binding and pending-join cookies' Max-Age at the route tier is these same windows.
export { OIDC_PENDING_JOIN_TTL_MS, OIDC_TRANSACTION_TTL_MS } from "./contract/policy.ts";
export type { ProvisionDenyReason } from "./contract/results.ts";
export type { SessionsRolePolicy, SessionsRolePolicyConfig } from "./contract/role-policy.ts";
export type { SessionsContext, SessionsCryptoOps, SessionsService } from "./contract/service.ts";
export type { DomainOidcStore } from "./persistence/oidc-store.ts";
export { createOidcStore } from "./persistence/oidc-store.ts";
// `createListSeedAccountIds` enumerates every account, so it takes `BootDatabaseHandle`, which only boot mints (D335).
export { backfillSubjectIssuers, createListSeedAccountIds, selectHandleById, selectHandlesByIds } from "./persistence/users.ts";
export { createSessionsService } from "./service.ts";
export { createSessionsRolePolicy } from "./substrate/role-policy.ts";
export { createTokenHasher } from "./tokens/tokens.ts";
// The disabled-account containment read compose wires into every non-request consumer (fail-closed on a missing row).
export { createResetOwnerPassword } from "./verbs/reset-owner-password.ts";
export { createResolveUserEnabled } from "./verbs/resolve-user-enabled.ts";
export { createSeedOwner } from "./verbs/seed-owner.ts";
// A boot verb that reads or writes rows of every owner takes `BootDatabaseHandle`, which only boot mints (D335).
export { createSettleSessionSecret } from "./verbs/settle-session-secret.ts";
