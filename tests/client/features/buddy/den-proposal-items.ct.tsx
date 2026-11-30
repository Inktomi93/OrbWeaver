// The cards a build's rule and setting proposals wait on (D364) through the composed Den over a real root: the buddy's
// scripted build writes its proposal files, the inbox's Review opens the Workshop, and each file is a host-rendered card
// the user applies on its own. Applying changes the real setting or creates the rule enabled, and a session's file has no
// Reject: the item waits until the buddy rewrites its file.
// @subject packages/client/src/features/plugin/components/buddy-proposals-section.tsx
// @subject packages/client/src/components/buddy-proposal-card.tsx

import { BUDDY_CARD_KIND_LABEL, BUDDY_CARD_RULE_NOTE, BUDDY_CARD_VALUE_WORD, buddyCardApplyName, buddyCardRejectName } from "@orb/client/lib";
import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_RULE_PROPOSALS_DIR, BUDDY_SETTINGS_PROPOSAL_PATH } from "@orb/contracts/buddy";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import { denReviewProposalName } from "#client/features/buddy/lib/buddy-copy.ts";
import { BUDDY_ITEMS_HEADING } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import { buddyHarness, DEN_PROCEDURES, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_den-stories.tsx";

const STORY = "tests/client/features/buddy/_den-stories/DenStory";
const WIDTH = 960;
const SESSION = "tweaks";
const ENTER_SENDS = CONFIG_CATALOG["chat-behavior"]["message-handling"].settings["enter-sends"].label;
const RULE_NAME = "Count library edits";
const RULE_PATH = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
const RULE = {
  name: RULE_NAME,
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
};
const SETTINGS = { changes: [{ section: "chat", key: "enterSends", value: false }] };

test("a session's rule and setting proposals are cards the user applies one by one, with no Reject", async ({ mount, page }, testInfo) => {
  using replies = finiteReplies("den-proposal-items", [
    step([{ name: "write", args: { path: BUDDY_SETTINGS_PROPOSAL_PATH, content: JSON.stringify(SETTINGS) } }]),
    step([{ name: "write", args: { path: RULE_PATH, content: JSON.stringify(RULE) } }]),
    step([], "Both are ready for you."),
  ]);
  await using root = await buddyHarness(() => replies.take());
  const caller = await hatchedUser(root, "member");
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: "Tweak my chat and count edits." })).id);
  await serveDenDoors(page, caller, DEN_PROCEDURES);
  await mount<typeof DenStory>(STORY, { width: WIDTH });

  await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
  await expect(page.getByText(BUDDY_ITEMS_HEADING, { exact: true })).toBeVisible();
  const setting = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  await expect(setting).toContainText(BUDDY_CARD_KIND_LABEL.settings);
  await expect(setting.locator('[data-slot="compare-block-before"]')).toContainText(BUDDY_CARD_VALUE_WORD.on);
  await expect(setting.locator('[data-slot="compare-block-after"]')).toContainText(BUDDY_CARD_VALUE_WORD.off);
  const rule = page.getByRole("group", { name: RULE_NAME, exact: true });
  await expect(rule).toContainText(BUDDY_CARD_RULE_NOTE);
  await testInfo.attach("cb-ui-b-proposal-cards-desktop", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  await expect(page.getByRole("button", { name: buddyCardRejectName(ENTER_SENDS), exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: buddyCardRejectName(RULE_NAME), exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: buddyCardApplyName(ENTER_SENDS), exact: true }).click();
  await expect(setting).toHaveCount(0);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
  // Applying one item leaves the other waiting, and a rule does not exist until its own card is applied.
  await expect(rule).toBeVisible();
  expect(await caller.automation.listOwnerRules()).toEqual([]);

  await page.getByRole("button", { name: buddyCardApplyName(RULE_NAME), exact: true }).click();
  await expect(rule).toHaveCount(0);
  await expect
    .poll(async () => (await caller.automation.listOwnerRules()).map((row) => ({ name: row.name, enabled: row.enabled })))
    .toEqual([{ name: RULE_NAME, enabled: true }]);
});
