// @subject packages/client/src/features/automation/components/room-activity-log.tsx
// The room Activity tab names the rule behind each fire and opens it: a fire of a live rule shows the rule's name as a
// door to its editor, and a fire whose rule the tab's rules read no longer holds says so.
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { AutomationRuleId, ChatId } from "@orb/kit/ids";
import { holdServed, routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { editActionName } from "@orb/ui/lib";
import { ACTIVITY_DELETED_RULE_TEXT, RULE_EDITOR_NAME } from "#client/features/automation/lib/automation-names.ts";
import type { RoomActivityStory } from "./_room-activity-stories.tsx";

const STORY = "tests/client/features/automation/components/_room-activity-stories/RoomActivityStory";
const READS = [
  "chat.getChat",
  "sessions.me",
  "settings.getUserSettings",
  "automation.listOwnerRules",
  "automation.listRulePresets",
  "automation.listRuleTools",
  "automation.listFires",
  "automation.listChatActivity",
  "worldInfo.listForChat",
  "worldInfo.listBooks",
  "character.get",
] as const;
const ACTIVITY_LIMIT = 30;

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

/** A hosted room whose activity log already holds a fire, with that fire's rule. */
async function roomWithFire(root: Root): Promise<{ readonly chatId: ChatId; readonly ruleId: AutomationRuleId; readonly ruleName: string }> {
  const caller = await root.internalCallerFor(root.ownerId);
  for (const room of (await caller.chat.listChats({ limit: 100 })).items) {
    if (!(await caller.chat.getChat({ chatId: room.id })).viewerIsHost) {
      continue;
    }
    const [fire] = await caller.automation.listChatActivity({ chatId: room.id, limit: ACTIVITY_LIMIT });
    const rule = (await caller.automation.listRules({ chatId: room.id })).find(({ id }) => id === fire?.ruleId);
    if (fire !== undefined && rule !== undefined) {
      return { chatId: room.id, ruleId: fire.ruleId, ruleName: rule.name };
    }
  }
  throw new Error("The corpus must hold a hosted room whose rule has fired");
}

test("an activity row names its rule and opens that rule's editor", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const { chatId, ruleName } = await roomWithFire(root);
  await routeTrpc(page, { ...serveCorpusProcedures(caller, READS), ...serveCorpusProcedures(caller, ["automation.listRules"]) });
  await mount<typeof RoomActivityStory>(STORY, { chatId, appearance: appearanceSettingsSchema.parse({}) });

  const door = page.getByRole("button", { name: editActionName(ruleName), exact: true }).first();
  await expect(door).toHaveText(ruleName);
  await expect(page.getByText(ACTIVITY_DELETED_RULE_TEXT, { exact: true })).toHaveCount(0);
  await door.click();
  await expect(page.getByRole("region", { name: RULE_EDITOR_NAME, exact: true })).toBeVisible();
});

test("a fire whose rule the rules read no longer holds says the rule was deleted", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const { chatId, ruleId, ruleName } = await roomWithFire(root);
  // The tab reads the activity first and the rules after it: the rules request waits until the rule is gone.
  const rulesRead = holdServed();
  await routeTrpc(page, {
    ...serveCorpusProcedures(caller, READS),
    ...serveCorpusProcedures(caller, ["automation.listRules"], () => rulesRead),
  });
  await mount<typeof RoomActivityStory>(STORY, { chatId, appearance: appearanceSettingsSchema.parse({}) });
  await rulesRead.requested;
  await caller.automation.deleteRule({ ruleId });
  rulesRead.release();

  await expect(page.getByText(ACTIVITY_DELETED_RULE_TEXT, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: editActionName(ruleName), exact: true })).toHaveCount(0);
});
