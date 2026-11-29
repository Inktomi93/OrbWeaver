// A listed rule names its own scope: the room a chat rule watches, or none for an owner-global rule. The client rule row
// addresses its mutations by that scope.
// @subject packages/server/src/domain/automation/verbs/list-rules.ts

import { expect, test } from "@orb/testkit/node";
import { createServerHarness, seedCorpusActors } from "@orb/testkit/node/composed";
import { enabledRule } from "../runtime.fixtures.ts";

const ROOM_TRIGGER = { bus: "chat", type: "chatOpened" } as const;
const LIBRARY_TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

test("a chat's rule lists under its room and an owner-global rule lists with no room", async () => {
  await using root = await createServerHarness();
  const { owner } = await seedCorpusActors(root);
  const { chat } = await root.services.chat.startChat({ principal: owner, characterIds: [], opening: "none" });
  const roomRule = await enabledRule(root, { chatId: chat.id, name: "Watches the room", trigger: ROOM_TRIGGER, predicateCel: null, actions: [...ACTIONS] });
  const globalRule = await enabledRule(root, { chatId: null, name: "Watches every room", trigger: LIBRARY_TRIGGER, predicateCel: null, actions: [...ACTIONS] });

  const inRoom = await root.services.automation.listRules({ principal: owner, chatId: chat.id });
  expect(inRoom.map((rule) => [rule.id, rule.chatId])).toEqual([[roomRule.id, chat.id]]);
  const owned = await root.services.automation.listOwnerRules({ principal: owner });
  expect(owned.map((rule) => [rule.id, rule.chatId])).toEqual([[globalRule.id, null]]);
});
