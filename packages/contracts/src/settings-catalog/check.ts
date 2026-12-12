import type { ConfigGroupId } from "./group-ids.ts";
import type { CatalogGroup, CatalogLeaf, CatalogSection, CatalogSettingRef, CatalogTeach } from "./types.ts";

type CatalogTree = Readonly<Record<ConfigGroupId, CatalogGroup>>;

function teachGaps(tree: CatalogTree, teach: CatalogTeach, subject: string): readonly string[] {
  const gaps: string[] = [];
  if (teach.summary.trim().length === 0) {
    gaps.push(`${subject} has an empty summary`);
  }
  if (teach.affects.length === 0 || teach.affects.some((entry) => entry.trim().length === 0)) {
    gaps.push(`${subject} has an empty "affects" list or a blank entry`);
  }
  for (const ref of teach.related ?? []) {
    if (!refResolves(tree, ref)) {
      gaps.push(`${subject} relates to ${ref.group}/${ref.sub}::${ref.setting}, which the catalog does not hold`);
    }
  }
  return gaps;
}

function refResolves(tree: CatalogTree, ref: CatalogSettingRef): boolean {
  return tree[ref.group]?.[ref.sub]?.settings?.[ref.setting] !== undefined;
}

function leafGaps(tree: CatalogTree, leaf: CatalogLeaf, subject: string): readonly string[] {
  if (!("none" in leaf.teach)) {
    return teachGaps(tree, leaf.teach, subject);
  }
  const gaps: string[] = [];
  if (leaf.teach.none.trim().length === 0) {
    gaps.push(`${subject} opts out of teaching without a reason`);
  }
  for (const written of [leaf.key, leaf.appKey]) {
    if (written !== undefined) {
      gaps.push(`${subject} writes "${written}" and has no teaching summary`);
    }
  }
  return gaps;
}

function sectionGaps(tree: CatalogTree, section: CatalogSection, at: string): readonly string[] {
  const own = section.teach === undefined ? [] : teachGaps(tree, section.teach, `section ${at}`);
  const leaves = Object.entries(section.settings ?? {}).flatMap(([leafId, leaf]) => leafGaps(tree, leaf, `leaf ${at}::${leafId}`));
  return [...own, ...leaves];
}

/** Every way the catalog fails to teach, one line each; empty when it teaches everything.
 *
 *  A leaf with a settings `key` or an `appKey` must carry a non-blank teaching summary and a non-empty `affects`: a `none` opt-out is for
 *  a row that writes no single key. Any teaching, a section's included, must be non-blank, and a `related` ref must name a
 *  setting the catalog holds. The buddy answers from this text, so a key that teaches nothing leaves it nothing to say. */
export function catalogTeachingGaps(tree: CatalogTree): readonly string[] {
  return Object.entries(tree).flatMap(([groupId, group]) =>
    Object.entries(group).flatMap(([sectionId, section]) => sectionGaps(tree, section, `${groupId}/${sectionId}`)),
  );
}

/** A user setting by its settings section and key, as the settings schema names it. */
export interface CatalogServedSetting {
  readonly section: string;
  readonly key: string;
}

/** Where a catalog leaf sits: its group, section and leaf ids. */
interface CatalogLeafAddress {
  readonly group: string;
  readonly sub: string;
  readonly setting: string;
}

// A leaf's key is the setting's key below the section its pane claims: dotted when the leaf names that section, bare
// when the pane's own section is implied.
const leafWrites = (leaf: CatalogLeaf, setting: CatalogServedSetting): boolean => leaf.key === `${setting.section}.${setting.key}` || leaf.key === setting.key;

/** Every leaf that writes `setting`, in catalog order. */
export function catalogLeavesOf(tree: CatalogTree, setting: CatalogServedSetting): readonly CatalogLeafAddress[] {
  return Object.entries(tree).flatMap(([group, sections]) =>
    Object.entries(sections).flatMap(([sub, section]) =>
      Object.entries(section.settings ?? {}).flatMap(([id, leaf]) => (leafWrites(leaf, setting) ? [{ group, sub, setting: id }] : [])),
    ),
  );
}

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
 *  leaf. A keyed leaf always teaches ({@link catalogTeachingGaps} refuses one that does not), so with both checks empty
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
