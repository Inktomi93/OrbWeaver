// @subject packages/client/src/features/automation/components/rule-editor-settings.tsx
// A room rule's editor offers every trigger the engine can fire on, the chat-bus events and the domain-bus ones, so a trigger the
// contract gains is one a host can pick.

import { triggerLabel } from "@orb/client/lib";
import { CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "@orb/contracts/automation";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ChatId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { editActionName } from "@orb/ui/lib";
import { RULE_EDITOR_NAME, RULE_TRIGGER_FIELD_NAME } from "#client/features/automation/lib/automation-names.ts";
import { triggerGroups } from "#client/features/automation/lib/rule-copy.ts";
import type { ChatRulesStory } from "./_rule-action-groups-stories.tsx";

const CHAT_STORY = "tests/client/features/automation/components/_rule-action-groups-stories/ChatRulesStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "automation.listOwnerRules",
  "automation.listRulePresets",
  "automation.listRuleTools",
  "automation.listFires",
  "automation.listRules",
  "worldInfo.listForChat",
] as const;

test("a room rule's trigger picker lists every chat-bus and domain-bus trigger", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  let target: { readonly chatId: ChatId; readonly name: string } | undefined;
  for (const room of (await caller.chat.listChats({ limit: 100 })).items) {
    if (!(await caller.chat.getChat({ chatId: room.id })).viewerIsHost) {
      continue;
    }
    // A rewrite rule narrows the picker to the one trigger it can run on, so the full list is read off any other.
    const rule = (await caller.automation.listRules({ chatId: room.id })).find((entry) => entry.actions.every((action) => action.type !== "transform_draft"));
    if (rule !== undefined) {
      target = { chatId: room.id, name: rule.name };
      break;
    }
  }
  if (target === undefined) {
    throw new Error("The corpus must contain a hosted room with a rule that is not a rewrite");
  }
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ChatRulesStory>(CHAT_STORY, { chatId: target.chatId, appearance: appearanceSettingsSchema.parse({}) });
  await page
    .getByRole("button")
    .filter({ has: page.getByText(target.name, { exact: true }) })
    .click();
  await page.getByRole("button", { name: editActionName(target.name), exact: true }).click();
  await page.getByRole("region", { name: RULE_EDITOR_NAME, exact: true }).getByRole("combobox", { name: RULE_TRIGGER_FIELD_NAME, exact: true }).click();
  const offered = page.getByRole("option");
  await expect(offered).toHaveCount(CHAT_TRIGGER_TYPES.length + DOMAIN_TRIGGER_TYPES.length);
  expect((await offered.allTextContents()).toSorted()).toEqual([...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES].map((type) => triggerLabel(type)).toSorted());
  // Twenty choices are told apart by their heading: each one sits under a group, and the headings run in the picker's own order.
  const groupLabels = triggerGroups([...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES]).map((group) => group.label);
  await expect(page.locator('[data-slot="select-group-label"]')).toHaveText(groupLabels);
  await expect(page.locator('[data-slot="select-group"]').getByRole("option")).toHaveCount(CHAT_TRIGGER_TYPES.length + DOMAIN_TRIGGER_TYPES.length);
});
