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
const SLOW = { tags: ["slow"], timeout: 120_000 } as const;
const DRAFT_GRANTS = [HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];

interface ToolAnswer {
  readonly isError: boolean;
  readonly answer: unknown;
}

interface ChatCall {
  readonly root: ServerTestHarness;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly answer: ToolAnswer;
}

// One chat turn in which the model calls `name` once, then replies; the tool's answer as the record stores it.
async function chatCall(name: string, args: Record<string, unknown>, grants: readonly AgentAction[] = DRAFT_GRANTS): Promise<ChatCall> {
  using replies = finiteReplies(`expert-${name}`, [
    { text: "", toolCalls: [{ name, argumentsJson: JSON.stringify(args) }], usage: USAGE },
    { text: "Done.", toolCalls: [], usage: USAGE },
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const root = await createServerHarness({ pluginSpawn: spawn, providerFetch: (input, init) => provider.execute(new Request(input, init)), startJobs: false });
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
  const tool = present((await caller.buddy.chatTranscript()).find((entry) => entry.kind === "tool"));
  const answer: ToolAnswer = tool.kind === "tool" ? { isError: tool.isError, answer: JSON.parse(tool.result) } : { isError: true, answer: null };
  return { root, caller, answer };
}

test("find_settings lists the user's settings from the settings schema, and marks what the buddy may propose", SLOW, async () => {
  const { root, answer } = await chatCall("find_settings", { section: "chat" });
  await using _root = root;
  expect(answer.isError).toBe(false);
  expect(answer.answer).toEqual(
    expect.arrayContaining([
      { section: "chat", key: "enterSends", proposable: true },
      { section: "chat", key: "runCardScripts", proposable: false },
    ]),
  );
});

test("explain_setting shows the value of a setting the buddy may propose and withholds the value of one it may not", SLOW, async () => {
  const proposable = await chatCall("explain_setting", { section: "chat", key: "enterSends" });
  await using _first = proposable.root;
  expect(proposable.answer).toMatchObject({ isError: false, answer: { section: "chat", key: "enterSends", proposable: true, value: true } });

  const excluded = await chatCall("explain_setting", { section: "chat", key: "runCardScripts" });
  await using _second = excluded.root;
  expect(excluded.answer).toMatchObject({ isError: false, answer: { key: "runCardScripts", proposable: false } });
  expect(excluded.answer.answer).not.toHaveProperty("value");
});

test("describe_rule answers a rule field's schema and refuses a field a rule proposal does not have", SLOW, async () => {
  const field = await chatCall("describe_rule", { field: "trigger" });
  await using _first = field.root;
  expect(field.answer).toMatchObject({ isError: false, answer: { field: "trigger", schema: expect.any(Object) } });

  const missing = await chatCall("describe_rule", { field: "notAField" });
  await using _second = missing.root;
  expect(missing.answer).toEqual({ isError: true, answer: { error: "describe_rule: a rule proposal has no field notAField" } });
});

test("check_condition refuses what saving the rule refuses, and passes what saving passes", SLOW, async () => {
  const roomRead = await chatCall("check_condition", { condition: 'vars.mood == "calm"', global: true });
  await using _first = roomRead.root;
  expect(roomRead.answer.isError).toBe(true);
  expect(JSON.stringify(roomRead.answer.answer)).toContain("cannot read 'vars'");

  const inRoom = await chatCall("check_condition", { condition: 'vars.mood == "calm"', global: false });
  await using _second = inRoom.root;
  expect(inRoom.answer).toEqual({ isError: false, answer: { condition: 'vars.mood == "calm"', passes: true } });
});

test("draft_proposal stores a draft the user applies, refuses an excluded setting by name, and needs the kind's grant", SLOW, async () => {
  const drafted = await chatCall("draft_proposal", {
    kind: "settings",
    json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }),
  });
  await using _first = drafted.root;
  expect(drafted.answer).toMatchObject({ isError: false, answer: { draftId: expect.any(String) } });
  expect((await drafted.caller.settings.getUserSettings()).config.chat.enterSends).toBe(true);
  const waiting = await drafted.caller.buddy.reviewDrafts();
  expect(waiting.drafts).toMatchObject([{ kind: "settings", view: [{ key: "enterSends", before: true, after: false }] }]);

  const excluded = await chatCall("draft_proposal", {
    kind: "settings",
    json: JSON.stringify({ changes: [{ section: "chat", key: "runCardScripts", value: true }] }),
  });
  await using _second = excluded.root;
  expect(excluded.answer).toEqual({ isError: true, answer: { error: "draft_proposal: refused:\ndraft: the buddy may not propose chat.runCardScripts" } });
  expect((await excluded.caller.buddy.reviewDrafts()).drafts).toEqual([]);

  const ungranted = await chatCall(
    "draft_proposal",
    { kind: "settings", json: JSON.stringify({ changes: [{ section: "chat", key: "enterSends", value: false }] }) },
    [HOST_COMMAND_ACTION.check],
  );
  await using _third = ungranted.root;
  expect(ungranted.answer).toEqual({ isError: true, answer: { error: `draft_proposal: refused:\n${agentRefusalLabel("not-granted", "settings")}` } });
});
