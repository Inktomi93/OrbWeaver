// domain/buddy — FRONT DOOR: the only legal external import. The buddy's principal is a D60 agent `users` row its
// user owns; its sessions live in the buddy database (D363, D365).

export type { BuddyService } from "./contract/service.ts";
export { BUDDY_SESSION_NAME_MAX } from "./contract/workspace.ts";
export { createBuddyService } from "./service.ts";
