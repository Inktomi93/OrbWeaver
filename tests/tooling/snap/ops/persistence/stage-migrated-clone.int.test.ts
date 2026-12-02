// @subject tooling/src/snap/ops/stage-source.ts
// The source runs a pre-migration schema where production verbs cannot run, so its rows are built directly, against the
// baseline the chain starts from (`0000_baseline`) rather than the live schema the clone later reaches.
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDb, localPath, pendingMigrations, runMigrations } from "@orb/db";
import { createIdSource } from "@orb/kit/ids";
import { resolveDataLayout } from "@orb/server/foundation/data-layout";
import { createCas } from "@orb/server/infra/storage/cas";
import { createSeededIds } from "@orb/testkit/iso";
import { createTestLogger, ownFileDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { expect, test } from "@orb/testkit/tooling";
import { z } from "zod";
import { cloneMigratedStageDb } from "../../../../../tooling/src/snap/ops/stage-source.ts";

/** The chain's first migration: the schema the source's rows are built against. A column a later migration adds is
 *  absent here until that migration runs, so the source's user is seeded through the columns this cut holds. */
const SOURCE_BASELINE_TAG = "0000_baseline";

async function olderSource(
  parent: string,
  divergent = false,
): Promise<{
  readonly layout: ReturnType<typeof resolveDataLayout>;
  readonly user: Awaited<ReturnType<typeof seedPriorUser>>;
  readonly bytes: Buffer;
  readonly asset: Awaited<ReturnType<ReturnType<typeof createCas>["putBytes"]>>;
}> {
  const migrations = join(parent, "older-migrations");
  await mkdir(join(migrations, "meta"), { recursive: true });
  const journal = z
    .object({
      version: z.string(),
      dialect: z.string(),
      entries: z.array(z.object({ idx: z.number(), version: z.string(), when: z.number(), tag: z.string(), breakpoints: z.boolean() })),
    })
    .parse(JSON.parse(await readFile(join(SHIPPED_MIGRATIONS, "meta/_journal.json"), "utf8")));
  const baseline = journal.entries.findIndex((entry) => entry.tag === SOURCE_BASELINE_TAG);
  if (baseline < 0) {
    throw new Error(`the shipped chain has no ${SOURCE_BASELINE_TAG} to cut the source at`);
  }
  await writeFile(join(migrations, "meta/_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.slice(0, baseline + 1) }));
  const baselineSql = join(migrations, `${SOURCE_BASELINE_TAG}.sql`);
  await copyFile(join(SHIPPED_MIGRATIONS, `${SOURCE_BASELINE_TAG}.sql`), baselineSql);
  if (divergent) {
    await writeFile(baselineSql, `${await readFile(baselineSql, "utf8")}\n-- divergent fixture baseline\n`);
  }
  const layout = resolveDataLayout({ ["DATA_DIR"]: join(parent, "source") });
  await using held = ownFileDb(await createDb(layout.databaseUrl));
  const source = held.db;
  await runMigrations(source, migrations);
  // Seed through the columns the baseline holds: `seedUser` writes every live column, and `external_issuer` arrives only
  // with the migration this clone later runs.
  const user = await seedPriorUser(source, createIdSource(createSeededIds().next), {
    role: "owner",
    passwordHash: "opaque-source-bound-password-hash",
  });
  const bytes = Buffer.from("existing synthetic asset bytes");
  const asset = await createCas(layout.assets, createTestLogger()).putBytes(user.id, bytes, user.createdAt);
  expect(await pendingMigrations(source, SHIPPED_MIGRATIONS)).not.toEqual([]);
  return { layout, user, bytes, asset };
}

test("a supported older source is migrated before current-schema scrubbing while preserving owner and assets", { tags: "slow" }, async ({ scratch }) => {
  const source = await olderSource(scratch);
  const path = localPath(source.layout.databaseUrl);
  if (path === undefined) {
    throw new Error("migration fixture source must be local");
  }
  const before = await readFile(path);
  const target = resolveDataLayout({ ["DATA_DIR"]: join(scratch, "clone") });
  await cloneMigratedStageDb(path, { databaseUrl: target.databaseUrl, assetsDir: target.assets });
  {
    await using held = ownFileDb(await createDb(target.databaseUrl));
    const clone = held.db;
    expect(await pendingMigrations(clone, SHIPPED_MIGRATIONS)).toEqual([]);
    using native = new DatabaseSync(localPath(target.databaseUrl) ?? "");
    expect(native.prepare("SELECT id,handle,role,password_hash AS passwordHash FROM users").all()).toEqual([
      { id: source.user.id, handle: source.user.handle, role: source.user.role, passwordHash: null },
    ]);
    expect(native.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(Buffer.from(await createCas(target.assets, createTestLogger()).read(source.user.id, source.asset.hash)).equals(source.bytes)).toBe(true);
  }
  expect((await readFile(path)).equals(before)).toBe(true);
});

test("a divergent recorded baseline refuses a migrated clone without changing its source or offering a scrubbed fixture", async ({ scratch }) => {
  const source = await olderSource(scratch, true);
  const path = localPath(source.layout.databaseUrl);
  if (path === undefined) {
    throw new Error("migration fixture source must be local");
  }
  const before = await readFile(path);
  const target = resolveDataLayout({ ["DATA_DIR"]: join(scratch, "refused") });
  await expect(cloneMigratedStageDb(path, { databaseUrl: target.databaseUrl, assetsDir: target.assets })).rejects.toMatchObject({
    code: "boot_migration_diverged",
  });
  expect((await readFile(path)).equals(before)).toBe(true);
});
