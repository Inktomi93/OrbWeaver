// A slider's named stops: each word sits centred under the thumb at its value, the end stops keep their word inside the
// rail, an inner word that would touch a neighbour hides on a narrow rail, the stops are hidden from assistive tech, and the
// thumb announces its value in the stops' own word.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { Locator } from "@playwright/test";
import type { CrowdedMarksStory, SliderMarksStory } from "./_marks-stories.tsx";
import { CROWDED_MARKS, NARROW_PX, SCALE_MARKS, SCALE_NAME, WIDE_PX } from "./marks-cases.ts";

const STORY = "tests/ui/primitives/slider/_marks-stories/SliderMarksStory";
const CROWDED = "tests/ui/primitives/slider/_marks-stories/CrowdedMarksStory";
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

// The shown words' horizontal extents, in order.
async function shownWords(scope: Locator): Promise<readonly { readonly text: string; readonly left: number; readonly right: number }[]> {
  return await scope.locator('[data-slot="slider-mark"]:not([data-hidden])').evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.firstElementChild?.getBoundingClientRect();
      return { text: node.textContent, left: box?.left ?? 0, right: box?.right ?? 0 };
    }),
  );
}

test("on a narrow rail an inner stop that would touch its neighbour hides, the ends stay, and a wide rail shows every stop", async ({ mount }) => {
  const narrow = await mount<typeof CrowdedMarksStory>(CROWDED, { width: NARROW_PX });
  const ends = [CROWDED_MARKS[0].label, CROWDED_MARKS.at(-1)?.label];
  await expect.poll(async () => (await shownWords(narrow)).length).toBeLessThan(CROWDED_MARKS.length);
  const shown = await shownWords(narrow);
  expect([shown[0]?.text, shown.at(-1)?.text]).toEqual(ends);
  for (const [at, word] of shown.slice(1).entries()) {
    expect(word.left).toBeGreaterThan(shown[at]?.right ?? Number.POSITIVE_INFINITY);
  }
  await narrow.unmount();

  // Positive control: with room for every word, none hides.
  const wide = await mount<typeof CrowdedMarksStory>(CROWDED, { width: WIDE_PX });
  await expect(wide.locator('[data-slot="slider-mark"]')).toHaveText(CROWDED_MARKS.map(({ label }) => label));
  await expect(wide.locator('[data-slot="slider-mark"][data-hidden]')).toHaveCount(0);
});
