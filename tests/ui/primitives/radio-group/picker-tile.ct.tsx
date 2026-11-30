// The picture picker's tile density: three tiles to a row in a phone-width pane and six on a desktop one, each still a
// radio in one roving group with a visible focus ring, its name clipped on screen but whole for a reader, and every
// tile at least the touch floor at a coarse pointer.
// @subject packages/ui/src/primitives/radio-group/radio-group.tsx

import { touchTargetFindings } from "@orb/testkit/browser/spec";
import { expect, test } from "@orb/testkit/ct-corpus";
import type { Locator } from "@playwright/test";
import { TILE_GROUP_NAME, TILE_LABELS, TILE_LONG_LABEL } from "./_picker-tile-labels.ts";
import type { PickerTileStory } from "./_picker-tile-stories.tsx";

const STORY = "tests/ui/primitives/radio-group/_picker-tile-stories/PickerTileStory";
const PROPS = { name: TILE_GROUP_NAME, labels: TILE_LABELS } as const;
const WIDTHS = [
  { name: "phone", width: 342, columns: 3 },
  { name: "desktop", width: 960, columns: 6 },
] as const;

// How many tiles share the first row: the tiles whose top edge is the first tile's.
async function firstRowCount(group: Locator): Promise<number> {
  const tops = await group.getByRole("radio").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
  return tops.filter((top) => top === tops[0]).length;
}

for (const { name, width, columns } of WIDTHS) {
  test(`a ${name}-width pane holds ${String(columns)} tiles to a row`, async ({ mount }) => {
    const story = await mount<typeof PickerTileStory>(STORY, { width, ...PROPS });
    const group = story.getByRole("radiogroup", { name: TILE_GROUP_NAME, exact: true });
    await expect(group.getByRole("radio")).toHaveCount(TILE_LABELS.length);
    expect(await firstRowCount(group)).toBe(columns);
  });
}

test("arrow keys rove and select the tiles, and the focused tile shows the focus ring", async ({ mount, page }) => {
  const story = await mount<typeof PickerTileStory>(STORY, { width: 342, ...PROPS });
  const first = story.getByRole("radio", { name: TILE_LABELS[0], exact: true });
  const second = story.getByRole("radio", { name: TILE_LABELS[1], exact: true });
  const resting = await second.evaluate((cell) => getComputedStyle(cell).boxShadow);
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(second).toBeFocused();
  await expect(second).toBeChecked();
  await expect(first).not.toBeChecked();
  await expect(second).toHaveAttribute("tabindex", "0");
  await expect(first).toHaveAttribute("tabindex", "-1");
  expect(await second.evaluate((cell) => cell.matches(":focus-visible"))).toBe(true);
  expect(await second.evaluate((cell) => getComputedStyle(cell).boxShadow)).not.toBe(resting);
});

test("a long name is clipped to one line on screen and stays whole as the tile's accessible name", async ({ mount }) => {
  const story = await mount<typeof PickerTileStory>(STORY, { width: 342, ...PROPS });
  const tile = story.getByRole("radio", { name: TILE_LONG_LABEL, exact: true });
  await expect(tile).toBeVisible();
  const label = tile.getByText(TILE_LONG_LABEL, { exact: true });
  const fit = await label.evaluate((node) => ({ clipped: node.scrollWidth > node.clientWidth, lines: Math.round(node.getBoundingClientRect().height) }));
  expect(fit.clipped).toBe(true);
  // A short name is a positive control: it fits, and its line is the same height as the clipped one.
  const short = story.getByRole("radio", { name: TILE_LABELS[0], exact: true }).getByText(TILE_LABELS[0], { exact: true });
  const shortFit = await short.evaluate((node) => ({ clipped: node.scrollWidth > node.clientWidth, lines: Math.round(node.getBoundingClientRect().height) }));
  expect(shortFit.clipped).toBe(false);
  expect(fit.lines).toBe(shortFit.lines);
});

test.describe("at a coarse pointer", () => {
  test.use({ hasTouch: true });
  test("every tile at phone width answers a finger over the live touch floor", async ({ mount, page }) => {
    const story = await mount<typeof PickerTileStory>(STORY, { width: 342, ...PROPS });
    await expect(story.getByRole("radio")).toHaveCount(TILE_LABELS.length);
    expect((await touchTargetFindings(page)).join("\n")).toBe("");
  });
});
