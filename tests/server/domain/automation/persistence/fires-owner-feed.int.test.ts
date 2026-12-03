// 4621 — a rule terminal that wrote a fire row announces it on the OWNER's user room, so a Den with no chat
// surface (and a chat-less rule with no room) moves its fire ledger live; the corrupt-blob auto-disable writes no
// fire row and announces nothing there. The per-chat terminal stays for the room's own surfaces.
// @subject packages/server/src/domain/automation/substrate/rule-feed.ts
// @subject packages/server/src/domain/automation/engine/dispatch.ts

import { setImmediate as physicalTurn } from "node:timers/promises";
import type { AutomationBusEvent } from "@orb/contracts/automation";
import type { UserBusEvent } from "@orb/contracts/user-bus";
import { automationRules } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";
import { enabledRule } from "../runtime.fixtures.ts";

const TRIGGER = { bus: "domain", type: "character.updated" } as const;
const ACTIONS = [{ type: "set_variable", scope: "global", key: "beats", op: "inc" }] as const;

test("a fire terminal announces the owner's ledger on the user room for a chat-less and a chat rule; a corrupt-blob disable does not", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const { chat } = await root.services.chat.startChat({ principal, characterIds: [], opening: "none" });
  const globalRule = await enabledRule(root, { chatId: null, name: "Watches every story", trigger: TRIGGER, actions: [...ACTIONS] });
  const chatRule = await enabledRule(root, { chatId: chat.id, name: "Watches the workshop", trigger: TRIGGER, actions: [...ACTIONS] });
  const corrupt = await enabledRule(root, { chatId: null, name: "A blob this build cannot decode", trigger: TRIGGER, actions: [...ACTIONS] });
  await root.db.run(sql`UPDATE ${automationRules} SET actions = ${JSON.stringify([{ not: "an arm" }])} WHERE id = ${corrupt.id}`);

  // Subscribed after the lifecycle writes, so the traces hold ONLY the two run terminals' announcements.
  const stop = new AbortController();
  const userSeen: UserBusEvent[] = [];
  const automationSeen: AutomationBusEvent[] = [];
  const loops = [
    (async (): Promise<void> => {
      for await (const event of root.app.liveBuses.user.subscribeUserEvents(root.ownerId, stop.signal)) {
        userSeen.push(event);
      }
    })(),
    (async (): Promise<void> => {
      for await (const event of root.app.liveBuses.automation.subscribeAutomation(chat.id, stop.signal)) {
        automationSeen.push(event);
      }
    })(),
  ];
  try {
    expect(await root.services.automation.runRuleNow({ principal, ruleId: corrupt.id })).toEqual({ outcome: "action_error" });
    expect(await root.services.automation.runRuleNow({ principal, ruleId: globalRule.id })).toEqual({ outcome: "fired" });
    expect(await root.services.automation.runRuleNow({ principal, ruleId: chatRule.id })).toEqual({ outcome: "fired" });
    await physicalTurn();

    // Two arms of ONE terminal pair: the owner-scoped ledger signal reaches the Den's read with no chat surface,
    // and the room's own signal still fires for the chat rule — never a fabricated room for a chat-less rule.
    expect(userSeen).toEqual([
      { type: "firesChanged", ruleId: globalRule.id },
      { type: "firesChanged", ruleId: chatRule.id },
    ]);
    expect(automationSeen).toEqual([{ type: "ruleFired", chatId: chat.id, ruleId: chatRule.id }]);
    // The corrupt-blob terminal disabled the rule without writing a fire row: the ledger had nothing to announce.
    expect(await root.services.automation.listFires({ principal, ruleId: corrupt.id })).toEqual([]);
  } finally {
    stop.abort();
    await Promise.allSettled(loops);
  }
});
