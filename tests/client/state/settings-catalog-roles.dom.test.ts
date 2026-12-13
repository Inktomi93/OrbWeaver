// @subject packages/contracts/src/settings-catalog/roles.ts
// @subject packages/client/src/compose/config-groups.ts
// @subject packages/client/src/compose/config-sections.ts
// Entry: the production group registry and section roster, read through each group's and section's own `when`, against
// the catalog's role data for a user, an admin and the owner. Layer: DOM unit, because the subjects are the two gate
// tables themselves. The buddy shows its human what the settings pane shows that human, and reads only the catalog's
// copy of the gates, so the two must not drift. Red: a `when` added, dropped or widened without its catalog row, or the
// reverse.
import type { SettingsViewerView } from "@orb/client/state";
import { configSectionNavs } from "@orb/client/state";
import type { GlobalAction } from "@orb/contracts/identity";
import { CONFIG_CATALOG, CONFIG_GROUP_IDS, catalogRequiredAction } from "@orb/contracts/settings-catalog";
import { configSections } from "@orb/testkit/browser";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { configGroups } from "#client/compose/config-groups.ts";

const BASE: SettingsViewerView = { isAdmin: false, isOwner: false, multiHumanCapable: true, buddyHatched: true };

// Each viewer with the actions its role holds, as the role ladder grants them.
const VIEWERS = [
  { role: "user", viewer: BASE, holds: [] },
  { role: "admin", viewer: { ...BASE, isAdmin: true }, holds: ["admin"] },
  { role: "owner", viewer: { ...BASE, isAdmin: true, isOwner: true }, holds: ["admin", "owner"] },
] as const satisfies readonly { readonly role: string; readonly viewer: SettingsViewerView; readonly holds: readonly GlobalAction[] }[];

const catalogSees = (holds: readonly GlobalAction[], group: keyof typeof CONFIG_CATALOG, sub: string): boolean => {
  const action = catalogRequiredAction(group, sub);
  return action === null || holds.includes(action);
};

const isCatalogued = (group: string): group is keyof typeof CONFIG_CATALOG => Object.hasOwn(CONFIG_CATALOG, group);

test.for(VIEWERS)("the catalog's role gates show $role exactly the groups and sections the settings pane shows them", ({ viewer, holds }) => {
  const rows = CONFIG_GROUP_IDS.filter(isCatalogued).flatMap((group) => {
    const groupShown = configGroups.get(group).when?.(viewer) ?? true;
    const shown = new Set(groupShown ? configSectionNavs(configSections, group, viewer).map((nav) => nav.id) : []);
    // A section the roster shows to some viewer is one the pane gates by `when`; the rest render in the group's own body.
    const rostered = new Set(VIEWERS.flatMap((other) => configSectionNavs(configSections, group, other.viewer).map((nav) => nav.id)));
    return Object.keys(CONFIG_CATALOG[group])
      .filter((sub) => rostered.has(sub))
      .map((sub) => ({ at: `${group}/${sub}`, pane: groupShown && shown.has(sub), catalog: catalogSees(holds, group, sub) }));
  });

  expect(rows.length).toBeGreaterThan(0);
  expect(nonEmpty(rows).filter((row) => row.pane !== row.catalog)).toEqual([]);
});

test("the gated rows the drift check reads are live: a user is refused and an admin shown each catalog gate", () => {
  const user = VIEWERS[0];
  const admin = VIEWERS[1];
  const gated = [
    ["admin", "users"],
    ["about", "updates"],
    ["plugins", "distribute"],
  ] as const;
  for (const [group, sub] of gated) {
    expect(configSectionNavs(configSections, group, admin.viewer).map((nav) => nav.id)).toContain(sub);
    expect(catalogSees(admin.holds, group, sub)).toBe(true);
    expect(catalogSees(user.holds, group, sub)).toBe(false);
  }
  expect(configGroups.get("admin").when?.(user.viewer)).toBe(false);
});
