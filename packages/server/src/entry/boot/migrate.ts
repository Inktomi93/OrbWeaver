// `createRequire`, not `import.meta.resolve` — the latter is unsupported under the vitest module runner.
// The main database and the buddy database (D363) each run the same step over their own migration chain.

import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { BuddyDb, DatabaseFile, Db } from "@orb/db";
import { assertReferentialIntegrity, backupBeforeMigrate, checkBaseline, pendingMigrations, pruneDbBackups, runMigrations } from "@orb/db";
import { DomainOperationError } from "@orb/kit/errors";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import { logRegexTwoAxisReport, readRegexTwoAxisReport } from "./report-regex-two-axis.ts";

const HASH_LOG_PREFIX = 12;

// Each chain's folder under the `@orb/db` source root.
const MAIN_CHAIN = ["migrations"] as const;
const BUDDY_CHAIN = ["buddy", "migrations"] as const;

/** Resolve a drizzle migrations folder shipped inside `@orb/db`, independent of the process cwd. */
function resolveMigrationsFolder(chain: readonly string[]): string {
  const req = createRequire(import.meta.url);
  return join(dirname(req.resolve("@orb/db")), ...chain);
}

interface FileMigrateDeps<TDb extends DatabaseFile> {
  readonly logger: Logger;
  readonly db: TDb;
  /** The database URL — backed up aside (file: URLs only; `:memory:`/not-yet-created is a no-op) before migrating. */
  readonly databaseUrl: string;
  /** Where the pre-migrate copies and their `.keep` pins live; the retention sweep reads the same dir. */
  readonly backupDir: string;
  /** Override the resolved migrations folder (tests). */
  readonly migrationsFolder?: string;
}

export type MigrateDeps = FileMigrateDeps<Db>;

interface FileStepHooks {
  readonly beforeMigrate: (pending: readonly string[]) => Promise<void>;
  readonly afterMigrate: () => Promise<void>;
}

const NO_HOOKS: FileStepHooks = { beforeMigrate: () => Promise.resolve(), afterMigrate: () => Promise.resolve() };

/**
 * Baseline drift check → backup (only if this boot will CHANGE the file) → migrate → referential-integrity assert →
 * backup retention sweep. Any failure throws, aborting boot. A `regenerated` baseline — the file recorded a migration
 * that is not in the shipped chain — is boot-FATAL: schema changes ship as forward migrations (D163), and boot never
 * resets a database.
 *
 * The backup is conditional because the overwhelmingly common boot is a NO-OP one (every dev-stack /
 * lane restart re-runs this step with nothing pending) and each backup is a full copy of the db — the
 * unconditional copy grew `data/` to 3.2k backups / 150GB. The backup-before-change guarantee is
 * unchanged: a pending migration still copies aside first. `checkBaseline`/`pendingMigrations` are
 * read-only, so running them first cannot be the change the backup is meant to protect.
 */
async function migrateFile(deps: FileMigrateDeps<DatabaseFile>, folder: string, hooks: FileStepHooks): Promise<void> {
  const baseline = await checkBaseline(deps.db, folder);
  // The refusal comes BEFORE the backup: a boot that is going to abort has no db change to protect, and each
  // backup is a full copy.
  if (baseline.status === "regenerated") {
    throw new DomainOperationError(
      "boot_migration_diverged",
      `boot/migrate: the database at ${folder} recorded migration ${baseline.appliedHash.slice(0, HASH_LOG_PREFIX)}…, which is in no entry of the shipped migration chain (newest: ${baseline.currentHash.slice(0, HASH_LOG_PREFIX)}…) — refusing to auto-wipe it. An applied migration is never edited or deleted; ship a forward incremental migration instead (a squash-reset would destroy live data).`,
    );
  }
  const pending = await pendingMigrations(deps.db, folder);
  const willChange = pending.length > 0;
  await hooks.beforeMigrate(pending);
  if (willChange) {
    const backupPath = await backupBeforeMigrate(deps.db, deps.databaseUrl, deps.backupDir);
    if (backupPath !== undefined) {
      getLog(deps.logger).info({ backupPath }, "boot/migrate: backed up db before migrating");
    }
  }
  await runMigrations(deps.db, folder);
  await assertReferentialIntegrity(deps.db);
  getLog(deps.logger).info({ folder }, "boot/migrate: migrations applied; referential integrity verified");
  await hooks.afterMigrate();
  // Retention runs only on the boots that took a backup — a no-op boot touches the db directory not at all.
  if (willChange) {
    const pruned = pruneDbBackups(deps.databaseUrl, deps.backupDir);
    if (pruned.length > 0) {
      getLog(deps.logger).info({ pruned: pruned.length }, "boot/migrate: pruned stale db backups");
    }
  }
}

/** Boot step for the main database: {@link migrateFile} plus the regex two-axis report around its migration. */
export async function runBootMigrations(deps: MigrateDeps): Promise<void> {
  let regexTwoAxis: Awaited<ReturnType<typeof readRegexTwoAxisReport>> | undefined;
  await migrateFile(deps, deps.migrationsFolder ?? resolveMigrationsFolder(MAIN_CHAIN), {
    beforeMigrate: async (pending) => {
      regexTwoAxis = await readRegexTwoAxisReport(deps.db, pending);
    },
    afterMigrate: async () => {
      if (regexTwoAxis !== undefined) {
        await logRegexTwoAxisReport(getLog(deps.logger), deps.db, regexTwoAxis);
      }
    },
  });
}

/** Boot step for the buddy database: the same {@link migrateFile} over its own chain, backed up beside the main file. */
export async function runBuddyBootMigrations(deps: FileMigrateDeps<BuddyDb>): Promise<void> {
  await migrateFile(deps, deps.migrationsFolder ?? resolveMigrationsFolder(BUDDY_CHAIN), NO_HOOKS);
}
