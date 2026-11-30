// @subject packages/ui/src/primitives/spinner/spinner.tsx
// A pixel loader is still a live status that says its label, its art hidden from assistive tech; it plays its frames,
// and under reduced motion it holds the first.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { Locator, Page } from "@playwright/test";
import type { PixelSceneStory } from "../pixel-scene/_pixel-scene-stories.tsx";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const LOADER_FRAME_MS = 1000;

test.use({ viewport: { width: 480, height: 1100 } });

type Motion = "no-preference" | "reduce";

async function prepare(page: Page, reducedMotion: Motion): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion });
  await page.clock.install();
}

// The building loader's art, checked as a named status with hidden art on frame 0, after one frame's time.
async function loaderArt(page: Page, story: Locator): Promise<Locator> {
  const building = story.getByRole("status").filter({ hasText: "Building" });
  await expect(building).toHaveText("Building");
  await expect(story.getByRole("status").filter({ hasText: "Queued" })).toHaveText("Queued");
  const art = building.locator('[data-slot="sprite"]');
  await expect(art).toHaveAttribute("aria-hidden", "true");
  await expect(art).toHaveAttribute("data-frame", "0");
  await page.clock.runFor(LOADER_FRAME_MS);
  return art;
}

test("a pixel loader is a status that says its label and plays its frames", async ({ mount, page }) => {
  await prepare(page, "no-preference");
  const art = await loaderArt(page, await mount<typeof PixelSceneStory>(STORY, {}));
  await expect(art).toHaveAttribute("data-frame", /^[1-9]\d*$/u);
});

test("under reduced motion a pixel loader holds its first frame", async ({ mount, page }) => {
  await prepare(page, "reduce");
  const art = await loaderArt(page, await mount<typeof PixelSceneStory>(STORY, {}));
  await expect(art).toHaveAttribute("data-frame", "0");
  await expect(art).toBeVisible();
});
