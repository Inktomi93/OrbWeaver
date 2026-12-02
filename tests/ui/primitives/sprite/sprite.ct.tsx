// @subject packages/ui/src/primitives/sprite/sprite.tsx
// A sprite is a named image that steps through its pose's row at the atlas's frame durations; a new pose restarts at
// that row's first frame, and reduced motion holds the first frame. Playwright's clock drives the frame timers.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { Locator, Page } from "@playwright/test";
import type { SpriteStory } from "./_sprite-stories.tsx";
import type { SpriteStoryPose } from "./sprite-story-pack.ts";
import { SPRITE_STORY_PACK } from "./sprite-story-pack.ts";

const STORY = "tests/ui/primitives/sprite/_sprite-stories/SpriteStory";
const LABEL = "Sprite sample";
const FIRST: SpriteStoryPose = "running";
const NEXT: SpriteStoryPose = "failed";
const MEDIA = { colorScheme: "dark", contrast: "no-preference", forcedColors: "none" } as const;

/** The background row offset the sprite must show for a pose, from the pack's own atlas. */
function rowOffset(pose: SpriteStoryPose): number {
  const { rows } = SPRITE_STORY_PACK.atlas;
  return (SPRITE_STORY_PACK.rows[pose].row * 100) / (rows - 1);
}

/** The sprite's computed row offset: the browser serializes the percentage to a fixed number of decimals. */
async function shownRow(sprite: Locator): Promise<number> {
  return Number.parseFloat(await sprite.evaluate((node) => getComputedStyle(node).backgroundPositionY));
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
  await expect.poll(async () => shownRow(sprite)).toBeCloseTo(rowOffset(FIRST), 3);

  await page.clock.runFor(firstFrameMs(FIRST));
  await expect(sprite).toHaveAttribute("data-frame", "1");

  // A sprite pose id in this test pack, not user-facing copy: its name happens to spell a call-status word.
  // eslint-disable-next-line orb/no-hand-copied-label -- a sprite pose id, not user-facing copy
  await page.getByRole("button", { name: NEXT, exact: true }).click();
  await expect(sprite).toHaveAttribute("data-pose", NEXT);
  await expect(sprite).toHaveAttribute("data-frame", "0");
  await expect.poll(async () => shownRow(sprite)).toBeCloseTo(rowOffset(NEXT), 3);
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

// A frame drawn smaller than its cell samples past the cell's edge, so art touching an edge shows as a stray pixel at the
// edge of its neighbour. Every cell keeps a transparent gutter of this many sheet pixels.
const CELL_GUTTER = 3;

test("every cell of the placeholder sheet keeps a transparent gutter, so no frame bleeds into its neighbour", async ({ mount, page }) => {
  await mount<typeof SpriteStory>(STORY, { label: LABEL, pose: FIRST, next: NEXT });
  const url = await page
    .getByRole("img", { name: LABEL, exact: true })
    .evaluate((node) => /url\("(.+)"\)/u.exec(getComputedStyle(node).backgroundImage)?.[1] ?? "");
  const { atlas } = SPRITE_STORY_PACK;
  const inked = await page.evaluate(
    async ({ source, width, height, cell, gutter }) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (context === null) {
        throw new Error("no 2d context");
      }
      context.drawImage(image, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      const near = (at: number, size: number): boolean => at % size < gutter || at % size >= size - gutter;
      const painted = Array.from({ length: width * height }, (_, index) => index).filter((index) => (data[index * 4 + 3] ?? 0) > 0);
      const edges = painted
        .filter((index) => near(index % width, cell.width) || near(Math.floor(index / width), cell.height))
        .map((index) => `${String(Math.floor((index % width) / cell.width))},${String(Math.floor(Math.floor(index / width) / cell.height))}`);
      return { painted: painted.length, edges: [...new Set(edges)] };
    },
    { source: url, width: atlas.width, height: atlas.height, cell: atlas.cell, gutter: CELL_GUTTER },
  );
  // A positive control: the sheet painted at all, so an empty edge list is not an empty canvas.
  expect(inked.painted).toBeGreaterThan(0);
  expect(inked.edges, "cells (column,row) with art in their gutter").toEqual([]);
});
