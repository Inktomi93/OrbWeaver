// @subject packages/client/src/features/roster-preset/components/home-rosters-tile-body.tsx
// The Home Rosters tile says when a roster saved from a room was last saved: a roster with no pitch of its own carries the saved stamp
// on its row, and a roster with a written pitch shows the pitch in its place.

import { ROSTERS_TILE_ID } from "@orb/client/state";
import { HOME_ROSTER_PREVIEW_LIMIT } from "@orb/contracts/roster-preset";
import { createTimeLib, UTC_TIME_ZONE } from "@orb/kit/time";
import { createShellAmbientReads, routeTrpc, SECTION_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { SAVED_STAMP_LEAD } from "#client/lib/stamp-copy.ts";
import type { HomeGridRefStory } from "./_grid-ref-stories.tsx";

const STORY = "tests/client/features/home/surfaces/_grid-ref-stories/HomeGridRefStory";
const TILE_ROW = '[data-slot="list-row-root"]';
// The client timeLib reads browser storage this Node side lacks; the kit formatter it wraps renders in the CT's UTC zone.
const VIEWER_TIME = createTimeLib({ timeZone: UTC_TIME_ZONE });

test.use({ hasTouch: false, isMobile: false, viewport: { width: 1440, height: 1000 } });

test("a roster with no pitch of its own says when it was saved on the Home tile, and one with a pitch shows the pitch", async ({ corpus, mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const rosters = await caller.rosterPreset.list({ limit: HOME_ROSTER_PREVIEW_LIMIT });
  const unpitched = rosters.filter((roster) => roster.description === "");
  const pitched = rosters.filter((roster) => roster.description !== "");
  expect(unpitched.length, "the corpus must hold a roster saved from a room, with no pitch").toBeGreaterThan(0);
  expect(pitched.length, "the corpus must hold a roster with a written pitch").toBeGreaterThan(0);
  await routeTrpc(page, {
    ...createShellAmbientReads(corpus, root.ownerId),
    ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, "chat.getChat", "rosterPreset.list", "rosterPreset.count"]),
  });
  await mount<typeof HomeGridRefStory>(STORY, { width: 1440 });
  const tile = page.locator(`[data-home-tile="${ROSTERS_TILE_ID}"]`);
  const rows = tile.locator(TILE_ROW);
  await expect(rows).toHaveCount(rosters.length);

  for (const roster of unpitched) {
    const row = rows.filter({ hasText: roster.name });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(`${SAVED_STAMP_LEAD} ${VIEWER_TIME.formatRelative(roster.updatedAt)}`);
  }
  for (const roster of pitched) {
    const row = rows.filter({ hasText: roster.name });
    await expect(row).toContainText(roster.description);
    await expect(row).not.toContainText(SAVED_STAMP_LEAD);
  }
});
