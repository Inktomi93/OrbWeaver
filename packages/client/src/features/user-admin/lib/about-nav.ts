// The About group's nav entries: each `ConfigSubcategory` is shared by its contribution def and the section
// body's `<Section>` anchor stamp, split out so neither imports the other.
// The keywords are the words a person types when filing a bug or checking for a new release.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const ABOUT_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.about, "version");

export const ABOUT_UPDATES_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.about, "updates");
