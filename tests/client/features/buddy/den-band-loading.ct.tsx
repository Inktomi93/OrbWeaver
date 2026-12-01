// The familiar's pane while its companion read is pending (4473), after a hatch: the band is a loading form shaped to the
// room it settles into and names what it loads, and the Familiar tab is shaped to its care row, stats meters and lines —
// never a stack of text bars where the room belongs. When the read lands, the familiar's own picture stands in the room.
// Layer: CT, because the subject is the shape the pane holds while it loads and the picture that replaces it. Red: a
// pane that falls back to generic line skeletons, or a hatch payoff that never shows the familiar.
// @subject packages/client/src/features/buddy/components/den-context-tabs.tsx

import { holdCorpusProcedure } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import { DEN_BAND_LOADING_NAME, DEN_DEFAULT_PET_NAME, DEN_FAMILIAR_LOADING_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;

test("the familiar's pane loads in its room's shape, then shows the familiar's own picture", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-band-loading", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const held = holdCorpusProcedure(caller, "buddy.companion");
  await serveDenDoors(
    { page, corpus },
    caller,
    DEN_PROCEDURES.filter((path) => path !== "buddy.companion"),
    held.routes,
  );
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await held.requested;

  // The band holds the familiar's shape: a named region with the room's own frame under a fill shimmer, not four bars.
  const band = page.getByRole("status", { name: DEN_BAND_LOADING_NAME, exact: true });
  await expect(band).toBeVisible();
  await expect(band.locator('[data-slot="pixel-scene"]')).toHaveCount(1);
  await expect(band.locator('[data-slot="skeleton"]')).toHaveCount(7);
  // The Familiar tab loads in its own sections' shape, and names them.
  await expect(page.getByRole("status", { name: DEN_FAMILIAR_LOADING_NAME, exact: true })).toBeVisible();

  held.release();
  // The hatch payoff is the familiar itself, named as its picture, standing in the room the pending form held.
  await expect(page.getByRole("img", { name: DEN_DEFAULT_PET_NAME, exact: true })).toBeVisible();
  await expect(band).toHaveCount(0);
});
