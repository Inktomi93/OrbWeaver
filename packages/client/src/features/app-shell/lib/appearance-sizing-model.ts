// The "Sizing" appearance-section MODEL (SET-SEAMS §6): the one `ConfigSubcategory` shared by the contribution def
// and the section body's `<Section>` anchor stamp. app-shell reads every knob here (the shell scope tokens,
// `data-elevation` and the root appearance channel), and §6's rule is that a section is owned by its reader.
// The `sizing` anchor id is stable (§7.1), so a fuzzy jump for "density" lands on a real anchor.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { APPEARANCE_OWNER_KEYS } from "#lib";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";
import { DENSITY_ITEMS, ELEVATION_ITEMS } from "./appearance-select-items.ts";

export const APPEARANCE_SIZING_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.appearance, "sizing", {
  leaves: { density: { options: DENSITY_ITEMS }, elevation: { options: ELEVATION_ITEMS } },
});

/** The `appearance` keys this section — and ONLY this section — WRITES (SET-SEAMS §2.3 S1/S2). ONE
 *  spelling, three consumers: the body's `pickKeys` projection + seeded defaults, its `Pick`-derived form
 *  type, and the contribution's `owns` claim — so "the patch names only the keys this section owns" is true
 *  by construction, and the door's `assertSettingsKeyPartition` proves the namespace stays a partition.
 *  Lives beside the nav entry (both are this section's non-JSX identity data, shared by the def and the
 *  body without either importing the other). */
export const APPEARANCE_SIZING_KEYS = APPEARANCE_OWNER_KEYS.sizing;
