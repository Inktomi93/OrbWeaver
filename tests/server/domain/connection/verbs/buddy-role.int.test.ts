// The buddy connection role (D362, D364) through the connection door: it requires tool calls, background consent and a
// context window the model's server or the connection states (a guess would size the familiar's whole run), and until
// its user hatches a buddy while the instance switch is on, no connection read or write names it.

import type { RoutableTask } from "@orb/contracts/inference";
import { BUDDY_TASK, CONNECTION_OP_CODES, GENERATION_FLOOR } from "@orb/contracts/inference";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { UTC_TIME_ZONE } from "@orb/kit/time";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { TEST_BASE_URL, TEST_PROVIDER_ID } from "@orb/testkit/node/helpers";

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

async function setBuddySwitch(root: ServerTestHarness, buddyEnabled: boolean): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled } });
}

/** A generation row on a scripted server whose model states its tool calls (or states it has none), with the context
 *  window the buddy role requires — a row without one is what the window test below refuses. */
async function generationRow(caller: Caller, args: { readonly tools: boolean; readonly allowBackground: boolean }): ReturnType<Caller["connection"]["create"]> {
  return await caller.connection.create({
    providerId: TEST_PROVIDER_ID,
    credentialId: null,
    baseUrl: TEST_BASE_URL,
    model: args.tools ? "tool-model" : "prose-model",
    allowBackground: args.allowBackground,
    declared: {
      kind: "generation",
      server: { detectServer: false },
      generation: { context: { window: 32_000 }, ...(args.tools ? { tools: { parallel: false } } : {}) },
    },
  });
}

/** The model a hatch form names: a tool-calling row with background consent, which the hatch judges and binds. */
async function buddyModel(caller: Caller): Promise<UserConnectionId> {
  return (await generationRow(caller, { tools: true, allowBackground: true })).id;
}

async function hatched(root: ServerTestHarness, userId: UserId): Promise<Caller> {
  const caller = await root.internalCallerFor(userId);
  await caller.buddy.hatch({ grants: [], connectionId: await buddyModel(caller) });
  return caller;
}

async function listedTasks(caller: Caller): Promise<readonly RoutableTask[]> {
  return (await caller.connection.listBindings()).map((view) => view.task);
}

test("the buddy role stays out of every connection read and write until its user hatches, and only for that user", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const neighbour = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await root.internalCallerFor(member.id);
  const row = await generationRow(caller, { tools: true, allowBackground: true });

  expect(row.tasks).toContain("chat");
  expect(row.tasks).not.toContain(BUDDY_TASK);
  expect(await listedTasks(caller)).toContain("chat");
  expect(await listedTasks(caller)).not.toContain(BUDDY_TASK);
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.buddyNotHatched },
  });
  expect((await caller.connection.useForEverything({ connectionId: row.id })).map((binding) => binding.task)).toEqual(["chat", "summarize"]);

  // The hatch takes its model and binds it, and the role shows on every read from then on.
  await caller.buddy.hatch({ grants: [], connectionId: row.id });
  expect((await caller.connection.get({ connectionId: row.id })).tasks).toContain(BUDDY_TASK);
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({
    binding: { connectionId: row.id },
    resolved: { connectionId: row.id },
    unavailableCause: null,
  });

  // Another user who never hatched sees none of it, on a row of their own.
  const other = await root.internalCallerFor(neighbour.id);
  const theirs = await generationRow(other, { tools: true, allowBackground: true });
  expect(theirs.tasks).not.toContain(BUDDY_TASK);
  expect(await listedTasks(other)).not.toContain(BUDDY_TASK);
  expect(await listedTasks(other)).toContain("chat");
});

test("use for everything binds the buddy role only for a user who hatched", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await hatched(root, member.id);
  const row = await generationRow(caller, { tools: true, allowBackground: true });
  expect((await caller.connection.useForEverything({ connectionId: row.id })).map((binding) => binding.task)).toEqual(["chat", "summarize", BUDDY_TASK]);
});

test("a model without tool calls is refused for the buddy role and still serves chat; a model with them resolves", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await hatched(root, member.id);
  const prose = await generationRow(caller, { tools: false, allowBackground: true });

  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: prose.id })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.taskUnservable },
  });
  // The control: the same row serves chat, and the model that states tool calls takes the buddy role, so the refusal above
  // is the missing tool calls and nothing else about the row.
  await caller.connection.setBinding({ task: "chat", connectionId: prose.id });

  const tooled = await generationRow(caller, { tools: true, allowBackground: true });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: tooled.id });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ resolved: { connectionId: tooled.id } });
});

test("a connection that withholds background consent cannot take the buddy role", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await hatched(root, member.id);
  const row = await generationRow(caller, { tools: true, allowBackground: false });

  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.backgroundRefused },
  });
  await caller.connection.update({ connectionId: row.id, patch: { allowBackground: true } });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ binding: { connectionId: row.id } });
});

test("a connection with no stated context window cannot take the buddy role, at the hatch or the bind", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await root.internalCallerFor(member.id);
  // The row a person adds for a local model that states nothing: the fold keeps the resolver's 8192-token guess.
  const guessed = await caller.connection.create({
    providerId: TEST_PROVIDER_ID,
    credentialId: null,
    baseUrl: TEST_BASE_URL,
    model: "tool-model",
    allowBackground: true,
    declared: { kind: "generation", server: { detectServer: false }, generation: { tools: { parallel: false } } },
  });

  // The hatch refuses before it provisions anything, and writes nothing. The semantic fact is the `windowGuessed`
  // code (the client maps it to the field's home on the connection); the sentence's own words are copy, and the one
  // value it must carry is the guessed size the role would have run at — read from the contract's floor, not restated.
  await expect(caller.buddy.hatch({ grants: [], connectionId: guessed.id })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.windowGuessed },
    message: expect.stringContaining(String(GENERATION_FLOOR.context.window)),
  });
  // The refusal writes nothing, and the hatch's own offer still lists the row: the fix is on the connection, not another model.
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });
  expect(await caller.buddy.hatchModels()).toStrictEqual([guessed.id]);

  // The bind door after a hatch refuses it with the same code and the same guessed size.
  const stated = await buddyModel(caller);
  await caller.buddy.hatch({ grants: [], connectionId: stated });
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: guessed.id })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.windowGuessed },
    message: expect.stringContaining(String(GENERATION_FLOOR.context.window)),
  });

  // The connection's own window is the door: the same row declares one and binds.
  await caller.connection.update({
    connectionId: guessed.id,
    patch: { declared: { kind: "generation", server: { detectServer: false }, generation: { tools: { parallel: false }, context: { window: 32_000 } } } },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: guessed.id });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ binding: { connectionId: guessed.id } });
});

test("the instance switch off refuses a buddy binding and hides the role, while clearing it stays open", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await hatched(root, member.id);
  const row = await generationRow(caller, { tools: true, allowBackground: true });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });

  await setBuddySwitch(root, false);
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id })).rejects.toMatchObject({
    code: "BAD_REQUEST",
    cause: { code: CONNECTION_OP_CODES.buddyDisabled },
  });
  expect(await listedTasks(caller)).not.toContain(BUDDY_TASK);
  expect((await caller.connection.get({ connectionId: row.id })).tasks).not.toContain(BUDDY_TASK);
  expect((await caller.connection.get({ connectionId: row.id })).tasks).toContain("chat");
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: null });

  await setBuddySwitch(root, true);
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ binding: { connectionId: null } });
});

test("a rule or a plugin never takes the buddy role", async ({ ids }) => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await hatched(root, member.id);
  const row = await generationRow(caller, { tools: true, allowBackground: true });
  const actor = { kind: "plugin-grant", pluginId: ids.typeId("plugin") } as const;

  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id, actor })).rejects.toMatchObject({
    cause: { code: CONNECTION_OP_CODES.actorTaskUnrouted },
  });
  // The same actor on another task reaches the ownership check, so the refusal above is the buddy rule's own.
  await expect(caller.connection.setBinding({ task: "chat", connectionId: row.id, actor })).rejects.toMatchObject({
    cause: { code: CONNECTION_OP_CODES.actorForeign },
  });

  // The caller's own rule lists every role but the buddy's, even for a user who holds it.
  const { chat } = await caller.chat.startChat({ characterIds: [], opening: "none" });
  const rule = await caller.automation.createRule({
    chatId: chat.id,
    creationRequestId: root.idSource.typeId(ID_PREFIX.automationRuleCreation),
    timeZone: UTC_TIME_ZONE,
    name: "rule",
    trigger: { bus: "chat", type: "messageCommitted" },
    actions: [{ type: "set_variable", scope: "chat", key: "mood", op: "set", value: "grim" }],
  });
  const ruleActor = { kind: "automation-rule", ruleId: rule.id } as const;
  const ruleTasks = (await caller.connection.listBindings({ actor: ruleActor })).map((view) => view.task);
  expect(ruleTasks).toContain("chat");
  expect(ruleTasks).not.toContain(BUDDY_TASK);
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id, actor: ruleActor })).rejects.toMatchObject({
    cause: { code: CONNECTION_OP_CODES.actorTaskUnrouted },
  });
});

test("deleting the buddy drops its role binding, so a new hatch starts on the model it names", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setBuddySwitch(root, true);
  const caller = await hatched(root, member.id);
  const row = await generationRow(caller, { tools: true, allowBackground: true });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });
  await caller.connection.setBinding({ task: "chat", connectionId: row.id });

  await caller.buddy.delete();
  expect(await listedTasks(caller)).not.toContain(BUDDY_TASK);
  const next = await buddyModel(caller);
  await caller.buddy.hatch({ grants: [], connectionId: next });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({ binding: { connectionId: next } });
  expect((await caller.connection.listBindings()).find((view) => view.task === "chat")).toMatchObject({ binding: { connectionId: row.id } });
});
