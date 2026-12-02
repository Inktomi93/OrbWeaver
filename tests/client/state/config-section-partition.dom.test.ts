// @subject packages/client/src/state/config-section-partition.ts
// Entry: `assertSettingsKeyPartition` over the production section roster, with one section's claim or first leaf changed to the case
// under test. Layer: DOM unit, because the subject is the assertion's own verdict; the roster is the door's, so every other claim and
// cite stays the production one. Red: a typo under a claimed object or an override map admitted (its row would never read as
// modified), a claim of a made-up map entry admitted, an override map left half-claimed without a gap, or the claim check compared by
// prefix only (a sibling key that merely starts with the claimed name admitted), or an admin leaf's appKey outside its
// section's app-tier claim admitted, or a leaf whose catalog section names a settings section its claim does not write.
import { createContributorRegistry } from "@orb/client/lib";
import type { ConfigSectionContribution } from "@orb/client/state";
import { assertSettingsKeyPartition } from "@orb/client/state";
import type { UserSettingsSection } from "@orb/contracts/settings";
import { DEFAULT_USER_SETTINGS } from "@orb/contracts/settings";
import type { CatalogLeaf } from "@orb/contracts/settings-catalog";
import { createAuthedComposition, createClientRuntime } from "@orb/testkit/browser";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { DELIVERY_GROUPS } from "#client/features/notifications/lib/notification-delivery-model.ts";

const { configSections } = createAuthedComposition(createClientRuntime("http://localhost"));
const SHARED = DELIVERY_GROUPS.find((group) => group.gate === "multi-human")?.sectionId ?? "";
const REPLIES = DELIVERY_GROUPS.find((group) => group.id === "replies")?.sectionId ?? "";
const MESSAGE_HANDLING = "chat-message-handling";

/** The partition's verdict on the production roster with `sectionId` changed by `change`. */
function verdict(sectionId: string, change: (section: ConfigSectionContribution) => ConfigSectionContribution): () => void {
  const roster = configSections.list().map((section) => (section.id === sectionId ? change(section) : section));
  return () => assertSettingsKeyPartition(createContributorRegistry("config-sections", roster), DEFAULT_USER_SETTINGS);
}

function rebindFirstLeaf(key: string): (section: ConfigSectionContribution) => ConfigSectionContribution {
  return (section) => {
    const [first, ...rest] = section.nav.settings ?? [];
    if (first === undefined) {
      throw new Error(`The ${section.id} section declares no leaf`);
    }
    return { ...section, nav: { ...section.nav, settings: [{ ...first, key }, ...rest] } };
  };
}

function claimKeys(keys: readonly string[]): (section: ConfigSectionContribution) => ConfigSectionContribution {
  return (section) => {
    if (section.owns?.tier !== "user") {
      throw new Error(`The ${section.id} section has no user-tier claim`);
    }
    return { ...section, owns: { ...section.owns, keys } };
  };
}

test("the production roster passes, with the delivery map split by entry across its sections", () => {
  expect(verdict(SHARED, (section) => section)).not.toThrow();
});

test("a leaf may bind a claimed entry of an override map, or a key below a claimed object that has a default", () => {
  expect(verdict(SHARED, rebindFirstLeaf("delivery.kicked"))).not.toThrow();
  expect(verdict(MESSAGE_HANDLING, rebindFirstLeaf("autoSwipe.enabled"))).not.toThrow();
});

test("a dotted leaf that names nothing is refused, in an object and in an override map", () => {
  expect(verdict(MESSAGE_HANDLING, rebindFirstLeaf("autoSwipe.enabledTypo"))).toThrow(/DEFAULT does not resolve/u);
  expect(verdict(SHARED, rebindFirstLeaf("delivery.not-a-kind"))).toThrow(/NOT in the section's claim/u);
});

test("a leaf bound to a key the claim does not name is refused, even when it starts with the claimed name", () => {
  expect(verdict(SHARED, rebindFirstLeaf("deliveryRetired"))).toThrow(/NOT in the section's claim/u);
  expect(verdict(SHARED, rebindFirstLeaf("elsewhere.kicked"))).toThrow(/NOT in the section's claim/u);
});

test("a claim of a made-up map entry is refused", () => {
  expect(verdict(REPLIES, claimKeys(["delivery.not-a-kind"]))).toThrow(/not an entry of an override map/u);
});

test("an override map with an unclaimed entry is a gap", () => {
  expect(verdict(REPLIES, claimKeys([]))).toThrow(/has no owning section/u);
});

// An admin leaf's appKey moved to another app setting, or onto a section that owns no app-tier claim.
function rebindFirstAppKey(appKey: NonNullable<CatalogLeaf["appKey"]>): (section: ConfigSectionContribution) => ConfigSectionContribution {
  return (section) => {
    const [first, ...rest] = section.nav.settings ?? [];
    if (first === undefined) {
      throw new Error(`The ${section.id} section declares no leaf`);
    }
    return { ...section, nav: { ...section.nav, settings: [{ ...first, appKey }, ...rest] } };
  };
}

test("an admin leaf's appKey must be a key its section's app-tier claim owns", () => {
  const operations = present(configSections.list().find((section) => section.nav.settings?.[0]?.appKey === "corpusAutoindex")).id;
  expect(verdict(operations, rebindFirstAppKey("corpusAutoindex"))).not.toThrow();
  expect(verdict(operations, rebindFirstAppKey("buddyEnabled"))).toThrow(/declares appKey "buddyEnabled", which its section's app-tier claim does not own/u);
  expect(verdict(MESSAGE_HANDLING, rebindFirstAppKey("corpusAutoindex"))).toThrow(/declares appKey "corpusAutoindex"/u);
});

// The catalog names the settings namespace a leaf's key is a path under; the claim names the section the section writes.
function rebindSettingsSection(settingsSection: UserSettingsSection | undefined): (section: ConfigSectionContribution) => ConfigSectionContribution {
  return (section) => {
    const { settingsSection: _current, ...nav } = section.nav;
    return { ...section, nav: settingsSection === undefined ? nav : { ...nav, settingsSection } };
  };
}

test("a keyed leaf's catalog section must name the settings section its claim writes", () => {
  // The Looks pane is the measured case: its leaf lives in `theme` while the pane is `appearance`, so a catalog that
  // said "appearance" would leave the buddy a key no door can address.
  const looks = present(configSections.list().find((section) => section.id === "appearance-looks"));
  expect(verdict(looks.id, rebindSettingsSection("appearance"))).toThrow(
    /declares key "selectedThemeId" in settings section "theme", but its catalog section names "appearance"/u,
  );
  expect(verdict(MESSAGE_HANDLING, rebindSettingsSection(undefined))).toThrow(/catalog section names "none"/u);
});
