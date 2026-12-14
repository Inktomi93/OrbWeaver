import type { CatalogServedSetting, CatalogTree } from "@orb/contracts/settings-catalog";
import { catalogLeavesOf } from "@orb/contracts/settings-catalog";

/** Every keyed leaf whose key is not a setting of the section's declared namespace, one line each; empty when every
 *  leaf's key belongs to the section it sits in. A leaf's `key` is the setting's wire path below its section's
 *  `settingsSection` (the Looks pane's `shipped-looks` names `theme.selectedThemeId`), and the buddy explains a setting
 *  from its leaf alone — a key the declared section does not hold is a setting no door can address, and
 *  `explain_setting` cannot answer it from the pane that shows it. `settings` is every user setting by section and key,
 *  as the settings schema lists them. */
export function catalogKeyGaps(tree: CatalogTree, settings: readonly CatalogServedSetting[]): readonly string[] {
  return Object.entries(tree).flatMap(([groupId, group]) =>
    Object.entries(group).flatMap(([sectionId, section]) => {
      const subject = (leafId: string): string => `leaf ${groupId}/${sectionId}::${leafId}`;
      return Object.entries(section.settings ?? {}).flatMap(([leafId, leaf]) => {
        const key = leaf.key;
        if (key === undefined) {
          return [];
        }
        if (section.settingsSection === undefined) {
          return [`${subject(leafId)} names key "${key}" and its section declares no settingsSection`];
        }
        const owned = settings.some((setting) => setting.section === section.settingsSection && (key === setting.key || key.startsWith(`${setting.key}.`)));
        return owned ? [] : [`${subject(leafId)} names key "${key}", which ${section.settingsSection} does not hold`];
      });
    }),
  );
}

/** Every setting the buddy explains that the catalog does not place, one line each; empty when each one has exactly one
 *  leaf. A keyed leaf always teaches (`catalogTeachingGaps` in `packages/client/src/lib/check.ts` refuses one that does not), so with both checks empty
 *  every served setting has teaching.
 *
 *  The buddy explains a setting from its leaf's teaching alone, so a served setting with no leaf, or with two (a bare
 *  key two sections share), leaves it nothing true to say. */
export function catalogServedGaps(tree: CatalogTree, served: readonly CatalogServedSetting[]): readonly string[] {
  return served.flatMap((setting) => {
    const name = `${setting.section}.${setting.key}`;
    const leaves = catalogLeavesOf(tree, setting);
    if (leaves.length === 0) {
      return [`${name} is explained to the buddy and no catalog leaf writes it`];
    }
    return leaves.length === 1
      ? []
      : [`${name} is written by ${leaves.length} catalog leaves: ${leaves.map((at) => `${at.group}/${at.sub}::${at.setting}`).join(", ")}`];
  });
}
