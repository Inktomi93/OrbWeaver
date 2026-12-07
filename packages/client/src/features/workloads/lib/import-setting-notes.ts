// The name a restored-settings note gives a setting. The server reports the path in the settings blob (`chat.autoSwipe`,
// or deeper inside one setting's value); the readable names live in the settings catalog, so the path is looked up there
// by the catalog's own leaf match. A path no catalog leaf writes reads as the path itself.

import type { CatalogGroup } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogLeavesOf } from "@orb/contracts/settings-catalog";

const CATALOG_GROUPS: Readonly<Record<string, CatalogGroup>> = CONFIG_CATALOG;

/** The label of the setting that stores `path`, or of the setting whose value holds it: the longest leading part of the path
 *  that a catalog leaf writes. */
export function settingNoteLabel(path: string): string {
  const [section = "", ...below] = path.split(".");
  for (let length = below.length; length >= 1; length -= 1) {
    const [at] = catalogLeavesOf(CONFIG_CATALOG, { section, key: below.slice(0, length).join(".") });
    const label = at === undefined ? undefined : CATALOG_GROUPS[at.group]?.[at.sub]?.settings?.[at.setting]?.label;
    if (label !== undefined) {
      return label;
    }
  }
  return path;
}
