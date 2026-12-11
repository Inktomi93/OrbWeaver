// @subject packages/ui/src/primitives/log-viewer/log-viewer.tsx
// A finished list opens at its first entry, plain or virtualized, and keeps one entry per line when it is told to.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { FinishedListStory } from "./_finished-list-stories.tsx";

const STORY = "tests/ui/primitives/log-viewer/_finished-list-stories/FinishedListStory";
const SHORT = 60;
const LONG = 400;

for (const count of [SHORT, LONG]) {
  test(`a finished list of ${String(count)} entries opens at the first one`, async ({ mount, page }) => {
    // A plain list's tail follow scrolls smoothly, so a list that wrongly follows its tail would still read as opened at the head
    // until the animation ran; reduced motion makes that scroll land at once.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mount<typeof FinishedListStory>(STORY, { count, nowrap: true });
    await expect(page.getByText("entry 0 ", { exact: false }).first()).toBeVisible();
    await expect(page.getByText(`entry ${String(count - 1)} `, { exact: false })).not.toBeInViewport();
  });
}

test("a list told not to wrap keeps each entry on one line and scrolls sideways", async ({ mount, page }) => {
  await mount<typeof FinishedListStory>(STORY, { count: SHORT, nowrap: true });
  const scroll = page.locator('[data-slot="log-viewer-scroll"]');
  const [overflowing, rowHeight] = await Promise.all([
    scroll.evaluate((node) => node.scrollWidth > node.clientWidth),
    page
      .locator('[data-slot="log-viewer-line"]')
      .first()
      .evaluate((node) => node.getBoundingClientRect().height),
  ]);
  expect(overflowing).toBe(true);
  // One line of mono text: a wrapped entry would be several lines tall.
  const lineHeight = await page
    .locator('[data-slot="log-viewer-line"]')
    .first()
    .evaluate((node) => Number.parseFloat(getComputedStyle(node).lineHeight));
  expect(rowHeight).toBeLessThan(lineHeight * 2);
});
