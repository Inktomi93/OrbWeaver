// user-admin/ front door (UI-Arch §2.1) — the ONLY entry into the admin slice (dep-cruiser
// client-feature-front-door). Owns the Admin settings pane (client-architecture-lockdown.md §8/O3,
// M6.2 de-god move) — a real feature imports no other feature; cross-domain reads ride trpc.*.

export { aboutGroup } from "./lib/about-group.tsx";
export { aboutSection, aboutUpdatesSection } from "./lib/about-section.tsx";
export { adminApprovalsSection } from "./lib/admin-approvals-section.tsx";
export { adminGlobalSettingsSection } from "./lib/admin-global-settings-section.tsx";
export { adminGroup } from "./lib/admin-group.tsx";
export { adminLinkSsoSection } from "./lib/admin-link-sso-section.tsx";
export {} from "./lib/admin-model.ts";
export { adminCatalogSection, adminEmbeddingsSection } from "./lib/admin-ops-sections.tsx";
export { adminProvidersSection } from "./lib/admin-providers-section.tsx";
export { adminUsersSection } from "./lib/admin-users-section.tsx";
export { memoryTuningSection } from "./lib/memory-tuning-section.tsx";
export { rateLimitsSection } from "./lib/rate-limits-section.tsx";
export { mediaTrustSection, multiUserSection, operationsSection } from "./lib/system-config-sections.tsx";
export { systemTuningSection } from "./lib/system-tuning-section.tsx";
