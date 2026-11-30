// @subject packages/client/src/features/automation/components/rule-row-state.tsx
// @subject packages/client/src/features/automation/components/familiar-rules-control.tsx
// A rule the familiar made says so on its closed row, and one control switches off every such rule and leaves the
// user's own rules on (D364).

import { RULE_ORIGINS } from "@orb/contracts/automation";
import { appearanceSettingsSchema } from "@orb/contracts/settings/appearance";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import {
  FAMILIAR_RULE_BADGE,
  FAMILIAR_RULE_LINE,
  FAMILIAR_RULES_ALL_OFF_LINE,
  FAMILIAR_RULES_OFF_NAME,
  ruleEnabledSwitchName,
} from "#client/features/automation/lib/rule-copy.ts";
import type { RuleActionGroupsStory } from "./_rule-action-groups-stories.tsx";

const STORY = "tests/client/features/automation/components/_rule-action-groups-stories/RuleActionGroupsStory";
const [USER_ORIGIN, FAMILIAR_ORIGIN] = RULE_ORIGINS;
const ORIGIN_LINE = '[data-slot="rule-origin"]';
const READS = [
  "sessions.me",
  "settings.getUserSettings",
  "automation.listOwnerRules",
  "automation.listRulePresets",
  "buddy.status",
  "automation.listRuleTools",
  "automation.listFires",
  "automation.listRules",
  "automation.setRuleEnabled",
  "automation.disableBuddyRules",
] as const;

test("a familiar-made rule is marked on its row and one control turns off every such rule, leaving the user's own on", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const owner = await root.principalFor(root.ownerId);
  const made = async (name: string, origin: (typeof RULE_ORIGINS)[number]): Promise<{ readonly id: string; readonly name: string }> => {
    const rule = await root.services.automation.createRule({
      principal: owner,
      chatId: null,
      name,
      trigger: { bus: "domain", type: "character.updated" },
      predicateCel: null,
      actions: [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }],
      timeZone: UTC_TIME_ZONE,
      origin,
    });
    await root.services.automation.setRuleEnabled({ principal: owner, ruleId: rule.id, enabled: true });
    return rule;
  };
  const familiar = await made("Made by the familiar", FAMILIAR_ORIGIN);
  const own = await made("Made by hand", USER_ORIGIN);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof RuleActionGroupsStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

  const familiarSwitch = page.getByRole("switch", { name: ruleEnabledSwitchName(familiar.name), exact: true });
  const ownSwitch = page.getByRole("switch", { name: ruleEnabledSwitchName(own.name), exact: true });
  await expect(familiarSwitch).toHaveAttribute("aria-checked", "true");
  // Positive control: exactly the familiar's rule carries the marker, in words.
  await expect(page.locator(ORIGIN_LINE)).toHaveText([FAMILIAR_RULE_LINE]);
  await expect(page.getByText(FAMILIAR_RULE_BADGE, { exact: true })).toHaveCount(1);

  const control = page.getByRole("button", { name: FAMILIAR_RULES_OFF_NAME, exact: true });
  await control.click();

  await expect(familiarSwitch).toHaveAttribute("aria-checked", "false");
  await expect(ownSwitch).toHaveAttribute("aria-checked", "true");
  // With every familiar-made rule off the control stays, disabled, keeps the focus the press gave it, and says why.
  await expect(control).toBeDisabled();
  await expect(control).toBeFocused();
  await expect(control).toHaveAccessibleDescription(FAMILIAR_RULES_ALL_OFF_LINE);
});

test("a rule list with no familiar-made rule shows no marker and no control", async ({ mount, page }) => {
  await using root = await createCorpusHarness();
  const caller = await root.internalCallerFor(root.ownerId);
  const owned = await caller.automation.listOwnerRules();
  expect(owned.length).toBeGreaterThan(0);
  expect(owned.map((rule) => rule.origin)).not.toContain(FAMILIAR_ORIGIN);
  await routeTrpc(page, serveCorpusProcedures(caller, READS));
  await mount<typeof RuleActionGroupsStory>(STORY, { width: 960, appearance: appearanceSettingsSchema.parse({}) });

  await expect(page.getByRole("switch", { name: ruleEnabledSwitchName(owned[0]?.name ?? ""), exact: true })).toBeVisible();
  await expect(page.locator(ORIGIN_LINE)).toHaveCount(0);
  await expect(page.getByRole("button", { name: FAMILIAR_RULES_OFF_NAME, exact: true })).toHaveCount(0);
});
