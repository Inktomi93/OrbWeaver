// Every setting the buddy explains with its value has exactly one catalog leaf to explain it from: the buddy answers
// from that leaf's teaching alone. Layer: contract, because the subjects are the catalog and the buddy's allowlist as
// data. Red: a served setting no leaf writes, or a bare key two sections share, passing as taught.
// @subject packages/server/src/domain/buddy/substrate/check.ts
// @subject packages/server/src/domain/buddy/substrate/index.ts

import type { CatalogGroup } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/node";
import { catalogServedGaps } from "#server/domain/buddy/substrate/check.ts";
import { buddySettingsReference } from "#server/domain/buddy/substrate/index.ts";

const REFERENCE = buddySettingsReference();
const SERVED = REFERENCE.filter((entry) => entry.proposable);
const WORLD_INFO = CONFIG_CATALOG["chat-behavior"]["world-info"];

test("each setting the buddy may propose has one catalog leaf, and that leaf teaches", () => {
  expect(SERVED.length).toBeGreaterThan(0);
  expect(catalogServedGaps(CONFIG_CATALOG, SERVED)).toEqual([]);
});

// The settings the buddy lists today that no catalog leaf teaches. They are recorded, not accepted: each needs either a
// leaf or removal from the listed reference, and the lane report holds that decision for every line. This exact list is
// the ratchet: a newly listed setting with no leaf adds a line here and fails until it is served or removed.
const UNTAUGHT_LISTED = [
  "seeds.defaultPersonaId",
  "seeds.currentPersonaId",
  "seeds.welcomeAssistantCharacterId",
  "seeds.defaultPresetId",
  "seeds.summarizePreset",
  "memory.enabled",
  "databank.chunk",
  "databank.retrieval",
  "databank.slotTokenBudget",
  "notifications.delivery",
  "onboarding.defaultCharactersSeeded",
  "onboarding.defaultPersonaSeeded",
  "onboarding.defaultBackgroundsSeeded",
  "onboarding.examplePluginsSeeded",
  "onboarding.seededPluginVersions",
  "onboarding.distributedPluginsApplied",
  "workloads.dupThreshold",
  "workloads.computeThemesK",
  "workloads.maxPairs",
  "workloads.hubFraction",
  "buddy.hatchPrompt",
  "profile.hiddenChatPluginIds",
  "profile.sidecarChatPluginSurfaces",
  "profile.flankCollapsed",
  "appearance.backgroundImageKind",
  "appearance.backgroundAssetId",
  "appearance.backgroundAssetHash",
  "appearance.backgroundAssetMime",
  "appearance.backgroundLibrary",
] as const;

test("the listed settings no catalog leaf teaches are exactly the recorded list, so a new one fails here", () => {
  expect(REFERENCE.length).toBeGreaterThan(0);
  expect(catalogServedGaps(CONFIG_CATALOG, REFERENCE)).toEqual(
    UNTAUGHT_LISTED.map((name) => `${name} is explained to the buddy and no catalog leaf writes it`),
  );
});

test("a served setting no leaf writes is a gap that names it", () => {
  const { "scan-depth": _dropped, ...rest } = WORLD_INFO.settings;
  const tree: Readonly<Record<string, CatalogGroup>> = {
    ...CONFIG_CATALOG,
    "chat-behavior": { ...CONFIG_CATALOG["chat-behavior"], "world-info": { ...WORLD_INFO, settings: rest } },
  };

  expect(catalogServedGaps(tree, SERVED)).toEqual(["worldInfo.scanDepth is explained to the buddy and no catalog leaf writes it"]);
});

test("a bare key another section's leaf also writes is a gap that names both leaves", () => {
  const tree: Readonly<Record<string, CatalogGroup>> = {
    ...CONFIG_CATALOG,
    buddy: { ...CONFIG_CATALOG.buddy, echo: { label: "Echo", settings: { "scan-depth": WORLD_INFO.settings["scan-depth"] } } },
  };

  expect(catalogServedGaps(tree, SERVED)).toEqual([
    "worldInfo.scanDepth is written by 2 catalog leaves: chat-behavior/world-info::scan-depth, buddy/echo::scan-depth",
  ]);
});
