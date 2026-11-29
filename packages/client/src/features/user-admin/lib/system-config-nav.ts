// The nav entries for the five sections the retired SYSTEM pane decomposed into (SET-SEAMS stage 4 / §10 Q2
// — `system` merged INTO `admin`). Each `ConfigSubcategory` is the ONE home shared by its contribution def
// and its `<Section>` anchor stamp, split out so neither imports the other (the rate-limits-nav precedent).
//
// A section keeps its `(category, subId)` pair across a move (§7.1/§7.2). The CATEGORY half necessarily changed with the
// pane merge — that is the one anchor break §10 Q2 authorises, and it is total: no `config-anchor-system-*`
// id survives anywhere.

import { CONFIG_CATALOG, MEDIA_TRUST_CONFIG_SUB, MULTI_USER_CONFIG_SUB } from "@orb/contracts/settings-catalog";
import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const MEDIA_TRUST_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, MEDIA_TRUST_CONFIG_SUB);

export const MULTI_USER_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, MULTI_USER_CONFIG_SUB);

export const OPERATIONS_SUBCATEGORY: ConfigSubcategory = configSubcategory(CONFIG_CATALOG.admin, "operations");
