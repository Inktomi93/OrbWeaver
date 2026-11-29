// @subject packages/ui/src/primitives/sprite/sprite.tsx
// A sprite is a named image that steps through its pose's row at the atlas's frame durations; a new pose restarts at
// that row's first frame, and reduced motion holds the first frame. Playwright's clock drives the frame timers.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { Page } from "@playwright/test";
import type { SpriteStory } from "./_sprite-stories.tsx";
import type { SpriteStoryPose } from "./sprite-story-pack.ts";
import { SPRITE_STORY_PACK } from "./sprite-story-pack.ts";

const STORY = "tests/ui/primitives/sprite/_sprite-stories/SpriteStory";
const LABEL = "Sprite sample";
const FIRST: SpriteStoryPose = "running";
const NEXT: SpriteStoryPose = "failed";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none" } as const;

/** The background row offset the sprite must show for a pose, from the pack's own atlas. */
function rowOffset(pose: SpriteStoryPose): string {
  const { rows } = SPRITE_STORY_PACK.atlas;
  return `${String((SPRITE_STORY_PACK.rows[pose].row * 100) / (rows - 1))}%`;
}

/** How long a pose's first frame shows. */
function firstFrameMs(pose: SpriteStoryPose): number {
  const [first] = SPRITE_STORY_PACK.rows[pose].durationsMs;
  if (first === undefined) {
    throw new Error(`the ${pose} row has no frames`);
  }
  return first;
}

async function prepare(page: Page, reducedMotion: "reduce" | "no-preference"): Promise<void> {
  await page.emulateMedia({ ...MEDIA, reducedMotion });
  await page.clock.install();
}

test("the sprite is a named image that steps its pose's frames, and a new pose restarts at its row's first frame", async ({ mount, page }) => {
  await prepare(page, "no-preference");
  await mount<typeof SpriteStory>(STORY, { label: LABEL, pose: FIRST, next: NEXT });
  const sprite = page.getByRole("img", { name: LABEL, exact: true });
  await expect(sprite).toHaveAttribute("data-pose", FIRST);
  await expect(sprite).toHaveAttribute("data-frame", "0");
  await expect(sprite).toHaveCSS("background-position-y", rowOffset(FIRST));

  await page.clock.runFor(firstFrameMs(FIRST));
  await expect(sprite).toHaveAttribute("data-frame", "1");

  await page.getByRole("button", { name: NEXT, exact: true }).click();
  await expect(sprite).toHaveAttribute("data-pose", NEXT);
  await expect(sprite).toHaveAttribute("data-frame", "0");
  await expect(sprite).toHaveCSS("background-position-y", rowOffset(NEXT));
  await page.clock.runFor(firstFrameMs(NEXT));
  await expect(sprite).toHaveAttribute("data-frame", "1");
});

test("under reduced motion the sprite holds its row's first frame", async ({ mount, page }) => {
  await prepare(page, "reduce");
  await mount<typeof SpriteStory>(STORY, { label: LABEL, pose: FIRST, next: NEXT });
  const sprite = page.getByRole("img", { name: LABEL, exact: true });
  await page.clock.runFor(firstFrameMs(FIRST));
  await expect(sprite).toHaveAttribute("data-frame", "0");

  await page.emulateMedia({ ...MEDIA, reducedMotion: "no-preference" });
  await page.clock.runFor(firstFrameMs(FIRST));
  await expect(sprite, "the same sprite steps once motion is allowed").toHaveAttribute("data-frame", "1");
});
