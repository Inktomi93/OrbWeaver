// domain/admin — front door (the only legal external import). User management, an aggregator over sessions,
// character and embeddings; the guard seam it gates on is the guards domain's, injected at the composition root.

export type { AdminCardEmbedDeps } from "./contract/ops.ts";
export type { AdminContext, AdminService } from "./contract/service.ts";
export { createAdminService } from "./service.ts";
export { createAdminCardEmbed } from "./verbs/card-embed.ts";
export { createEnabledUserIds } from "./verbs/enabled-user-ids.ts";
export { createPluginDistributionRecipients, createPluginUserHandles } from "./verbs/plugin-recipients.ts";
export { createAdminSessionPort } from "./verbs/session-policy.ts";
export { createSignupMinterCheck } from "./verbs/signup-minter-check.ts";
