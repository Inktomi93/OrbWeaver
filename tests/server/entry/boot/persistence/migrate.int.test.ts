// Persistence: the boot migration step on a real file database. Its subject is what a boot leaves on disk: the
// pre-migration copy, the journal, the retained history and the rows. Pre-migration databases come from the shipped chain cut before a migration.
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Db } from "@orb/db";
import {
  backupBeforeMigrate,
  buddyDatabaseUrl,
  checkBaseline,
  createBuddyDb,
  createDb,
  listBackupFiles,
  localPath,
  messageVariants,
  pendingMigrations,
  runMigrations,
} from "@orb/db";
import { isBackupFileName, KEEP_DAILY_BACKUPS, KEEP_RECENT_BACKUPS } from "@orb/db/backup-names";
import { MS_PER_DAY, MS_PER_SECOND } from "@orb/kit/time";
import { runBootMigrations, runBuddyBootMigrations } from "@orb/server/entry/boot";
import { expect, test } from "@orb/testkit/node";
import type { OwnedDb } from "@orb/testkit/node/composed";
import { createTestLogger, migrationsBeforeLatest, ownBuddyDb, ownDb, SHIPPED_BUDDY_MIGRATIONS, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedMessageRow } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const DB_NAME = "orb.db";
const CONTENT = "committed-in-wal";

interface Layout {
  readonly path: string;
  readonly url: string;
  readonly backupDir: string;
  readonly dir: string;
}

function layoutIn(dir: string): Layout {
  const path = join(dir, DB_NAME);
  return { path, url: pathToFileURL(path).href, backupDir: join(dir, "backups"), dir };
}

function boot(db: Db, where: Layout, over: { readonly backupDir?: string } = {}): Promise<void> {
  return runBootMigrations({ db, logger: createTestLogger(), databaseUrl: where.url, backupDir: over.backupDir ?? where.backupDir });
}

const backupsIn = (dir: string): readonly string[] => (statSync(dir, { throwIfNoEntry: false }) === undefined ? [] : listBackupFiles(dir, DB_NAME));

/** A file database one migration behind the shipped chain, holding a message whose commit still sits in the WAL. */
async function previousChainDb(where: Layout, previous: string): Promise<OwnedDb> {
  using construction = new DisposableStack();
  // biome-ignore lint/nursery/useDisposables: construction.use registers disposal; construction.move transfers it to the caller's using.
  const owned = construction.use(ownDb(await createDb(where.url)));
  await runMigrations(owned.db, previous);
  await seedMessageRow(owned.db, { content: CONTENT });
  expect(statSync(`${where.path}-wal`).size).toBeGreaterThan(0);
  construction.move();
  return owned;
}

const contents = async (db: Db): Promise<readonly string[]> =>
  (await db.select({ content: messageVariants.content }).from(messageVariants)).map((row) => row.content);

test("a fresh boot migrates to the shipped chain with a backup in the backup dir, and a boot with nothing pending takes none", async ({ importStagingDir }) => {
  const where = layoutIn(importStagingDir);
  using opened = ownDb(await createDb(where.url));
  const db = opened.db;
  await boot(db, where);
  expect((await checkBaseline(db, SHIPPED_MIGRATIONS)).status).toBe("current");
  expect(await pendingMigrations(db, SHIPPED_MIGRATIONS)).toEqual([]);
  expect(await db.get(sql`PRAGMA foreign_keys`)).toEqual({ ["foreign_keys"]: 1 });
  const first = backupsIn(where.backupDir);
  expect(first).toHaveLength(1);
  expect(backupsIn(where.dir)).toEqual([]);

  await boot(db, where);
  expect(backupsIn(where.backupDir)).toEqual(first);
  expect((await checkBaseline(db, SHIPPED_MIGRATIONS)).status).toBe("current");
});

test("the pre-migration backup restores a commit still in the WAL, from before the migration ran", async ({ importStagingDir }) => {
  await using previous = await migrationsBeforeLatest();
  const where = layoutIn(importStagingDir);
  using chain = await previousChainDb(where, previous.path);
  const db = chain.db;
  expect(await pendingMigrations(db, SHIPPED_MIGRATIONS)).not.toEqual([]);
  await boot(db, where);
  expect(await pendingMigrations(db, SHIPPED_MIGRATIONS)).toEqual([]);

  const [name, ...others] = backupsIn(where.backupDir);
  expect(others).toEqual([]);
  using opened = ownDb(await createDb(pathToFileURL(join(where.backupDir, name ?? "missing-backup")).href));
  const backup = opened.db;
  expect(await backup.get(sql`PRAGMA integrity_check`)).toEqual({ ["integrity_check"]: "ok" });
  expect(await contents(backup)).toEqual([CONTENT]);
  // The copy predates the boot's migration, so restoring it is a real rollback.
  expect(await pendingMigrations(backup, SHIPPED_MIGRATIONS)).not.toEqual([]);
});

test("a backup that cannot be taken aborts the boot before the migration, and the retry with room migrates", async ({ importStagingDir }) => {
  await using previous = await migrationsBeforeLatest();
  const where = layoutIn(importStagingDir);
  using chain = await previousChainDb(where, previous.path);
  const db = chain.db;
  // A regular file where the backup dir's parent must be: the copy cannot be written.
  writeFileSync(join(where.dir, "blocker"), "not a directory");
  const blocked = join(where.dir, "blocker", "backups");
  await expect(boot(db, where, { backupDir: blocked })).rejects.toMatchObject({ code: "ENOTDIR" });
  expect(await pendingMigrations(db, SHIPPED_MIGRATIONS)).not.toEqual([]);
  expect(await contents(db)).toEqual([CONTENT]);

  // Control: the same database with room for the copy gets past the same step.
  await boot(db, where);
  expect(await pendingMigrations(db, SHIPPED_MIGRATIONS)).toEqual([]);
  expect(backupsIn(where.backupDir)).toHaveLength(1);
});

test("debris at the backup's own path is replaced by a real snapshot instead of wedging every retry", async ({ importStagingDir }) => {
  await using previous = await migrationsBeforeLatest();
  const where = layoutIn(importStagingDir);
  using chain = await previousChainDb(where, previous.path);
  const db = chain.db;
  // The name a boot would give this copy comes from the source's own timestamps; ask production for it.
  const probeDir = join(where.dir, "probe");
  const probe = await backupBeforeMigrate(db, where.url, probeDir);
  const name = backupsIn(probeDir)[0] ?? "missing-backup";
  expect(probe).toBe(join(probeDir, name));
  mkdirSync(where.backupDir, { recursive: true });
  const debris = join(where.backupDir, name);
  writeFileSync(debris, "occupied");

  await boot(db, where);

  expect(await pendingMigrations(db, SHIPPED_MIGRATIONS)).toEqual([]);
  expect(backupsIn(where.backupDir)).toEqual([name]);
  using opened = ownDb(await createDb(pathToFileURL(debris).href));
  const replaced = opened.db;
  expect(await contents(replaced)).toEqual([CONTENT]);
});

test("a boot that migrates keeps the recent budget, one backup per recent day and every pinned copy, and prunes the rest; a boot with nothing pending prunes nothing", async ({
  importStagingDir,
}) => {
  await using previous = await migrationsBeforeLatest();
  const where = layoutIn(importStagingDir);
  using chain = await previousChainDb(where, previous.path);
  const db = chain.db;
  mkdirSync(where.backupDir, { recursive: true });
  const backupName = (stamp: number): string => `${DB_NAME}.backup-${stamp}`;
  const plant = (name: string): void => {
    // A planted copy must be one the sweep recognises, or the retention case proves nothing.
    expect(isBackupFileName(name, DB_NAME)).toBe(true);
    writeFileSync(join(where.backupDir, name), "older backup");
  };
  // One crowded day whose copies outnumber the recent budget, then one copy on each of more older days than the daily budget.
  // Both days sit far before the copy the boot takes now, so that copy is the newest and opens a day of its own.
  const crowdedDay = KEEP_DAILY_BACKUPS * 10 * MS_PER_DAY;
  const crowded = Array.from({ length: KEEP_RECENT_BACKUPS + 3 }, (_, index) => crowdedDay + index * MS_PER_SECOND);
  const older = Array.from({ length: KEEP_DAILY_BACKUPS + 2 }, (_, index) => (index + 1) * MS_PER_DAY);
  const pinnedStamp = older[0] ?? 0;
  for (const stamp of [...crowded, ...older]) {
    plant(backupName(stamp));
  }
  const pin = `${backupName(pinnedStamp)}.keep`;
  plant(pin);
  await boot(db, where);

  const planted = new Set([...crowded, ...older].map(backupName).concat(pin));
  const afterMigrating = backupsIn(where.backupDir);
  const taken = afterMigrating.filter((name) => !planted.has(name));
  expect(taken).toHaveLength(1);
  // The fresh copy spends one recent slot and the crowded day one daily slot, and the crowded day's newest copy is both.
  const keptCrowded = crowded.slice(-(KEEP_RECENT_BACKUPS - 1));
  const keptOlder = older.slice(-(KEEP_DAILY_BACKUPS - 2));
  const expected = [...taken, ...[...keptCrowded, ...keptOlder, pinnedStamp].map(backupName), pin];
  expect(afterMigrating.toSorted()).toEqual(expected.sort());

  // A no-op boot touches the backup dir not at all, so a copy no budget holds survives it.
  const stale = backupName(0);
  plant(stale);
  const beforeNoop = backupsIn(where.backupDir);
  await boot(db, where);
  expect(backupsIn(where.backupDir)).toEqual(beforeNoop);
  expect(beforeNoop).toContain(stale);
});

test("a database that recorded a migration the shipped chain does not hold refuses to boot, and nothing is wiped or copied", async ({ importStagingDir }) => {
  const where = layoutIn(importStagingDir);
  using opened = ownDb(await createDb(where.url));
  const db = opened.db;
  await boot(db, where);
  await seedMessageRow(db, { content: CONTENT });
  // Control: the same database boots again while its record matches the shipped chain.
  await boot(db, where);
  const copies = backupsIn(where.backupDir);

  // What a squashed or edited baseline leaves behind: the recorded migration is in no shipped entry.
  await db.run(sql`UPDATE __drizzle_migrations SET created_at = 0`);
  expect((await checkBaseline(db, SHIPPED_MIGRATIONS)).status).toBe("regenerated");
  // The refusal is the boot's own typed error; a drizzle or SQLite failure from re-applying the chain is not.
  await expect(boot(db, where)).rejects.toMatchObject({ code: "boot_migration_diverged" });

  expect(await contents(db)).toEqual([CONTENT]);
  expect(backupsIn(where.backupDir)).toEqual(copies);
  expect((await checkBaseline(db, SHIPPED_MIGRATIONS)).status).toBe("regenerated");
});

test("the buddy database migrates on its own chain beside the main file, and a boot backs up both under their own names", async ({ importStagingDir }) => {
  const where = layoutIn(importStagingDir);
  const buddyUrl = buddyDatabaseUrl(where.url);
  const buddyName = "orb-buddy.db";
  expect(localPath(buddyUrl)).toBe(join(where.dir, buddyName));
  using main = ownDb(await createDb(where.url));
  using buddy = ownBuddyDb(await createBuddyDb(buddyUrl));
  const bootBoth = async (): Promise<void> => {
    await boot(main.db, where);
    await runBuddyBootMigrations({ db: buddy.db, logger: createTestLogger(), databaseUrl: buddyUrl, backupDir: where.backupDir });
  };
  await bootBoth();

  expect((await checkBaseline(buddy.db, SHIPPED_BUDDY_MIGRATIONS)).status).toBe("current");
  expect(await pendingMigrations(buddy.db, SHIPPED_BUDDY_MIGRATIONS)).toEqual([]);
  // One copy each, and neither set's retention pattern claims the other's.
  const mainCopies = backupsIn(where.backupDir);
  const buddyCopies = listBackupFiles(where.backupDir, buddyName);
  expect(mainCopies).toHaveLength(1);
  expect(buddyCopies).toHaveLength(1);
  expect(buddyCopies[0]?.startsWith(`${buddyName}.backup-`)).toBe(true);

  await bootBoth();
  expect(backupsIn(where.backupDir)).toEqual(mainCopies);
  expect(listBackupFiles(where.backupDir, buddyName)).toEqual(buddyCopies);
});
