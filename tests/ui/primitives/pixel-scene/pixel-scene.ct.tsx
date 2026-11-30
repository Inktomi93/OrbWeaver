// @subject packages/ui/src/primitives/pixel-scene/pixel-scene.tsx
// A pixel scene is a sky over a ground band in the theme's colors: the day sky in a light scheme and the night sky in a
// dark one, clouds by day and stars by night. Its ground slots stand their art in the ground band, its sky corner slots
// hang from the top, and its decor is hidden from assistive tech while a labelled actor stays named.

import { expect, test } from "@orb/testkit/ct-corpus";
import { DARK_CUSTOM_THEME } from "@orb/testkit/iso";
import type { Locator, Page } from "@playwright/test";
import type { PixelSceneStory } from "./_pixel-scene-stories.tsx";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;

test.use({ viewport: { width: 480, height: 1100 } });

// The sky's gradient, and whether its clouds and its stars paint: each layer's color drawn to a canvas, read as alpha.
function sky(scene: Locator): Promise<{ gradient: string; clouds: boolean; stars: boolean }> {
  return scene.locator('[data-slot="pixel-scene-window"]').evaluate((window) => {
    const context = document.createElement("canvas").getContext("2d");
    if (context === null) {
      throw new Error("no 2d context");
    }
    const paints = (color: string): boolean => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return (context.getImageData(0, 0, 1, 1).data[3] ?? 0) > 0;
    };
    return {
      gradient: getComputedStyle(window).backgroundImage,
      clouds: paints(getComputedStyle(window, "::before").backgroundColor),
      stars: paints(getComputedStyle(window, "::after").backgroundColor),
    };
  });
}

async function setTheme(page: Page, theme: string | null): Promise<void> {
  await page.evaluate((name) => {
    if (name === null) {
      document.documentElement.removeAttribute("data-theme");
    } else {
      document.documentElement.dataset["theme"] = name;
    }
  }, theme);
}

test("the scene's sky follows the scheme: night with stars in a dark theme, day with clouds in a light one", async ({ mount, page }, testInfo) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const scene = story.locator('[data-slot="pixel-scene"]');
  const night = await sky(scene);
  expect(night).toMatchObject({ clouds: false, stars: true });
  await testInfo.attach("pixel-scene-hearth", { body: await story.screenshot(), contentType: "image/png" });

  await setTheme(page, "light");
  await expect.poll(async () => (await sky(scene)).gradient).not.toBe(night.gradient);
  const day = await sky(scene);
  expect(day).toMatchObject({ clouds: true, stars: false });
  await testInfo.attach("pixel-scene-light", { body: await story.screenshot(), contentType: "image/png" });
  await setTheme(page, null);
});

test("a custom theme carries its ground into the sky", async ({ mount, page }, testInfo) => {
  await page.emulateMedia(MEDIA);
  const hearth = await mount<typeof PixelSceneStory>(STORY, {});
  const hearthSky = await sky(hearth.locator('[data-slot="pixel-scene"]'));
  await hearth.unmount();
  const custom = await mount<typeof PixelSceneStory>(STORY, { tokens: DARK_CUSTOM_THEME });
  const customSky = await sky(custom.locator('[data-slot="pixel-scene"]'));
  expect(customSky.gradient).not.toBe(hearthSky.gradient);
  await testInfo.attach("pixel-scene-custom", { body: await custom.screenshot(), contentType: "image/png" });
});

test("ground art stands in the ground band, sky art hangs from the top, and only the actor is named", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const ground = await story.locator('[data-slot="pixel-scene-ground"]').boundingBox();
  const window = await story.locator('[data-slot="pixel-scene-window"]').boundingBox();
  const plant = await story.locator('[data-anchor="ground-start"] [data-slot="sprite"]').boundingBox();
  const bird = await story.locator('[data-anchor="sky-end"] [data-slot="sprite"]').boundingBox();
  if (ground === null || window === null || plant === null || bird === null) {
    throw new Error("the scene did not lay out");
  }
  const plantFoot = plant.y + plant.height;
  expect(plantFoot).toBeGreaterThan(ground.y);
  expect(plantFoot).toBeLessThanOrEqual(ground.y + ground.height);
  expect(bird.y).toBeLessThan(ground.y);
  expect(bird.x + bird.width).toBeGreaterThan(window.x + window.width / 2);
  // Decor is aria-hidden; the labelled actor is the scene's one image (the positive control).
  await expect(story.locator('[data-slot="pixel-scene"]').getByRole("img")).toHaveCount(1);
  await expect(story.getByRole("img", { name: "Scene actor", exact: true })).toBeVisible();
});
