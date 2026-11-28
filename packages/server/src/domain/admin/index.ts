// domain/admin — front door (the only legal external import). Also re-exports the guard seam primitives
// (can/isAdmin/isOwner/requireAdmin/requireOwner) — NOT AdminService methods — which the entry composition
// injects into the other domains that gate; a sibling domain never runtime-imports them sideways.

export type { AdminCardEmbedDeps } from "./contract/ops.ts";
export type { AdminContext, AdminService, ServerRestartPort } from "./contract/service.ts";
export { can, isAdmin, isOwner, requireAdmin, requireOwner } from "./guard.ts";
export { createAdminService } from "./service.ts";
export { createAdminCardEmbed } from "./verbs/card-embed.ts";
export { createEnabledUserIds } from "./verbs/enabled-user-ids.ts";
export { createPluginDistributionRecipients, createPluginUserHandles } from "./verbs/plugin-recipients.ts";
export { createAdminSessionPort } from "./verbs/session-policy.ts";
export { createSignupMinterCheck } from "./verbs/signup-minter-check.ts";
