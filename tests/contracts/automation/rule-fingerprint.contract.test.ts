// @subject packages/contracts/src/automation/index.ts
// A rule's edit fingerprint is a short DIGEST of its editable projection, never the projection itself. It rides in every
// rule list row and every tune proposal file, so a rule that legally carries an 8-kiB template must not lengthen it;
// and it must move with any field an edit replaces, or the staleness check would pass a row it never read.

import type { AutomationRuleEditable, AutomationRuleEditableSource } from "@orb/contracts/automation";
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

/** One known-different value per editable field, keyed by the field it moves. `satisfies` over the inferred type is
 *  the exhaustiveness pin: a field added to the schema without an edit here fails `tsc`, so no field can go untested. */
const EDITS = {
  name: (rule): AutomationRuleEditableSource => ({ ...rule, name: `${rule.name} ` }),
  description: (rule): AutomationRuleEditableSource => ({ ...rule, description: "counts edits" }),
  trigger: (rule): AutomationRuleEditableSource => ({ ...rule, trigger: automationTriggerFor("asset.created") }),
  predicateCel: (rule): AutomationRuleEditableSource => ({ ...rule, predicateCel: "event.chatId != null" }),
  actions: (rule): AutomationRuleEditableSource => ({ ...rule, actions: [{ type: "set_variable", scope: "global", key: "other", op: "inc" }] }),
  matchAutomationEvents: (rule): AutomationRuleEditableSource => ({ ...rule, matchAutomationEvents: !rule.matchAutomationEvents }),
  cooldownSeconds: (rule): AutomationRuleEditableSource => ({ ...rule, cooldownSeconds: rule.cooldownSeconds + 1 }),
  maxFiresPerHour: (rule): AutomationRuleEditableSource => ({ ...rule, maxFiresPerHour: rule.maxFiresPerHour + 1 }),
} satisfies Record<keyof AutomationRuleEditable, (rule: AutomationRuleEditableSource) => AutomationRuleEditableSource>;

test("the fingerprint is a short digest, stable for one projection and different for every field an edit replaces", () => {
  const fingerprint = automationRuleFingerprint(EDITABLE);

  expect(fingerprint).toMatch(/^[0-9a-f]{16}$/);
  expect(fingerprint).not.toBe(JSON.stringify(automationRuleEditableOf(EDITABLE)));
  expect(automationRuleFingerprint({ ...EDITABLE })).toBe(fingerprint);
  for (const [field, edit] of Object.entries(EDITS)) {
    expect({ field, fingerprint: automationRuleFingerprint(edit(EDITABLE)) }).not.toEqual({ field, fingerprint });
  }
});

test("a long rule keeps a short fingerprint: the template a rule may legally carry is not copied into every row", () => {
  const long = { ...EDITABLE, actions: [{ type: "transform_draft", target: "user_input", template: "x".repeat(8192) }] } as const;
  expect(JSON.stringify(automationRuleEditableOf(long)).length).toBeGreaterThan(8192);
  expect(automationRuleFingerprint(long)).toMatch(/^[0-9a-f]{16}$/);
});
