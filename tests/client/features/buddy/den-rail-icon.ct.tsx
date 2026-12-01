// The Den's rail glyph is its own (4474), through the production app root: the rail entry draws the paw print, and the
// topbar's bug report still draws the bug, so one glyph never means both a familiar and a bug report. The registry
// uniqueness rule is prose-only (UI-Architecture-and-Layout.md §4.3 rule 10): a topbar control paints its glyph inside a
// body the registry does not own, so no check can see both. Layer: CT, because the subject is the two rendered glyphs.
// Red: a rail entry that shares the bug report's glyph.
// @subject packages/client/src/features/buddy/lib/den-section.tsx

import { BUG_REPORT_NAME } from "@orb/client/lib";
import { expect, test } from "@orb/testkit/ct-corpus";
import { DEN_RAIL_NAMES } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;

test("the Den's rail entry wears its own glyph, apart from the bug report's", async ({ corpus, mount, page }) => {
  await using root = await buddyCorpusHarness(() => {
    throw new Error("no model call in a glyph check");
  });
  const caller = await hatchedUser(root, "instanceOwner");
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  const rail = page.getByRole("button", { name: DEN_RAIL_NAMES.idle, exact: true });
  await expect(rail.locator("svg")).toHaveClass(/lucide-paw-print/u);
  const bug = page.getByRole("button", { name: BUG_REPORT_NAME, exact: true });
  await expect(bug.locator("svg")).toHaveClass(/lucide-bug/u);
});
