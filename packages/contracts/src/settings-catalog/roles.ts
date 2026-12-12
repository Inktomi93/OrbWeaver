// The role a catalogued group or section asks of its viewer, as data: the global action the authorization kernel must
// allow before the viewer sees it. A group whose row is `null`, or a section with no row, is every signed-in user's. The client's own `when`
// gates and this table are kept equal by `tests/client/state/settings-catalog-roles.dom.test.ts`; the server asks the
// kernel itself for the action a row names, so no reader holds a role table of its own.
//
// A leaf has no row: the owner-only app settings (`APP_SETTINGS_OWNER_GATED_FIELDS` in `@orb/contracts/settings`)
// show to an admin as disabled controls, and the settings door refuses their write to anyone but the owner.

import type { GlobalAction } from "#identity";
import { CONFIG_CATALOG } from "./tree.ts";

type CatalogGroupId = keyof typeof CONFIG_CATALOG;
type CatalogSectionId<G extends CatalogGroupId> = keyof (typeof CONFIG_CATALOG)[G] & string;

/** The shape of {@link CATALOG_ROLE_GATES}: per group, a gate on the whole group and gates on its own sections. */
type CatalogRoleGates = {
  readonly [G in CatalogGroupId]: null | {
    /** Asked of every section in the group. */
    readonly group?: GlobalAction;
    readonly sections?: { readonly [S in CatalogSectionId<G>]?: GlobalAction };
  };
};

const CATALOG_ROLE_GATES = {
  personas: null,
  appearance: null,
  "chat-behavior": null,
  notifications: null,
  workloads: null,
  backup: null,
  connections: null,
  automation: null,
  admin: { group: "admin" },
  about: { sections: { updates: "admin" } },
  regex: null,
  wordLists: null,
  worldInfo: null,
  rosterPreset: null,
  plugins: { sections: { distribute: "admin" } },
  buddy: null,
} as const satisfies CatalogRoleGates;

/** The global action a viewer needs to see `section` of `group`, or `null` when every signed-in user sees it. A group
 *  gate outranks a section's own row. `section` is a string because its readers walk a group's section ids at run
 *  time.
 *  @throws Error for a section the group does not hold, unless a group gate answers first: a misspelled or stale id
 *  never reads as ungated. */
export function catalogRequiredAction(group: CatalogGroupId, section: string): GlobalAction | null {
  const gates: CatalogRoleGates[CatalogGroupId] = (CATALOG_ROLE_GATES as CatalogRoleGates)[group];
  if (gates?.group !== undefined) {
    return gates.group;
  }
  if (!Object.hasOwn(CONFIG_CATALOG[group], section)) {
    throw new Error(`the settings catalog has no section ${group}/${section}`);
  }
  const rows: Readonly<Partial<Record<string, GlobalAction>>> = gates?.sections ?? {};
  return rows[section] ?? null;
}
