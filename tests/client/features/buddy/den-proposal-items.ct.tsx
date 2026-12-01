// The cards a build's rule and setting proposals wait on (D364) through the composed Den over a real root: the buddy's
// scripted build writes its proposal files, the list's Review opens the session's Changes, and each file is a host-rendered card
// the user applies or turns down on its own. Applying changes the real setting or creates the rule enabled; turning one
// down takes its file out of the session and changes nothing.
// @subject packages/client/src/features/plugin/components/buddy-proposals-section.tsx
// @subject packages/client/src/components/buddy-proposal-card.tsx

import { BUDDY_CARD_KIND_LABEL, BUDDY_CARD_RULE_NOTE, BUDDY_CARD_VALUE_WORD, buddyCardApplyName, buddyCardRejectName, ruleActsLine } from "@orb/client/lib";
import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_RULE_PROPOSALS_DIR, BUDDY_SETTINGS_PROPOSAL_PATH } from "@orb/contracts/buddy";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, nonEmpty } from "@orb/testkit/iso";
import { denReviewProposalName } from "#client/features/buddy/lib/buddy-copy.ts";
import { BUDDY_ITEMS_HEADING } from "#client/features/plugin/lib/buddy-approval-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, rulesNamed, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const SESSION = "tweaks";
const ENTER_SENDS = CONFIG_CATALOG["chat-behavior"]["message-handling"].settings["enter-sends"].label;
const RULE_NAME = "Count library edits";
const RULE_PATH = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
const RULE = {
  name: RULE_NAME,
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  actions: [{ type: "set_variable" as const, scope: "global", key: "edits", op: "inc" }],
};
const SETTINGS = { changes: [{ section: "chat", key: "enterSends", value: false }] };

const PROPOSAL_BUILD = [
  step([{ name: "write", args: { path: BUDDY_SETTINGS_PROPOSAL_PATH, content: JSON.stringify(SETTINGS) } }]),
  step([{ name: "write", args: { path: RULE_PATH, content: JSON.stringify(RULE) } }]),
  step([], "Both are ready for you."),
];

// A user whose familiar built a session that proposes a setting and a rule.
async function userWithProposals(root: Parameters<typeof hatchedUser>[0] & Parameters<typeof runBuild>[0]): Promise<Awaited<ReturnType<typeof hatchedUser>>> {
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: SESSION });
  await runBuild(root, (await caller.buddy.send({ sessionId: session.id, text: "Tweak my chat and count edits." })).id);
  return caller;
}

test("a session's rule and setting proposals are cards the user applies one by one", async ({ corpus, mount, page }, testInfo) => {
  using replies = finiteReplies("den-proposal-items", PROPOSAL_BUILD);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await userWithProposals(root);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});

  await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
  await expect(page.getByText(BUDDY_ITEMS_HEADING, { exact: true })).toBeVisible();
  const setting = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  await expect(setting).toContainText(BUDDY_CARD_KIND_LABEL.settings);
  await expect(setting.locator('[data-slot="compare-block-before"]')).toContainText(BUDDY_CARD_VALUE_WORD.on);
  await expect(setting.locator('[data-slot="compare-block-after"]')).toContainText(BUDDY_CARD_VALUE_WORD.off);
  const rule = page.getByRole("group", { name: ruleActsLine(RULE), exact: true });
  await expect(rule).toContainText(BUDDY_CARD_RULE_NOTE);
  await testInfo.attach("cb-ui-b-proposal-cards-desktop", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });

  await page.getByRole("button", { name: buddyCardApplyName(ENTER_SENDS), exact: true }).click();
  await expect(setting).toHaveCount(0);
  await expect.poll(async () => (await caller.settings.getUserSettings()).config.chat.enterSends).toBe(false);
  // Applying one item leaves the other waiting, and a rule does not exist until its own card is applied.
  await expect(rule).toBeVisible();
  expect(await rulesNamed(caller, RULE_NAME)).toEqual([]);

  await page.getByRole("button", { name: buddyCardApplyName(ruleActsLine(RULE)), exact: true }).click();
  await expect(rule).toHaveCount(0);
  await expect
    .poll(async () => (await rulesNamed(caller, RULE_NAME)).map((row) => ({ name: row.name, enabled: row.enabled })))
    .toEqual([{ name: RULE_NAME, enabled: true }]);
});

test("turning a session's proposal down takes its file out and changes nothing, and the other card still applies", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-proposal-reject", PROPOSAL_BUILD);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await userWithProposals(root);
  const before = (await caller.settings.getUserSettings()).config.chat;
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await page.getByRole("button", { name: denReviewProposalName(SESSION), exact: true }).click();
  const setting = page.getByRole("group", { name: ENTER_SENDS, exact: true });
  const rule = page.getByRole("group", { name: ruleActsLine(RULE), exact: true });
  await expect(setting).toBeVisible();

  await page.getByRole("button", { name: buddyCardRejectName(ENTER_SENDS), exact: true }).click();

  await expect(setting).toHaveCount(0);
  await expect(rule).toBeVisible();
  expect((await caller.settings.getUserSettings()).config.chat).toEqual(before);
  // The file left the session for good: the review no longer offers it, so the card does not come back.
  const [session] = nonEmpty(await caller.buddy.listSessions());
  expect((await caller.buddy.reviewSession({ sessionId: session.id })).proposals.map((card) => card.kind)).toEqual(["rule"]);

  await page.getByRole("button", { name: buddyCardApplyName(ruleActsLine(RULE)), exact: true }).click();
  await expect(rule).toHaveCount(0);
  await expect.poll(async () => (await rulesNamed(caller, RULE_NAME)).map((row) => row.name)).toEqual([RULE_NAME]);
});
