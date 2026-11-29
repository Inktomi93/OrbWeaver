// @subject packages/server/src/domain/buddy/verbs/expert-tools.ts
// @subject packages/server/src/domain/automation/verbs/check-condition.ts
// The chat area's expert tools (D364) through the tRPC door: a `buddy.chat` turn whose model, scripted at its HTTP
// edge, calls one tool, and the tool's answer as the chat record stores it. Each answer comes from the live
// registries for the human the buddy acts for; a draft waits for the user and changes nothing until they apply it.
import { spawn } from "node:child_process";
import type { AgentAction } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { finiteReplies, present } from "@orb/testkit/iso";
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
} from "@orb/testkit/node/composed";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";

const USAGE = { promptTokens: 40, completionTokens: 8 };
const SLOW = { tags: ["slow" as const], timeout: 120_000 };
const DRAFT_GRANTS = [HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

interface ToolAnswer {
  readonly isError: boolean;
  readonly answer: unknown;
}

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
type Replies = ReturnType<typeof finiteReplies<CorpusProviderCompletion>>;

// The model calls `name` once with `args`, then replies.
const toolPlan = (name: string, args: Record<string, unknown>): CorpusProviderCompletion[] => [
  { text: "", toolCalls: [{ name, argumentsJson: JSON.stringify(args) }], usage: USAGE },
  { text: "Done.", toolCalls: [], usage: USAGE },
];

// A root whose provider edge answers from `replies` through the corpus responder.
async function chatRoot(replies: Replies): Promise<ServerTestHarness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  return await createServerHarness({ pluginSpawn: spawn, providerFetch: (input, init) => provider.execute(new Request(input, init)), startJobs: false });
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

// A member with a hatched buddy holding `grants` sends one chat turn; the tool's answer as the record stores it.
async function chatTurn(
  root: ServerTestHarness,
  grants: readonly AgentAction[] = DRAFT_GRANTS,
): Promise<{ readonly caller: Caller; readonly answer: ToolAnswer }> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch();
  await caller.buddy.setGrants({ actions: [...grants] });
  const connection = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  await caller.buddy.chat({ text: "Help me with my settings." });
  const record = await caller.buddy.chatTranscript();
  const tool = present(record.flatMap((entry) => (entry.kind === "tool" ? [entry] : [])).at(0));
  return { caller, answer: { isError: tool.isError, answer: JSON.parse(tool.result) } };
}

test("find_settings lists the user's settings from the settings schema, and marks what the buddy may propose", SLOW, async () => {
  using replies = finiteReplies("expert-find_settings", toolPlan("find_settings", { section: "chat" }));
  await using root = await chatRoot(replies);
  const { answer } = await chatTurn(root);
  expect(answer.isError).toBe(false);
  expect(answer.answer).toEqual(
    expect.arrayContaining([
      { section: "chat", key: "enterSends", proposable: true },
      { section: "chat", key: "runCardScripts", proposable: false },
    ]),
  );
});

test("explain_setting shows the value of a setting the buddy may propose and withholds the value of one it may not", SLOW, async () => {
  using replies1 = finiteReplies("expert-explain_setting", toolPlan("explain_setting", { section: "chat", key: "enterSends" }));
  using replies2 = finiteReplies("expert-explain_setting", toolPlan("explain_setting", { section: "chat", key: "runCardScripts" }));
  await using root1 = await chatRoot(replies1);
  const proposable = await chatTurn(root1);
  expect(proposable.answer).toMatchObject({ isError: false, answer: { section: "chat", key: "enterSends", proposable: true, value: true } });

  await using root2 = await chatRoot(replies2);
  const excluded = await chatTurn(root2);
  expect(excluded.answer).toMatchObject({ isError: false, answer: { key: "runCardScripts", proposable: false } });
  expect(excluded.answer.answer).not.toHaveProperty("value");
});

test("describe_rule answers a rule field's schema and refuses a field a rule proposal does not have", SLOW, async () => {
  using replies3 = finiteReplies("expert-describe_rule", toolPlan("describe_rule", { field: "trigger" }));
  using replies4 = finiteReplies("expert-describe_rule", toolPlan("describe_rule", { field: "notAField" }));
  await using root3 = await chatRoot(replies3);
  const field = await chatTurn(root3);
  expect(field.answer).toMatchObject({ isError: false, answer: { field: "trigger", schema: expect.any(Object) } });

  await using root4 = await chatRoot(replies4);
  const missing = await chatTurn(root4);
  expect(missing.answer).toEqual({ isError: true, answer: { error: "describe_rule: a rule proposal has no field notAField" } });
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
  expect(drafted.answer).toMatchObject({ isError: false, answer: { draftId: expect.any(String) } });
  expect((await drafted.caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  const waiting = await drafted.caller.buddy.reviewDrafts();
  expect(waiting.drafts).toMatchObject([{ kind: "settings", view: [{ key: "enterSends", before: true, after: false }] }]);

  await using root8 = await chatRoot(replies8);
  const excluded = await chatTurn(root8);
  expect(excluded.answer).toEqual({ isError: true, answer: { error: "draft_proposal: refused:\ndraft: the buddy may not propose chat.runCardScripts" } });
  expect((await excluded.caller.buddy.reviewDrafts()).drafts).toEqual([]);

  await using root9 = await chatRoot(replies9);
  const ungranted = await chatTurn(root9, [HOST_COMMAND_ACTION.check]);
  expect(ungranted.answer).toEqual({ isError: true, answer: { error: `draft_proposal: refused:\n${agentRefusalLabel("not-granted", "settings")}` } });
});
