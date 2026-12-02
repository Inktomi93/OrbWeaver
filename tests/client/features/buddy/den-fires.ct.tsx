// 4573 — the Den's Rule fires tab: what a rule the familiar authored actually did, read from the host's durable
// fire ledger through the real composed procedure. The row names the rule at its stored name and says the effect
// from the rule's own arms; a hand-authored rule's fire never appears in it.
// @subject packages/client/src/features/buddy/components/den-fires.tsx

import { armLabel } from "@orb/client/lib";
import type { RuleOrigin } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies } from "@orb/testkit/iso";
import type { Page } from "@playwright/test";
import { DEN_FIRES_EMPTY_TITLE, DEN_RULE_FIRES_LIST_NAME, DEN_RULE_FIRES_TAB } from "#client/features/buddy/lib/buddy-copy.ts";
import { buddyCorpusHarness, DEN_PROCEDURES, denViewport, hatchedUser, serveDenDoors } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const WIDTH = 1280;
const BUDDY_RULE = "Offers a shortcut";
const OWNER_RULE = "Made by hand";
const TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

type Root = Awaited<ReturnType<typeof buddyCorpusHarness>>;

/** Author a chat-less rule, switch it on, and run it once so the ledger holds a real `fired` row. */
async function firedRule(root: Root, principal: Principal, name: string, origin: RuleOrigin): Promise<void> {
  const rule = await root.services.automation.createRule({
    principal,
    chatId: null,
    name,
    trigger: TRIGGER,
    predicateCel: null,
    actions: [...ACTIONS],
    timeZone: UTC_TIME_ZONE,
    origin,
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: rule.id, enabled: true });
  await root.services.automation.runRuleNow({ principal, ruleId: rule.id });
}

// The familiar's own pane, whose Rule fires tab is the surface under test.
const openRuleFires = async (page: Page): Promise<void> => {
  await page.locator('[data-slot="context-bracket"]').getByRole("tab", { name: DEN_RULE_FIRES_TAB, exact: true }).click();
};

test("the Rule fires tab shows a familiar rule's fire from the host ledger, with the rule's own name and arm", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  const principal = await root.principalFor(root.ownerId);
  await firedRule(root, principal, BUDDY_RULE, "buddy");
  await firedRule(root, principal, OWNER_RULE, "user");
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openRuleFires(page);

  const fires = page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true });
  await expect(fires.getByRole("listitem")).toHaveCount(1);
  const row = fires.getByRole("listitem");
  await expect(row).toContainText(BUDDY_RULE);
  await expect(row).toContainText("Fired");
  // The effect is the rule's own stored arm, said in the shared vocabulary — never a transcript's claim.
  await expect(row).toContainText(armLabel("set_variable"));
  await expect(fires).not.toContainText(OWNER_RULE);
});

test("a familiar with no fired rules says so rather than drawing an empty list", async ({ corpus, mount, page }) => {
  using replies = finiteReplies("den-rule-fires-empty", []);
  await using root = await buddyCorpusHarness(() => replies.take());
  const caller = await hatchedUser(root, "instanceOwner");
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, WIDTH);
  await mount<typeof DenStory>(STORY, {});
  await openRuleFires(page);

  await expect(page.getByText(DEN_FIRES_EMPTY_TITLE, { exact: true })).toBeVisible();
  await expect(page.getByRole("list", { name: DEN_RULE_FIRES_LIST_NAME, exact: true })).toHaveCount(0);
});
