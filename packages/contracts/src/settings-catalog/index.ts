// `@orb/contracts/settings-catalog` — the DATA half of the settings registry: group ids, section ids and each section's
// leaves with their labels, keywords, settings keys and teaching copy. The client adds the React halves (a control's
// option table, a value formatter, a "Learn more" render, the doors that override a setting) by id; the server and the
// buddy read this module as the app's one account of what each setting is. A string here is spelled nowhere else.

export {
  DEFAULT_HTML_STEP_CONFIG_SETTING,
  FORBID_EXTERNAL_MEDIA_CONFIG_SETTING,
  MEDIA_TRUST_CONFIG_SUB,
  MULTI_USER_CONFIG_SUB,
} from "./admin.ts";
export { MESSAGE_HANDLING_CONFIG_SUB, RUN_CARD_SCRIPTS_CONFIG_SETTING } from "./chat-behavior.ts";
export type { CatalogServedSetting } from "./check.ts";
export { catalogKeyGaps, catalogLeavesOf, catalogServedGaps, catalogTeachingGaps } from "./check.ts";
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
export { BUDDY_PROPOSALS_SUBCATEGORY_ID, INSTALLED_PLUGINS_SUBCATEGORY_ID } from "./plugins.ts";
export { catalogRequiredAction } from "./roles.ts";
export { CONFIG_CATALOG } from "./tree.ts";
export type { CatalogGroup, CatalogLeaf, CatalogSection, CatalogSettingRef, CatalogTeach } from "./types.ts";
