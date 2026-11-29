// The settings catalog's one tree: `CONFIG_CATALOG` is keyed group, then section id, then a section's `settings` by
// leaf id, each in pane order. A group with no sections is a library the registry renders itself and has an empty
// record. It lives apart from `index.ts` so a sibling such as `roles.ts` reads it without an import cycle.
//
// The `buddy` group is catalogued ahead of its client group: the client's group registry is total over `ConfigGroupId`
// only, so a catalogued group outside it renders nowhere until the client declares it.

import { ABOUT_CATALOG } from "./about.ts";
import { ADMIN_CATALOG } from "./admin.ts";
import { APPEARANCE_CATALOG } from "./appearance.ts";
import { AUTOMATION_CATALOG } from "./automation.ts";
import { BACKUP_CATALOG } from "./backup.ts";
import { BUDDY_CATALOG } from "./buddy.ts";
import { CHAT_BEHAVIOR_CATALOG } from "./chat-behavior.ts";
import { CONNECTIONS_CATALOG } from "./connections.ts";
import type { ConfigGroupId } from "./group-ids.ts";
import { NOTIFICATIONS_CATALOG } from "./notifications.ts";
import { PERSONAS_CATALOG } from "./personas.ts";
import { PLUGINS_CATALOG } from "./plugins.ts";
import type { CatalogGroup } from "./types.ts";
import { WORKLOADS_CATALOG } from "./workloads.ts";

export const CONFIG_CATALOG = {
  personas: PERSONAS_CATALOG,
  appearance: APPEARANCE_CATALOG,
  "chat-behavior": CHAT_BEHAVIOR_CATALOG,
  notifications: NOTIFICATIONS_CATALOG,
  workloads: WORKLOADS_CATALOG,
  backup: BACKUP_CATALOG,
  connections: CONNECTIONS_CATALOG,
  automation: AUTOMATION_CATALOG,
  admin: ADMIN_CATALOG,
  about: ABOUT_CATALOG,
  regex: {},
  worldInfo: {},
  rosterPreset: {},
  plugins: PLUGINS_CATALOG,
  buddy: BUDDY_CATALOG,
} as const satisfies Record<ConfigGroupId | "buddy", CatalogGroup>;
