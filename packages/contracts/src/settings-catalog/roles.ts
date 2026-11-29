// The role a catalogued group or section asks of its viewer, as data: the global action the authorization kernel must
// allow before the viewer sees it. A group or section with no row is every signed-in user's. The client's own `when`
// gates and this table are kept equal by `tests/client/state/settings-catalog-roles.dom.test.ts`; the server asks the
// kernel itself for the action a row names, so no reader holds a role table of its own. Its reader,
// `catalogRequiredAction`, sits beside `CONFIG_CATALOG` in `index.ts`, because it checks a section id against the
// catalog's own sections.
//
// A leaf has no row: the owner-only app settings (`OWNER_GATED_FIELDS` in the settings domain) show to an admin as
// disabled controls, and the settings door refuses their write to anyone but the owner.

import type { GlobalAction } from "#identity";
import type { CONFIG_CATALOG } from "./index.ts";

type CatalogGroupId = keyof typeof CONFIG_CATALOG;
type CatalogSectionId<G extends CatalogGroupId> = keyof (typeof CONFIG_CATALOG)[G] & string;

/** The shape of {@link CATALOG_ROLE_GATES}: per group, a gate on the whole group and gates on its own sections. */
export type CatalogRoleGates = {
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
