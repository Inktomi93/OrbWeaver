// The "Accessibility" appearance-section MODEL (SET-SEAMS §6): the one `ConfigSubcategory` shared by the contribution
// def and the section body's `<Section>` anchor stamp. app-shell reads both knobs (the root appearance channel and the
// boot replay), and §6's rule is that a section is owned by its reader. It renders outside the "Customize this look"
// fold, because a person who needs these should not have to know a fold exists.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { APPEARANCE_OWNER_KEYS } from "#lib";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";
import { OS_PREFERENCE_ITEMS } from "./appearance-select-items.ts";

export const APPEARANCE_ACCESSIBILITY_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.appearance, "accessibility", {
  leaves: { "reduced-motion": { options: OS_PREFERENCE_ITEMS }, "increased-contrast": { options: OS_PREFERENCE_ITEMS } },
});

/** The `appearance` keys this section, and only this section, writes (SET-SEAMS §2.3 S1/S2): the body's projection,
 *  its form type and the contribution's `owns` claim all read this one spelling. */
export const APPEARANCE_ACCESSIBILITY_KEYS = APPEARANCE_OWNER_KEYS.accessibility;
