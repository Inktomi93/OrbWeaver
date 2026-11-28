// @subject packages/client/src/features/automation/components/rule-action-fields.tsx
// @subject packages/client/src/lib/prompt-macros.ts
// A rule's template field completes `{{` against the macros that resolve in a rule, and only those: the clock and the owner's globals
// are offered, while a character, persona or variable-write macro, which renders empty or lands nowhere there, is not. The editor is
// the production one over a corpus root, and the rule is saved through the production verb.

import { IMAGE_NEGATIVE_PROMPT_FIELD_NAME, IMAGE_NEGATIVE_PROMPT_NOUN } from "@orb/client/lib";
import { automationActionSchema, automationRuleEditableSchema, automationTriggerFor } from "@orb/contracts/automation";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { editActionName } from "@orb/ui/lib";
import { RULE_EDITOR_NAME, ruleFieldAddName } from "#client/features/automation/lib/automation-names.ts";
import type { RuleActionGroupsStory } from "./_rule-action-groups-stories.tsx";

const STORY = "tests/client/features/automation/components/_rule-action-groups-stories/RuleActionGroupsStory";
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "automation.listOwnerRules",
  "automation.listRulePresets",
  "automation.listRuleTools",
  "automation.listFires",
  "automation.updateRule",
  "automation.listRules",
  "worldInfo.listForChat",
] as const;

test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

test("a rule's template field completes the clock and the globals, and none of the macros that render empty in a rule", async ({ mount, page }) => {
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
  await mount<typeof RuleActionGroupsStory>(STORY, { width: 960, appearance });
  await page
    .getByRole("button")
    .filter({ has: page.getByText(captured.name, { exact: true }) })
    .click();
  await page.getByRole("button", { name: editActionName(captured.name), exact: true }).click();
  const editor = page.getByRole("region", { name: RULE_EDITOR_NAME, exact: true });
  await editor.getByRole("button", { name: ruleFieldAddName(IMAGE_NEGATIVE_PROMPT_NOUN), exact: true }).click();
  const template = editor.getByRole("textbox", { name: IMAGE_NEGATIVE_PROMPT_FIELD_NAME, exact: true });
  const option = (name: string): ReturnType<typeof page.locator> => page.locator('[data-slot="macro-textarea-option"]', { hasText: `{{${name}` });

  await template.fill("{{getglo");
  await expect(option("getglobalvar")).toBeVisible();
  await template.fill("{{tim");
  await expect(option("time")).toBeVisible();
  // The positive controls above prove the list opened; a macro a rule has no turn for is absent from it.
  for (const unresolved of ["char", "user", "setvar"]) {
    await template.fill(`{{${unresolved}`);
    await expect(option(unresolved)).toHaveCount(0);
  }
});
