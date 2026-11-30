// @subject packages/client/src/features/plugin/lib/buddy-proposals-section.tsx
// @subject packages/client/src/features/notifications/lib/notification-delivery-section.tsx
// Entry: `configSectionNavs` over the production section roster, for a viewer with and without a hatched buddy. Layer: DOM unit,
// because the subject is the roster's gate itself. D362: nothing of the buddy shows before the hatch, so neither the approval
// screen nor the buddy's delivery rows reach the settings nav of a viewer who never hatched. Red: either section's `when` dropped.
import type { SettingsViewerView } from "@orb/client/state";
import { configSectionNavs } from "@orb/client/state";
import { BUDDY_PROPOSALS_SUBCATEGORY_ID } from "@orb/contracts/settings-catalog";
import { createAuthedComposition, createClientRuntime } from "@orb/testkit/browser";
import { expect, test } from "@orb/testkit/node";
import { DELIVERY_GROUPS } from "#client/features/notifications/lib/notification-delivery-model.ts";

const { configSections } = createAuthedComposition(createClientRuntime("http://localhost"));
const BUDDY_DELIVERY = DELIVERY_GROUPS.filter((group) => group.gate === "buddy").map((group) => group.subcategory.id);
const VIEWER: SettingsViewerView = { isAdmin: false, isOwner: false, multiHumanCapable: true, buddyHatched: false };

const navIds = (anchor: "plugins" | "notifications", viewer: SettingsViewerView): readonly string[] =>
  configSectionNavs(configSections, anchor, viewer).map((nav) => nav.id);

test("a viewer who never hatched a buddy sees no buddy section, and a hatched one sees both", () => {
  expect(BUDDY_DELIVERY).toHaveLength(1);
  expect(navIds("plugins", VIEWER)).not.toContain(BUDDY_PROPOSALS_SUBCATEGORY_ID);
  expect(navIds("notifications", VIEWER)).not.toEqual(expect.arrayContaining(BUDDY_DELIVERY));

  const hatched = { ...VIEWER, buddyHatched: true };
  expect(navIds("plugins", hatched)).toContain(BUDDY_PROPOSALS_SUBCATEGORY_ID);
  expect(navIds("notifications", hatched)).toEqual(expect.arrayContaining(BUDDY_DELIVERY));
});
