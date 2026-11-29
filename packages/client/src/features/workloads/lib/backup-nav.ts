// The Backup & Restore group's nav entries — the ONE home for both ends of
// the anchor wiring: each contribution def spells its `nav` from these and each section body stamps
// `configAnchorId("backup", …)` from the same constant.

import type { ConfigSubcategory } from "#state";
import { configSubcategory } from "#state";

export const BACKUP_EXPORT_SUBCATEGORY: ConfigSubcategory = configSubcategory("backup", "export");

export const BACKUP_IMPORT_SUBCATEGORY: ConfigSubcategory = configSubcategory("backup", "import");
