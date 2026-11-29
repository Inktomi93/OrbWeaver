// @subject packages/client/src/state/config-section-partition.ts
// Entry: `assertSettingsKeyPartition` over the production section roster, with the delivery section's first leaf re-bound to the key
// under test. Layer: DOM unit, because the subject is the assertion's own verdict on a leaf key; the roster is the door's, so every
// other claim and cite stays the production one. Red: the claim check compared by equality only (an entry of a claimed map refused),
// or by prefix only (a sibling key that merely starts with the claimed name admitted).
import { createContributorRegistry } from "@orb/client/lib";
import type { ConfigSectionContribution } from "@orb/client/state";
import { assertSettingsKeyPartition } from "@orb/client/state";
import { DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import { createAuthedComposition, createClientRuntime } from "@orb/testkit/browser";
import { expect, test } from "@orb/testkit/node";

const { configSections } = createAuthedComposition(createClientRuntime("http://localhost"));
const DELIVERY_SECTION_ID = "notification-delivery";

/** The production roster with the delivery section's first leaf bound to `key`. */
function verdict(key: string): () => void {
  const rebound = (section: ConfigSectionContribution): ConfigSectionContribution => {
    const [first, ...rest] = section.nav.settings ?? [];
    if (first === undefined) {
      throw new Error("The delivery section declares no leaf");
    }
    return { ...section, nav: { ...section.nav, settings: [{ ...first, key }, ...rest] } };
  };
  const roster = configSections.list().map((section) => (section.id === DELIVERY_SECTION_ID ? rebound(section) : section));
  return () => assertSettingsKeyPartition(createContributorRegistry("config-sections", roster), DEFAULT_USER_SETTINGS);
}

test("a leaf may bind the claimed key itself or one entry of it", () => {
  expect(verdict("delivery")).not.toThrow();
  expect(verdict("delivery.kicked")).not.toThrow();
});

test("a leaf bound to a key the claim does not name is refused, even when it starts with the claimed name", () => {
  expect(verdict("deliveryRetired")).toThrow(/NOT in the section's claim/u);
  expect(verdict("elsewhere.kicked")).toThrow(/NOT in the section's claim/u);
});
