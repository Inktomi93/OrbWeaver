// @subject packages/ui/src/primitives/tabs/tabs.tsx
// A pixel tab keeps its role and name, and its frame's fill tells the current view from the rest: the card when active,
// the muted surface at rest. Choosing a tab moves the card fill to it.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { Locator } from "@playwright/test";
import type { PixelSceneStory } from "../pixel-scene/_pixel-scene-stories.tsx";

const STORY = "tests/ui/primitives/pixel-scene/_pixel-scene-stories/PixelSceneStory";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none", reducedMotion: "reduce" } as const;

test.use({ viewport: { width: 480, height: 1100 } });

function fill(tab: Locator): Promise<string> {
  return tab.locator('[data-pixel-cell="c"]').evaluate((cell) => getComputedStyle(cell, "::before").backgroundColor);
}

test("a pixel tab's fill marks the current view and follows the choice", async ({ mount, page }) => {
  await page.emulateMedia(MEDIA);
  const story = await mount<typeof PixelSceneStory>(STORY, {});
  const first = story.getByRole("tab", { name: "First view", exact: true });
  const second = story.getByRole("tab", { name: "Second view", exact: true });
  await expect(first).toHaveAttribute("aria-selected", "true");
  const active = await fill(first);
  const resting = await fill(second);
  expect(active).not.toBe(resting);

  await second.click();
  await expect(second).toHaveAttribute("aria-selected", "true");
  expect(await fill(second)).toBe(active);
  expect(await fill(first)).toBe(resting);
});
