// The Connections group's nav entries — the ONE home for both ends of the anchor wiring (the
// `workloads-jobs-nav.ts` precedent): each contribution def spells its `nav` from these and each section
// body stamps `configAnchorId("connections", …)` from the same constant. The group is a `sections` skimmer
// — these three ARE its rows: the user's connection rows first (the unit every
// role references), Model roles, then the saved-key reuse view (inference program §5.3a).

import type { RoutableTask } from "@orb/contracts/inference";
import {
  CHAT_MODEL_SETTING,
  CONFIG_CATALOG,
  CONNECTIONS_LIST_SUB,
  EMBED_MODEL_SETTING,
  MODEL_ROLES_SUBCATEGORY_ID,
  RERANK_MODEL_SETTING,
  UTILITY_MODEL_SETTING,
} from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

/** The Model roles leaves a deep link can name, by the role row that renders each one's picker. */
export const ROLE_SETTING_IDS: Readonly<Record<RoutableTask, string | null>> = {
  chat: CHAT_MODEL_SETTING,
  summarize: UTILITY_MODEL_SETTING,
  embed: EMBED_MODEL_SETTING,
  rerank: RERANK_MODEL_SETTING,
  generateImage: null,
  imageEmbed: null,
  buddy: null,
};

export const CONNECTIONS_LIST_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.connections, CONNECTIONS_LIST_SUB);

export const CONNECTIONS_ROLES_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.connections, MODEL_ROLES_SUBCATEGORY_ID);

export const CONNECTIONS_KEYS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.connections, "saved-keys");
