// A framed card draws its pixel frame from the cut masks in the theme's own colors: the ground is the card surface (or the
// tone's tint), the ink is the tone's solid, so a seed theme or a custom one recolors it. The frame is decoration, the
// text stays real text inside it, and the frame's art pixels are whole pixel units.
// @subject packages/ui/src/primitives/card/card.tsx

import { expect, test } from "@orb/testkit/ct-corpus";
import { DARK_CUSTOM_THEME } from "@orb/testkit/iso";
import type { Locator } from "@playwright/test";
import type { PixelFrameStory } from "./_pixel-frame-stories.tsx";

const STORY = "tests/ui/primitives/card/_pixel-frame-stories/PixelFrameStory";

test.use({ viewport: { width: 480, height: 720 } });

// The paint of a framed card's corner cell: its ground and ink layers' colors and the mask the ground draws through.
function cornerPaint(card: Locator): Promise<{ ground: string; ink: string; mask: string }> {
  return card.locator('[data-pixel-cell="tl"]').evaluate((cell) => {
    const before = getComputedStyle(cell, "::before");
    const after = getComputedStyle(cell, "::after");
    return { ground: before.backgroundColor, ink: after.backgroundColor, mask: before.maskImage };
  });
}

test("a framed card draws its frame behind real text, hidden from assistive tech, in whole pixel units", async ({ mount }, testInfo) => {
  const story = await mount<typeof PixelFrameStory>(STORY, {});
  const panel = story.locator('[data-pixel-shape="panel"]');
  await expect(panel).toHaveText("Panel frame");
  await expect(panel.locator('[data-slot="pixel-frame"]')).toHaveAttribute("aria-hidden", "true");
  const paint = await cornerPaint(panel);
  expect(paint.mask).toMatch(/^url\(/u);
  // The corner is the slice (12 art pixels) times the unit, a whole number of pixels.
  const corner = await panel.locator('[data-pixel-cell="tl"]').boundingBox();
  expect(Number.isInteger(corner?.width)).toBe(true);
  expect(corner?.width).toBeGreaterThanOrEqual(24);
  // A plain card keeps its own border and has no frame (the positive control for the attribute).
  await expect(story.getByText("Plain card", { exact: true }).locator('[data-slot="pixel-frame"]')).toHaveCount(0);
  await testInfo.attach("pixel-frames-hearth", { body: await story.screenshot(), contentType: "image/png" });
});

test("the frame's colors follow the theme: a seed theme and a custom ThemeScope each recolor it", async ({ mount, page }, testInfo) => {
  const hearth = await mount<typeof PixelFrameStory>(STORY, {});
  const hearthPaint = await cornerPaint(hearth.locator('[data-pixel-shape="panel"]'));
  await page.evaluate(() => {
    document.documentElement.dataset["theme"] = "light";
  });
  await expect.poll(async () => (await cornerPaint(hearth.locator('[data-pixel-shape="panel"]'))).ground).not.toBe(hearthPaint.ground);
  await testInfo.attach("pixel-frames-light", { body: await hearth.screenshot(), contentType: "image/png" });
  await hearth.unmount();
  await page.evaluate(() => {
    document.documentElement.removeAttribute("data-theme");
  });

  const custom = await mount<typeof PixelFrameStory>(STORY, { tokens: DARK_CUSTOM_THEME });
  const customPaint = await cornerPaint(custom.locator('[data-pixel-shape="panel"]'));
  expect(customPaint.ground).not.toBe(hearthPaint.ground);
  // The soft frame's ground is its tone's tint, not the card surface.
  const soft = await cornerPaint(custom.locator('[data-pixel-shape="soft"]'));
  expect(soft.ground).not.toBe(customPaint.ground);
  await testInfo.attach("pixel-frames-custom", { body: await custom.screenshot(), contentType: "image/png" });
});
