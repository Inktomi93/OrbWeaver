// `@orb/contracts/settings-catalog` — the DATA half of the settings registry: group ids, section ids and each section's
// leaves with their labels, keywords, settings keys and teaching copy. The client adds the React halves (a control's
// option table, a value formatter, a "Learn more" render, the doors that override a setting) by id; the server and the
// buddy read this module as the app's one account of what each setting is. A string here is spelled nowhere else.
//
// `CONFIG_CATALOG` is keyed group, then section id, then a section's `settings` by leaf id, each in pane order. A group
// with no sections is a library the registry renders itself and has an empty record.
//
// The `buddy` group is catalogued ahead of its client group: the client's group registry is total over `ConfigGroupId`
// only, so a catalogued group outside it renders nowhere until the client declares it.

import type { GlobalAction } from "#identity";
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
import type { CatalogRoleGates } from "./roles.ts";
import { CATALOG_ROLE_GATES } from "./roles.ts";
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

/** The global action a viewer needs to see `section` of `group`, or `null` when every signed-in user sees it. A group
 *  gate outranks a section's own row. `section` is a string because its readers walk a group's section ids at run
 *  time.
 *  @throws Error for a section the group does not hold, unless a group gate answers first: a misspelled or stale id
 *  never reads as ungated. */
export function catalogRequiredAction(group: keyof typeof CONFIG_CATALOG, section: string): GlobalAction | null {
  const gates: CatalogRoleGates[keyof typeof CONFIG_CATALOG] = (CATALOG_ROLE_GATES as CatalogRoleGates)[group];
  if (gates?.group !== undefined) {
    return gates.group;
  }
  if (!Object.hasOwn(CONFIG_CATALOG[group], section)) {
    throw new Error(`the settings catalog has no section ${group}/${section}`);
  }
  const rows: Readonly<Partial<Record<string, GlobalAction>>> = gates?.sections ?? {};
  return rows[section] ?? null;
}

export {
  DEFAULT_HTML_STEP_CONFIG_SETTING,
  FORBID_EXTERNAL_MEDIA_CONFIG_SETTING,
  MEDIA_TRUST_CONFIG_SUB,
  MULTI_USER_CONFIG_SUB,
} from "./admin.ts";
export { MESSAGE_HANDLING_CONFIG_SUB, RUN_CARD_SCRIPTS_CONFIG_SETTING } from "./chat-behavior.ts";
export type { CatalogLeafAddress, CatalogServedSetting } from "./check.ts";
export { catalogLeavesOf, catalogServedGaps, catalogTeachingGaps } from "./check.ts";
export {
  ADD_CONNECTION_SETTING,
  CHAT_MODEL_SETTING,
  CONNECTIONS_LIST_SUB,
  EMBED_MODEL_SETTING,
  MODEL_ROLES_SUBCATEGORY_ID,
  RERANK_MODEL_SETTING,
  UTILITY_MODEL_SETTING,
} from "./connections.ts";
export { CONFIG_GROUP_IDS, type ConfigGroupId, isConfigGroupId } from "./group-ids.ts";
export type { NotificationDeliveryGroupId } from "./notifications.ts";
export {
  NOTIFICATION_DELIVERY_GROUP_IDS,
  NOTIFICATION_DELIVERY_LABELS,
  NOTIFICATION_KIND_COPY,
  NOTIFICATION_KIND_GROUP,
  notificationDeliveryKey,
  notificationLeafId,
  notificationSectionId,
} from "./notifications.ts";
export { PERSONA_LIST_SUB } from "./personas.ts";
export { INSTALLED_PLUGINS_SUBCATEGORY_ID } from "./plugins.ts";
export { CATALOG_ROLE_GATES } from "./roles.ts";
export type { CatalogGroup, CatalogLeaf, CatalogSection, CatalogSettingRef, CatalogTeach } from "./types.ts";
