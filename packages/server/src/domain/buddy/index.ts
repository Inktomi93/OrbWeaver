// domain/buddy — FRONT DOOR: the only legal external import. The buddy's principal is a D60 agent `users` row its
// user owns; the workspace, builds and approvals the buddy plan names are not built yet.

export type { BuddyService } from "./contract/service.ts";
export { createBuddyService } from "./service.ts";
