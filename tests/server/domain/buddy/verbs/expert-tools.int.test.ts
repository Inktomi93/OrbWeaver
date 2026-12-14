// @subject packages/server/src/domain/buddy/verbs/expert-tools.ts
// @subject packages/server/src/domain/automation/verbs/check-condition.ts
// @subject packages/server/src/domain/buddy/substrate/catalog.ts
// The chat area's expert tools (D364) through the tRPC door: a `buddy.chat` turn whose model, scripted at its HTTP
// edge, calls one tool, and the tool's answer as the chat record stores it. Each answer comes from the live
// registries for the human the buddy acts for; a draft waits for the user and changes nothing until they apply it.
// What the buddy sees of Settings is what its human's role sees, read again at each call, with no role of its own.

import { spawn } from "node:child_process";
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_CEL_ROOTS,
  AUTOMATION_RULE_NAME_MAX_CHARS,
  automationTriggerFor,
  CHAT_KEYED_CEL_ROOTS,
  CHAT_LESS_CEL_ROOTS,
  CHAT_TRIGGER_TYPES,
  DOMAIN_TRIGGER_TYPES,
  RULE_PRESET_IDS,
} from "@orb/contracts/automation";
import { BUDDY_OFFERED_TRIGGERS, BUDDY_REFUSAL_SUBJECT } from "@orb/contracts/buddy";
import type { AgentAction, Principal, UserRole } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { CONFIG_CATALOG } from "@orb/contracts/settings-catalog";
import type { ToolHandlerResult } from "@orb/contracts/tool-use";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { createSeededIds, finiteReplies, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedChatInvite,
  seedInvitedChatParticipant,
  seedUndecodableAutomationRule,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { TOOL_RESULT_CHARS_MAX } from "#server/domain/buddy/contract/loop.ts";
import { buddyRuleProposalFieldSchemas, buddySettingsReference } from "#server/domain/buddy/substrate/index.ts";
import { requireSettingsPlaced } from "#server/domain/buddy/verbs/expert-tools.ts";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

const USAGE = { promptTokens: 40, completionTokens: 8 };
const SLOW = { tags: ["slow" as const], timeout: 120_000 };
const DRAFT_GRANTS = [HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

interface ToolAnswer {
  readonly isError: boolean;
  readonly answer: unknown;
}

// A rule's creation request is a real TypeID its own schema admits; seeded, so a rerun is the same run.
const ids = createSeededIds();

// The rule tools' answers, parsed at the assertion rather than narrowed from `unknown`, so a missing or retyped member
// fails here by its own name.
const ruleIndexAnswer = z.object({
  fields: z.array(z.object({ field: z.string(), meaning: z.string() })),
  howToAsk: z.string(),
  cel: z.object({ roots: z.array(z.object({ root: z.string() })), globalRule: z.string(), templates: z.string() }),
  budgets: z.array(z.object({ field: z.string() })),
});
const triggerPageAnswer = z.object({
  field: z.string(),
  schema: z.unknown(),
  triggers: z.array(
    z.object({
      trigger: z.object({ type: z.string() }),
      meaning: z.string(),
      offered: z.boolean(),
      factShape: z.string(),
      fields: z.array(z.string()),
    }),
  ),
});
const actionPageAnswer = z.object({
  field: z.string(),
  schema: z.unknown(),
  actions: z.array(z.object({ type: z.string(), needsChat: z.boolean(), spends: z.boolean() })),
});
const rulePresetListAnswer = z.object({ rulePresets: z.array(z.record(z.string(), z.unknown())) });
const paneAnswer = z.object({
  group: z.string(),
  sections: z.array(
    z.object({
      sub: z.string(),
      settingsSection: z.string().optional(),
      settings: z.array(z.object({ setting: z.string(), label: z.string(), key: z.string().optional() })),
    }),
  ),
});

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Replies = ReturnType<typeof finiteReplies<CorpusProviderCompletion>>;

// The model calls `name` once with `args`, then replies.
const toolPlan = (name: string, args: Record<string, unknown>): CorpusProviderCompletion[] => [
  { text: "", toolCalls: [{ name, argumentsJson: JSON.stringify(args) }], usage: USAGE },
  { text: "Done.", toolCalls: [], usage: USAGE },
];

// A root whose provider edge answers from `replies` through the corpus responder. `afterReply` runs once each reply is
// taken, with the reply's index, and the edge answers only when it has settled, so it lands before that reply's tool
// call runs and after the previous one's.
async function chatRoot(replies: Replies, afterReply?: (index: number) => Promise<void>): Promise<ServerTestHarness> {
  let taken = 0;
  let settling: Promise<void> = Promise.resolve();
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => {
      const reply = replies.take();
      settling = afterReply?.(taken) ?? settling;
      taken += 1;
      return reply;
    },
  });
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const response = await provider.execute(new Request(input, init));
    await settling;
    return response;
  };
  return await createServerHarness({ pluginSpawn: spawn, providerFetch, startJobs: false });
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

interface Member {
  readonly caller: Caller;
  readonly principal: Principal;
  /** Sets the member's role through the owner's own admin door. */
  readonly setRole: (role: UserRole) => Promise<void>;
  /** Sends one chat turn; the answer of the turn's tool call, as the record stores it. */
  readonly turn: () => Promise<ToolAnswer>;
}

// A member holding `role`, with a hatched buddy holding `grants` and bound to the corpus connection.
async function memberOf(root: ServerTestHarness, grants: readonly AgentAction[] = DRAFT_GRANTS, role: UserRole = "user"): Promise<Member> {
  const owner = await root.internalCallerFor(root.ownerId);
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const setRole = async (next: UserRole): Promise<void> => {
    await owner.admin.setRole({ userId: member.id, role: next });
  };
  await setRole(role);
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [...grants], connectionId: await buddyModel(caller) });
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const turn = async (): Promise<ToolAnswer> => {
    await caller.buddy.chat({ text: "Help me with my settings." });
    const record = await caller.buddy.chatTranscript();
    const tool = present(record.flatMap((entry) => (entry.kind === "tool" ? [entry] : [])).at(-1));
    return { isError: tool.isError, answer: JSON.parse(tool.result) };
  };
  return { caller, principal, setRole, turn };
}

// A member with a hatched buddy holding `grants` sends one chat turn; the tool's answer as the record stores it.
async function chatTurn(
  root: ServerTestHarness,
  grants: readonly AgentAction[] = DRAFT_GRANTS,
  role: UserRole = "user",
): Promise<{ readonly caller: Caller; readonly answer: ToolAnswer }> {
  const member = await memberOf(root, grants, role);
  return { caller: member.caller, answer: await member.turn() };
}

test("find_settings lists the user's settings from the settings schema, marks what the buddy may propose, and places each in Settings", SLOW, async () => {
  using replies = finiteReplies("expert-find_settings", toolPlan("find_settings", { section: "chat" }));
  await using root = await chatRoot(replies);
  const { answer } = await chatTurn(root);
  expect(answer.isError).toBe(false);
  expect(answer.answer).toEqual(
    expect.arrayContaining([
      {
        section: "chat",
        key: "enterSends",
        proposable: true,
        label: "Enter to send",
        place: { group: "chat-behavior", sub: "message-handling", setting: "enter-sends" },
      },
      { section: "chat", key: "runCardScripts", proposable: false, label: expect.any(String), place: expect.objectContaining({ setting: "run-card-scripts" }) },
    ]),
  );
});

test("explain_setting shows the value of a setting the buddy may propose and withholds the value of one it may not", SLOW, async () => {
  using replies1 = finiteReplies("expert-explain_setting", toolPlan("explain_setting", { section: "chat", key: "enterSends" }));
  using replies2 = finiteReplies("expert-explain_setting", toolPlan("explain_setting", { section: "chat", key: "runCardScripts" }));
  await using root1 = await chatRoot(replies1);
  const proposable = await chatTurn(root1);
  expect(proposable.answer).toMatchObject({
    isError: false,
    answer: {
      section: "chat",
      key: "enterSends",
      proposable: true,
      value: true,
      teach: CONFIG_CATALOG["chat-behavior"]["message-handling"].settings["enter-sends"].teach,
    },
  });

  await using root2 = await chatRoot(replies2);
  const excluded = await chatTurn(root2);
  expect(excluded.answer).toMatchObject({ isError: false, answer: { key: "runCardScripts", proposable: false } });
  expect(excluded.answer.answer).not.toHaveProperty("value");
});

test("list_pane names the settings section each row's key lives in", SLOW, async () => {
  using replies = finiteReplies("expert-list_pane", toolPlan("list_pane", { group: "appearance" }));
  await using root = await chatRoot(replies);
  const { answer } = await chatTurn(root);
  expect(answer.isError).toBe(false);

  const pane = paneAnswer.parse(answer.answer);
  expect(pane.group).toBe("appearance");
  // The row the buddy needs: the pane it sits in, the settings section its key lives in, and the key itself.
  const looks = present(pane.sections.find((section) => section.sub === "looks"));
  expect(looks.settingsSection).toBe("theme");
  expect(looks.settings).toContainEqual({ setting: "shipped-looks", label: "Themes", key: "selectedThemeId" });
  // Positive control: a section that edits its own pane's namespace names that too.
  expect(present(pane.sections.find((section) => section.sub === "message-style")).settingsSection).toBe("appearance");
});

test("explain_setting answers the theme setting when the model names the appearance pane that shows it", SLOW, async () => {
  // The measured failure: the Looks row sits in the appearance pane, and its key lives in `theme`, so the model asked
  // for `appearance.selectedThemeId` and was refused. The pane's own address now resolves through the leaf to the
  // setting, and the answer names the section the key actually lives in so the next call can use it.
  using replies = finiteReplies("expert-explain_setting", toolPlan("explain_setting", { section: "appearance", key: "selectedThemeId" }));
  await using root = await chatRoot(replies);
  const { answer } = await chatTurn(root);

  expect(answer).toMatchObject({
    isError: false,
    answer: {
      section: "theme",
      key: "selectedThemeId",
      proposable: true,
      value: null,
      place: { group: "appearance", sub: "looks", setting: "shipped-looks" },
      teach: CONFIG_CATALOG.appearance.looks.settings["shipped-looks"].teach,
    },
  });
});

// The paged teaching: the field index, then ONE field's schema and vocabulary per call. Every answer is parsed by the
// turn helper, so a JSON answer the record had to clip (TOOL_RESULT_CHARS_MAX) would throw here — each turn also
// proves its answer arrived whole, and the length assertions name the cap when one does not.
test("describe_rule pages its teaching, every answer inside one tool result", SLOW, async () => {
  using replies = finiteReplies("expert-describe-rule", [
    ...toolPlan("describe_rule", {}),
    ...toolPlan("describe_rule", { field: "trigger" }),
    ...toolPlan("describe_rule", { field: "actions" }),
    ...toolPlan("describe_rule", { field: "predicateCel" }),
    ...toolPlan("describe_rule", { field: "notAField" }),
    ...toolPlan("describe_rule", { field: "constructor" }),
  ]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);

  const index = await member.turn();
  expect(index.isError).toBe(false);
  const taught = ruleIndexAnswer.parse(index.answer);
  expect(taught.fields.map((entry) => entry.field).sort()).toEqual(Object.keys(buddyRuleProposalFieldSchemas).sort());
  for (const entry of taught.fields) {
    expect(entry.meaning).not.toBe("");
  }
  expect(taught.cel.roots.map((entry) => entry.root)).toEqual(AUTOMATION_CEL_ROOTS.map((entry) => entry.root));
  // The index teaches how to page and what the templates evaluate against; an empty answer would leave the model
  // without either door.
  expect(taught.howToAsk).toContain('"trigger"');
  expect(taught.cel.templates).toContain("{{expr::");
  // Both halves of the scope sentence are the derived sets: a root added to the table reaches the teaching verbatim,
  // never through a hand-spelled list that can fall behind.
  expect(taught.cel.globalRule).toContain(`may not name ${CHAT_KEYED_CEL_ROOTS.join(", ")}`);
  expect(taught.cel.globalRule).toContain(`only ${CHAT_LESS_CEL_ROOTS.join(", ")}.`);
  expect(taught.budgets.map((entry) => entry.field)).toEqual([
    "cooldownSeconds",
    "maxFiresPerHour",
    "matchAutomationEvents",
    "chatFiresPerHour",
    "automationDepth",
  ]);
  expect(JSON.stringify(index.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);

  const triggerPage = await member.turn();
  expect(triggerPage.isError).toBe(false);
  const triggers = triggerPageAnswer.parse(triggerPage.answer);
  expect(triggers).toMatchObject({ field: "trigger", schema: expect.any(Object) });
  expect(triggers.triggers.map((entry) => entry.trigger.type)).toEqual([...CHAT_TRIGGER_TYPES, ...DOMAIN_TRIGGER_TYPES]);
  for (const entry of triggers.triggers) {
    expect(entry.meaning).not.toBe("");
    expect(entry.factShape).not.toBe("");
    expect(entry.fields).toContain("chatId");
    expect(entry.offered).toBe(BUDDY_OFFERED_TRIGGERS.some((offered) => offered === entry.trigger.type));
  }
  // The reaction trigger's own facts are what a reaction rule can select on, and they are taught as such.
  expect(present(triggers.triggers.find((entry) => entry.trigger.type === "reactionsChanged")).fields).toContain("reaction.emoji");
  expect(JSON.stringify(triggerPage.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);
  // One field per page: the trigger page carries no action catalogue and no CEL teaching.
  expect(triggerPage.answer).not.toHaveProperty("actions");
  expect(triggerPage.answer).not.toHaveProperty("cel");

  const actionPage = await member.turn();
  expect(actionPage.isError).toBe(false);
  const actions = actionPageAnswer.parse(actionPage.answer);
  expect(actions).toMatchObject({ field: "actions", schema: expect.any(Object) });
  expect(actions.actions).toHaveLength(AUTOMATION_ACTION_TYPES.length);
  expect(actions.actions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ type: "trigger_turn", needsChat: true, spends: true }),
      expect.objectContaining({ type: "set_variable", needsChat: false, spends: false }),
    ]),
  );
  // The generated image's two modes are one arm's arguments, not two arms.
  expect(actions.actions.filter((entry) => entry.type === "generate_image")).toHaveLength(1);
  // The schema is the arm union itself: every action type's arguments are in it, so the catalogue need not repeat them.
  const schemaText = JSON.stringify(actions.schema);
  for (const type of AUTOMATION_ACTION_TYPES) {
    expect(schemaText).toContain(JSON.stringify(type));
  }
  expect(JSON.stringify(actionPage.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);
  expect(actionPage.answer).not.toHaveProperty("triggers");
  expect(actionPage.answer).not.toHaveProperty("cel");

  const celPage = await member.turn();
  expect(celPage.isError).toBe(false);
  expect(celPage.answer).toMatchObject({ field: "predicateCel", cel: { roots: AUTOMATION_CEL_ROOTS } });
  expect(celPage.answer).not.toHaveProperty("triggers");
  expect(celPage.answer).not.toHaveProperty("actions");

  expect(await member.turn()).toEqual({ isError: true, answer: { error: "describe_rule: a rule proposal has no field notAField" } });
  // A field the object inherits from Object.prototype is no field of a rule: the answer never reads a built-in as a schema.
  expect(await member.turn()).toEqual({ isError: true, answer: { error: "describe_rule: a rule proposal has no field constructor" } });
});

test(
  "find_rules lists the user's rule in the host's words, explain_rule reads its exact editable values, and list_rule_presets pages its catalogue",
  SLOW,
  async () => {
    // The scripted explain_rule call must name the row, so the rule is created before the provider edge is attached. A
    // hatch never dials the provider, so the edge can wait until the turn.
    let edge: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
    await using root = await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: async (input, init) => await present(edge)(input, init),
      startJobs: false,
    });
    const member = await memberOf(root);
    const created = await member.caller.automation.createRule({
      name: "Count edits",
      chatId: null,
      trigger: automationTriggerFor("character.updated"),
      actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
      creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
      timeZone: UTC_TIME_ZONE,
    });

    // eslint-disable-next-line no-restricted-syntax -- the scripted explain_rule call names the row, so the plan cannot precede the root that creates it; a reply plan owns no server resource, and no provider call runs at this root's shutdown, so judging it first changes nothing.
    using replies = finiteReplies("expert-rule-reads", [
      ...toolPlan("find_rules", {}),
      ...toolPlan("list_rule_presets", {}),
      ...toolPlan("list_rule_presets", { presetRef: "welcomeBackRecap" }),
      ...toolPlan("explain_rule", { ruleRef: created.id }),
    ]);
    const provider = createCorpusProviderExecution({
      modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
      embedding: CORPUS_EMBEDDING_VECTOR,
      chatText: "",
      structuredReplies: CORPUS_STRUCTURED_REPLIES,
      images: [],
      completion: () => replies.take(),
    });
    edge = async (input, init): Promise<Response> => await provider.execute(new Request(input, init));

    const listed = await member.turn();
    expect(listed.isError).toBe(false);
    expect(listed.answer).toEqual([
      expect.objectContaining({
        id: created.id,
        name: "Count edits",
        chatId: null,
        scope: "Every chat",
        trigger: "when a library character is edited",
        actions: ["set a variable"],
        enabled: false,
        fingerprint: expect.any(String),
      }),
    ]);

    const presets = await member.turn();
    expect(presets.isError).toBe(false);
    expect(presets.answer).toMatchObject({
      howToPropose: expect.stringContaining('"preset"'),
      rulePresets: expect.arrayContaining([
        expect.objectContaining({
          id: "livingLibrary",
          scope: "global",
          title: "Living library",
          summary: expect.any(String),
          spends: true,
          knobKeys: expect.any(Array),
        }),
        expect.objectContaining({ id: "welcomeBackRecap", knobKeys: expect.arrayContaining(["idleHours"]) }),
      ]),
    });
    const rows = rulePresetListAnswer.parse(presets.answer).rulePresets;
    for (const row of rows) {
      expect(row).not.toHaveProperty("knobs");
    }
    expect(JSON.stringify(presets.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);

    const one = await member.turn();
    expect(one.isError).toBe(false);
    expect(one.answer).toMatchObject({
      id: "welcomeBackRecap",
      title: "Welcome-back recap",
      knobs: expect.arrayContaining([expect.objectContaining({ key: "idleHours", kind: "number", default: 12 })]),
    });

    const explained = await member.turn();
    expect(explained.isError).toBe(false);
    expect(explained.answer).toMatchObject({
      howToTune: expect.stringContaining('mode "edit"'),
      id: created.id,
      name: "Count edits",
      scope: "Every chat",
      trigger: "when a library character is edited",
      fingerprint: expect.any(String),
      tunable: true,
      // The exact projection an edit proposal replaces: a tune starts from these values, never from a guess.
      editable: {
        name: "Count edits",
        trigger: { bus: "domain", type: "character.updated" },
        actions: [expect.objectContaining({ type: "set_variable", scope: "global", key: "edits", op: "inc" })],
        cooldownSeconds: 0,
        maxFiresPerHour: 30,
        matchAutomationEvents: false,
      },
    });
    expect(JSON.stringify(explained.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);
  },
);

test("find_rules refuses a list too long for one tool result, naming the way to narrow it, and a query that fits still lists", SLOW, async () => {
  using replies = finiteReplies("expert-find-rules-long", [...toolPlan("find_rules", {}), ...toolPlan("find_rules", { query: "first" })]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);
  // Names at the schema's own limit: the list's longest row, twenty-five times, is past one tool result. One name is
  // the only one its query matches, so the refusal's way out is exercised on the same door.
  const name = "First of many ".padEnd(AUTOMATION_RULE_NAME_MAX_CHARS, "x");
  for (let index = 0; index < 25; index += 1) {
    await member.caller.automation.createRule({
      name: index === 0 ? name : `Also of many ${String(index)}`.padEnd(AUTOMATION_RULE_NAME_MAX_CHARS, "y"),
      chatId: null,
      trigger: automationTriggerFor("character.updated"),
      actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
      creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
      timeZone: UTC_TIME_ZONE,
    });
  }

  expect(await member.turn()).toEqual({ isError: true, answer: { error: "find_rules: 25 rules do not fit in one answer; narrow with query" } });

  // The control: the same door with a query that fits lists, so the refusal sends the model somewhere useful.
  const narrowed = await member.turn();
  expect(narrowed.isError).toBe(false);
  expect(narrowed.answer).toMatchObject([{ name }]);
});

test("find_rules lists a chat the user hosts and never a room they merely belong to", SLOW, async () => {
  using replies = finiteReplies("expert-find-rules-hosted", toolPlan("find_rules", {}));
  await using root = await chatRoot(replies);
  const user = await memberOf(root);
  const host = await root.principalFor(root.ownerId);
  const hostCaller = await root.internalCallerFor(root.ownerId);
  // The server owner opens a room and invites the user in: the room appears in the user's chat list as a MEMBER, and
  // its rules are the host's, not theirs. The read must skip it without failing.
  const hostRoom = (await root.services.chat.startChat({ principal: host, characterIds: [], opening: "none" })).chat.id;
  const invitation = await seedChatInvite(root, { principal: host, chatId: hostRoom, input: { invitedHandle: user.principal.handle } });
  await seedInvitedChatParticipant(root, { principal: user.principal, inviteId: invitation.inviteId });
  await hostCaller.automation.createRule({
    name: "Owner's rule",
    chatId: hostRoom,
    trigger: automationTriggerFor("messageCommitted"),
    actions: [{ type: "set_variable", scope: "chat", key: "owner", op: "inc" }],
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });
  // The control: a room the user opened themselves, whose rules they do host. Minting an invite claims the room
  // (the husk→real transition), which is what puts the room in the user's own chat list.
  const ownRoom = (await root.services.chat.startChat({ principal: user.principal, characterIds: [], opening: "none" })).chat.id;
  await seedChatInvite(root, { principal: user.principal, chatId: ownRoom, input: { invitedHandle: host.handle } });
  await user.caller.automation.createRule({
    name: "Member's rule",
    chatId: ownRoom,
    trigger: automationTriggerFor("messageCommitted"),
    actions: [{ type: "set_variable", scope: "chat", key: "member", op: "inc" }],
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });

  const listed = await user.turn();
  expect(listed.isError).toBe(false);
  // The controls: both rooms are in the user's library, and the user's own room really holds a rule the door serves.
  const rooms = await root.services.chat.listChats({ principal: user.principal });
  expect(rooms.items.map((room) => room.id)).toContain(ownRoom);
  expect(await root.services.automation.listRules({ principal: user.principal, chatId: ownRoom })).toHaveLength(1);
  expect(listed.answer).toEqual([expect.objectContaining({ name: "Member's rule", chatId: ownRoom })]);
  expect(JSON.stringify(listed.answer)).not.toContain("Owner's rule");
});

test("explain_rule reads a rule too large to carry in one tool result by its row, and says the user tunes it in the editor", SLOW, async () => {
  // The scripted call must name the row, so the rule is created before the provider edge is attached.
  let edge: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: async (input, init) => await present(edge)(input, init),
    startJobs: false,
  });
  const member = await memberOf(root);
  const created = await member.caller.automation.createRule({
    name: "Long prose",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    // A tune replaces every arm's value, so the projection carries them: eight at the 4,096-character value limit are
    // past one tool result, and the answer must say so rather than arrive as half a rule.
    actions: Array.from({ length: 8 }, () => ({ type: "set_variable", scope: "global", key: "edits", op: "set", value: "x".repeat(4096) })),
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });
  // eslint-disable-next-line no-restricted-syntax -- the scripted explain_rule call names the row, so the plan cannot precede the root that creates it; a reply plan owns no server resource, and no provider call runs at this root's shutdown, so judging it first changes nothing.
  using replies = finiteReplies("expert-explain-rule-too-large", toolPlan("explain_rule", { ruleRef: created.id }));
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  edge = async (input, init): Promise<Response> => await provider.execute(new Request(input, init));

  const explained = await member.turn();
  expect(explained.isError).toBe(false);
  expect(explained.answer).toMatchObject({
    id: created.id,
    name: "Long prose",
    fingerprint: expect.any(String),
    tunable: false,
    why: "this rule's editable fields are longer than one tool answer can carry; the user tunes it in the rule editor",
  });
  expect(explained.answer).not.toHaveProperty("editable");
  expect(JSON.stringify(explained.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);
});

test("check_condition refuses what saving the rule refuses, and passes what saving passes", SLOW, async () => {
  using replies5 = finiteReplies("expert-check_condition", toolPlan("check_condition", { condition: 'vars.mood == "calm"', global: true }));
  using replies6 = finiteReplies("expert-check_condition", toolPlan("check_condition", { condition: 'vars.mood == "calm"', global: false }));
  await using root5 = await chatRoot(replies5);
  const roomRead = await chatTurn(root5);
  expect(roomRead.answer.isError).toBe(true);
  expect(JSON.stringify(roomRead.answer.answer)).toContain("cannot read 'vars'");

  await using root6 = await chatRoot(replies6);
  const inRoom = await chatTurn(root6);
  expect(inRoom.answer).toEqual({ isError: false, answer: { condition: 'vars.mood == "calm"', passes: true } });
});

test("draft_proposal stores a draft the user applies, refuses an excluded setting by name, and needs the kind's grant", SLOW, async () => {
  using replies7 = finiteReplies(
    "expert-draft_proposal",
    toolPlan("draft_proposal", {
      kind: "settings",
      json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }),
    }),
  );
  using replies8 = finiteReplies(
    "expert-draft_proposal",
    toolPlan("draft_proposal", {
      kind: "settings",
      json: JSON.stringify({ changes: [{ section: "chat", key: "runCardScripts", value: true }] }),
    }),
  );
  using replies9 = finiteReplies(
    "expert-draft_proposal",
    toolPlan("draft_proposal", {
      kind: "settings",
      json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }),
    }),
  );
  await using root7 = await chatRoot(replies7);
  const drafted = await chatTurn(root7);
  expect(drafted.answer).toMatchObject({ isError: false, answer: { draftId: expect.any(String), waiting: "on the user's approval screen" } });
  expect((await drafted.caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  const waiting = await drafted.caller.buddy.reviewDrafts();
  expect(waiting.drafts).toMatchObject([{ kind: "settings", view: [{ key: "enterSends", before: true, after: false }] }]);

  await using root8 = await chatRoot(replies8);
  const excluded = await chatTurn(root8);
  expect(excluded.answer).toEqual({
    isError: true,
    answer: { error: `draft_proposal: refused:\ndraft: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts` },
  });
  expect((await excluded.caller.buddy.reviewDrafts()).drafts).toEqual([]);

  await using root9 = await chatRoot(replies9);
  const ungranted = await chatTurn(root9, [HOST_COMMAND_ACTION.check]);
  expect(ungranted.answer).toEqual({ isError: true, answer: { error: `draft_proposal: refused:\n${agentRefusalLabel("not-granted", "settings")}` } });
});

const ADMIN_SECTIONS = Object.keys(CONFIG_CATALOG.admin);
const ADMIN_DRAFT = { kind: "settings", json: JSON.stringify({ changes: [{ section: "app", key: "localMultiUser", value: true }] }) };
const ADMIN_DRAFT_REFUSAL = {
  isError: true,
  answer: { error: `draft_proposal: refused:\ndraft: ${BUDDY_REFUSAL_SUBJECT} may not propose app.localMultiUser` },
};

test("a user's buddy sees no admin pane, answers it as a pane that does not exist, and cannot draft an admin setting", SLOW, async () => {
  using replies = finiteReplies("expert-role-user", [
    ...toolPlan("list_pane", {}),
    ...toolPlan("list_pane", { group: "admin" }),
    ...toolPlan("list_pane", { group: "no-such-pane" }),
    ...toolPlan("link_setting", { group: "admin", sub: "multi-user", setting: "local-multi-user" }),
    ...toolPlan("link_setting", { group: "admin", sub: "multi-user" }),
    ...toolPlan("draft_proposal", ADMIN_DRAFT),
  ]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);

  const panes = await member.turn();
  expect(panes.isError).toBe(false);
  expect(panes.answer).toEqual(expect.arrayContaining([expect.objectContaining({ group: "chat-behavior" })]));
  expect(panes.answer).not.toEqual(expect.arrayContaining([expect.objectContaining({ group: "admin" })]));
  // About shows its version and hides its admin-only update check.
  expect(panes.answer).toEqual(expect.arrayContaining([{ group: "about", sections: [CONFIG_CATALOG.about.version.label] }]));

  expect(await member.turn()).toEqual({ isError: true, answer: { error: "list_pane: there is no pane admin; list_pane with no group lists them" } });
  expect(await member.turn()).toEqual({ isError: true, answer: { error: "list_pane: there is no pane no-such-pane; list_pane with no group lists them" } });
  expect(await member.turn()).toEqual({
    isError: true,
    answer: { error: "link_setting: there is no place admin/multi-user/local-multi-user in Settings; list_pane lists them" },
  });
  // A section address names no setting: the refusal names the two parts it was given, with no trailing slash.
  expect(await member.turn()).toEqual({
    isError: true,
    answer: { error: "link_setting: there is no place admin/multi-user in Settings; list_pane lists them" },
  });
  expect(await member.turn()).toEqual(ADMIN_DRAFT_REFUSAL);
  expect((await member.caller.buddy.reviewDrafts()).drafts).toEqual([]);
  // The human's own admin door refuses them too: the buddy sees what its human's doors show, by the same kernel.
  await expect(member.caller.settings.getAppSettingsWithOverrides()).toThrowTRPCError("FORBIDDEN");
});

test("an admin's buddy sees, explains and links the admin pane, and still cannot draft an admin setting", SLOW, async () => {
  using replies = finiteReplies("expert-role-admin", [
    ...toolPlan("list_pane", { group: "admin" }),
    ...toolPlan("link_setting", { group: "admin", sub: "multi-user", setting: "local-multi-user" }),
    ...toolPlan("draft_proposal", ADMIN_DRAFT),
  ]);
  await using root = await chatRoot(replies);
  const admin = await memberOf(root, DRAFT_GRANTS, "admin");

  expect(await admin.turn()).toEqual({ isError: false, answer: { group: "admin", sections: ADMIN_SECTIONS.map((sub) => expect.objectContaining({ sub })) } });
  expect(await admin.turn()).toEqual({
    isError: false,
    answer: {
      link: { group: "admin", sub: "multi-user", setting: "local-multi-user" },
      label: CONFIG_CATALOG.admin["multi-user"].settings["local-multi-user"].label,
      teach: CONFIG_CATALOG.admin["multi-user"].settings["local-multi-user"].teach,
    },
  });
  expect(await admin.turn()).toEqual(ADMIN_DRAFT_REFUSAL);
  expect((await admin.caller.buddy.reviewDrafts()).drafts).toEqual([]);
  // The human's own admin door answers them, so the pane the buddy sees is the one their doors show.
  expect(await admin.caller.settings.getAppSettingsWithOverrides()).toMatchObject({
    resolved: expect.objectContaining({ promptCacheMinDepth: expect.any(Number) }),
  });
});

const RULE = {
  name: "Count edits",
  chatId: null,
  trigger: { bus: "domain", type: "character.updated" },
  actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
};

test("draft_proposal refuses a rule whose condition the rule door refuses, naming why, and drafts the same rule with a condition it admits", SLOW, async () => {
  using replies = finiteReplies("expert-draft-rule", [
    ...toolPlan("draft_proposal", { kind: "rule", json: JSON.stringify({ ...RULE, predicateCel: 'vars.mood == "calm"' }) }),
    ...toolPlan("draft_proposal", { kind: "rule", json: JSON.stringify({ ...RULE, predicateCel: 'global.edits != "3"' }) }),
  ]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);

  const refused = await member.turn();
  expect(refused.isError).toBe(true);
  expect(JSON.stringify(refused.answer)).toContain("draft: a global rule's condition cannot read 'vars'");
  expect(await member.caller.buddy.reviewDrafts()).toEqual({ drafts: [], issues: [] });

  expect(await member.turn()).toMatchObject({ isError: false, answer: { draftId: expect.any(String) } });
  expect((await member.caller.buddy.reviewDrafts()).drafts).toMatchObject([{ kind: "rule", view: { predicateCel: 'global.edits != "3"' } }]);
});

test("describe_rule and list_rule_presets list the whole catalogue for an omitted, empty, blank or wildcard reference", SLOW, async () => {
  const listingRefs = [{}, { field: "" }, { field: "   " }, { field: "all" }, { field: "*" }] as const;
  const presetRefs = [{}, { presetRef: "" }, { presetRef: "   " }, { presetRef: "all" }, { presetRef: "*" }] as const;
  using replies = finiteReplies("expert-listing-references", [
    ...listingRefs.flatMap((args) => toolPlan("describe_rule", args)),
    ...toolPlan("describe_rule", { field: "trigger" }),
    ...presetRefs.flatMap((args) => toolPlan("list_rule_presets", args)),
    ...toolPlan("list_rule_presets", { presetRef: "welcomeBackRecap" }),
  ]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);

  const indexes: unknown[] = [];
  for (const _ of listingRefs) {
    const answer = await member.turn();
    expect(answer.isError).toBe(false);
    indexes.push(ruleIndexAnswer.parse(answer.answer));
  }
  // Every explicit reference lists exactly as leaving the argument out does: one catalogue, not a refusal.
  for (const index of indexes.slice(1)) {
    expect(index).toEqual(indexes[0]);
  }

  // A real field still answers that field: the tolerance did not turn describe into list-only.
  const field = await member.turn();
  expect(field.isError).toBe(false);
  expect(triggerPageAnswer.parse(field.answer)).toMatchObject({ field: "trigger", triggers: expect.any(Array) });

  const catalogues: unknown[] = [];
  for (const _ of presetRefs) {
    const answer = await member.turn();
    expect(answer.isError).toBe(false);
    catalogues.push(rulePresetListAnswer.parse(answer.answer));
  }
  for (const catalogue of catalogues.slice(1)) {
    expect(catalogue).toEqual(catalogues[0]);
  }

  // A real preset id still answers that preset alone.
  const preset = await member.turn();
  expect(preset.isError).toBe(false);
  expect(preset.answer).toMatchObject({ id: "welcomeBackRecap", knobs: expect.arrayContaining([expect.objectContaining({ key: "idleHours" })]) });
});

test("a role change applies at the buddy's next step: an admin demoted mid-turn has the admin pane at one call and not the next", SLOW, async () => {
  const listAdmin = { text: "", toolCalls: [{ name: "list_pane", argumentsJson: JSON.stringify({ group: "admin" }) }], usage: USAGE };
  using replies = finiteReplies("expert-role-change", [listAdmin, listAdmin, { text: "Done.", toolCalls: [], usage: USAGE }]);
  // The owner demotes the member once the second reply is taken: after the first call has answered, before the second runs.
  let demote: (() => Promise<void>) | undefined;
  await using root = await chatRoot(replies, async (index) => {
    if (index === 1) {
      await present(demote)();
    }
  });
  const admin = await memberOf(root, DRAFT_GRANTS, "admin");
  demote = async (): Promise<void> => await admin.setRole("user");

  await admin.caller.buddy.chat({ text: "Help me with my settings." });
  const calls = (await admin.caller.buddy.chatTranscript()).flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
  expect(calls.map((call) => ({ isError: call.isError, answer: JSON.parse(call.result) }))).toEqual([
    { isError: false, answer: expect.objectContaining({ group: "admin" }) },
    { isError: true, answer: { error: "list_pane: there is no pane admin; list_pane with no group lists them" } },
  ]);
});

test("find_settings with no section answers its section index whole through the wire, and one section's settings whole", SLOW, async () => {
  const reference = buddySettingsReference();
  const keysBySection = new Map<string, string[]>();
  for (const entry of reference) {
    keysBySection.set(entry.section, [...(keysBySection.get(entry.section) ?? []), entry.key]);
  }
  // The section the detail call reads is the largest one, so the answer closest to the cap is the one driven.
  const largest = present([...keysBySection].toSorted((left, right) => right[1].length - left[1].length)[0]);
  using replies = finiteReplies("expert-find_settings-index", [...toolPlan("find_settings", {}), ...toolPlan("find_settings", { section: largest[0] })]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);

  // The no-section answer is the INDEX, and the turn helper parses the record's stored result: a clip at
  // TOOL_RESULT_CHARS_MAX (the whole reference is past it) would throw here instead of answering.
  const index = await member.turn();
  expect(index.isError).toBe(false);
  const sections = z
    .object({
      sections: z.array(
        z.object({ section: z.string(), settings: z.number().int().positive(), proposable: z.number().int().nonnegative(), keys: z.array(z.string()).min(1) }),
      ),
      howToAsk: z.string(),
    })
    .parse(index.answer);
  expect(sections.sections.map((row) => [row.section, row.keys])).toEqual([...keysBySection]);
  expect(nonEmpty(sections.sections).every((row) => row.settings === row.keys.length)).toBe(true);
  // Stated rows the schema read cannot supply: the section the model is taught to ask for, and one key it will then read.
  expect(sections.sections).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ section: "chat", keys: expect.arrayContaining(["enterSends", "runCardScripts"]) }),
      expect.objectContaining({ section: "theme", keys: ["selectedThemeId"] }),
    ]),
  );
  // The index teaches the section door: the next call is how a setting's label, place and proposability are read.
  expect(sections.howToAsk).toContain('find_settings({section: "chat"})');
  expect(sections.howToAsk).toContain("place in Settings");
  expect(JSON.stringify(index.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);

  // The section the index sends the model to, on the same wire: every key of the largest section arrives whole.
  const detail = await member.turn();
  expect(detail.isError).toBe(false);
  const rows = z.array(z.object({ section: z.string(), key: z.string(), proposable: z.boolean() })).parse(detail.answer);
  expect(nonEmpty(rows).every((row) => row.section === largest[0])).toBe(true);
  expect(rows.map((row) => row.key)).toEqual(largest[1]);
  expect(JSON.stringify(detail.answer).length).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);
});

test("every settings section's own answer fits one tool result", SLOW, async () => {
  // The no-section answer is the index; a section's answer is every row in it. Each fits one tool result today, and this
  // pins it: the record clips at TOOL_RESULT_CHARS_MAX, so a section that grew past the cap would arrive clipped again.
  // The owner holds every action, so these are the widest answers any human can receive.
  await using root = await createServerHarness({ pluginSpawn: spawn, startJobs: false });
  const owner = await root.internalCallerFor(root.ownerId);
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const principal = await root.principalFor(root.ownerId);
  await owner.buddy.hatch({ grants: [...DRAFT_GRANTS], connectionId: await buddyModel(owner) });
  const tools = new Map<string, (args: unknown) => Promise<ToolHandlerResult>>();
  root.services.buddy.registerChatTools((def) => {
    tools.set(def.name, (args) =>
      def.handler(def.argsSchema.parse(args), {
        area: "chat",
        principal,
        chatId: null,
        turnId: null,
        membership: null,
        automationDepth: 0,
        signal: new AbortController().signal,
      }),
    );
  });
  const find = present(tools.get("find_settings"));
  for (const section of new Set(buddySettingsReference().map((entry) => entry.section))) {
    const answer = await find({ section });
    expect(answer.ok, section).toBe(true);
    expect(answer.ok ? JSON.stringify(answer.value).length : 0, section).toBeLessThanOrEqual(TOOL_RESULT_CHARS_MAX);
  }
});

test("explain_setting resolves a seat through the section its leaf declares, and every listing refuses a reference it does not hold", SLOW, async () => {
  using replies = finiteReplies("expert-references", [
    ...toolPlan("explain_setting", { section: "chat-behavior", key: "scanDepth" }),
    ...toolPlan("explain_setting", { section: "app", key: "enterSends" }),
    ...toolPlan("list_rule_presets", { presetRef: "no-such-preset" }),
    ...toolPlan("explain_rule", { ruleRef: "missing-rule" }),
    ...toolPlan("find_rules", { query: "stryker" }),
  ]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);
  // A rule exists, so the missing-reference refusals below are the reference's and not an empty list's.
  await member.caller.automation.createRule({
    name: "Count edits",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });

  // The pane's own key sits in another section: the seat resolves through the leaf's declared section.
  const seated = await member.turn();
  expect(seated.isError).toBe(false);
  expect(seated.answer).toMatchObject({
    section: "worldInfo",
    key: "scanDepth",
    place: { group: "chat-behavior", sub: "world-info", setting: "scan-depth" },
  });

  // A section that does not hold the key is refused, never answered from the key's real section.
  expect(await member.turn()).toEqual({
    isError: true,
    answer: { error: "explain_setting: there is no setting app.enterSends; find_settings lists them by section, and list_pane names each row's own section" },
  });
  expect(await member.turn()).toEqual({
    isError: true,
    answer: {
      error: `list_rule_presets: there is no rule preset no-such-preset; the rule presets are ${RULE_PRESET_IDS.join(", ")}; list_rule_presets with no presetRef lists them`,
    },
  });
  expect(await member.turn()).toEqual({
    isError: true,
    answer: { error: "explain_rule: there is no rule missing-rule in a chat you host; find_rules lists the rules you can tune" },
  });

  // A rule's null description and null chat title are no query match: the row carries no text to match.
  expect(await member.turn()).toEqual({ isError: false, answer: [] });
});

const offeredToolsSchema = z.object({
  tools: z.array(z.object({ function: z.object({ name: z.string() }).loose() }).loose()),
});

test("list_rule_presets states the refs it takes where the model reads the tool, and a guessed ref is refused with them", SLOW, async () => {
  using replies = finiteReplies("expert-preset-refs", toolPlan("list_rule_presets", { presetRef: "scene-quick-replies" }));
  let offered: unknown;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      offered ??= offeredToolsSchema.parse(JSON.parse(body)).tools.find((tool) => tool.function.name === "list_rule_presets");
      return replies.take();
    },
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  const member = await memberOf(root);
  const refused = await member.turn();

  // What the model is handed for the tool names every ref, so it need not guess one.
  const definition = JSON.stringify(offered);
  for (const id of RULE_PRESET_IDS) {
    expect(definition, id).toContain(id);
  }
  // A guess is refused with the refs themselves, so the next call needs no second guess.
  expect(refused.isError).toBe(true);
  const refusal = z.object({ error: z.string() }).parse(refused.answer).error;
  for (const id of RULE_PRESET_IDS) {
    expect(refusal, id).toContain(id);
  }
});

test("find_rules lists a rule whose stored actions cannot be decoded as empty and untunable, and explain_rule says the user edits it", SLOW, async () => {
  let edge: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: async (input, init) => await present(edge)(input, init),
    startJobs: false,
  });
  const member = await memberOf(root);
  const created = await seedUndecodableAutomationRule(root, {
    principal: member.principal,
    name: "Unreadable",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });
  // eslint-disable-next-line no-restricted-syntax -- the scripted calls name the row, so the plan cannot precede the root that plants it; a reply plan owns no server resource, and no provider call runs at this root's shutdown, so judging it first changes nothing.
  using replies = finiteReplies("expert-corrupt-rule", [...toolPlan("find_rules", {}), ...toolPlan("explain_rule", { ruleRef: created.id })]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  edge = async (input, init): Promise<Response> => await provider.execute(new Request(input, init));

  const listed = await member.turn();
  expect(listed.isError).toBe(false);
  expect(listed.answer).toEqual([expect.objectContaining({ id: created.id, name: "Unreadable", actions: [], actionsCorrupt: true, fingerprint: null })]);

  const explained = await member.turn();
  expect(explained.isError).toBe(false);
  expect(explained.answer).toMatchObject({
    id: created.id,
    actions: [],
    actionsCorrupt: true,
    acts: null,
    tunable: false,
    why: "this rule's stored actions cannot be read, so it cannot be tuned; the user edits it in the rule editor",
  });
  expect(explained.answer).not.toHaveProperty("editable");
});

test("draft_proposal refuses unparseable JSON by name and shows every refusal on its own line", SLOW, async () => {
  using replies = finiteReplies("expert-draft-refusals", [
    ...toolPlan("draft_proposal", { kind: "settings", json: "not json" }),
    ...toolPlan("draft_proposal", {
      kind: "settings",
      json: JSON.stringify({
        changes: [
          { section: "chat", key: "runCardScripts", value: true },
          { section: "app", key: "localMultiUser", value: true },
        ],
      }),
    }),
  ]);
  await using root = await chatRoot(replies);
  const member = await memberOf(root);

  const unparsed = await member.turn();
  expect(unparsed.isError).toBe(true);
  expect(JSON.stringify(unparsed.answer)).toContain("draft_proposal: the json is not valid JSON: ");

  // Two refused changes are two lines: a joined refusal the model reads as one sentence hides the second fault.
  const twoIssues = await member.turn();
  expect(twoIssues).toEqual({
    isError: true,
    answer: {
      error: `draft_proposal: refused:\ndraft: ${BUDDY_REFUSAL_SUBJECT} may not propose chat.runCardScripts\ndraft: ${BUDDY_REFUSAL_SUBJECT} may not propose app.localMultiUser`,
    },
  });
  expect((await member.caller.buddy.reviewDrafts()).drafts).toEqual([]);
});

test("explain_rule hands over a rule whose editable fields fill exactly one tool result", SLOW, async () => {
  let edge: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: async (input, init) => await present(edge)(input, init),
    startJobs: false,
  });
  const member = await memberOf(root);
  const arms = (
    lengths: readonly number[],
  ): { readonly type: "set_variable"; readonly scope: "global"; readonly key: string; readonly op: "set"; readonly value: string }[] =>
    lengths.map((length) => ({ type: "set_variable", scope: "global", key: "edits", op: "set", value: "x".repeat(length) }));
  // The probe measures every byte the fixed row costs; the target adds the room left under the cap in its four arms.
  const probe = await member.caller.automation.createRule({
    name: "Exact",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: arms([1, 1, 1, 1]),
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });
  // eslint-disable-next-line no-restricted-syntax -- the scripted calls name the rows, so the plans cannot precede the root that creates them; a reply plan owns no server resource.
  using probeReplies = finiteReplies("expert-explain-rule-exact-probe", toolPlan("explain_rule", { ruleRef: probe.id }));
  const probeProvider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => probeReplies.take(),
  });
  edge = async (input, init): Promise<Response> => await probeProvider.execute(new Request(input, init));
  const probed = await member.turn();
  expect(probed.isError).toBe(false);
  const room = TOOL_RESULT_CHARS_MAX - JSON.stringify(probed.answer).length;
  const shares = [0, 1, 2, 3].map((index) => 1 + Math.floor(room / 4) + (index < room % 4 ? 1 : 0));
  const target = await member.caller.automation.createRule({
    name: "Exact",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: arms(shares),
    creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
  });
  // eslint-disable-next-line no-restricted-syntax -- the scripted call names the row, so the plan cannot precede the root that creates it; a reply plan owns no server resource, and no provider call runs at this root's shutdown, so judging it first changes nothing.
  using targetReplies = finiteReplies("expert-explain-rule-exact", toolPlan("explain_rule", { ruleRef: target.id }));
  const targetProvider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => targetReplies.take(),
  });
  edge = async (input, init): Promise<Response> => await targetProvider.execute(new Request(input, init));

  const explained = await member.turn();
  expect(explained.isError).toBe(false);
  // The boundary itself: the answer is exactly one tool result long, so `<=` keeps it whole.
  expect(JSON.stringify(explained.answer).length).toBe(TOOL_RESULT_CHARS_MAX);
  expect(explained.answer).toMatchObject({ tunable: true, editable: expect.any(Object) });
});

test("find_rules lists a list that fills exactly one tool result and refuses one a character longer", SLOW, async () => {
  let edge: ((input: string | URL | Request, init?: RequestInit) => Promise<Response>) | undefined;
  // Both plans name no row, so they are declared above the root: a plan is judged when disposed, and disposal runs in
  // reverse, so the root closes first.
  using probeReplies = finiteReplies("expert-find-rules-exact-probe", toolPlan("find_rules", {}));
  using replies = finiteReplies("expert-find-rules-exact", toolPlan("find_rules", {}));
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: async (input, init) => await present(edge)(input, init),
    startJobs: false,
  });
  const member = await memberOf(root);
  const action = { type: "set_variable", scope: "global", key: "edits", op: "inc" } as const;
  const create = async (name: string): Promise<void> => {
    await member.caller.automation.createRule({
      name,
      chatId: null,
      trigger: automationTriggerFor("character.updated"),
      actions: [action],
      creationRequestId: ids.typeId(ID_PREFIX.automationRuleCreation),
      timeZone: UTC_TIME_ZONE,
    });
  };
  await create("R");
  const probeProvider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => probeReplies.take(),
  });
  edge = async (input, init): Promise<Response> => await probeProvider.execute(new Request(input, init));
  const probed = await member.turn();
  expect(probed.isError).toBe(false);
  // A one-row list is the brackets and separators plus the row; the row's fixed bytes are what the other names do not touch.
  const fixed = JSON.stringify(probed.answer).length - 3;
  const cap = TOOL_RESULT_CHARS_MAX;
  let rows = 2;
  for (; rows <= 80; rows += 1) {
    const names = cap - 2 - rows * fixed - (rows - 1);
    if (names >= 1 + (rows - 1) && names <= 1 + (rows - 1) * AUTOMATION_RULE_NAME_MAX_CHARS) {
      break;
    }
  }
  expect(rows).toBeLessThanOrEqual(80);
  const rest = cap - 2 - rows * fixed - (rows - 1) - 1;
  const each = Math.floor(rest / (rows - 1));
  for (let index = 0; index < rows - 1; index += 1) {
    await create("a".repeat(each + (index < rest % (rows - 1) ? 1 : 0)));
  }
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  edge = async (input, init): Promise<Response> => await provider.execute(new Request(input, init));

  const listed = await member.turn();
  expect(listed.isError).toBe(false);
  // The boundary itself: `<=` lists a list of exactly one tool result and refuses one past it.
  expect(JSON.stringify(listed.answer).length).toBe(cap);
  expect(listed.answer).toHaveLength(rows);
});

test("a setting the buddy may propose and no catalog leaf writes fails registration, naming each gap", () => {
  // The shipped pair is gap-free. The forced case adds the two ways a reference can miss the catalog: a proposable
  // setting no leaf writes, and a non-proposable one no leaf writes. Only the first is a gap — the second is the
  // filter's control, so dropping it widens this message and fails here. Two proposable phantoms prove the gaps are
  // joined, not merely concatenated.
  const phantomProposable = { section: "chat", key: "phantomNoLeaf", schema: z.string(), proposable: true } as const;
  const phantomSecondProposable = { section: "chat", key: "phantomSecondNoLeaf", schema: z.string(), proposable: true } as const;
  const phantomNotProposable = { section: "chat", key: "phantomNotProposable", schema: z.string(), proposable: false } as const;
  expect(() => requireSettingsPlaced(CONFIG_CATALOG, buddySettingsReference())).not.toThrow();
  expect(() => requireSettingsPlaced(CONFIG_CATALOG, [...buddySettingsReference(), phantomProposable, phantomSecondProposable, phantomNotProposable])).toThrow(
    "the buddy's settings tools cannot place: chat.phantomNoLeaf is explained to the buddy and no catalog leaf writes it; chat.phantomSecondNoLeaf is explained to the buddy and no catalog leaf writes it",
  );
});
