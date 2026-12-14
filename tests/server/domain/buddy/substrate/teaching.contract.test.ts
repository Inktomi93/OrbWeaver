// @subject packages/contracts/src/automation/teaching.ts
// @subject packages/server/src/domain/buddy/substrate/teaching.ts
// The rule engine's teaching cannot drift from the engine. Every trigger the bus may dispatch has a fact shape and a
// teaching row whose field set `tests/server/domain/automation/substrate/fact-resolver.test.ts` pins to the fact the
// engine actually produces; every action has a row that agrees with the arm matrix and the spend tuple; the CEL roots
// name one root each and the chat-less refusal is their needsChat set; the budget fields are all explained. The records
// are `satisfies` over the closed tuples, so a member added without its row fails `tsc`; this test is the behavioural
// half — the row that exists must be true of the engine, not merely present.

import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_ARM_SCOPE,
  AUTOMATION_CEL_ROOTS,
  AUTOMATION_TRIGGER_FACT_SHAPE,
  CHAT_KEYED_CEL_ROOTS,
  CHAT_TRIGGER_TYPES,
  DOMAIN_TRIGGER_TYPES,
  SPEND_ARM_TYPES,
} from "@orb/contracts/automation";
import { expect, test } from "@orb/testkit/node";
import { automationBudgetTeaching, RULE_ACTION_TEACHING, RULE_TRIGGER_TEACHING } from "#server/domain/buddy/substrate/teaching.ts";

test("every trigger has a fact shape and the fields a predicate may read, and every fact carries its room", () => {
  const triggers = [...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES];
  expect(Object.keys(AUTOMATION_TRIGGER_FACT_SHAPE).toSorted()).toEqual(triggers.toSorted());
  expect(Object.keys(RULE_TRIGGER_TEACHING).toSorted()).toEqual(triggers.toSorted());
  for (const trigger of triggers) {
    expect(AUTOMATION_TRIGGER_FACT_SHAPE[trigger]).not.toBe("");
  }
});

test("every action's teaching agrees with the arm matrix and the spend tuple", () => {
  expect(Object.keys(RULE_ACTION_TEACHING).toSorted()).toEqual(AUTOMATION_ACTION_TYPES.toSorted());
  for (const type of AUTOMATION_ACTION_TYPES) {
    const teaching = RULE_ACTION_TEACHING[type];
    expect({ type, needsChat: teaching.needsChat }).toEqual({ type, needsChat: AUTOMATION_ARM_SCOPE[type] === "chat-required" });
    expect({ type, spends: teaching.spends }).toEqual({ type, spends: (SPEND_ARM_TYPES as readonly string[]).includes(type) });
  }
});

test("the CEL roots are distinct, and the chat-less refusal is exactly the roots that need a room", () => {
  const roots = AUTOMATION_CEL_ROOTS.map((entry) => entry.root);
  expect(new Set(roots).size).toBe(roots.length);
  expect(roots).toContain("event");
  expect(CHAT_KEYED_CEL_ROOTS).toEqual(AUTOMATION_CEL_ROOTS.filter((entry) => entry.needsChat).map((entry) => entry.root));
  for (const entry of AUTOMATION_CEL_ROOTS) {
    expect(entry.teach.length).toBeGreaterThan(0);
  }
});

test("every budget field a rule carries is explained", () => {
  const fields = automationBudgetTeaching().map((entry) => entry.field);
  expect(fields).toEqual(["cooldownSeconds", "maxFiresPerHour", "matchAutomationEvents", "chatFiresPerHour", "automationDepth"]);
  for (const entry of automationBudgetTeaching()) {
    expect(entry.teach.length).toBeGreaterThan(0);
  }
});
