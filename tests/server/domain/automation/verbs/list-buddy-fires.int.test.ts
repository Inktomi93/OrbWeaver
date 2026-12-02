// 4573 — the Den's fire read: the caller's OWN familiar-authored rules' fires, newest first, with the rule's name
// and stored arms on the row. A user-authored rule's fires and another author's buddy fires never appear, and the
// id-less, owner-scoped shape is the whole authority story (the `listOwnerRules` posture).
// @subject packages/server/src/domain/automation/verbs/list-buddy-fires.ts
// @subject packages/server/src/domain/automation/persistence/fires.ts

import type { RuleOrigin, RuleView } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, seedCorpusActors } from "@orb/testkit/node/composed";

const TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

/** Author a chat-less rule, switch it on, and run it once so the durable ledger holds a real `fired` row. */
async function firedRule(root: ServerTestHarness, principal: Principal, name: string, origin: RuleOrigin): Promise<RuleView> {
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
  expect((await root.services.automation.runRuleNow({ principal, ruleId: rule.id })).outcome).toBe("fired");
  return rule;
}

test("the Den read lists only the caller's familiar-authored rules' fires, newest first", async () => {
  await using root = await createServerHarness();
  const { owner, secondUserId } = await seedCorpusActors(root);
  const second = await root.principalFor(secondUserId);

  const older = await firedRule(root, owner, "Offers a shortcut", "buddy");
  root.timers.advance(1000);
  const newest = await firedRule(root, owner, "Notes the change", "buddy");
  const own = await firedRule(root, owner, "Made by hand", "user");
  const foreign = await firedRule(root, second, "Another familiar's rule", "buddy");

  const caller = await root.internalCallerFor(root.ownerId);
  const fires = await caller.automation.listBuddyFires({});

  // The two buddy rules' fires, newest first, each naming its own rule and arms. The user-authored rule and the
  // other author's buddy rule are absent by construction, not by a filter the caller could name.
  expect(fires.map((fire) => [fire.ruleId, fire.ruleName, fire.triggerType, fire.outcome, fire.actions, fire.actionsCorrupt])).toEqual([
    [newest.id, newest.name, "character.updated", "fired", newest.actions, false],
    [older.id, older.name, "character.updated", "fired", older.actions, false],
  ]);
  const ids = fires.map((fire) => fire.ruleId);
  expect(ids).not.toContain(own.id);
  expect(ids).not.toContain(foreign.id);

  // The page ceiling is the caller's, newest first.
  expect((await caller.automation.listBuddyFires({ limit: 1 })).map((fire) => fire.ruleId)).toEqual([newest.id]);
});
