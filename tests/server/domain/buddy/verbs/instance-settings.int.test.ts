// @subject packages/server/src/domain/buddy/verbs/approval.ts
// @subject packages/server/src/domain/buddy/verbs/drafts.ts
// @subject packages/server/src/domain/buddy/verbs/expert-tools.ts
// @subject packages/server/src/domain/buddy/verbs/chat.ts
// @subject packages/server/src/entry/compose/buddy-proposal-ops.ts
// The buddy's instance settings proposals (owner ruling: the buddy sees what its human sees and changes valid settings
// on a one-tap confirm, through the human's own doors), through the composed root and the tRPC door. The buddy writes
// its proposal file with a shell write as the model does, or drafts through the host's write op or its chat tool. An
// admin's change applies through the admin's own `updateAppSettings`. A user's buddy is never offered the kind. A
// security class is refused for every role, an owner-gated field for anyone but the owner, and a role lost between the
// proposal and the tap refuses the tap. Reds: the parse given the admin's reach whatever the role; the reach read once
// at the proposal and kept; the role-gated tool offered to every turn; the owner gate dropped from the parse.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH, BUDDY_INSTANCE_SETTINGS_TOOL, BUDDY_REFUSAL_SUBJECT } from "@orb/contracts/buddy";
import type { AgentAction, Principal, UserRole } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { UserId } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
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
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { HOST_COMMAND_ACTION, RUN_CHANGES } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

const GRANTS = [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose", "settings"] as const satisfies readonly AgentAction[];
const SLOW = { tags: ["slow" as const], timeout: 120_000 };

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
type Who = UserRole;

interface Buddy {
  readonly userId: UserId;
  readonly caller: Caller;
  readonly principal: Principal;
  readonly sessionId: Awaited<ReturnType<Caller["buddy"]["startSession"]>>["id"];
  /** Run one shell script in the session, as the buddy's `bash` tool does; its finished result. */
  readonly run: (script: string) => Promise<Extract<Awaited<ReturnType<ServerTestHarness["services"]["buddy"]["runWorkbench"]>>, { kind: "finished" }>>;
}

const ownerCaller = async (root: ServerTestHarness): Promise<Caller> => await root.internalCallerFor(root.ownerId);

async function accountOf(root: ServerTestHarness, who: Who): Promise<UserId> {
  if (who === "owner") {
    return root.ownerId;
  }
  return (await root.actor({ role: who })).id;
}

async function buddyOf(root: ServerTestHarness, who: Who): Promise<Buddy> {
  await (await ownerCaller(root)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const userId = await accountOf(root, who);
  const caller = await root.internalCallerFor(userId);
  await caller.buddy.hatch({ grants: GRANTS, connectionId: await buddyModel(caller) });
  const session = await caller.buddy.startSession({ name: "instance" });
  const principal = await root.principalFor(userId);
  const run: Buddy["run"] = async (script) => {
    const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
    if (result.kind !== "finished") {
      throw new Error(`the run stopped: ${JSON.stringify(result)}`);
    }
    return result;
  };
  return { userId, caller, principal, sessionId: session.id, run };
}

const instanceFile = (changes: readonly object[]): object => ({ changes });
const writeInstanceFile = (file: object): string =>
  `mkdir -p /work/proposals && printf '%s' '${JSON.stringify(file)}' > /work/${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}`;
const refused = (reason: string): string => `${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH}: ${reason}`;
// A hand-made pin may name any file of the snapshot with its real digest, the hex SHA-256 of its bytes.
const digestOf = (file: object): string => createHash("sha256").update(JSON.stringify(file)).digest("hex");

type Approval = Awaited<ReturnType<Caller["buddy"]["reviewSession"]>>;

const applyAll = (caller: Caller, buddy: Buddy, screen: Approval): ReturnType<Caller["buddy"]["applyProposals"]> =>
  caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: screen.pin.items.map((item) => item.path), timeZone: UTC_TIME_ZONE });

// The stored instance overrides, read through the owner's own admin read.
const overrides = async (root: ServerTestHarness): Promise<Awaited<ReturnType<Caller["settings"]["getAppSettingsWithOverrides"]>>["overrides"]> =>
  (await (await ownerCaller(root)).settings.getAppSettingsWithOverrides()).overrides;

test("an admin's proposal passes check, shows before and after on a card, and applies through the admin's own settings door", async () => {
  await using root = await createServerHarness();
  const admin = await buddyOf(root, "admin");
  await (await ownerCaller(root)).settings.updateAppSettings({ partial: { corpusAutoindex: true } });
  const file = instanceFile([{ key: "corpusAutoindex", value: false }]);

  const checked = await admin.run(`${writeInstanceFile(file)} && check`);
  expect(checked).toMatchObject({ exitCode: 0, stdout: expect.stringContaining(`check: proposals passed (${BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH})`) });
  const screen = await admin.caller.buddy.reviewSession({ sessionId: admin.sessionId });
  expect(screen).toMatchObject({
    issues: [],
    proposals: [{ kind: "instanceSettings", path: BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH, view: [{ key: "corpusAutoindex", before: true, after: false }] }],
  });
  // Nothing changes before the tap.
  expect((await overrides(root)).corpusAutoindex).toBe(true);

  expect((await applyAll(admin.caller, admin, screen)).applied).toEqual([BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH]);
  expect((await overrides(root)).corpusAutoindex).toBe(false);
});

test("a user's buddy is refused the kind by name at check, on the screen and at the draft write, and nothing changes", async () => {
  await using root = await createServerHarness();
  const user = await buddyOf(root, "user");
  const file = instanceFile([{ key: "corpusAutoindex", value: false }]);
  const notAdmin = "instance settings are an admin's to change, and your user is not an admin";

  const checked = await user.run(`${writeInstanceFile(file)} && check`);
  expect(checked).toMatchObject({ exitCode: 1, stderr: `${refused(notAdmin)}\n` });
  const screen = await user.caller.buddy.reviewSession({ sessionId: user.sessionId });
  expect(screen).toMatchObject({ proposals: [], pin: { items: [] }, issues: [refused(notAdmin)] });
  const forged = { ...screen.pin, items: [{ path: BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH, digest: digestOf(file) }] };
  await expect(
    user.caller.buddy.applyProposals({ sessionId: user.sessionId, pin: forged, items: [BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalRefused } });
  expect(await root.services.buddy.writeDraft({ principal: user.principal, kind: "instanceSettings", value: file })).toEqual({
    kind: "refused",
    issues: [`draft: ${notAdmin}`],
  });
  expect((await overrides(root)).corpusAutoindex).toBeUndefined();
});

test.for([
  { field: "defaultHtmlStep", value: "interactive", why: `${BUDDY_REFUSAL_SUBJECT} never proposes defaultHtmlStep: character trust` },
  { field: "discreetLogin", value: true, why: `${BUDDY_REFUSAL_SUBJECT} never proposes discreetLogin: sign-in and SSO` },
  { field: "buddyEnabled", value: false, why: `${BUDDY_REFUSAL_SUBJECT} never proposes buddyEnabled: ${BUDDY_REFUSAL_SUBJECT}` },
  { field: "logLevel", value: "debug", why: `${BUDDY_REFUSAL_SUBJECT} never proposes logLevel: observability` },
] as const)("an admin's $field change is refused by name, never reaches a card, and a forged pin naming it applies nothing", async ({ field, value, why }) => {
  await using root = await createServerHarness();
  const admin = await buddyOf(root, "admin");
  const before = await overrides(root);
  const file = instanceFile([{ key: field, value }]);
  await admin.run(writeInstanceFile(file));

  const screen = await admin.caller.buddy.reviewSession({ sessionId: admin.sessionId });
  expect(screen).toMatchObject({ proposals: [], pin: { items: [] }, issues: [refused(why)] });
  const forged = { ...screen.pin, items: [{ path: BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH, digest: digestOf(file) }] };
  await expect(
    admin.caller.buddy.applyProposals({ sessionId: admin.sessionId, pin: forged, items: [BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH], timeZone: UTC_TIME_ZONE }),
  ).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalRefused } });
  expect(await overrides(root)).toStrictEqual(before);
});

test("an owner-gated field is the owner's to an admin, and still a security class to the owner", async () => {
  await using root = await createServerHarness();
  const admin = await buddyOf(root, "admin");
  const owner = await buddyOf(root, "owner");
  const file = instanceFile([{ key: "localMultiUser", value: true }]);

  expect(await root.services.buddy.writeDraft({ principal: admin.principal, kind: "instanceSettings", value: file })).toEqual({
    kind: "refused",
    issues: ["draft: localMultiUser is the instance owner's to change"],
  });
  expect(await root.services.buddy.writeDraft({ principal: owner.principal, kind: "instanceSettings", value: file })).toEqual({
    kind: "refused",
    issues: [`draft: ${BUDDY_REFUSAL_SUBJECT} never proposes localMultiUser: accounts and roles`],
  });
  // The owner's buddy drafts an allowed setting, so the refusal above is the class's.
  expect(
    await root.services.buddy.writeDraft({
      principal: owner.principal,
      kind: "instanceSettings",
      value: instanceFile([{ key: "promptCacheMinDepth", value: 4 }]),
    }),
  ).toMatchObject({ kind: "stored" });
  expect((await overrides(root)).localMultiUser).toBeUndefined();
});

test("a role lost between the proposal and the tap refuses the tap, on the screen and on the draft, and nothing changes", async () => {
  await using root = await createServerHarness();
  const admin = await buddyOf(root, "admin");
  const file = instanceFile([{ key: "promptCacheMinDepth", value: 4 }]);
  await admin.run(writeInstanceFile(file));
  const screen = await admin.caller.buddy.reviewSession({ sessionId: admin.sessionId });
  expect(screen.proposals).toMatchObject([{ kind: "instanceSettings" }]);
  const drafted = await root.services.buddy.writeDraft({ principal: admin.principal, kind: "instanceSettings", value: file });
  if (drafted.kind !== "stored") {
    throw new Error(`the admin's draft was refused: ${drafted.issues.join("; ")}`);
  }

  await (await ownerCaller(root)).admin.setRole({ userId: admin.userId, role: "user" });
  // A request after the demotion reads the demoted row.
  const demoted = await root.internalCallerFor(admin.userId);
  await expect(applyAll(demoted, admin, screen)).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.approvalRefused } });
  await expect(demoted.buddy.applyDrafts({ draftIds: [drafted.draftId], timeZone: UTC_TIME_ZONE })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.approvalRefused },
  });
  // The demoted user's review shows the draft as an issue that names it, never as a card.
  const review = await demoted.buddy.reviewDrafts();
  expect(review.drafts).toEqual([]);
  expect(review.issues).toHaveLength(1);
  expect(review.issues[0]).toContain(drafted.draftId);
  expect((await overrides(root)).promptCacheMinDepth).toBeUndefined();

  // Promoted again, the same screen applies, so the refusal above was the role's.
  await (await ownerCaller(root)).admin.setRole({ userId: admin.userId, role: "admin" });
  const promoted = await root.internalCallerFor(admin.userId);
  expect((await applyAll(promoted, admin, screen)).applied).toEqual([BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH]);
  expect((await overrides(root)).promptCacheMinDepth).toBe(4);
});

test("only the buddy's own user reaches its instance settings proposal, and the kind is refused before the hatch and with the switch off", async () => {
  await using root = await createServerHarness();
  const admin = await buddyOf(root, "admin");
  const file = instanceFile([{ key: "promptCacheMinDepth", value: 4 }]);
  await admin.run(writeInstanceFile(file));
  const screen = await admin.caller.buddy.reviewSession({ sessionId: admin.sessionId });
  const owner = await ownerCaller(root);

  // The instance owner outranks the admin and still has no door to the admin's buddy.
  await owner.buddy.hatch({ grants: [], connectionId: await buddyModel(owner) });
  await expect(owner.buddy.reviewSession({ sessionId: admin.sessionId })).toThrowTRPCError("NOT_FOUND");
  await expect(applyAll(owner, admin, screen)).toThrowTRPCError("NOT_FOUND");
  expect((await overrides(root)).promptCacheMinDepth).toBeUndefined();

  // An admin who never hatched holds no buddy to draft for.
  const unhatched = await root.principalFor((await root.actor({ role: "admin" })).id);
  await expect(root.services.buddy.writeDraft({ principal: unhatched, kind: "instanceSettings", value: file })).rejects.toMatchObject({
    code: BUDDY_OP_CODES.notHatched,
  });

  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(root.services.buddy.writeDraft({ principal: admin.principal, kind: "instanceSettings", value: file })).rejects.toMatchObject({
    code: BUDDY_OP_CODES.disabled,
  });
  await expect(applyAll(admin.caller, admin, screen)).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  expect((await overrides(root)).promptCacheMinDepth).toBeUndefined();

  // Switched back on, the owner's own tap applies, so the refusals above were the switch's and the door's.
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  expect((await applyAll(admin.caller, admin, screen)).applied).toEqual([BUDDY_INSTANCE_SETTINGS_PROPOSAL_PATH]);
  expect((await overrides(root)).promptCacheMinDepth).toBe(4);
});

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;
const USAGE = { promptTokens: 40, completionTokens: 8 };

// The tool names a chat request offers the model, as the provider edge receives them.
const offeredTools = (body: string): readonly string[] => {
  const parsed: unknown = JSON.parse(body);
  const tools = typeof parsed === "object" && parsed !== null && "tools" in parsed && Array.isArray(parsed.tools) ? parsed.tools : [];
  return tools.flatMap((tool: unknown) =>
    typeof tool === "object" && tool !== null && "function" in tool && typeof tool.function === "object" && tool.function !== null && "name" in tool.function
      ? [String(tool.function.name)]
      : [],
  );
};

// A chat turn for `who`'s buddy whose model calls `tool` once with `args`, then replies. Answers what the first request
// offered and the tool's answer as the chat record stores it. The provider edge refuses a call to a tool the request did
// not offer, as a real endpoint's tool parser does, so a turn can only call what its offer holds.
async function draftTurn(
  who: Who,
  tool: string,
  args: Readonly<Record<string, string>>,
): Promise<{ readonly offered: readonly string[]; readonly answer: { readonly isError: boolean; readonly result: string }; readonly drafts: number }> {
  using replies = finiteReplies<CorpusProviderCompletion>(`instance-draft-${who}`, [
    { text: "", toolCalls: [{ name: tool, argumentsJson: JSON.stringify(args) }], usage: USAGE },
    { text: "Done.", toolCalls: [], usage: USAGE },
  ]);
  const offered: string[][] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      offered.push([...offeredTools(body)]);
      return replies.take();
    },
  });
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: (input, init) => provider.execute(new Request(input, init)),
    startJobs: false,
  });
  const buddy = await buddyOf(root, who);
  const connection = await root.services.connection.create({
    principal: buddy.principal,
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
  await buddy.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  await buddy.caller.buddy.chat({ text: "Tune the server for me." });
  const record = present((await buddy.caller.buddy.chatTranscript()).flatMap((entry) => (entry.kind === "tool" ? [entry] : [])).at(0));
  return {
    offered: present(offered.at(0)),
    answer: { isError: record.isError, result: record.result },
    drafts: (await buddy.caller.buddy.reviewDrafts()).drafts.length,
  };
}

test("an admin's chat turn is offered the instance settings draft tool and its draft waits as a card", SLOW, async () => {
  const drafted = await draftTurn("admin", BUDDY_INSTANCE_SETTINGS_TOOL, { json: JSON.stringify(instanceFile([{ key: "promptCacheMinDepth", value: 4 }])) });
  expect(drafted.offered).toContain(BUDDY_INSTANCE_SETTINGS_TOOL);
  expect(drafted.answer).toMatchObject({ isError: false });
  expect(JSON.parse(drafted.answer.result)).toMatchObject({ draftId: expect.any(String), waiting: "on the user's approval screen" });
  expect(drafted.drafts).toBe(1);
});

test("a user's chat turn is never offered the instance settings draft tool, and the general draft tool cannot name the kind", SLOW, async () => {
  const json = JSON.stringify(instanceFile([{ key: "promptCacheMinDepth", value: 4 }]));
  const drafted = await draftTurn("user", "draft_proposal", { kind: "instanceSettings", json });
  expect(drafted.offered).not.toContain(BUDDY_INSTANCE_SETTINGS_TOOL);
  // The rest of the chat area is offered, the general draft tool among it, so the absence above is the role gate's.
  expect(drafted.offered).toContain("draft_proposal");
  expect(drafted.answer).toMatchObject({ isError: true, result: expect.stringContaining("invalid arguments for draft_proposal") });
  expect(drafted.drafts).toBe(0);
});

test("a refused agent grant refuses the kind by its action's name", async () => {
  await using root = await createServerHarness();
  const admin = await buddyOf(root, "admin");
  await admin.caller.buddy.setGrants({ actions: [RUN_CHANGES.action, HOST_COMMAND_ACTION.check, "propose"] });
  expect(
    await root.services.buddy.writeDraft({
      principal: admin.principal,
      kind: "instanceSettings",
      value: instanceFile([{ key: "promptCacheMinDepth", value: 4 }]),
    }),
  ).toEqual({ kind: "refused", issues: [agentRefusalLabel("not-granted", "settings")] });
});

test("the instance settings tool refuses unparseable JSON by name", SLOW, async () => {
  const unparsed = await draftTurn("admin", BUDDY_INSTANCE_SETTINGS_TOOL, { json: "not json" });
  expect(unparsed.answer.isError).toBe(true);
  expect(unparsed.answer.result).toContain(`${BUDDY_INSTANCE_SETTINGS_TOOL}: the json is not valid JSON: `);
  expect(unparsed.drafts).toBe(0);
});

test("the instance settings tool shows every refusal on its own line", SLOW, async () => {
  const twoIssues = await draftTurn("admin", BUDDY_INSTANCE_SETTINGS_TOOL, {
    json: JSON.stringify(
      instanceFile([
        { key: "logLevel", value: "debug" },
        { key: "discreetLogin", value: true },
      ]),
    ),
  });
  expect(twoIssues.answer).toEqual({
    isError: true,
    result: JSON.stringify({
      error: `${BUDDY_INSTANCE_SETTINGS_TOOL}: refused:\ndraft: ${BUDDY_REFUSAL_SUBJECT} never proposes logLevel: observability\ndraft: ${BUDDY_REFUSAL_SUBJECT} never proposes discreetLogin: sign-in and SSO`,
    }),
  });
  expect(twoIssues.drafts).toBe(0);
});
