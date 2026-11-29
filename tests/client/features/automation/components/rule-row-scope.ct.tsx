// @subject packages/client/src/features/automation/components/rule-row-state.tsx
// A rule row says where its rule watches: a room's rule names this chat, and an owner-global rule names every chat.
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ChatId } from "@orb/kit/ids";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { ruleScopeLabel } from "#client/features/automation/lib/rule-copy.ts";
import type { ChatRulesStory, RuleActionGroupsStory } from "./_rule-action-groups-stories.tsx";

const OWNER_STORY = "tests/client/features/automation/components/_rule-action-groups-stories/RuleActionGroupsStory";
const CHAT_STORY = "tests/client/features/automation/components/_rule-action-groups-stories/ChatRulesStory";
const SCOPE_LINE = '[data-slot="rule-scope"]';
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

test("each owner-global rule's row names every chat", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const owned = await caller.automation.listOwnerRules();
  expect(owned.length).toBeGreaterThan(0);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof RuleActionGroupsStory>(OWNER_STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });
  await expect(page.locator(SCOPE_LINE)).toHaveText(owned.map(() => ruleScopeLabel(null)));
});

test("each rule of a room names this chat", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  let target: { readonly chatId: ChatId; readonly count: number } | undefined;
  for (const room of (await caller.chat.listChats({ limit: 100 })).items) {
    if (!(await caller.chat.getChat({ chatId: room.id })).viewerIsHost) {
      continue;
    }
    const rules = await caller.automation.listRules({ chatId: room.id });
    if (rules.length > 0) {
      target = { chatId: room.id, count: rules.length };
      break;
    }
  }
  if (target === undefined) {
    throw new Error("The corpus must contain a hosted room with a rule");
  }
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ChatRulesStory>(CHAT_STORY, { chatId: target.chatId, appearance: appearanceSettingsSchema.parse({}) });
  await expect(page.locator(SCOPE_LINE)).toHaveText(Array.from({ length: target.count }, () => ruleScopeLabel(target.chatId)));
});
