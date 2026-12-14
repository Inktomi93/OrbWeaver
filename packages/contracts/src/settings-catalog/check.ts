import type { ConfigGroupId } from "./group-ids.ts";
import type { CatalogGroup, CatalogLeaf } from "./types.ts";

export type CatalogTree = Readonly<Record<ConfigGroupId, CatalogGroup>>;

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
