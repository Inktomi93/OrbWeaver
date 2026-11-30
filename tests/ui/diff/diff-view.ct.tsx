// @subject packages/ui/src/diff/diff.tsx
// A diff wraps a line too long for its pane, even one with no space in it (a minified manifest), so nothing of the change
// runs past the pane's edge at phone width; every character still shows.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { DiffViewStory } from "./_diff-view-stories.tsx";

const STORY = "tests/ui/diff/_diff-view-stories/DiffViewStory";
const PHONE_PANE = 342;
// One unbroken token far wider than the pane, as a manifest written on one line is.
const LONG_LINE = `{"id":"dice-roller","name":"Dice roller","version":"1.0.0","entry":"main.js","description":"${"x".repeat(120)}"}`;
const SHORT_LINE = "// dice";

test("a line with no break opportunity wraps inside a phone-width pane instead of running past its edge", async ({ mount }) => {
  const story = await mount<typeof DiffViewStory>(STORY, { width: PHONE_PANE, before: SHORT_LINE, after: `${SHORT_LINE}\n${LONG_LINE}\n` });
  const pane = story.locator('[data-slot="diff-pane"]');
  const diff = pane.locator("pre");
  await expect(diff).toContainText(LONG_LINE);
  const fit = await diff.evaluate((node) => ({ scroll: node.scrollWidth, client: node.clientWidth }));
  expect(fit.scroll).toBeLessThanOrEqual(fit.client);
  const paneBox = await pane.boundingBox();
  const diffBox = await diff.boundingBox();
  expect(diffBox?.width ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(paneBox?.width ?? 0);
  // The added segment is the long line itself, marked as added.
  await expect(diff.locator('[data-diff="added"]')).toContainText(LONG_LINE);
});
