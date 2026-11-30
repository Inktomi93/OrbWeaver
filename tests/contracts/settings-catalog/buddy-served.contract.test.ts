// Every setting the buddy explains with its value has exactly one catalog leaf to explain it from: the buddy answers
// from that leaf's teaching alone. Layer: contract, because the subjects are the catalog and the buddy's allowlist as
// data. Red: a served setting no leaf writes, or a bare key two sections share, passing as taught.
// @subject packages/contracts/src/settings-catalog/check.ts
// @subject packages/contracts/src/buddy/index.ts
import { buddySettingsReference } from "@orb/contracts/buddy";
import type { CatalogGroup } from "@orb/contracts/settings-catalog";
import { CONFIG_CATALOG, catalogServedGaps } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/node";

const SERVED = buddySettingsReference().filter((entry) => entry.proposable);
const WORLD_INFO = CONFIG_CATALOG["chat-behavior"]["world-info"];

test("each setting the buddy may propose has one catalog leaf, and that leaf teaches", () => {
  expect(SERVED.length).toBeGreaterThan(0);
  expect(catalogServedGaps(CONFIG_CATALOG, SERVED)).toEqual([]);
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
