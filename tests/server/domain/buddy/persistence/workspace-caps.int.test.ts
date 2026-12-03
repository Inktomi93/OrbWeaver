// A familiar's workspace database holds at most `BUDDY_WORKSPACE_CAPS` of each kind per user: snapshots, file entries,
// sessions and stored blob bytes. A write the familiar makes past a cap is refused and stores nothing, one write that
// lands exactly at the cap is kept, and the user's own answers still land past the snapshot cap. Deleting a session
// frees the snapshots and stored files no other session reaches, so a familiar at a cap builds again, and a backup restore
// past a cap is refused by name. Storage-subject suite:
// a cap is reached only by seeding rows no single production write can make in a test's time, so each case seeds its
// owner up to the edge and then drives the production write. Red: a write past a cap is stored, or a delete frees nothing.
// @subject packages/server/src/domain/buddy/persistence/workspace.ts
// @subject packages/server/src/domain/buddy/substrate/history.ts
// @subject packages/server/src/domain/buddy/verbs/run-workbench.ts
// @subject packages/server/src/domain/buddy/verbs/portability.ts

import type { BuddyWorkspaceCap } from "@orb/contracts/buddy";
import { BUDDY_WORKSPACE_CAPS } from "@orb/contracts/buddy";
import { buddyBlobs, buddyBranches, buddySnapshotFiles, buddySnapshots } from "@orb/db/buddy-schema";
import { DomainConflictError } from "@orb/kit/errors";
import type { BuddyBranchId, BuddySnapshotId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, mintTypeId } from "@orb/kit/ids";
import { createSeededIds, forEachNonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshBuddyDb } from "@orb/testkit/node/composed";
import { failOnExportNote } from "@orb/testkit/node/helpers";
import { HOST_REFUSED_EXIT } from "@orb/workbench";
import { count, eq, sql } from "drizzle-orm";
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { commitSnapshots } from "#server/domain/buddy/persistence/workspace.ts";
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

const SEEDED_IDS = createSeededIds();
const CHAIN = "seed-chain-";
const MERGED_SIDE = "seed-merged-side";
const SEED_BLOB_BYTES = 4096;
// Where the seeded fork and installed sessions sit on the chain: the fork above the installed snapshot.
const FORK_AT = 300;
const INSTALLED_AT = 100;
// The id of the chain's `at`th snapshot, built here: a bound number concatenates in SQLite as a real.
const chainId = (at: number): string => `${CHAIN}${String(at)}`;

// A chain of `rows` seeded snapshots the familiar wrote, each the parent of the next, under no session yet.
async function seedChain(familiar: Familiar, rows: number): Promise<void> {
  const { db, ownerUserId, agentUserId } = familiar;
  await db.run(sql`insert into buddy_snapshots (id, owner_user_id, agent_user_id, parent_id, message, kind, author_user_id, created_at)
    with recursive n(i) as (select 1 union all select i + 1 from n where i < ${rows})
    select ${CHAIN} || i, ${ownerUserId}, ${agentUserId}, case when i = 1 then null else ${CHAIN} || (i - 1) end, 'seed', 'build', ${agentUserId}, 0 from n`);
}

// A seeded session named `name` whose head is the chain's `head`th snapshot, or the familiar's root when `head` is 0,
// and which last installed the chain's `installed`th snapshot.
async function seedSession(familiar: Familiar, name: string, at: { readonly head: number; readonly installed?: number }): Promise<BuddyBranchId> {
  const { db, ownerUserId, agentUserId, rootId } = familiar;
  const head = at.head === 0 ? rootId : chainId(at.head);
  const installed = at.installed === undefined ? null : chainId(at.installed);
  const id = mintTypeId(ID_PREFIX.buddyBranch, SEEDED_IDS.next);
  await db.run(sql`insert into buddy_branches (id, owner_user_id, agent_user_id, name, head_snapshot_id, installed_snapshot_id, created_at, updated_at)
    values (${id}, ${ownerUserId}, ${agentUserId}, ${name}, ${head}, ${installed}, 0, 0)`);
  return id;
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

test("deleting a session frees the snapshots and stored bytes no other session reaches, and a capped familiar builds again", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);
  expect(await familiar.run("printf a > a.txt")).toMatchObject({ exitCode: 0 });
  const [head] = await familiar.history();
  // Another user's familiar stores the same file: its rows are its own, and no delete here reaches them.
  const neighbour = await familiarOf(root, held.db);
  expect(await neighbour.run("printf a > a.txt")).toMatchObject({ exitCode: 0 });
  const neighbourHeld = { snapshots: await heldSnapshots(neighbour), bytes: await heldBlobBytes(neighbour) };
  const own = await heldSnapshots(familiar);

  // The chain and one merged side snapshot fill the snapshot cap. The fork's snapshot merges the side snapshot in, and
  // the chain's last snapshot stores a large file of its own and the familiar's `a.txt`.
  const length = BUDDY_WORKSPACE_CAPS.snapshots - own - 1;
  await seedChain(familiar, length);
  await held.db.run(sql`insert into buddy_snapshots (id, owner_user_id, agent_user_id, message, kind, author_user_id, created_at)
    values (${MERGED_SIDE}, ${familiar.ownerUserId}, ${familiar.agentUserId}, 'seed', 'build', ${familiar.agentUserId}, 0)`);
  await held.db.run(sql`update buddy_snapshots set merge_parent_id = ${MERGED_SIDE} where id = ${chainId(FORK_AT)}`);
  await seedBlob(familiar, SEED_BLOB_BYTES);
  await held.db.run(sql`insert into buddy_snapshot_files (snapshot_id, owner_user_id, agent_user_id, path, blob_hash)
    select ${chainId(length)}, owner_user_id, agent_user_id, path, blob_hash from buddy_snapshot_files where snapshot_id = ${head} and path = 'a.txt'
    union all select ${chainId(length)}, ${familiar.ownerUserId}, ${familiar.agentUserId}, 'large.bin', ${SEED_BLOB}`);
  const bulk = await seedSession(familiar, "bulk", { head: length });
  const fork = await seedSession(familiar, "fork", { head: FORK_AT });
  const installed = await seedSession(familiar, "installed", { head: 0, installed: INSTALLED_AT });
  expect(await familiar.run("printf b > b.txt")).toMatchObject({ exitCode: HOST_REFUSED_EXIT });
  const bytes = await heldBlobBytes(familiar);

  // The chain past the fork goes with its session, the large file with it. The fork keeps its line and the side snapshot
  // it merged, and the familiar's `a.txt` stays in its own session.
  await familiar.caller.buddy.deleteSession({ sessionId: bulk });
  expect(await heldSnapshots(familiar)).toBe(own + FORK_AT + 1);
  expect(await heldBlobBytes(familiar)).toBe(bytes - SEED_BLOB_BYTES);
  expect(await familiar.caller.buddy.sessionFiles({ sessionId: familiar.sessionId })).toStrictEqual([{ path: "a.txt", size: 1 }]);
  expect(await familiar.run("printf b > b.txt")).toMatchObject({ exitCode: 0 });

  // The snapshot another session last installed stays with its history until that session goes too.
  await familiar.caller.buddy.deleteSession({ sessionId: fork });
  expect(await heldSnapshots(familiar)).toBe(own + 1 + INSTALLED_AT);
  await familiar.caller.buddy.deleteSession({ sessionId: installed });
  expect(await heldSnapshots(familiar)).toBe(own + 1);
  expect(await familiar.history()).toHaveLength(own + 1);
  expect({ snapshots: await heldSnapshots(neighbour), bytes: await heldBlobBytes(neighbour) }).toStrictEqual(neighbourHeld);
});

test("a commit against a branch the owner no longer holds is refused and stores no snapshot", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);
  // A second session keeps its own root, so the late commit's parent still reads: only its branch is gone.
  const keeper = await familiar.caller.buddy.startSession({ name: "keeper" });
  // The branch is gone, as a delete beside a run leaves it: the commit that runs after has nowhere to land.
  await familiar.caller.buddy.deleteSession({ sessionId: familiar.sessionId });
  const before = await heldSnapshots(familiar);

  const late = {
    id: mintTypeId(ID_PREFIX.buddySnapshot, SEEDED_IDS.next),
    parentId: keeper.headSnapshotId,
    message: "late",
    kind: "build" as const,
    authorUserId: familiar.agentUserId,
    files: new Map<string, string>(),
    blobs: new Map<string, Uint8Array>(),
    at: 1,
  };
  const refused = await commitSnapshots(
    familiar.db,
    { ownerUserId: familiar.ownerUserId, agentUserId: familiar.agentUserId },
    { id: familiar.sessionId, from: familiar.rootId },
    [late],
  ).then(
    () => null,
    (error: unknown) => error,
  );
  expect(refused).toBeInstanceOf(DomainConflictError);
  expect(refused).toMatchObject({ message: BUDDY_MESSAGES.building });
  // No row landed unreferenced: the refused commit wrote nothing at all.
  expect(await heldSnapshots(familiar)).toBe(before);
});

// `rows` seeded sessions, each headed at one seeded snapshot.
async function seedSessions(familiar: Familiar, rows: number): Promise<void> {
  const { db, ownerUserId, agentUserId } = familiar;
  await seedSnapshots(familiar, 1);
  await db.run(sql`insert into buddy_branches (id, owner_user_id, agent_user_id, name, head_snapshot_id, created_at, updated_at)
    with recursive n(i) as (select 1 union all select i + 1 from n where i < ${rows})
    select 'seed-branch-' || i, ${ownerUserId}, ${agentUserId}, 'seed ' || i, 'seed-snapshot-1', 0, 0 from n`);
}

// How a restore case reads one cap's use, seeds `units` of it, and frees one seeded unit again.
interface CapFill {
  readonly held: (familiar: Familiar) => Promise<number>;
  readonly seed: (familiar: Familiar, units: number) => Promise<void>;
  readonly freeOne: (familiar: Familiar) => Promise<void>;
}

const CAP_FILLS: Readonly<Record<BuddyWorkspaceCap, CapFill>> = {
  snapshots: {
    held: heldSnapshots,
    seed: seedSnapshots,
    freeOne: async ({ db }) => {
      await db.run(sql`delete from buddy_snapshots where id = 'seed-snapshot-1'`);
    },
  },
  "file-entries": {
    held: heldFileEntries,
    seed: seedFileEntries,
    freeOne: async ({ db }) => {
      await db.run(sql`delete from buddy_snapshot_files where path = 'f1'`);
    },
  },
  sessions: {
    held: heldSessions,
    seed: seedSessions,
    freeOne: async ({ db }) => {
      await db.run(sql`delete from buddy_branches where id = 'seed-branch-1'`);
    },
  },
  "blob-bytes": {
    held: heldBlobBytes,
    seed: seedBlob,
    freeOne: async ({ db }) => {
      await db.run(sql`update buddy_blobs set bytes = zeroblob(length(bytes) - 1) where hash = ${SEED_BLOB}`);
    },
  },
};

function buddyPort(root: ServerTestHarness): (typeof root.app.portability)[number] {
  const port = root.app.portability.find((entity) => entity.kind === "buddy");
  if (port === undefined) {
    throw new Error("the production graph omitted the buddy portability descriptor");
  }
  return port;
}

// The account's own backup of the familiar's one session, through the production export.
async function sessionBackup(root: ServerTestHarness, familiar: Familiar): Promise<{ readonly filename: string; readonly bytes: Uint8Array }> {
  for await (const file of buddyPort(root).exportAll(familiar.ownerUserId, failOnExportNote)) {
    if (file.filename.includes(familiar.sessionId)) {
      return file;
    }
  }
  throw new Error("the export wrote no part for the session");
}

const isCap = (key: string): key is BuddyWorkspaceCap => Object.hasOwn(BUDDY_WORKSPACE_CAPS, key);

forEachNonEmpty(Object.keys(CAP_FILLS).filter(isCap), "workspace caps", (cap) => {
  test(`a restore that would pass the ${cap} cap is refused by name and writes nothing, and one that lands at it is kept`, CASE, async () => {
    using held = await freshBuddyDb();
    await using root = await createServerHarness({ buddyDb: held.db });
    const familiar = await familiarOf(root, held.db);
    const fill = CAP_FILLS[cap];
    const max = BUDDY_WORKSPACE_CAPS[cap];
    expect(await familiar.run("printf a > a.txt")).toMatchObject({ exitCode: 0 });
    // The session is the account's only one, so what it holds is what its restore adds.
    const adds = await fill.held(familiar);
    const backup = await sessionBackup(root, familiar);
    await familiar.caller.buddy.deleteSession({ sessionId: familiar.sessionId });
    expect(await fill.held(familiar)).toBe(0);
    const restore = async (): Promise<unknown> => await buddyPort(root).importFile(familiar.ownerUserId, backup);

    await fill.seed(familiar, max - adds + 1);
    expect(await restore()).toStrictEqual({
      ok: false,
      error: expect.stringMatching(new RegExp(`^${BUDDY_OP_CODES.workspaceFull}: .*\\b${String(max)}\\b`, "u")),
    });
    expect(await fill.held(familiar)).toBe(max - adds + 1);
    expect(await held.db.select({ id: buddyBranches.id }).from(buddyBranches).where(eq(buddyBranches.id, familiar.sessionId))).toStrictEqual([]);

    await fill.freeOne(familiar);
    expect(await restore()).toStrictEqual({ ok: true, created: true });
    expect(await fill.held(familiar)).toBe(max);
  });
});

test("a session part the account already holds restores nothing at the sessions cap, where it adds no branch", CASE, async () => {
  using held = await freshBuddyDb();
  await using root = await createServerHarness({ buddyDb: held.db });
  const familiar = await familiarOf(root, held.db);
  const backup = await sessionBackup(root, familiar);
  const missing = BUDDY_WORKSPACE_CAPS.sessions - (await heldSessions(familiar));
  await seedSessions(familiar, missing);
  expect(await heldSessions(familiar)).toBe(BUDDY_WORKSPACE_CAPS.sessions);

  // The file names the branch the account holds, so the restore adds no session; the cap must not refuse it.
  expect(await buddyPort(root).importFile(familiar.ownerUserId, backup)).toMatchObject({ ok: true, created: false });
});
