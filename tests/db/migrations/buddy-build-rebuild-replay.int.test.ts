// @subject packages/db/src/buddy/migrations/0002_buddy-build-stamp.sql
// @subject packages/db/src/buddy/schema.ts
import { assertReferentialIntegrity, createBuddyDb, runMigrations } from "@orb/db";
import { buddyBuilds } from "@orb/db/buddy-schema";
import { isConstraintViolation } from "@orb/db/query";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownBuddyDb, SHIPPED_BUDDY_MIGRATIONS } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";

const BUDDY_BUILD_STAMP_MIGRATION = "0002_buddy-build-stamp";

/**
 * 0002 rebuilds `buddy_builds` to drop `created_at`'s stored default, then 0003 rebuilds it again to widen the outcome
 * list. A copy that re-defaults the stamp, loses a nullable ending column, or leaves a CHECK naming the pre-rename table
 * would fail here, and none of those losses is visible to a live-schema suite.
 */
test("the build-stamp rebuild keeps every stored buddy build and both of its ending constraints", async () => {
  await using previousChain = await migrationsBefore(BUDDY_BUILD_STAMP_MIGRATION, SHIPPED_BUDDY_MIGRATIONS);
  using opened = ownBuddyDb(await createBuddyDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previousChain.path);
  const ids = createIdSource(createSeededIds().next);
  const owner = ids.userId();
  const agent = ids.userId();
  const snapshot = ids.typeId(ID_PREFIX.buddySnapshot);
  const branch = ids.typeId(ID_PREFIX.buddyBranch);
  // The buddy file has no users table, so the owner and agent ids are plain text here. The chain this case starts from
  // holds every column the rebuild copies, and the stamps are stated because a stored wall-clock default is not a value.
  await db.run(sql`insert into buddy_snapshots (id, owner_user_id, agent_user_id, message, author_user_id, created_at) values
    (${snapshot}, ${owner}, ${agent}, 'start', ${owner}, 900)`);
  await db.run(sql`insert into buddy_branches (id, owner_user_id, agent_user_id, name, head_snapshot_id, created_at, updated_at) values
    (${branch}, ${owner}, ${agent}, 'main', ${snapshot}, 900, 900)`);
  await db.run(sql`insert into buddy_builds (workload_id, owner_user_id, agent_user_id, branch_id, start_seq, ordinal, preamble, outcome, ended_at, created_at) values
    (${ids.typeId(ID_PREFIX.workload)}, ${owner}, ${agent}, ${branch}, 3, 0, 'preamble', 'asked', 5000, 1111),
    (${ids.typeId(ID_PREFIX.workload)}, ${owner}, ${agent}, ${branch}, 6, 1, 'preamble two', NULL, NULL, 2222)`);
  const before = await db.select().from(buddyBuilds).orderBy(buddyBuilds.ordinal);
  expect(before.map((row) => row.createdAt)).toEqual([1111, 2222]);

  await runMigrations(db, SHIPPED_BUDDY_MIGRATIONS);

  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  // A rebuild that re-defaulted the stamp instead of copying it would stamp these rows with the host clock, not 1111.
  expect(await db.select().from(buddyBuilds).orderBy(buddyBuilds.ordinal)).toEqual(before);
  // 0003 widens the outcome CHECK, and the rebuilt table must read from that widened list.
  await db.run(sql`insert into buddy_builds (workload_id, owner_user_id, agent_user_id, branch_id, start_seq, ordinal, preamble, outcome, ended_at, created_at) values
    (${ids.typeId(ID_PREFIX.workload)}, ${owner}, ${agent}, ${branch}, 9, 2, 'preamble three', 'truncated', 6000, 3333)`);
  // Positive control: the rewritten ended check still refuses an outcome without its end stamp.
  await expect(
    db.run(sql`insert into buddy_builds (workload_id, owner_user_id, agent_user_id, branch_id, start_seq, ordinal, preamble, outcome, ended_at, created_at) values
      (${ids.typeId(ID_PREFIX.workload)}, ${owner}, ${agent}, ${branch}, 12, 3, 'preamble four', 'failed', NULL, 3334)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "check");
  // The table's own unique index on (branch, ordinal) was recreated with it.
  await expect(
    db.run(sql`insert into buddy_builds (workload_id, owner_user_id, agent_user_id, branch_id, start_seq, ordinal, preamble, outcome, ended_at, created_at) values
      (${ids.typeId(ID_PREFIX.workload)}, ${owner}, ${agent}, ${branch}, 15, 0, 'preamble five', 'failed', 7000, 3335)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "unique");
});
