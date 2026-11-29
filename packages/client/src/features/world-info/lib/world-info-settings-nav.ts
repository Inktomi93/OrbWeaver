// The World-info settings-section nav entry (Phase B ②) — the ONE `ConfigSubcategory` shared by the
// contribution def (world-info-settings-section.tsx) and the surface's `<Section>` anchor stamp; split out
// so neither imports the other (the chat-behavior-nav / memory-settings-section-nav precedent).

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const WORLD_INFO_SETTINGS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG["chat-behavior"], "world-info");
