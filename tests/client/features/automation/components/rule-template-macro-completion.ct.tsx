// @subject packages/client/src/features/automation/components/rule-action-fields.tsx
// @subject packages/client/src/lib/prompt-macros.ts
// A rule's template field completes `{{` against the macros that resolve in a rule, and only those: the clock and the owner's globals
// are offered, while a character, persona or variable-write macro, which renders empty or lands nowhere there, is not. The chat's own
// variables (`getvar`, `hasvar`) resolve only in a rule that has a chat, so a room's rule is offered them and a library rule is not.
// The editor is the production one over a corpus root, and the rule is saved through the production verb.

import { IMAGE_NEGATIVE_PROMPT_FIELD_NAME, IMAGE_NEGATIVE_PROMPT_NOUN } from "@orb/client/lib";
import { automationActionSchema, automationRuleEditableSchema, automationTriggerFor } from "@orb/contracts/automation";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import type { ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { editActionName } from "@orb/ui/lib";
import { RULE_EDITOR_NAME, ruleFieldAddName } from "#client/features/automation/lib/automation-names.ts";
import type { ChatRulesStory, RuleActionGroupsStory } from "./_rule-action-groups-stories.tsx";

const LIBRARY_STORY = "tests/client/features/automation/components/_rule-action-groups-stories/RuleActionGroupsStory";
const CHAT_STORY = "tests/client/features/automation/components/_rule-action-groups-stories/ChatRulesStory";
const READS = [
  ...SETTINGS_VIEWER_PROCEDURES,
  "settings.getUserSettings",
  "automation.listOwnerRules",
  "automation.listRulePresets",
  "automation.listRuleTools",
  "automation.listFires",
  "automation.updateRule",
  "automation.listRules",
  "connection.listBindings",
  "worldInfo.listForChat",
] as const;
// The chat's own variables: the two macros whose scope the rule's chat decides.
const CHAT_VARIABLE_MACROS = ["getvar", "hasvar"];
// A macro of the rule's clock and the owner's globals resolves in either scope, so each one proves the list opened.
const EVERYWHERE_MACROS = ["getglobalvar", "time"];
// Identity and variable-write macros render empty or land nowhere in any rule.
const NEVER_MACROS = ["char", "user", "setvar"];

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test("a library rule's template field completes the clock and the globals, and none of the macros that render empty there", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const appearance = appearanceSettingsSchema.parse({});
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearance });
  await caller.settings.updateUserSettingsSection({ section: "theme", patch: { selectedThemeId: null } });
  const captured = (await caller.automation.listOwnerRules())[0];
  if (captured === undefined) {
    throw new Error("The corpus must contain an owned library rule");
  }
  await caller.automation.updateRule({
    ...automationRuleEditableSchema.strip().parse(captured),
    trigger: automationTriggerFor("character.updated"),
    actions: [automationActionSchema.parse({ type: "generate_image", mode: "character_multimodal", quiet: true })],
    ruleId: captured.id,
    timeZone: captured.timeZone ?? UTC_TIME_ZONE,
  });
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof RuleActionGroupsStory>(LIBRARY_STORY, { width: 960, appearance });
  await page
    .getByRole("button")
    .filter({ has: page.getByText(captured.name, { exact: true }) })
    .click();
  await page.getByRole("button", { name: editActionName(captured.name), exact: true }).click();
  const editor = page.getByRole("region", { name: RULE_EDITOR_NAME, exact: true });
  await editor.getByRole("button", { name: ruleFieldAddName(IMAGE_NEGATIVE_PROMPT_NOUN), exact: true }).click();
  const template = editor.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true });
  const option = (name: string): ReturnType<typeof page.locator> => page.locator('[data-slot="macro-textarea-option"]', { hasText: `{{${name}` });

  for (const resolved of EVERYWHERE_MACROS) {
    await template.fill(`{{${resolved}`);
    await expect(option(resolved)).toBeVisible();
  }
  // The positive controls above prove the list opened; a macro a library rule has no turn or chat for is absent from it.
  for (const unresolved of [...NEVER_MACROS, ...CHAT_VARIABLE_MACROS]) {
    await template.fill(`{{${unresolved}`);
    await expect(option(unresolved)).toHaveCount(0);
  }
});

test("a room's rule template field also completes the chat's own variables", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const appearance = appearanceSettingsSchema.parse({});
  await caller.settings.updateUserSettingsSection({ section: "appearance", patch: appearance });
  await caller.settings.updateUserSettingsSection({ section: "theme", patch: { selectedThemeId: null } });
  let target: { readonly chatId: ChatId; readonly name: string } | undefined;
  for (const room of (await caller.chat.listChats({ limit: 100 })).items) {
    if (!(await caller.chat.getChat({ chatId: room.id })).viewerIsHost) {
      continue;
    }
    const captured = (await caller.automation.listRules({ chatId: room.id }))[0];
    if (captured !== undefined) {
      await caller.automation.updateRule({
        ...automationRuleEditableSchema.strip().parse(captured),
        trigger: automationTriggerFor("messageCommitted"),
        actions: [automationActionSchema.parse({ type: "generate_image", mode: "scenario", quiet: true })],
        ruleId: captured.id,
        timeZone: captured.timeZone ?? UTC_TIME_ZONE,
      });
      target = { chatId: room.id, name: captured.name };
      break;
    }
  }
  if (target === undefined) {
    throw new Error("The corpus must contain a hosted room with a rule");
  }
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof ChatRulesStory>(CHAT_STORY, { chatId: target.chatId, appearance });
  await page
    .getByRole("button")
    .filter({ has: page.getByText(target.name, { exact: true }) })
    .click();
  await page.getByRole("button", { name: editActionName(target.name), exact: true }).click();
  const editor = page.getByRole("region", { name: RULE_EDITOR_NAME, exact: true });
  await editor.getByRole("button", { name: ruleFieldAddName(IMAGE_NEGATIVE_PROMPT_NOUN), exact: true }).click();
  const template = editor.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true });
  const option = (name: string): ReturnType<typeof page.locator> => page.locator('[data-slot="macro-textarea-option"]', { hasText: `{{${name}` });

  for (const resolved of [...EVERYWHERE_MACROS, ...CHAT_VARIABLE_MACROS]) {
    await template.fill(`{{${resolved}`);
    await expect(option(resolved)).toBeVisible();
  }
  for (const unresolved of NEVER_MACROS) {
    await template.fill(`{{${unresolved}`);
    await expect(option(unresolved)).toHaveCount(0);
  }
});
