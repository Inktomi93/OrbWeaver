// @subject packages/ui/src/charts/meter/meter.tsx
// A pixel meter is still a meter: its name and value are real text and its role carries the value, while the framed
// bar draws the fill at the value's share of the track's inner width, in the primary role or the destructive one under
// the danger floor.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { PixelSceneStory } from "../../primitives/pixel-scene/_pixel-scene-stories.tsx";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;

test.use({ viewport: { width: 480, height: 1100 } });

test("a pixel meter names itself and its value in text, and fills its share of the track", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, { meterValue: 6 });
  const bond = story.getByRole("meter", { name: "Sample meter", exact: true });
  await expect(bond).toHaveAttribute("aria-valuenow", "6");
  await expect(bond.locator('[data-slot="meter-value"]')).toHaveText("6/10");
  const track = bond.locator('[data-slot="meter-track"]');
  const fill = track.locator('[data-pixel-shape="bar-fill"]');
  const share = async (): Promise<number> => {
    const [outer, inner] = await Promise.all([track.boundingBox(), fill.boundingBox()]);
    if (outer === null || inner === null) {
      throw new Error("the pixel bar did not lay out");
    }
    const inset = inner.x - outer.x;
    return inner.width / (outer.width - 2 * inset);
  };
  expect(await share()).toBeCloseTo(0.6, 2);

  // Under the danger floor the fill takes the destructive role; above it, the primary one (the positive control).
  const ground = (name: string): Promise<string> =>
    story
      .getByRole("meter", { name, exact: true })
      .locator('[data-pixel-shape="bar-fill"] [data-pixel-cell="c"]')
      .evaluate((cell) => getComputedStyle(cell, "::before").backgroundColor);
  expect(await ground("Low")).not.toBe(await ground("Sample meter"));
});
