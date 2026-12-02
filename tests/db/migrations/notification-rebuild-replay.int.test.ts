// @subject packages/db/src/migrations/0042_rebuild-stamp-defaults-and-drawn-numbers.sql
// @subject packages/db/src/migrations/0043_notifications-truncated.sql
import { assertReferentialIntegrity, createDb, notifications, runMigrations } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const STAMP_DEFAULTS_MIGRATION = "0042_rebuild-stamp-defaults-and-drawn-numbers";

/**
 * 0042 rebuilds `notifications` to drop the stored stamp default, then 0043 rebuilds it again to widen the type list.
 * A copy that names a missing column, drops one it has, or leans on the default it just removed is silent loss the
 * live-schema suites cannot see.
 */
test("the stamp-defaults rebuild keeps every stored notification and keeps refusing an unknown type", async () => {
  await using previousChain = await migrationsBefore(STAMP_DEFAULTS_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previousChain.path);
  const ids = createIdSource(createSeededIds().next);
  const recipient = await seedPriorUser(db, ids);
  const read = ids.typeId(ID_PREFIX.notification);
  const unread = ids.typeId(ID_PREFIX.notification);
  // Both rebuilds in this replay add and drop no column, so the fixture names every column once. The stamps are stated
  // because the chain this case starts from still carries a stored wall-clock default the fixture must not lean on.
  await db.run(sql`insert into notifications (id, recipient_user_id, type, payload, seq, read_at, dismissed_at, created_at) values
    (${read}, ${recipient.id}, 'invite', '{"type":"invite","chatId":"chat_1"}', 7, 1700, 1800, 1000),
    (${unread}, ${recipient.id}, 'buddy-model-unreachable', '{}', 8, NULL, NULL, 1001)`);
  const before = await db.select().from(notifications).orderBy(notifications.seq);
  expect(before.map((row) => row.type)).toEqual(["invite", "buddy-model-unreachable"]);

  await runMigrations(db, SHIPPED_MIGRATIONS);

  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  expect(await db.select().from(notifications).orderBy(notifications.seq)).toEqual(before);
  // 0043 widens the type CHECK, and the rebuilt table must read from that widened list rather than 0042's.
  await db.run(sql`insert into notifications (id, recipient_user_id, type, payload, seq, created_at) values
    (${ids.typeId(ID_PREFIX.notification)}, ${recipient.id}, 'buddy-build-truncated', '{}', 9, 1002)`);
  // Positive control: the rewritten CHECK still refuses a type outside the widened list.
  await expect(
    db.run(sql`insert into notifications (id, recipient_user_id, type, payload, seq, created_at) values
      (${ids.typeId(ID_PREFIX.notification)}, ${recipient.id}, 'not-a-notification', '{}', 10, 1003)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "check");
  // The per-recipient cursor's unique index was recreated with the table.
  await expect(
    db.run(sql`insert into notifications (id, recipient_user_id, type, payload, seq, created_at) values
      (${ids.typeId(ID_PREFIX.notification)}, ${recipient.id}, 'invite', '{}', 7, 1004)`),
  ).rejects.toSatisfy((error) => isConstraintViolation(error)?.kind === "unique");
});
