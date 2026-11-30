// The familiar's reaction lines in the Den (D362) through the composed section door over a real root. The bubble says
// the newest line the server kept, the history folds every kept line under its toggle, newest first, and the switch
// turns lines off: a treat then moves the mood's own line and says nothing new, and turned back on, the next treat
// speaks. With no line yet the history says so.
// @subject packages/client/src/features/buddy/components/den-reactions.tsx
// @subject packages/client/src/features/buddy/components/den-perch.tsx

import { BUDDY_REACTION_COOLDOWN_MS } from "@orb/contracts/buddy";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, present } from "@orb/testkit/iso";
import { DEN_FEED_ACTION, DEN_MOOD_LINE, REACTIONS_EMPTY_TITLE, REACTIONS_LIST_NAME, reactionsHistoryLabel } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyHarness, DEN_PROCEDURES, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_den-stories.tsx";

const STORY = "tests/client/features/buddy/_den-stories/DenStory";
const WIDTH = 960;
const SWITCH_LABEL = CONFIG_CATALOG.buddy.reactions.settings["reactions-on"].label;
const PROCEDURES = [...DEN_PROCEDURES, "buddy.feed"] as const;

test("the bubble says the newest kept line, and the history holds every kept line, newest first", async ({ mount, page }) => {
  using replies = finiteReplies("den-reactions-history", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.startSession({ name: "dice" });
  await caller.buddy.feed();
  root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  await caller.buddy.feed();
  const { reactions } = await caller.buddy.companion();
  expect(reactions).toHaveLength(2);
  const [newest, oldest] = reactions;
  await serveDenDoors(page, caller, PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByText(present(newest).line, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: reactionsHistoryLabel(reactions.length), exact: true }).click();
  const items = page.getByRole("list", { name: REACTIONS_LIST_NAME, exact: true }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText(present(newest).line);
  await expect(items.nth(1)).toContainText(present(oldest).line);
});

test("with lines off a treat moves the mood's own line and adds none; turned back on, the next treat speaks", async ({ mount, page }) => {
  using replies = finiteReplies("den-reactions-off", []);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  await caller.buddy.startSession({ name: "dice" });
  const before = await caller.buddy.companion();
  await serveDenDoors(page, caller, PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await expect(page.getByText(DEN_MOOD_LINE[before.mood], { exact: true })).toBeVisible();
  await expect(page.getByText(REACTIONS_EMPTY_TITLE, { exact: true })).toBeVisible();
  const lines = page.getByRole("switch", { name: SWITCH_LABEL, exact: true });
  await expect(lines).toBeChecked();
  await lines.click();
  await expect(lines).not.toBeChecked();
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.reactions).toBe(false);

  await page.getByRole("button", { name: DEN_FEED_ACTION, exact: true }).click();
  await expect(page.getByText(DEN_MOOD_LINE.playful, { exact: true })).toBeVisible();
  await expect(page.getByText(REACTIONS_EMPTY_TITLE, { exact: true })).toBeVisible();
  expect((await caller.buddy.companion()).reactions).toStrictEqual([]);

  await lines.click();
  await expect(lines).toBeChecked();
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.buddy.reactions).toBe(true);
  await page.getByRole("button", { name: DEN_FEED_ACTION, exact: true }).click();
  await expect.poll(async () => (await caller.buddy.companion()).reactions.length).toBe(1);
  const said = present((await caller.buddy.companion()).reaction);
  await expect(page.getByText(said.line, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: reactionsHistoryLabel(1), exact: true })).toBeVisible();
});
