// @subject packages/db/src/migrations/0042_rebuild-stamp-defaults-and-drawn-numbers.sql
import { createDb, runMigrations } from "@orb/db";
import { createIdSource } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const NUMBER_BACKFILL_MIGRATION = "0042_rebuild-stamp-defaults-and-drawn-numbers";

/**
 * The rebuild that adds `number` must reproduce the order the drawings were MADE in, which for rows drawn in the same
 * millisecond is insertion order and nothing else. The asset ids are chosen so an asset-id tiebreak ranks them the
 * other way round: a wrong tiebreak swaps the two labels the user reads, and no other case can see it because every
 * other pair differs by `created_at` alone.
 */
test("the drawn-sheet rebuild numbers same-millisecond drawings by the order they were inserted", async () => {
  await using previousChain = await migrationsBefore(NUMBER_BACKFILL_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previousChain.path);
  const ids = createIdSource(createSeededIds().next);
  const owner = await seedPriorUser(db, ids);
  // Listed in the order the drawing flow would have stored them, so the LEXICALLY LARGER asset id is the older one.
  const older = "asset_00000000000000000000000002";
  const newer = "asset_00000000000000000000000001";
  const latest = "asset_00000000000000000000000003";
  // Only the columns the chain this case starts from has: `kind` arrives with a later migration.
  await db.run(sql`insert into assets (id, owner_id, mime, size, hash) values
    (${older}, ${owner.id}, 'image/png', 1, 'older'),
    (${newer}, ${owner.id}, 'image/png', 1, 'newer'),
    (${latest}, ${owner.id}, 'image/png', 1, 'latest')`);
  // The prior chain has no `number` column: the two tie on the millisecond, and the third settles the sequence's end.
  await db.run(sql`insert into buddy_drawn_sheets (owner_user_id, sheet_asset_id, created_at) values
    (${owner.id}, ${older}, 1000),
    (${owner.id}, ${newer}, 1000),
    (${owner.id}, ${latest}, 1001)`);

  await runMigrations(db, SHIPPED_MIGRATIONS);

  const numbered = await db.all<{ readonly sheetAssetId: string; readonly number: number }>(
    sql`select sheet_asset_id as sheetAssetId, number from buddy_drawn_sheets order by number`,
  );
  expect(numbered).toStrictEqual([
    { sheetAssetId: older, number: 1 },
    { sheetAssetId: newer, number: 2 },
    { sheetAssetId: latest, number: 3 },
  ]);
});
