// A slider's named stops: each word sits centred under the thumb at its value, the end stops keep their word inside the
// rail, the stops are hidden from assistive tech, and the thumb announces its value in the stops' own word.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { SliderMarksStory } from "./_marks-stories.tsx";
import { SCALE_MARKS, SCALE_NAME } from "./marks-cases.ts";

const STORY = "tests/ui/primitives/slider/_marks-stories/SliderMarksStory";
// Sub-pixel layout rounding between two boxes laid out by the same engine.
const PX_TOLERANCE = 1;

test("each stop sits under its value, the end stops inside the rail, and only the thumb is announced", async ({ mount }) => {
  const component = await mount<typeof SliderMarksStory>(STORY);
  const marks = component.locator('[data-slot="slider-mark"]');
  await expect(marks).toHaveText(SCALE_MARKS.map(({ label }) => label));
  await expect(component.locator('[data-slot="slider-marks"]')).toHaveAttribute("aria-hidden", "true");
  await expect(component.getByRole("slider", { name: SCALE_NAME, exact: true })).toHaveAttribute("aria-valuetext", "No effect");

  const thumb = await component.locator('[data-slot="slider-thumb"]').boundingBox();
  const control = await component.locator('[data-slot="slider-control"]').boundingBox();
  const middle = await marks.nth(1).boundingBox();
  const start = await marks.nth(0).boundingBox();
  const end = await marks.nth(2).boundingBox();
  if (thumb === null || control === null || middle === null || start === null || end === null) {
    throw new Error("a slider part did not lay out");
  }
  // The middle stop's position is the thumb's centre at value 0.
  expect(Math.abs(middle.x - (thumb.x + thumb.width / 2))).toBeLessThanOrEqual(PX_TOLERANCE);
  // The end stops' words start at the rail's start and end at its end, never past them.
  const wordOf = async (index: number): Promise<{ readonly left: number; readonly right: number }> =>
    await marks.nth(index).evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      return { left: box.left, right: box.right };
    });
  expect(Math.abs(start.x - control.x)).toBeLessThanOrEqual(PX_TOLERANCE);
  expect(Math.abs((await wordOf(0)).left - control.x)).toBeLessThanOrEqual(PX_TOLERANCE);
  expect(Math.abs(end.x + end.width - (control.x + control.width))).toBeLessThanOrEqual(PX_TOLERANCE);
  expect(Math.abs((await wordOf(2)).right - (control.x + control.width))).toBeLessThanOrEqual(PX_TOLERANCE);
  // Positive control: the middle word overflows its zero-width box on both sides.
  const middleWord = await wordOf(1);
  expect(middleWord.left).toBeLessThan(middle.x);
  expect(middleWord.right).toBeGreaterThan(middle.x);
});
