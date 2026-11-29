// A section's `ConfigSubcategory` = its settings-catalog row (`@orb/contracts/settings-catalog`: ids, labels, keywords,
// keys, teaching copy) plus the halves the catalog cannot hold because they are React or live values: a chooser's
// option table, a value formatter, a lesson's "Learn more" render and the doors that override it. The catalog is the
// only home of the data, so a model spells an id once, here, and the helper's type refuses an id the catalog does not hold.

import type { CatalogGroup, CatalogSection } from "@orb/contracts/settings-catalog";
import type { ConfigSettingLeaf, ConfigSubcategory, SettingTeach } from "./config-group-registry.ts";

/** The React halves of one lesson. */
export type TeachHalves = Pick<SettingTeach, "more" | "overriddenBy">;

/** The client halves of one leaf: its control's option table or its value formatter, and its lesson's React halves. */
type LeafHalves = { readonly teach?: TeachHalves } & (
  | { readonly options?: NonNullable<ConfigSettingLeaf["options"]>; readonly formatValue?: never }
  | { readonly options?: never; readonly formatValue?: (value: unknown) => string }
);

type LeafIds<Section> = Section extends { readonly settings: infer Leaves } ? keyof Leaves & string : never;

export interface SubcategoryHalves<Section> {
  readonly teach?: TeachHalves;
  readonly leaves?: { readonly [L in LeafIds<Section>]?: LeafHalves };
}

function withTeach<T extends { readonly summary: string }>(teach: T, halves: TeachHalves | undefined): T & TeachHalves {
  return { ...teach, ...halves };
}

/** The section `sub` of a catalog group, with the client halves merged in by leaf id. The key is `K`, not a string index, so
 *  reading the section needs no absence check and a section or leaf id the catalog lacks fails `tsc`. */
export function configSubcategory<K extends string, T extends CatalogGroup & Readonly<Record<K, CatalogSection>>>(
  sections: T,
  sub: K,
  halves: SubcategoryHalves<T[K]> = {},
): ConfigSubcategory {
  const entry: CatalogSection = sections[sub];
  const { settings, teach, ...section } = entry;
  const leafHalves: Readonly<Partial<Record<string, LeafHalves>>> = halves.leaves ?? {};
  return {
    ...section,
    id: sub,
    ...(teach === undefined ? {} : { teach: withTeach(teach, halves.teach) }),
    ...(settings === undefined
      ? {}
      : {
          settings: Object.entries(settings).map(([id, leaf]): ConfigSettingLeaf => {
            const { teach: leafTeach, ...rest } = leaf;
            const own = leafHalves[id];
            return { ...rest, ...own, id, teach: "none" in leafTeach ? leafTeach : withTeach(leafTeach, own?.teach) };
          }),
        }),
  };
}
