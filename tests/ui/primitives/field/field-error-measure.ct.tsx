// @subject packages/ui/src/primitives/field/variants.ts
// A Field's error wraps at the reading measure the description wraps at, so a long refusal never runs the whole row of a wide pane.
// Red: the error slot with no `max-inline` cap, which ran the sentence the full width of the pane.
import { LAYOUT_SUBPIXEL_PX as SUBPIXEL } from "@orb/testkit/browser/spec";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { LongErrorStory } from "./field-error-measure-stories.tsx";

const STORIES = "tests/ui/primitives/field/field-error-measure-stories";

test.use({ viewport: { width: 1600, height: 900 } });

test("a long error sentence stays within the reading measure in a pane wider than it", async ({ mount }) => {
  const component = await mount<typeof LongErrorStory>(`${STORIES}/LongErrorStory`, {});
  const error = component.locator('[data-slot="field-error"]');
  await expect(error).toBeVisible();
  const widths = await component.evaluate((root) => {
    const sentence = root.querySelector('[data-slot="field-error"]');
    const measure = root.querySelector('[data-probe="measure"]');
    const pane = root.querySelector('[data-probe="pane"]');
    if (sentence === null || measure === null || pane === null) {
      throw new Error("The story holds no error, measure probe or pane");
    }
    return { error: sentence.getBoundingClientRect().width, measure: measure.getBoundingClientRect().width, pane: pane.getBoundingClientRect().width };
  });
  // The pane is wider than the measure, so the cap is what holds the sentence in; the sentence is long enough to need all of it.
  expect(widths.pane).toBeGreaterThan(widths.measure + SUBPIXEL);
  expect(widths.error).toBeLessThanOrEqual(widths.measure + SUBPIXEL);
});
