// The Looks section's nav entry (#866 S4 / #297 apply-not-mode): the ONE
// `ConfigSubcategory` shared by the contribution def and the section body's `<Section>` anchor stamp. The
// theme fold: the picker + the builder LEFT the retired rail-foot `theme` modal and live here, first in
// the Appearance group.
//
// TWO LEAVES, NOT THREE (#920). `your-themes` retired with the shipped-vs-yours split — one collection
// renders every theme in one shape, so there is no second row for it to name. The surviving collection
// leaf keeps its `shipped-looks` ID (an id is an address other rows link and deep-links resolve; renaming
// it would break both for a label change) and takes the honest LABEL.

import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const APPEARANCE_LOOKS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.appearance, "looks");
