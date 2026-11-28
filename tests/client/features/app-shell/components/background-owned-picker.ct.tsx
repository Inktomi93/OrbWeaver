// @subject packages/client/src/features/app-shell/components/owned-background-field.tsx
// The Background section's From your images source offers the pictures the owner holds as gallery, generated or background
// images, each tile naming its uses, and picking a gallery picture makes it the background through the real settings write.
import { ASSET_LIST_LIMIT_MAX } from "@orb/contracts/assets";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { present } from "@orb/testkit/iso";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { OWNED_BACKGROUND_GRID_NAME, OWNED_BACKGROUND_NAME, ownedBackgroundTileName } from "#client/features/app-shell/lib/app-shell-names.ts";
import type { BackgroundSectionStory } from "./_background-upload-stories.tsx";

const STORY = "tests/client/features/app-shell/components/_background-upload-stories/BackgroundSectionStory";
const PICKER_KINDS = ["gallery", "generated", "background"] as const;

test("a gallery picture from your images becomes the background, and its tile names the uses it already has", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const offered = await caller.assets.listOwned({ kinds: [...PICKER_KINDS], limit: ASSET_LIST_LIMIT_MAX });
  // A picture that is a gallery image and no background yet: the pick is what records the background use.
  const target = present(offered.find((asset) => asset.kinds.includes("gallery") && !asset.kinds.includes("background")));
  const position = offered.indexOf(target) + 1;
  await routeTrpc(
    page,
    serveCorpusProcedures(caller, ["settings.getUserSettings", "settings.updateUserSettingsSection", "assets.listOwned", "assets.adoptAsBackground"]),
  );
  await mount<typeof BackgroundSectionStory>(STORY, {});

  await page.getByRole("button", { name: OWNED_BACKGROUND_NAME, exact: true }).click();
  const grid = page.getByRole("grid", { name: OWNED_BACKGROUND_GRID_NAME, exact: true });
  const tile = grid.getByRole("gridcell", { name: ownedBackgroundTileName(position, target.kinds), exact: true });
  await expect(tile).toBeVisible();
  // Control: the offered pictures are exactly the ones the server's kind-filtered list returns, not every owned asset.
  await expect(grid.getByRole("gridcell")).toHaveCount(offered.length);

  await tile.click();

  await expect
    .poll(async () => (await caller.settings.getUserSettings()).config.appearance)
    .toMatchObject({ backgroundImageKind: "asset", backgroundAssetId: target.assetId, backgroundAssetHash: target.hash });
  const adopted = (await caller.assets.listOwned({ kinds: ["background"], limit: ASSET_LIST_LIMIT_MAX })).find((asset) => asset.assetId === target.assetId);
  expect(adopted?.kinds).toEqual(expect.arrayContaining(["gallery", "background"]));
  expect((await caller.settings.getUserSettings()).config.appearance.backgroundLibrary.map((entry) => entry.assetId)).toContain(target.assetId);
});
