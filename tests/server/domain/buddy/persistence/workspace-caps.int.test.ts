// A familiar's workspace database holds at most `BUDDY_WORKSPACE_CAPS` of each kind per user: snapshots, file entries,
// sessions and stored blob bytes. A write the familiar makes past a cap is refused and stores nothing, one write that
// lands exactly at the cap is kept, and the user's own answers still land past the snapshot cap. Storage-subject suite:
// a cap is reached only by seeding rows no single production write can make in a test's time, so each case seeds its
// owner up to the edge and then drives the production write. Red: a write past a cap is stored.
// @subject packages/server/src/domain/buddy/persistence/workspace.ts
// @subject packages/server/src/domain/buddy/substrate/history.ts
// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts

import { BUDDY_WORKSPACE_CAPS } from "@orb/contracts/buddy";
import { buddyBlobs, buddyBranches, buddySnapshotFiles, buddySnapshots } from "@orb/db/buddy-schema";
import type { BuddyBranchId, BuddySnapshotId, UserId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshBuddyDb } from "@orb/testkit/node/composed";
import { HOST_REFUSED_EXIT } from "@orb/workbench";
import { count, eq, sql } from "drizzle-orm";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { HOST_COMMAND_ACTION } from "#workbench/commands.ts";
import { buddyModel } from "../buddy-model.ts";

type BuddyDb = Awaited<ReturnType<typeof freshBuddyDb>>["db"];

interface Familiar {
  readonly db: BuddyDb;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly ownerUserId: UserId;
  readonly agentUserId: UserId;
  readonly sessionId: BuddyBranchId;
  readonly rootId: BuddySnapshotId;
  /** Run one script on the session as the familiar's `bash` tool would. */
  readonly run: (script: string) => Promise<{ readonly exitCode: number }>;
  /** The snapshot ids on the session's first-parent line, newest first. */
  readonly history: () => Promise<readonly BuddySnapshotId[]>;
}

async function familiarOf(root: ServerTestHarness, db: BuddyDb): Promise<Familiar> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: [HOST_COMMAND_ACTION.git], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const session = await caller.buddy.startSession({ name: "capped" });
  const [branch] = await db.select({ agentUserId: buddyBranches.agentUserId }).from(buddyBranches).where(eq(buddyBranches.id, session.id));
  if (branch === undefined) {
    throw new Error("the session's branch row is missing");
  }
  return {
    db,
    caller,
    ownerUserId: member.id,
    agentUserId: branch.agentUserId,
    sessionId: session.id,
    rootId: session.headSnapshotId,
    run: async (script): Promise<{ readonly exitCode: number }> => {
      const result = await root.services.buddy.runWorkbench({ principal, sessionId: session.id, script });
      if (result.kind !== "finished") {
        throw new Error(`the run stopped: ${result.limit}: ${result.detail}`);
      }
      return result;
    },
    history: async () => (await caller.buddy.sessionHistory({ sessionId: session.id })).entries.map((entry) => entry.id),
  };
}

const heldSnapshots = async ({ db, ownerUserId }: Familiar): Promise<number> =>
  (await db.select({ n: count() }).from(buddySnapshots).where(eq(buddySnapshots.ownerUserId, ownerUserId)))[0]?.n ?? 0;

const heldFileEntries = async ({ db, ownerUserId }: Familiar): Promise<number> =>
  (await db.select({ n: count() }).from(buddySnapshotFiles).where(eq(buddySnapshotFiles.ownerUserId, ownerUserId)))[0]?.n ?? 0;

const heldSessions = async ({ db, ownerUserId }: Familiar): Promise<number> =>
  (await db.select({ n: count() }).from(buddyBranches).where(eq(buddyBranches.ownerUserId, ownerUserId)))[0]?.n ?? 0;

const heldBlobBytes = async ({ db, ownerUserId }: Familiar): Promise<number> =>
  (
    await db
      .select({ n: sql<number>`coalesce(sum(length(${buddyBlobs.bytes})), 0)` })
      .from(buddyBlobs)
      .where(eq(buddyBlobs.ownerUserId, ownerUserId))
  )[0]?.n ?? 0;

// `rows` seeded snapshots the familiar wrote, outside every session's line, so no history read shows them.
async function seedSnapshots(familiar: Familiar, rows: number): Promise<void> {
  const { db, ownerUserId, agentUserId } = familiar;
  await db.run(sql`insert into buddy_snapshots (id, owner_user_id, agent_user_id, message, kind, author_user_id, created_at)
    with recursive n(i) as (select 1 union all select i + 1 from n where i < ${rows})
    select 'seed-snapshot-' || i, ${ownerUserId}, ${agentUserId}, 'seed', 'build', ${agentUserId}, 0 from n`);
}

const SEED_BLOB = "seed-blob";

// One seeded blob of `bytes` zero bytes, made in SQLite so the test never holds it.
async function seedBlob(familiar: Familiar, bytes: number): Promise<void> {
  const { db, ownerUserId, agentUserId } = familiar;
  await db.run(sql`insert into buddy_blobs (owner_user_id, agent_user_id, hash, bytes, created_at)
    values (${ownerUserId}, ${agentUserId}, ${SEED_BLOB}, zeroblob(${bytes}), 0)`);
}

// `rows` file entries under one seeded snapshot, every one naming the seeded blob.
async function seedFileEntries(familiar: Familiar, rows: number): Promise<void> {
  const { db, ownerUserId, agentUserId } = familiar;
  await seedSnapshots(familiar, 1);
  await seedBlob(familiar, 1);
  await db.run(sql`insert into buddy_snapshot_files (snapshot_id, owner_user_id, agent_user_id, path, blob_hash)
    with recursive n(i) as (select 1 union all select i + 1 from n where i < ${rows})
    select 'seed-snapshot-1', ${ownerUserId}, ${agentUserId}, 'f' || i, ${SEED_BLOB} from n`);
}

// Each case boots a root and runs bash children.
const CASE = { tags: ["slow" as const], timeout: 120_000 };

// The exit a script picks for itself when its `git commit` is refused, distinct from every exit the host gives.
const GIT_REFUSED_MARK = 3;

test("the familiar commits up to the snapshot cap and no further, and its user's restore still lands past it", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);

  // One commit short of the cap: the run's closing commit and a script's own commit each land.
  await seedSnapshots(familiar, BUDDY_WORKSPACE_CAPS.snapshots - (await heldSnapshots(familiar)) - 2);
  expect(await familiar.run("printf a > a.txt")).toMatchObject({ exitCode: 0 });
  expect(await familiar.run("printf b > b.txt && git add b.txt && git commit -m both")).toMatchObject({ exitCode: 0 });
  expect(await heldSnapshots(familiar)).toBe(BUDDY_WORKSPACE_CAPS.snapshots);
  const full = await familiar.history();
  expect(full).toHaveLength(3);

  // At the cap a script's commit and the run's closing commit are each refused and store nothing. The script takes its
  // file back out when its commit is refused, so its exit says the commit's answer and no closing commit follows.
  expect(await familiar.run(`printf c > c.txt && git add c.txt && git commit -m refused || { rm c.txt; exit ${String(GIT_REFUSED_MARK)}; }`)).toMatchObject({
    exitCode: GIT_REFUSED_MARK,
  });
  expect(await familiar.run("printf d > d.txt")).toMatchObject({ exitCode: HOST_REFUSED_EXIT });
  expect(await familiar.history()).toStrictEqual(full);
  expect(await heldSnapshots(familiar)).toBe(BUDDY_WORKSPACE_CAPS.snapshots);

  // The user's own restore is an answer, not the familiar's write, so it lands past the cap.
  await familiar.caller.buddy.restoreSnapshot({ sessionId: familiar.sessionId, snapshotId: familiar.rootId });
  expect(await familiar.history()).toHaveLength(4);
});

test("the familiar commits up to the file-entry cap and no further", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);

  // A one-file commit lands exactly at the cap; the next one-file commit would pass it.
  await seedFileEntries(familiar, BUDDY_WORKSPACE_CAPS["file-entries"] - (await heldFileEntries(familiar)) - 1);
  expect(await familiar.run("printf a > a.txt")).toMatchObject({ exitCode: 0 });
  expect(await heldFileEntries(familiar)).toBe(BUDDY_WORKSPACE_CAPS["file-entries"]);
  const full = await familiar.history();

  expect(await familiar.run("printf b > a.txt")).toMatchObject({ exitCode: HOST_REFUSED_EXIT });
  expect(await familiar.history()).toStrictEqual(full);
  expect(await heldFileEntries(familiar)).toBe(BUDDY_WORKSPACE_CAPS["file-entries"]);
});

test("sessions start up to the session cap, and past it the user's start and the familiar's branch are refused", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);

  const seeded = BUDDY_WORKSPACE_CAPS.sessions - (await heldSessions(familiar)) - 1;
  await held.db.run(sql`insert into buddy_branches (id, owner_user_id, agent_user_id, name, head_snapshot_id, created_at, updated_at)
    with recursive n(i) as (select 1 union all select i + 1 from n where i < ${seeded})
    select 'seed-branch-' || i, ${familiar.ownerUserId}, ${familiar.agentUserId}, 'seed ' || i, ${familiar.rootId}, 0, 0 from n`);
  await familiar.caller.buddy.startSession({ name: "the last one" });
  expect(await heldSessions(familiar)).toBe(BUDDY_WORKSPACE_CAPS.sessions);

  await expect(familiar.caller.buddy.startSession({ name: "one past" })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.workspaceFull, detail: { cap: "sessions", max: BUDDY_WORKSPACE_CAPS.sessions } },
  });
  expect(await familiar.run("git branch past")).toMatchObject({ exitCode: 1 });
  expect(await heldSessions(familiar)).toBe(BUDDY_WORKSPACE_CAPS.sessions);
});

test("the familiar stores new bytes up to the blob-byte cap and no further, and bytes it already holds stay free", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);

  // One new byte fits exactly.
  await seedBlob(familiar, BUDDY_WORKSPACE_CAPS["blob-bytes"] - (await heldBlobBytes(familiar)) - 1);
  expect(await familiar.run("printf a > a.txt")).toMatchObject({ exitCode: 0 });
  expect(await heldBlobBytes(familiar)).toBe(BUDDY_WORKSPACE_CAPS["blob-bytes"]);

  // A byte the owner already stores costs nothing: the same content under another name lands.
  expect(await familiar.run("printf a > copy.txt")).toMatchObject({ exitCode: 0 });
  const full = await familiar.history();

  expect(await familiar.run("printf b > b.txt")).toMatchObject({ exitCode: HOST_REFUSED_EXIT });
  expect(await familiar.history()).toStrictEqual(full);
  expect(await heldBlobBytes(familiar)).toBe(BUDDY_WORKSPACE_CAPS["blob-bytes"]);
});
