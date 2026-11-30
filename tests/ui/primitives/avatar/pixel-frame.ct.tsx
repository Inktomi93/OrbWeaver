// @subject packages/ui/src/primitives/avatar/avatar.tsx
// A round pixel portrait is the frame's own 44 art pixels at whole pixel units, the picture sits inside the ring, and the
// ring is painted in the theme's colors over the picture's edge.

import { expect, test } from "@orb/testkit/ct-corpus";
import { TOKENS } from "@orb/ui/tokens";
import type { PixelSceneStory } from "../pixel-scene/_pixel-scene-stories.tsx";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const PORTRAIT_ART_PX = 44;
const RING_ART_PX = 5;
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;

test.use({ viewport: { width: 480, height: 1100 } });

test("a round pixel portrait is whole art pixels and holds its picture inside the ring", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const portrait = story.locator('[data-slot="avatar-root"][data-pixel-portrait]');
  const box = await portrait.boundingBox();
  const picture = await portrait.locator('[data-slot="avatar-fallback"]').boundingBox();
  if (box === null || picture === null) {
    throw new Error("the portrait did not lay out");
  }
  const unit = box.width / PORTRAIT_ART_PX;
  expect(Number.isInteger(unit)).toBe(true);
  expect(box.height).toBe(box.width);
  expect(picture.x - box.x).toBe(RING_ART_PX * unit);
  const ring = await portrait.evaluate((root) => ({
    ground: getComputedStyle(root, "::before").backgroundColor,
    mask: getComputedStyle(root, "::before").maskImage,
  }));
  expect(ring.mask).toMatch(/^url\(/u);
  expect(ring.ground).toBe(TOKENS["color.card"].value);
});
