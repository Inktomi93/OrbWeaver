// @subject packages/db/src/schema/workloads.ts
import { assertReferentialIntegrity, createDb, runMigrations, workloadSchedules, workloads } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { getTableColumns, sql } from "drizzle-orm";

const REBUILD_KIND_MIGRATION = "0009_assets-rebuild-index-kind-checks";
const REBUILD_KIND = "assets-rebuild-index";

test("the kind migration keeps every stored workload and schedule, and admits the rebuild kind in both tables", async () => {
  await using previousChain = await migrationsBefore(REBUILD_KIND_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previousChain.path);
  const ids = createIdSource(createSeededIds().next);
  const owner = await seedPriorUser(db, ids);
  const finishedId = ids.typeId(ID_PREFIX.workload);
  const activeId = ids.typeId(ID_PREFIX.workload);
  const scheduleId = ids.typeId(ID_PREFIX.workloadSchedule);
  // Database-subject input names every stamp: the shipped chain removed the SQL defaults so the host's clock
  // supplies them (4373), and a replay starting from THIS schema must not lean on a default that no longer exists.
  await db.run(sql`insert into workloads (id, kind, owner_id, funder_user_id, admission_system, status, mode, scheduled_at, created_at, updated_at) values
    (${finishedId}, 'assets-gc', ${owner.id}, ${owner.id}, 0, 'succeeded', 'bulk', 1000, 1000, 1000),
    (${activeId}, 'assets-fsck', ${owner.id}, ${owner.id}, 0, 'running', 'bulk', 1000, 1000, 1000)`);
  await db.run(sql`insert into workload_schedules (id, owner_id, kind, mode, cadence, next_run_at, created_at, updated_at) values
    (${scheduleId}, ${owner.id}, 'assets-gc', 'bulk', 'weekly', 1000, 1000, 1000)`);
  // Only the columns the chain this case starts from has: a later migration adds `transient`.
  const { transient: _addedLater, ...chainColumns } = getTableColumns(workloads);
  const stored = async (): Promise<readonly unknown[]> => [
    await db.select(chainColumns).from(workloads).orderBy(workloads.id),
    await db.select().from(workloadSchedules).orderBy(workloadSchedules.id),
  ];
  const before = await stored();
  await expect(
    db.run(sql`insert into workload_schedules (id, owner_id, kind, mode, cadence, next_run_at, created_at, updated_at) values
      (${ids.typeId(ID_PREFIX.workloadSchedule)}, ${owner.id}, ${REBUILD_KIND}, 'bulk', 'weekly', 1000, 1000, 1000)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "check");

  await runMigrations(db, SHIPPED_MIGRATIONS);

  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  expect(await stored()).toEqual(before);
  const rebuildId = ids.typeId(ID_PREFIX.workload);
  await db.run(sql`insert into workloads (id, kind, owner_id, funder_user_id, admission_system, status, mode, admission_key, scheduled_at, created_at, updated_at) values
    (${rebuildId}, ${REBUILD_KIND}, ${owner.id}, ${owner.id}, 0, 'queued', 'bulk', 'none', 1000, 1000, 1000)`);
  await db.run(sql`insert into workload_schedules (id, owner_id, kind, mode, cadence, next_run_at, created_at, updated_at) values
    (${ids.typeId(ID_PREFIX.workloadSchedule)}, ${owner.id}, ${REBUILD_KIND}, 'bulk', 'weekly', 1000, 1000, 1000)`);
  // The single-active bulk lock survived the table rebuild: a second active run of the kind is refused.
  await expect(
    db.run(sql`insert into workloads (id, kind, owner_id, funder_user_id, admission_system, status, mode, admission_key, scheduled_at, created_at, updated_at) values
      (${ids.typeId(ID_PREFIX.workload)}, ${REBUILD_KIND}, ${owner.id}, ${owner.id}, 0, 'running', 'bulk', 'none', 1000, 1000, 1000)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "unique");
  // The stamps are named so this row reaches the KIND check rather than failing a NOT NULL first (4373 removed their
  // SQL defaults, so the host supplies time and a fixture must too).
  await expect(
    db.run(sql`insert into workloads (id, kind, mode, scheduled_at, created_at, updated_at) values
      (${ids.typeId(ID_PREFIX.workload)}, 'not-a-kind', 'bulk', 1000, 1000, 1000)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "check");
});
