// 4573 — the Den's fire read: the caller's OWN familiar-authored rules' fires, newest first, with the rule's name
// and stored arms on the row. A user-authored rule's fires and another author's buddy fires never appear, and the
// id-less, owner-scoped shape is the whole authority story (the `listOwnerRules` posture).
// 4576 — each row also names where its rule watches: its own room through the owner's present chats, or the plain
// fact that an owner-global rule has none.
// @subject packages/server/src/domain/automation/verbs/list-buddy-fires.ts
// @subject packages/server/src/domain/automation/persistence/fires.ts

import type { RuleOrigin, RuleView } from "@orb/contracts/automation";
import type { Principal } from "@orb/contracts/identity";
import type { ChatId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, seedCorpusActors } from "@orb/testkit/node/composed";

const TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

/** Author a rule (owner-global by default, or in `chatId`'s room), switch it on, and run it once so the durable
 *  ledger holds a real `fired` row. */
async function firedRule(
  root: ServerTestHarness,
  principal: Principal,
  rule: { readonly name: string; readonly origin: RuleOrigin; readonly chatId?: ChatId | null },
): Promise<RuleView> {
  const authored = await root.services.automation.createRule({
    principal,
    chatId: rule.chatId ?? null,
    name: rule.name,
    trigger: TRIGGER,
    predicateCel: null,
    actions: [...ACTIONS],
    timeZone: UTC_TIME_ZONE,
    origin: rule.origin,
  });
  await root.services.automation.setRuleEnabled({ principal, ruleId: authored.id, enabled: true });
  expect((await root.services.automation.runRuleNow({ principal, ruleId: authored.id })).outcome).toBe("fired");
  return authored;
}

test("the Den read lists only the caller's familiar-authored rules' fires, newest first", async () => {
  await using root = await createServerHarness();
  const { owner, secondUserId } = await seedCorpusActors(root);
  const second = await root.principalFor(secondUserId);

  const older = await firedRule(root, owner, { name: "Offers a shortcut", origin: "buddy" });
  root.timers.advance(1000);
  const newest = await firedRule(root, owner, { name: "Notes the change", origin: "buddy" });
  const own = await firedRule(root, owner, { name: "Made by hand", origin: "user" });
  const foreign = await firedRule(root, second, { name: "Another familiar's rule", origin: "buddy" });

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

test("a chat-scoped fire names its room through the owner's chats, and a global fire says it has no room", async () => {
  await using root = await createServerHarness();
  const { owner } = await seedCorpusActors(root);
  const { chat } = await root.services.chat.startChat({ principal: owner, characterIds: [], opening: "none", title: "The workshop" });
  const scoped = await firedRule(root, owner, { name: "In the workshop", origin: "buddy", chatId: chat.id });
  const global = await firedRule(root, owner, { name: "Everywhere", origin: "buddy" });

  const caller = await root.internalCallerFor(root.ownerId);
  const fires = await caller.automation.listBuddyFires({});
  const byRule = new Map(fires.map((fire) => [fire.ruleId, fire]));
  // The room is chat's own naming shape: the authored title plus the present cast (minus the viewer's own seat),
  // which the client's one title chain turns into a name.
  expect(byRule.get(scoped.id)?.room).toMatchObject({
    scope: "room",
    room: { id: chat.id, title: "The workshop" },
  });
  // A rule with no room says so plainly, so a person never reads a global rule as "some room I can't see".
  expect(byRule.get(global.id)?.room).toStrictEqual({ scope: "everyChat" });
});
