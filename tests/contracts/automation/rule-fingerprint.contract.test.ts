// @subject packages/contracts/src/automation/index.ts
// A rule's edit fingerprint is a short DIGEST of its editable projection, never the projection itself. It rides in every
// rule list row and every tune proposal file, so a rule that legally carries an 8-kiB template must not lengthen it;
// and it must move with any field an edit replaces, or the staleness check would pass a row it never read.

import { automationRuleEditableOf, automationRuleFingerprint, automationTriggerFor } from "@orb/contracts/automation";
import { expect, test } from "@orb/testkit/node";

const EDITABLE = {
  name: "Count edits",
  description: null,
  trigger: automationTriggerFor("character.updated"),
  predicateCel: null,
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
  matchAutomationEvents: false,
  cooldownSeconds: 0,
  maxFiresPerHour: 30,
} as const;

test("the fingerprint is a short digest, stable for one projection and different for any edited field", () => {
  const fingerprint = automationRuleFingerprint(EDITABLE);

  expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
  expect(fingerprint).not.toBe(JSON.stringify(automationRuleEditableOf(EDITABLE)));
  expect(automationRuleFingerprint({ ...EDITABLE })).toBe(fingerprint);
  expect(automationRuleFingerprint({ ...EDITABLE, name: "Count edits " })).not.toBe(fingerprint);
  expect(automationRuleFingerprint({ ...EDITABLE, cooldownSeconds: 1 })).not.toBe(fingerprint);
  const edited = [{ ...EDITABLE.actions[0], key: "other" }];
  expect(automationRuleFingerprint({ ...EDITABLE, actions: edited })).not.toBe(fingerprint);
});

test("a long rule keeps a short fingerprint: the template a rule may legally carry is not copied into every row", () => {
  const long = { ...EDITABLE, actions: [{ type: "transform_draft", target: "user_input", template: "x".repeat(8192) }] } as const;
  expect(JSON.stringify(automationRuleEditableOf(long)).length).toBeGreaterThan(8192);
  expect(automationRuleFingerprint(long)).toMatch(/^[0-9a-f]{16}$/);
});
