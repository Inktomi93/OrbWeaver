// The buddy kill switch turns off every enabled rule the caller's buddy made, and nothing else: not the caller's own
// rules and not another user's buddy-made rules. No rule input can claim the buddy's origin.
// @subject packages/server/src/domain/automation/verbs/disable-buddy-rules.ts
// @subject packages/server/src/domain/automation/verbs/create-rule.ts

import type { RuleOrigin, RuleView } from "@orb/contracts/automation";
import { RULE_ORIGINS } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, seedCorpusActors } from "@orb/testkit/node/composed";

const [USER_ORIGIN, BUDDY_ORIGIN] = RULE_ORIGINS;
const TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

async function enabledGlobalRule(root: ServerTestHarness, principal: Principal, name: string, origin: RuleOrigin): Promise<RuleView> {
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
  return rule;
}

test("the kill switch turns off only the caller's buddy-made rules, and a second press finds none", async () => {
  await using root = await createServerHarness();
  const { owner, secondUserId } = await seedCorpusActors(root);
  const second = await root.principalFor(secondUserId);
  const buddyRule = await enabledGlobalRule(root, owner, "Made by the buddy", BUDDY_ORIGIN);
  const ownRule = await enabledGlobalRule(root, owner, "Made by hand", USER_ORIGIN);
  const foreignBuddyRule = await enabledGlobalRule(root, second, "Another buddy's", BUDDY_ORIGIN);
  const caller = await root.internalCallerFor(root.ownerId);

  expect(await caller.automation.disableBuddyRules()).toEqual({ disabled: 1 });

  const owned = await caller.automation.listOwnerRules();
  expect(owned.map((rule) => [rule.id, rule.origin, rule.enabled])).toEqual([
    [buddyRule.id, BUDDY_ORIGIN, false],
    [ownRule.id, USER_ORIGIN, true],
  ]);
  const foreign = await (await root.internalCallerFor(secondUserId)).automation.listOwnerRules();
  expect(foreign.map((rule) => [rule.id, rule.enabled])).toEqual([[foreignBuddyRule.id, true]]);
  expect(await caller.automation.disableBuddyRules()).toEqual({ disabled: 0 });
});

test("a rule written through the door is its user's own, and the door refuses an origin field", async () => {
  await using root = await createServerHarness();
  await seedCorpusActors(root);
  const caller = await root.internalCallerFor(root.ownerId);
  const input = {
    chatId: null,
    creationRequestId: root.idSource.typeId("automation_rule_creation"),
    name: "Hand rule",
    trigger: TRIGGER,
    actions: [...ACTIONS],
    timeZone: UTC_TIME_ZONE,
  };

  // A non-literal argument skips the excess-property check, so the forged field reaches the door's own schema.
  const forged = { ...input, origin: BUDDY_ORIGIN };
  await expect(caller.automation.createRule(forged)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await caller.automation.listOwnerRules()).toEqual([]);
  const made = await caller.automation.createRule(input);
  expect(made.origin).toBe(USER_ORIGIN);
});

test("a preset mint through the door is its user's own, and the door refuses an origin field", async () => {
  await using root = await createServerHarness();
  await seedCorpusActors(root);
  const caller = await root.internalCallerFor(root.ownerId);
  const input = { chatId: null, presetId: "livingLibrary", timeZone: UTC_TIME_ZONE } as const;

  // The same non-literal forgery: the catalog pick is the HOST's act, so it can never mint the familiar's rows.
  const forged = { ...input, origin: BUDDY_ORIGIN };
  await expect(caller.automation.createRuleFromPreset(forged)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  expect(await caller.automation.listOwnerRules()).toEqual([]);

  const minted = await caller.automation.createRuleFromPreset(input);
  expect(minted.length).toBeGreaterThan(0);
  for (const rule of minted) {
    expect(rule.origin).toBe(USER_ORIGIN);
  }
});
