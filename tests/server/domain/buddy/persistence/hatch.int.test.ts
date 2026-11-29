// D60: `buddy.hatch` mints its caller's one agent principal only while the instance switch is on, and only for an
// enabled caller; `buddy.status`, which every settings mount asks, is a pure read that mints nothing (D362).
// Storage-subject suite: the agent row has no production read by design.
// @subject packages/server/src/domain/buddy/verbs/hatch.ts
import { users } from "@orb/db";
import type { UserId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";

async function agentRowsOf(root: ServerTestHarness, ownerUserId: UserId): Promise<(typeof users.$inferSelect)[]> {
  return await root.db.select().from(users).where(eq(users.ownerUserId, ownerUserId));
}

async function turnBuddyOn(root: ServerTestHarness): Promise<void> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
}

async function hatch(root: ServerTestHarness, userId: UserId): Promise<void> {
  await (await root.internalCallerFor(userId)).buddy.hatch();
}

test("a hatch while the instance switch is off is refused and writes nothing; switched on, it mints one agent row its caller owns", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();

  await expect(hatch(root, member.id)).rejects.toMatchObject({ code: "BAD_REQUEST", cause: { code: BUDDY_OP_CODES.disabled } });
  expect(await agentRowsOf(root, member.id)).toEqual([]);

  await turnBuddyOn(root);
  await hatch(root, member.id);
  expect(await agentRowsOf(root, member.id)).toEqual([expect.objectContaining({ kind: "agent", ownerUserId: member.id })]);
});

test("a hatch is idempotent for its caller and touches no other user's buddy", async () => {
  await using root = await createServerHarness();
  const first = await root.actor();
  const second = await root.actor();
  await turnBuddyOn(root);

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
  const disabled = await root.actor({ enabled: false });
  await turnBuddyOn(root);

  await expect(hatch(root, disabled.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(await agentRowsOf(root, disabled.id)).toEqual([]);
  await hatch(root, enabled.id);
  expect(await agentRowsOf(root, enabled.id)).toHaveLength(1);
});

test("the status read before a hatch answers not hatched and writes no agent row, on or off; the hatch is what writes one", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);

  expect(await caller.buddy.status()).toStrictEqual({ hatched: false });
  await turnBuddyOn(root);
  expect(await caller.buddy.status()).toStrictEqual({ hatched: false });
  expect(await caller.buddy.status()).toStrictEqual({ hatched: false });
  expect(await agentRowsOf(root, member.id)).toEqual([]);

  await hatch(root, member.id);
  expect(await agentRowsOf(root, member.id)).toHaveLength(1);
  expect(await caller.buddy.status()).toStrictEqual({ hatched: true });
  // The switch turns the buddy off for a hatched user too.
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: false } });
  expect(await caller.buddy.status()).toStrictEqual({ hatched: false });
});
