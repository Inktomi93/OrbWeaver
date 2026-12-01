// The familiar's reaction lines in the Den (D362) through the composed section door over a real root. The band says the
// newest line the server kept, the Familiar tab lists every kept line, newest first, and the mute turns lines off: a treat
// then moves the mood's own line and says nothing new, and unmuted, the next treat speaks. With no line yet the history
// says so.
// @subject packages/client/src/features/buddy/components/den-reactions.tsx
// @subject packages/client/src/features/buddy/components/den-perch.tsx

import { BUDDY_REACTION_COOLDOWN_MS } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, present } from "@orb/testkit/iso";
import type { Locator, Page } from "@playwright/test";
import { DEN_MOOD_LINE, DEN_MUTE_ACTION, REACTIONS_EMPTY_TITLE, REACTIONS_LIST_NAME, reactionsHistoryLabel } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, giveTreat, hatchedUser, openCareMenu, PLAIN_FOOD, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const PROCEDURES = [...DEN_PROCEDURES, "buddy.feed"] as const;

// The line the familiar's band says: the newest reaction, or its mood's own line.
const bandLine = (page: Page): Locator => page.locator('[data-slot="den-band"] [data-slot="den-line"]');

test("the band says the newest kept line, and the history holds every kept line, newest first", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-reactions-history", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.startSession({ name: "dice" });
  await caller.buddy.feed({ food: PLAIN_FOOD });
  root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  await caller.buddy.feed({ food: PLAIN_FOOD });
  const { reactions } = await caller.buddy.companion();
  expect(reactions).toHaveLength(2);
  const [newest, oldest] = reactions;
  await serveDenDoors({ page, corpus }, caller, PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(bandLine(page)).toHaveText(present(newest).line);
  await expect(page.getByRole("heading", { name: reactionsHistoryLabel(reactions.length), exact: true })).toBeVisible();
  const items = page.getByRole("list", { name: REACTIONS_LIST_NAME, exact: true }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText(present(newest).line);
  await expect(items.nth(1)).toContainText(present(oldest).line);
});

test("muted, a treat moves the mood's own line and adds none; unmuted, the next treat speaks", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-reactions-off", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await caller.buddy.startSession({ name: "dice" });
  const before = await caller.buddy.companion();
  await serveDenDoors({ page, corpus }, caller, PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await expect(bandLine(page)).toHaveText(DEN_MOOD_LINE[before.mood]);
  await expect(page.getByText(REACTIONS_EMPTY_TITLE, { exact: true })).toBeVisible();
  const mute = page.getByRole("menuitemcheckbox", { name: DEN_MUTE_ACTION, exact: true });
  await openCareMenu(page);
  await expect(mute).not.toBeChecked();
  await mute.click();
  await expect(mute).toBeChecked();
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.reactions).toBe(false);
  await page.keyboard.press("Escape");

  await giveTreat(page);
  await expect(bandLine(page)).toHaveText(DEN_MOOD_LINE.playful);
  await expect(page.getByText(REACTIONS_EMPTY_TITLE, { exact: true })).toBeVisible();
  expect((await caller.buddy.companion()).reactions).toStrictEqual([]);

  await openCareMenu(page);
  await mute.click();
  await expect(mute).not.toBeChecked();
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.reactions).toBe(true);
  await page.keyboard.press("Escape");
  await giveTreat(page);
  await expect.poll(async () => (await caller.buddy.companion()).reactions.length).toBe(1);
  const said = present((await caller.buddy.companion()).reaction);
  await expect(bandLine(page)).toHaveText(said.line);
  await expect(page.getByRole("heading", { name: reactionsHistoryLabel(1), exact: true })).toBeVisible();
});
