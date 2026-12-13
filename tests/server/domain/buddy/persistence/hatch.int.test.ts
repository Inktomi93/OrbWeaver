// D60: `buddy.hatch` mints its caller's one agent principal only while the instance switch is on, and only for an
// enabled caller, and stores the grants its form names; `buddy.status`, which every settings mount asks, is a pure read
// that mints nothing (D362).
// Storage-subject suite: the agent row has no production read by design.
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// @subject packages/server/src/domain/sessions/verbs/provision-agent-principal.ts

import type { AgentAction } from "@orb/contracts/identity";
import { BUDDY_TASK, CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { agentGrants, connectionBindings, users } from "@orb/db";
import type { UserConnectionId, UserId } from "@orb/kit/ids";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness } from "@orb/testkit/node/composed";
import { eq, sql } from "drizzle-orm";
import { vi } from "vitest";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";

async function agentRowsOf(root: ServerTestHarness, ownerUserId: UserId): Promise<(typeof users.$inferSelect)[]> {
  return await root.db.select().from(users).where(eq(users.ownerUserId, ownerUserId));
}

async function setInstanceSwitch(root: ServerTestHarness, buddyEnabled: boolean): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled } });
}

async function hatch(root: ServerTestHarness, userId: UserId): Promise<void> {
  await (await root.internalCallerFor(userId)).buddy.hatch({ grants: [], connectionId: await buddyModel(await root.internalCallerFor(userId)) });
}

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

// A generation row of the caller's own, with or without tool calls and background work.
async function generationRow(caller: Caller, options: { readonly tools: boolean; readonly allowBackground: boolean }): Promise<UserConnectionId> {
  const row = await caller.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: options.allowBackground,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, ...(options.tools ? { tools: { parallel: false } } : {}) },
      server: { detectServer: false },
    },
  });
  return row.id;
}

// What a hatch leaves behind: the agent row (its companion goes by cascade) and the user's buddy-role binding.
async function footprintOf(root: ServerTestHarness, userId: UserId): Promise<{ readonly agents: number; readonly buddyBindings: number }> {
  const bindings = await root.db.select().from(connectionBindings).where(eq(connectionBindings.userId, userId));
  return { agents: (await agentRowsOf(root, userId)).length, buddyBindings: bindings.filter((row) => row.task === BUDDY_TASK).length };
}

test("a fresh instance offers the buddy and a user holds no buddy row until they hatch", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);

  expect(await caller.buddy.status()).toStrictEqual({ enabled: true, hatched: false, on: false, activity: "idle" });
  expect(await agentRowsOf(root, member.id)).toEqual([]);
  // Positive control: the hatch is the opt-in that writes the row.
  await hatch(root, member.id);
  expect(await agentRowsOf(root, member.id)).toHaveLength(1);
});

const NO_FOOTPRINT = { agents: 0, buddyBindings: 0 } as const;

// Every grant row on the box: a grant whose agent went is a grant no owner read can see, so the count is not per user.
async function grantRows(root: ServerTestHarness): Promise<number> {
  return (await root.db.select().from(agentGrants)).length;
}

const sorted = (actions: readonly AgentAction[]): readonly AgentAction[] => actions.toSorted();

test("a hatch refuses a model the buddy role cannot take, in the binding write's own words, and leaves no footprint", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const neighbour = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const gone = await generationRow(caller, { tools: true, allowBackground: true });
  await caller.connection.remove({ connectionId: gone });
  const refusals = [
    { connectionId: await generationRow(caller, { tools: false, allowBackground: true }), code: CONNECTION_OP_CODES.taskUnservable },
    { connectionId: await generationRow(caller, { tools: true, allowBackground: false }), code: CONNECTION_OP_CODES.backgroundRefused },
    {
      connectionId: await generationRow(await root.internalCallerFor(neighbour.id), { tools: true, allowBackground: true }),
      code: CONNECTION_OP_CODES.notFound,
    },
    { connectionId: gone, code: CONNECTION_OP_CODES.notFound },
  ];
  // The judge runs before anything is provisioned, so a refused hatch never reaches the bind and has no buddy to take back.
  const bind = vi.spyOn(root.services.connection, "setBinding");
  for (const { connectionId, code } of refusals) {
    await expect(caller.buddy.hatch({ grants: [], connectionId })).rejects.toMatchObject({ cause: { code } });
    expect(await footprintOf(root, member.id)).toStrictEqual(NO_FOOTPRINT);
  }
  expect(bind).not.toHaveBeenCalled();

  const model = await generationRow(caller, { tools: true, allowBackground: true });
  await caller.buddy.hatch({ grants: [], connectionId: model });
  expect(bind).toHaveBeenCalledTimes(1);
  expect(await footprintOf(root, member.id)).toStrictEqual({ agents: 1, buddyBindings: 1 });
  expect((await caller.connection.listBindings()).find((view) => view.task === BUDDY_TASK)).toMatchObject({
    binding: { connectionId: model },
    resolved: { connectionId: model },
  });
  expect(await footprintOf(root, neighbour.id)).toStrictEqual(NO_FOOTPRINT);
});

test("a bind that fails after the hatch made the buddy takes the buddy back with it; the next hatch lands", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const model = await buddyModel(caller);
  // The row can go between the judge and the bind; the planted refusal stands in for that race.
  vi.spyOn(root.services.connection, "setBinding").mockRejectedValueOnce(new Error("the row went between the judge and the bind"));

  await expect(caller.buddy.hatch({ grants: ["build"], connectionId: model })).rejects.toThrow("the row went between the judge and the bind");
  expect(await footprintOf(root, member.id)).toStrictEqual(NO_FOOTPRINT);
  expect(await grantRows(root)).toBe(0);
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });

  await caller.buddy.hatch({ grants: ["build"], connectionId: model });
  expect(await footprintOf(root, member.id)).toStrictEqual({ agents: 1, buddyBindings: 1 });
  expect(await caller.buddy.grants()).toStrictEqual(["build"]);
});

test("a hatch stores the grants its form names, and a later hatch replaces them", async () => {
  await using root = await createServerHarness();
  const caller = await root.internalCallerFor((await root.actor()).id);
  const model = await buddyModel(caller);

  await caller.buddy.hatch({ grants: ["workspace-write", "build", "propose"], connectionId: model });
  expect(sorted(await caller.buddy.grants())).toStrictEqual(sorted(["workspace-write", "build", "propose"]));
  await caller.buddy.hatch({ grants: ["test-run"], connectionId: model });
  expect(await caller.buddy.grants()).toStrictEqual(["test-run"]);
});

test("a refused re-hatch keeps the buddy its user already held", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const model = await buddyModel(caller);
  await caller.buddy.hatch({ grants: ["build"], connectionId: model });

  // The rollback is the FIRST hatch's alone: a user who already holds a buddy keeps it when the later bind refuses.
  vi.spyOn(root.services.connection, "setBinding").mockRejectedValueOnce(new Error("the row went between the judge and the bind"));
  await expect(caller.buddy.hatch({ grants: ["test-run"], connectionId: model })).rejects.toThrow("the row went between the judge and the bind");
  expect(await footprintOf(root, member.id)).toStrictEqual({ agents: 1, buddyBindings: 1 });
  expect(await caller.buddy.status()).toMatchObject({ hatched: true });
});

test("a grant write the database refuses takes the buddy back with it, binding and all; the next hatch lands", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const model = await buddyModel(caller);
  // A real refusal of the hatch's own grant write: the database aborts any grant row while the trigger stands.
  await root.db.run(sql`CREATE TRIGGER refuse_grants BEFORE INSERT ON agent_grants BEGIN SELECT RAISE(ABORT, 'grants refused'); END`);

  await expect(caller.buddy.hatch({ grants: ["build"], connectionId: model })).rejects.toThrow("grants refused");
  expect(await footprintOf(root, member.id)).toStrictEqual(NO_FOOTPRINT);
  expect(await grantRows(root)).toBe(0);
  expect(await caller.buddy.status()).toMatchObject({ hatched: false });

  await root.db.run(sql`DROP TRIGGER refuse_grants`);
  await caller.buddy.hatch({ grants: ["build"], connectionId: model });
  expect(await footprintOf(root, member.id)).toStrictEqual({ agents: 1, buddyBindings: 1 });
  expect(await caller.buddy.grants()).toStrictEqual(["build"]);
});

test("a hatch while the instance switch is off is refused and writes nothing; switched on, it mints one agent row its caller owns", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setInstanceSwitch(root, false);

  await expect(hatch(root, member.id)).rejects.toMatchObject({ code: "BAD_REQUEST", cause: { code: BUDDY_OP_CODES.disabled } });
  expect(await agentRowsOf(root, member.id)).toEqual([]);

  await setInstanceSwitch(root, true);
  await hatch(root, member.id);
  expect(await agentRowsOf(root, member.id)).toEqual([expect.objectContaining({ kind: "agent", ownerUserId: member.id })]);
});

test("a hatch is idempotent for its caller and touches no other user's buddy", async () => {
  await using root = await createServerHarness();
  const first = await root.actor();
  const second = await root.actor();
  await setInstanceSwitch(root, true);

  await hatch(root, first.id);
  const minted = (await agentRowsOf(root, first.id)).map(({ id }) => id);
  await hatch(root, first.id);
  expect((await agentRowsOf(root, first.id)).map(({ id }) => id)).toEqual(minted);
  expect(minted).toHaveLength(1);
  expect(await agentRowsOf(root, second.id)).toEqual([]);

  await hatch(root, second.id);
  expect(await agentRowsOf(root, second.id)).toHaveLength(1);
  expect((await agentRowsOf(root, first.id)).map(({ id }) => id)).toEqual(minted);
});

test("a disabled caller's hatch is refused and writes nothing, while an enabled caller's lands", async () => {
  await using root = await createServerHarness();
  const enabled = await root.actor();
  const disabled = await root.actor();
  await setInstanceSwitch(root, true);
  // A request admitted before the disable lands still reaches the verb, which reads the account again.
  const admitted = await root.internalCallerFor(disabled.id);
  const connectionId = await buddyModel(admitted);
  const admin = await root.requestPrincipalFor(root.ownerId);
  await root.services.admin.setEnabled({ principal: admin, userId: disabled.id, enabled: false });

  await expect(admitted.buddy.hatch({ grants: [], connectionId })).rejects.toMatchObject({ code: "FORBIDDEN" });
  await expect(hatch(root, disabled.id)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  expect(await agentRowsOf(root, disabled.id)).toEqual([]);
  await hatch(root, enabled.id);
  expect(await agentRowsOf(root, enabled.id)).toHaveLength(1);
});

test("the status read before a hatch answers not hatched and writes no agent row, on or off; the hatch is what writes one", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await setInstanceSwitch(root, false);

  expect(await caller.buddy.status()).toStrictEqual({ enabled: false, hatched: false, on: false, activity: "idle" });
  await setInstanceSwitch(root, true);
  expect(await caller.buddy.status()).toStrictEqual({ enabled: true, hatched: false, on: false, activity: "idle" });
  expect(await caller.buddy.status()).toStrictEqual({ enabled: true, hatched: false, on: false, activity: "idle" });
  expect(await agentRowsOf(root, member.id)).toEqual([]);

  await hatch(root, member.id);
  expect(await agentRowsOf(root, member.id)).toHaveLength(1);
  expect(await caller.buddy.status()).toStrictEqual({ enabled: true, hatched: true, on: true, activity: "idle" });
  // The switch turns the buddy off for a hatched user too, and leaves the user's own toggle as it was.
  await setInstanceSwitch(root, false);
  expect(await caller.buddy.status()).toStrictEqual({ enabled: false, hatched: false, on: true, activity: "idle" });
});

test("the toggle turns only the agent row's own enabled flag, and an admin meets that row as not found and never lists it", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  await setInstanceSwitch(root, true);
  await hatch(root, member.id);
  const caller = await root.internalCallerFor(member.id);
  const admin = await root.internalCallerFor(root.ownerId);
  const [agent] = await agentRowsOf(root, member.id);
  const agentUserId = present(agent).id;

  await caller.buddy.setOn({ on: false });
  expect((await agentRowsOf(root, member.id)).map((row) => row.enabled)).toStrictEqual([false]);
  // The owner's own row is untouched.
  expect((await root.db.select().from(users).where(eq(users.id, member.id))).map((row) => row.enabled)).toStrictEqual([true]);

  await expect(admin.admin.setEnabled({ userId: agentUserId, enabled: true })).toThrowTRPCError("NOT_FOUND");
  expect((await agentRowsOf(root, member.id)).map((row) => row.enabled)).toStrictEqual([false]);
  const listed = (await admin.admin.listUsers()).map((user) => user.id);
  expect(listed).toContain(member.id);
  expect(listed).not.toContain(agentUserId);

  await caller.buddy.setOn({ on: true });
  expect((await agentRowsOf(root, member.id)).map((row) => row.enabled)).toStrictEqual([true]);
});
