// Every keyed leaf's key is a setting of the section its catalog section declares, so the buddy can address the setting
// from the pane that shows it: the Looks pane's row names `theme.selectedThemeId`, the chat-behavior rows name `chat.*`,
// and World info names `worldInfo.*`. Layer: contract, because the subjects are the catalog and the buddy's settings
// reference as data. Red: the Looks leaf's `selectedThemeId` read as a key of `appearance` (the measured refusal — a
// keyed section's key living in a namespace the pane does not name), a keyed section that declares no settingsSection,
// or a key no user setting holds.
// @subject packages/server/src/domain/buddy/substrate/check.ts
// @subject packages/contracts/src/settings-catalog/types.ts

import type { CatalogGroup, CatalogSection } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/node";
import { catalogKeyGaps } from "#server/domain/buddy/substrate/check.ts";
import { buddySettingsReference } from "#server/domain/buddy/substrate/index.ts";

const REFERENCE = buddySettingsReference();
const LOOKS = CONFIG_CATALOG.appearance.looks;

/** The real catalog with the Looks section replaced by `looks`. */
function withLooks(looks: CatalogSection): Readonly<Record<string, CatalogGroup>> {
  return { ...CONFIG_CATALOG, appearance: { ...CONFIG_CATALOG.appearance, looks } };
}

test("every keyed leaf names a setting of the section its catalog section declares", () => {
  expect(REFERENCE.length).toBeGreaterThan(0);
  expect(catalogKeyGaps(CONFIG_CATALOG, REFERENCE)).toEqual([]);
});

test("a leaf whose key lives in another section names it, and the pane's own section is the gap", () => {
  expect(LOOKS.settingsSection).toBe("theme");
  expect(catalogKeyGaps(withLooks({ ...LOOKS, settingsSection: "appearance" }), REFERENCE)).toEqual([
    'leaf appearance/looks::shipped-looks names key "selectedThemeId", which appearance does not hold',
  ]);
});

test("a keyed section that declares no settingsSection is a gap that names its leaf", () => {
  const { settingsSection: _dropped, ...withoutSection } = LOOKS;
  expect(catalogKeyGaps(withLooks(withoutSection), REFERENCE)).toEqual([
    'leaf appearance/looks::shipped-looks names key "selectedThemeId" and its section declares no settingsSection',
  ]);
});
