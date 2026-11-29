// @subject packages/ui/src/primitives/log-viewer/log-viewer.tsx
// A line with a speaker shows its time, speaker and source beside the text, and on a phone column the speaker stacks
// over the text and the time drops out. A line with no speaker, the plugin log panel's `{ text, level }` shape and the
// snippet console's plain string, keeps one row at every width with no speaker, time or source part.

import { expect, test } from "@orb/testkit/ct-corpus";
import type { LogLine } from "@orb/ui/log-viewer";
import type { Locator, Page } from "@playwright/test";
import type { SpeakerLinesStory } from "./_speaker-lines-stories.tsx";

const STORY = "tests/ui/primitives/log-viewer/_speaker-lines-stories/SpeakerLinesStory";
const WIDE = 720;
const PHONE = 342;
const WHAT = "Speaker sample";
const SPOKEN = {
  at: "09:12",
  speaker: { label: "buddy", tone: "neutral" },
  text: "Filing it under plugins.",
  source: "local model",
} as const satisfies LogLine;
const PLUGIN_LOG_LINE = { text: "13:42  couldn't reach api.example.com", level: "warn" } as const satisfies LogLine;
const SNIPPET_LINE = "snippet printed this" satisfies LogLine;

function lineOf(page: Page, index: number): Locator {
  return page.getByRole("log", { name: WHAT, exact: true }).locator('[data-slot="log-viewer-line"]').nth(index);
}

test("a spoken line shows its time, speaker and source in one row on a wide log", async ({ mount, page }) => {
  await mount<typeof SpeakerLinesStory>(STORY, { lines: [SPOKEN], width: WIDE, what: WHAT });
  const line = lineOf(page, 0);
  await expect(line.locator('[data-slot="log-viewer-at"]')).toHaveText("09:12");
  await expect(line.locator('[data-slot="log-viewer-speaker"]')).toHaveText("buddy");
  await expect(line.locator('[data-slot="log-viewer-source"]')).toHaveText(" · local model");
  await expect(line).toHaveCSS("flex-direction", "row");
});

test("on a phone column a spoken line stacks its speaker over the text and drops the time", async ({ mount, page }) => {
  await mount<typeof SpeakerLinesStory>(STORY, { lines: [SPOKEN], width: PHONE, what: WHAT });
  const line = lineOf(page, 0);
  await expect(line.locator('[data-slot="log-viewer-speaker"]')).toBeVisible();
  await expect(line).toHaveCSS("flex-direction", "column");
  await expect(line.locator('[data-slot="log-viewer-at"]')).toBeHidden();
});

for (const width of [WIDE, PHONE]) {
  test(`the lines the existing consumers pass keep one row with no speaker part at ${String(width)}px`, async ({ mount, page }) => {
    await mount<typeof SpeakerLinesStory>(STORY, { lines: [PLUGIN_LOG_LINE, SNIPPET_LINE, SPOKEN], width, what: WHAT });
    for (const index of [0, 1]) {
      const line = lineOf(page, index);
      await expect(line).toHaveCSS("flex-direction", "row");
      await expect(line.locator('[data-slot="log-viewer-speaker"], [data-slot="log-viewer-at"], [data-slot="log-viewer-source"]')).toHaveCount(0);
    }
    await expect(lineOf(page, 0)).toContainText(PLUGIN_LOG_LINE.text);
    await expect(lineOf(page, 1)).toHaveText(SNIPPET_LINE);
    await expect(lineOf(page, 2).locator('[data-slot="log-viewer-speaker"]'), "the spoken line in the same log is the control").toHaveCount(1);
  });
}
