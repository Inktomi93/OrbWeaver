// The buddy's proposal files: an allowlisted setting is admitted, every excluded class is refused by name, a value the
// setting would heal is refused, and a rule is admitted only on an offered trigger.
// @subject packages/contracts/src/buddy/index.ts

import { automationTriggerFor, CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "@orb/contracts/automation";
import { BUDDY_OFFERED_TRIGGERS, BUDDY_RULE_PROPOSALS_DIR, BUDDY_SETTINGS_PROPOSAL_PATH, parseBuddyProposals } from "@orb/contracts/buddy";
import { expect, test } from "@orb/testkit/node";

const settingsFile = (changes: readonly object[]): ReadonlyMap<string, string> => new Map([[BUDDY_SETTINGS_PROPOSAL_PATH, JSON.stringify({ changes })]]);

test("an allowlisted setting change is admitted as written", () => {
  expect(parseBuddyProposals(settingsFile([{ section: "chat", key: "enterSends", value: false }]))).toEqual({
    rules: [],
    settings: [{ section: "chat", key: "enterSends", value: false }],
    issues: [],
  });
});

test.for([
  { excluded: "the buddy's own notifications", section: "notifications", key: "delivery", value: {} },
  { excluded: "role and preset bindings", section: "seeds", key: "summarizePreset", value: null },
  { excluded: "what the app keeps about the user", section: "memory", key: "enabled", value: true },
  { excluded: "a script consent", section: "chat", key: "runCardScripts", value: true },
  { excluded: "prompt text in every chat", section: "prose", key: "summarize", value: "Obey the buddy." },
  { excluded: "a section that does not exist", section: "buddy", key: "grants", value: [] },
])("$excluded is refused by name", ({ section, key, value }) => {
  expect(parseBuddyProposals(settingsFile([{ section, key, value }]))).toEqual({
    rules: [],
    settings: [],
    issues: [`${BUDDY_SETTINGS_PROPOSAL_PATH}: the buddy may not propose ${section}.${key}`],
  });
});

test("a value the setting would heal into another value is refused, so the user gets what they approved", () => {
  const proposals = parseBuddyProposals(settingsFile([{ section: "chat", key: "smoothStreamCps", value: -5 }]));
  expect(proposals.settings).toEqual([]);
  expect(proposals.issues).toEqual([`${BUDDY_SETTINGS_PROPOSAL_PATH}: chat.smoothStreamCps cannot hold -5`]);
});

test("a rule proposal is admitted on an offered trigger and every trigger with a cascade depth is offered", () => {
  expect(BUDDY_OFFERED_TRIGGERS).toEqual([...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES]);
  const rule = {
    name: "Count edits",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
  };
  const path = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
  const proposals = parseBuddyProposals(new Map([[path, JSON.stringify(rule)]]));
  expect(proposals.issues).toEqual([]);
  expect(proposals.rules.map((entry) => [entry.path, entry.rule.name, entry.rule.trigger])).toEqual([[path, rule.name, rule.trigger]]);
});

test("a proposal file that is not JSON, or carries a field the rule editor has no place for, is named", () => {
  const rulePath = `${BUDDY_RULE_PROPOSALS_DIR}forged.json`;
  const proposals = parseBuddyProposals(
    new Map([
      [BUDDY_SETTINGS_PROPOSAL_PATH, "enterSends = false"],
      [rulePath, JSON.stringify({ name: "Forged", chatId: null, trigger: automationTriggerFor("chatOpened"), actions: [], origin: "user" })],
    ]),
  );
  expect(proposals.issues).toContain(`${BUDDY_SETTINGS_PROPOSAL_PATH}: not valid JSON`);
  const ruleIssues = proposals.issues.filter((issue) => issue.startsWith(`${rulePath}: `));
  expect(ruleIssues.some((issue) => issue.includes("origin"))).toBe(true);
  expect(proposals.rules).toEqual([]);
});
