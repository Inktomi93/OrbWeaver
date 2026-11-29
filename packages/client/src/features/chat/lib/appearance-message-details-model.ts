// The "Message details & actions" appearance-section MODEL (SET-SEAMS §6, stage 1) — the section's two non-JSX facts:
// the ONE `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp.
//
// This subcategory ABSORBS the pane's old `message-actions` sub: `messageActions` is read by the same chat hook as
// the `show*` chips (`use-message-appearance.ts`), so under §6's reader-owns rule they are ONE section — a section is
// the unit of ownership, and a two-key sub whose keys belong to this reader would be a split with no owner-boundary
// behind it. The `message-details` anchor id is unchanged (§7.1); the absorbed sub's search LEAF (`message-actions`)
// travels here intact (§7.2), so the fuzzy jump still lands on a real anchor.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { APPEARANCE_OWNER_KEYS } from "#lib";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";
import { MESSAGE_ACTIONS_ITEMS } from "./appearance-select-items.ts";

export const APPEARANCE_MESSAGE_DETAILS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.appearance, "message-details", {
  leaves: { "message-actions": { options: MESSAGE_ACTIONS_ITEMS } },
});

/** The `appearance` keys this section — and ONLY this section — WRITES (SET-SEAMS §2.3 S1/S2). ONE
 *  spelling, three consumers: the body's `pickKeys` projection + seeded defaults, its `Pick`-derived form
 *  type, and the contribution's `owns` claim — so "the patch names only the keys this section owns" is true
 *  by construction, and the door's `assertSettingsKeyPartition` proves the namespace stays a partition.
 *  Lives beside the nav entry (both are this section's non-JSX identity data, shared by the def and the
 *  body without either importing the other). */
export const APPEARANCE_MESSAGE_DETAILS_KEYS = APPEARANCE_OWNER_KEYS["message-details"];
