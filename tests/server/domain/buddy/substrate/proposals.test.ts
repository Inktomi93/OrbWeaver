// The buddy's proposal files: an allowlisted setting is admitted, every excluded class is refused by name, a value the
// setting would heal is refused, a rule is admitted only on an offered trigger, and a file with any issue is no item. An
// instance settings file follows its human's role: refused whole for a user, admitted from the catalog's admin rows for
// an admin and the owner, each security class refused by name, and an owner-gated field named as the owner's to an
// admin. Red: the role check dropped, the owner gate read after the class, a class row dropped, the heal check dropped.
// @subject packages/contracts/src/buddy/index.ts
// @subject packages/server/src/domain/buddy/substrate/index.ts

import { automationTriggerFor, CHAT_TRIGGER_TYPES, DOMAIN_TRIGGER_TYPES } from "@orb/contracts/automation";
import type { BuddyHumanReach } from "@orb/contracts/buddy";
import {
  BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH,
  BUDDY_OFFERED_TRIGGERS,
  BUDDY_REFUSAL_SUBJECT,
  BUDDY_RULE_PROPOSALS_DIR,
  BUDDY_SETTINGS_PROPOSAL_PATH,
  parseBuddyProposals,
} from "@orb/contracts/buddy";
import type { UserRole } from "@orb/contracts/identity";
import { GLOBAL_ACTIONS, userRoleSatisfies } from "@orb/contracts/identity";
import { PROMPT_CACHE_DEPTH_CEIL } from "@orb/contracts/inference";
import { ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { BUDDY_RULE_PROPOSAL_FIELD_TEACHING, buddyRuleProposalFieldSchemas } from "#server/domain/buddy/substrate/index.ts";

// A rule id is a real TypeID the proposal's own schema admits; a seeded generator keeps the file's ids reproducible.
const ids = createSeededIds();

// What the authorization kernel allows each role, through the role ladder's own encoding.
const reachOf = (role: UserRole): BuddyHumanReach => new Set(GLOBAL_ACTIONS.filter((action) => userRoleSatisfies(role, action)));
const USER = reachOf("user");

const settingsFile = (changes: readonly object[]): ReadonlyMap<string, string> => new Map([[BUDDY_SETTINGS_PROPOSAL_PATH, JSON.stringify({ changes })]]);

const RULE = {
  name: "Count edits",
  chatId: null,
  trigger: automationTriggerFor("character.updated"),
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
};

test("an allowlisted setting change is admitted as written", () => {
  expect(parseBuddyProposals(settingsFile([{ section: "chat", key: "enterSends", value: false }]), USER)).toEqual({
    items: [{ kind: "settings", path: BUDDY_SETTINGS_PROPOSAL_PATH, value: [{ section: "chat", key: "enterSends", value: false }] }],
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
  expect(parseBuddyProposals(settingsFile([{ section, key, value }]), USER)).toEqual({
    items: [],
    issues: [`${BUDDY_SETTINGS_PROPOSAL_PATH}: ${BUDDY_REFUSAL_SUBJECT} may not propose ${section}.${key}`],
  });
});

test("a settings file with one refused change is no item, so the user never approves part of a file", () => {
  const proposals = parseBuddyProposals(
    settingsFile([
      { section: "chat", key: "enterSends", value: false },
      { section: "chat", key: "runCardScripts", value: true },
    ]),
    USER,
  );
  expect(proposals.items).toEqual([]);
  expect(proposals.issues).toEqual([`${BUDDY_SETTINGS_PROPOSAL_PATH}: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts`]);
});

test("a value the setting would heal into another value is refused, so the user gets what they approved", () => {
  const proposals = parseBuddyProposals(settingsFile([{ section: "chat", key: "smoothStreamCps", value: -5 }]), USER);
  expect(proposals.items).toEqual([]);
  expect(proposals.issues).toEqual([`${BUDDY_SETTINGS_PROPOSAL_PATH}: chat.smoothStreamCps cannot hold -5`]);
});

test("every field a rule proposal may carry has one line of teaching, and only those fields are described", () => {
  expect(Object.keys(BUDDY_RULE_PROPOSAL_FIELD_TEACHING).sort()).toEqual(Object.keys(buddyRuleProposalFieldSchemas).sort());
  for (const meaning of Object.values(BUDDY_RULE_PROPOSAL_FIELD_TEACHING)) {
    expect(meaning).not.toBe("");
  }
});

test("a rule proposal is admitted on an offered trigger and every trigger with a cascade depth is offered", () => {
  expect(BUDDY_OFFERED_TRIGGERS).toEqual([...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES]);
  const path = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
  const proposals = parseBuddyProposals(new Map([[path, JSON.stringify(RULE)]]), USER);
  expect(proposals.issues).toEqual([]);
  expect(proposals.items.map((item) => [item.kind, item.path, item.kind === "rule" && item.value.mode !== "preset" ? item.value.name : null])).toEqual([
    ["rule", path, RULE.name],
  ]);
});

test("a rule file that names no mode is a create, and an edit and a preset each carry their own fields", () => {
  const createPath = `${BUDDY_RULE_PROPOSALS_DIR}create.json`;
  const editPath = `${BUDDY_RULE_PROPOSALS_DIR}edit.json`;
  const presetPath = `${BUDDY_RULE_PROPOSALS_DIR}preset.json`;
  const ruleId = ids.typeId(ID_PREFIX.automationRule);
  const edit = { mode: "edit", ruleId, fingerprint: "read-at-this-text", ...RULE };
  const preset = { mode: "preset", presetId: "welcomeBackRecap", chatId: null };
  const proposals = parseBuddyProposals(
    new Map([
      [createPath, JSON.stringify(RULE)],
      [editPath, JSON.stringify(edit)],
      [presetPath, JSON.stringify(preset)],
    ]),
    USER,
  );

  expect(proposals.issues).toEqual([]);
  const byPath = new Map(proposals.items.map((item) => [item.path, item.value]));
  expect(byPath.get(createPath)).toMatchObject({ mode: "create", name: RULE.name });
  expect(byPath.get(editPath)).toEqual(expect.objectContaining({ mode: "edit", ruleId, fingerprint: "read-at-this-text", name: RULE.name }));
  expect(byPath.get(presetPath)).toEqual(expect.objectContaining({ mode: "preset", presetId: "welcomeBackRecap", chatId: null }));
});

test("deleting a rule is refused by the sentence that says it is the user's own act, whichever mode spelling names it", () => {
  const ruleId = ids.typeId(ID_PREFIX.automationRule);
  for (const [name, value] of [
    ["delete", { mode: "delete", ruleId }],
    ["remove", { mode: "remove", ruleId }],
  ] as const) {
    const path = `${BUDDY_RULE_PROPOSALS_DIR}${name}.json`;
    expect(parseBuddyProposals(new Map([[path, JSON.stringify(value)]]), USER)).toEqual({
      items: [],
      issues: [
        `${path}: a rule proposal can create, tune or mint one rule preset — mode ${JSON.stringify(name)} is none of them; deleting a rule is your own act in the editor`,
      ],
    });
  }
});

test("a proposal file that is not JSON, or carries a field the rule editor has no place for, is named", () => {
  const rulePath = `${BUDDY_RULE_PROPOSALS_DIR}forged.json`;
  const proposals = parseBuddyProposals(
    new Map([
      [BUDDY_SETTINGS_PROPOSAL_PATH, "enterSends = false"],
      [rulePath, JSON.stringify({ ...RULE, origin: "user" })],
    ]),
    USER,
  );
  expect(proposals.issues).toContain(`${BUDDY_SETTINGS_PROPOSAL_PATH}: not valid JSON`);
  const ruleIssues = proposals.issues.filter((issue) => issue.startsWith(`${rulePath}: `));
  expect(ruleIssues.some((issue) => issue.includes("origin"))).toBe(true);
  expect(proposals.items).toEqual([]);
});

test("rules past the per-session cap are named and only the first in path order are items", () => {
  const texts = new Map(Array.from({ length: 17 }, (_, index) => [`${BUDDY_RULE_PROPOSALS_DIR}r${String(index).padStart(2, "0")}.json`, JSON.stringify(RULE)]));
  const proposals = parseBuddyProposals(texts, USER);
  expect(proposals.items).toHaveLength(16);
  expect(proposals.items.at(-1)?.path).toBe(`${BUDDY_RULE_PROPOSALS_DIR}r15.json`);
  expect(proposals.issues).toEqual(["rule: at most 16 per session"]);
});

const ADMIN = reachOf("admin");
const OWNER = reachOf("owner");
const instanceFile = (changes: readonly object[]): ReadonlyMap<string, string> =>
  new Map([[BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH, JSON.stringify({ changes })]]);
const instanceIssues = (changes: readonly object[], reach: BuddyHumanReach): readonly string[] => parseBuddyProposals(instanceFile(changes), reach).issues;

test("an admin's and the owner's change to a catalogued admin setting is admitted as written, a null clear included", () => {
  const changes = [
    { key: "corpusAutoindex", value: false },
    { key: "promptCacheMinDepth", value: null },
  ];
  for (const reach of [ADMIN, OWNER]) {
    expect(parseBuddyProposals(instanceFile(changes), reach)).toEqual({
      items: [{ kind: "instanceSettings", path: BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH, value: changes }],
      issues: [],
    });
  }
});

test("a user's buddy has the whole instance settings file refused by name, whatever it names", () => {
  expect(parseBuddyProposals(instanceFile([{ key: "corpusAutoindex", value: false }]), USER)).toEqual({
    items: [],
    issues: [`${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: instance settings are an admin's to change, and your user is not an admin`],
  });
});

test("an app setting no admin catalog row writes is refused, and the refusal names the whole allowlist", () => {
  const refusal = (key: string): string =>
    `${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: ${BUDDY_REFUSAL_SUBJECT} may not propose ${key}; it may propose corpusAutoindex, promptCacheMinDepth`;
  expect(instanceIssues([{ key: "maxImageBytes", value: 1_000_000 }], ADMIN)).toEqual([refusal("maxImageBytes")]);
  expect(instanceIssues([{ key: "memoryDefaults", value: null }], OWNER)).toEqual([refusal("memoryDefaults")]);
  expect(instanceIssues([{ key: "user-sessions", value: true }], ADMIN)).toEqual([
    `${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: user-sessions is not an instance setting`,
  ]);
});

// Each security class's fields, and what an admin's and the owner's buddy are told. An owner-gated field names the owner
// to an admin before any class is read.
test.for([
  {
    field: "localMultiUser",
    admin: "localMultiUser is the instance owner's to change",
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes localMultiUser: accounts and roles`,
  },
  {
    field: "discreetLogin",
    admin: `${BUDDY_REFUSAL_SUBJECT} never proposes discreetLogin: sign-in and SSO`,
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes discreetLogin: sign-in and SSO`,
  },
  {
    field: "rateLimits",
    admin: `${BUDDY_REFUSAL_SUBJECT} never proposes rateLimits: sign-in and SSO`,
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes rateLimits: sign-in and SSO`,
  },
  {
    field: "privateEndpointAllowlist",
    admin: "privateEndpointAllowlist is the instance owner's to change",
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes privateEndpointAllowlist: the private-endpoint allowlist`,
  },
  {
    field: "ipCertificate",
    admin: "ipCertificate is the instance owner's to change",
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes ipCertificate: certificates and share`,
  },
  {
    field: "defaultHtmlStep",
    admin: `${BUDDY_REFUSAL_SUBJECT} never proposes defaultHtmlStep: character trust`,
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes defaultHtmlStep: character trust`,
  },
  {
    field: "forbidExternalMedia",
    admin: `${BUDDY_REFUSAL_SUBJECT} never proposes forbidExternalMedia: character trust`,
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes forbidExternalMedia: character trust`,
  },
  {
    field: "buddyEnabled",
    admin: `${BUDDY_REFUSAL_SUBJECT} never proposes buddyEnabled: ${BUDDY_REFUSAL_SUBJECT}`,
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes buddyEnabled: ${BUDDY_REFUSAL_SUBJECT}`,
  },
  {
    field: "logLevel",
    admin: `${BUDDY_REFUSAL_SUBJECT} never proposes logLevel: observability`,
    owner: `${BUDDY_REFUSAL_SUBJECT} never proposes logLevel: observability`,
  },
])("$field is refused by name for an admin and for the owner", ({ field, admin, owner }) => {
  expect(instanceIssues([{ key: field, value: null }], ADMIN)).toEqual([`${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: ${admin}`]);
  expect(instanceIssues([{ key: field, value: null }], OWNER)).toEqual([`${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: ${owner}`]);
});

test("a value the field would heal, and a setting named twice, are refused, so the card shows what applies", () => {
  expect(instanceIssues([{ key: "corpusAutoindex", value: "yes" }], ADMIN)).toEqual([
    `${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: corpusAutoindex cannot hold "yes"`,
  ]);
  const pastCeil = PROMPT_CACHE_DEPTH_CEIL + 1;
  expect(instanceIssues([{ key: "promptCacheMinDepth", value: pastCeil }], ADMIN)).toEqual([
    `${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: promptCacheMinDepth cannot hold ${String(pastCeil)}`,
  ]);
  expect(
    instanceIssues(
      [
        { key: "promptCacheMinDepth", value: 2 },
        { key: "promptCacheMinDepth", value: 3 },
      ],
      ADMIN,
    ),
  ).toEqual([`${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: promptCacheMinDepth is named twice`]);
});
