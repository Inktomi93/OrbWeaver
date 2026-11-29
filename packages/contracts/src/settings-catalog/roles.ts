// The role a catalogued group or section asks of its viewer, as data: the global action the authorization kernel must
// allow before the viewer sees it. A group or section with no row is every signed-in user's. The client's own `when`
// gates and this table are kept equal by `tests/client/state/settings-catalog-roles.dom.test.ts`; the server asks the
// kernel itself for the action a row names, so no reader holds a role table of its own.
//
// A leaf has no row: the owner-only app settings (`OWNER_GATED_FIELDS` in the settings domain) show to an admin as
// disabled controls, and the settings door refuses their write to anyone but the owner.

import type { GlobalAction } from "#identity";
import type { CONFIG_CATALOG } from "./index.ts";

type CatalogGroupId = keyof typeof CONFIG_CATALOG;
type CatalogSectionId<G extends CatalogGroupId> = keyof (typeof CONFIG_CATALOG)[G] & string;

type CatalogRoleGates = {
  readonly [G in CatalogGroupId]?: {
    /** Asked of every section in the group. */
    readonly group?: GlobalAction;
    readonly sections?: { readonly [S in CatalogSectionId<G>]?: GlobalAction };
  };
};

export const CATALOG_ROLE_GATES = {
  admin: { group: "admin" },
  about: { sections: { updates: "admin" } },
  plugins: { sections: { distribute: "admin" } },
} as const satisfies CatalogRoleGates;

/** The global action a viewer needs to see `section` of `group`, or `null` when every signed-in user sees it. A group
 *  gate outranks a section's own row. */
export function catalogRequiredAction<G extends CatalogGroupId>(group: G, section: CatalogSectionId<G>): GlobalAction | null {
  const gates: CatalogRoleGates[G] = (CATALOG_ROLE_GATES as CatalogRoleGates)[group];
  if (gates === undefined) {
    return null;
  }
  return gates.group ?? gates.sections?.[section] ?? null;
}
