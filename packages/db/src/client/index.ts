// client.ts — the `node:sqlite` connection, the PRAGMA discipline, the migration runner, and the lifecycle helpers.
// This is the ONE place that constructs a connection and owns the FK dance (Tier-1-DB.md esoteric #5 + §5).
// The driver under it is `./driver/` (D-ADR: node-sqlite driver).
//
// The OTel tracing wrapper is INJECTED (`wrap`), never imported: `@orb/db` cannot import `@orb/server`
// (the cake), so `server/observability` passes its wrapper IN at `createDb`. node:fs/node:url are
// sanctioned here for the NON-OPTIONAL pre-migration backup (Tier-1-DB.md "backupBeforeMigrate") and its
// retention sweep (`pruneDbBackups`).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { isPlainObject } from "@orb/kit/guards";
import { MS_PER_DAY } from "@orb/kit/time";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import { createTableRelationsHelpers, extractTablesRelationalConfig, sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
// biome-ignore lint/performance/noNamespaceImport: drizzle needs the whole schema module as `{ schema }` and as `typeof schema` for the Db type — the canonical pattern.
import * as schema from "#schema";
// biome-ignore lint/performance/noNamespaceImport: the buddy database's schema module, passed whole for the same reason.
import * as buddySchema from "../buddy/schema.ts";
import { backupNamePatterns, isBackupFileName, KEEP_DAILY_BACKUPS, KEEP_RECENT_BACKUPS } from "./backup-names.ts";
import { openDbClient } from "./driver/client.ts";
import type { DbClient, DbClientWrap, DbStatement } from "./driver/contract.ts";
import { DbDriverError } from "./driver/errors.ts";
import { NodeSqliteDatabase, NodeSqliteSession } from "./driver/session.ts";
import { databasePath, localPath } from "./local-path.ts";

export type { DbClient, DbClientWrap, DbResultSet, DbStatement } from "./driver/contract.ts";

// The drizzle database `createDb` builds.
type DrizzleDb = NodeSqliteDatabase<typeof schema>;

/** The handle every domain's `context.ts` closes over. The `db` row types come off `typeof schema`.
 *  @remarks `transaction` is left off because `db.transaction` is banned (`.claude/rules/db.md`): the one atomic unit
 *  is `batchMany` from `@orb/db/query`. */
export type Db = Omit<DrizzleDb, "transaction">;

/**
 * The read-only projection of {@link Db} — `select` (the query builder) + `query` (the relational API).
 * Omits every write-capable member (`insert`/`update`/`delete`/`run`/`all`/`get`/`values`/`transaction`/
 * `batch` — several of which can execute arbitrary SQL, not just typed writes). A domain whose context
 * types `db` as `ReadOnlyDb` gets a COMPILE-TIME guarantee it cannot issue a write — `tsc` fails
 * the moment a write call is attempted, closing the gap a prose "read-only" claim can't.
 */
export type ReadOnlyDb = Pick<Db, "select" | "query">;

/** The buddy database's handle: its own file and its own schema (D363), with the same PRAGMA discipline as {@link Db}. */
export type BuddyDb = Omit<NodeSqliteDatabase<typeof buddySchema>, "transaction">;

/** Either database file, for the lifecycle helpers that never touch a table: migrate, back up, check and close. */
export type DatabaseFile = Pick<Db, "run" | "all" | "values">;

// `PRAGMA foreign_keys` reads back 1 when enforcement is ON.
const FK_ENABLED = 1;
const WAL = "wal";

// How long a blocked writer waits for the write lock before `SQLITE_BUSY`.
const BUSY_TIMEOUT_MS = 5000;

// Per-connection tuning, set at every createDb on the one connection the client holds. journal_mode goes
// first — the others assume WAL. busy_timeout matters for writers in other processes (the seed and snap
// tools): without a wait their concurrent write throws SQLITE_BUSY at once instead of retrying for up to 5s.
// synchronous=NORMAL is the safe-under-WAL fsync level; cache_size/mmap_size/temp_store are throughput.
// Readback: mmap_size floors to a page boundary, busy_timeout reads back under the `timeout` column.
const TUNING_PRAGMAS = [
  "journal_mode = WAL",
  `busy_timeout = ${BUSY_TIMEOUT_MS}`,
  "synchronous = NORMAL",
  "cache_size = -1048576",
  "mmap_size = 2147483648",
  "temp_store = MEMORY",
] as const;

// `Db` (the public type) hides the driver client and the whole drizzle class. `createDb` records both here for the
// operations with no `Db` spelling: `close()` on the client, and the migrator, which takes the whole class.
const builtClients = new WeakMap<DatabaseFile, DbClient>();

function clientOf(db: DatabaseFile): DbClient {
  const client = builtClients.get(db);
  if (client === undefined) {
    throw new Error("@orb/db: this handle was not built by createDb");
  }
  return client;
}

// The path a database URL opens; createDb is the boundary that refuses any other URL.
function openPath(url: string): string {
  const path = databasePath(url);
  if (path === undefined) {
    throw new Error("@orb/db: a database URL is a file: URL or :memory:");
  }
  return path;
}

function drizzleOver<TSchema extends Record<string, unknown>>(client: DbClient, fullSchema: TSchema): NodeSqliteDatabase<TSchema> {
  const dialect = new SQLiteAsyncDialect();
  const tables = extractTablesRelationalConfig<ExtractTablesWithRelations<TSchema>>(fullSchema, createTableRelationsHelpers);
  const relational = { fullSchema, schema: tables.tables, tableNamesMap: tables.tableNamesMap };
  return new NodeSqliteDatabase(dialect, new NodeSqliteSession(client, dialect), relational);
}

/**
 * Construct the db. Sets `PRAGMA foreign_keys = ON` + the six-PRAGMA tuning block on the connection AND
 * reads BOTH back — REFUSING to boot if either didn't stick. FK enforcement defaults OFF on SQLite and
 * the schema is FK-dense, so a silent OFF would let orphan writes through; WAL is the durability mode the
 * shutdown checkpoint (`preCloseHousekeeping`) and busy_timeout assume, so a silent fallback to the
 * rollback journal on a `file:` db is a boot-refuse (a `:memory:` db correctly reports `memory` — WAL is
 * file-only, so the readback is only asserted for `file:` URLs). The optional `wrap` decorates the
 * client (OTel) before drizzle binds it.
 */
export function createDb(url: string, wrap?: DbClientWrap): Promise<Db> {
  return openDatabase(url, schema, wrap);
}

/** Construct the buddy database's handle, under the same PRAGMA discipline and readbacks as {@link createDb}. */
export function createBuddyDb(url: string, wrap?: DbClientWrap): Promise<BuddyDb> {
  return openDatabase(url, buddySchema, wrap);
}

async function openDatabase<TSchema extends Record<string, unknown>>(
  url: string,
  fullSchema: TSchema,
  wrap?: DbClientWrap,
): Promise<NodeSqliteDatabase<TSchema>> {
  const openedPath = openPath(url);
  // Auto-create the parent dir for a `file:` db (the default lives under the data root's `db/`).
  // SQLite creates the db file but NOT its parent directory, so a first boot on a fresh checkout
  // would otherwise fail to open `file:./data/db/orbweaver.db`. No-op for `:memory:`.
  const path = localPath(url);
  if (path !== undefined) {
    mkdirSync(dirname(path), { recursive: true });
  }
  const base = openDbClient(openedPath);
  try {
    const client = wrap === undefined ? base : wrap(base);
    await client.execute("PRAGMA foreign_keys = ON");
    const readback = await client.execute("PRAGMA foreign_keys");
    const value = readback.rows[0]?.[0];
    if (value !== FK_ENABLED) {
      throw new Error(
        `@orb/db: PRAGMA foreign_keys did not stick (read back ${JSON.stringify(value)}); refusing to boot — the FK-dense schema requires enforcement ON.`,
      );
    }
    for (const pragma of TUNING_PRAGMAS) {
      await client.execute(`PRAGMA ${pragma}`);
    }
    // WAL is file-only; a `:memory:`/non-file db reports `memory` and that's correct, so only assert on files.
    if (localPath(url) !== undefined) {
      const mode = await client.execute("PRAGMA journal_mode");
      const journalMode = mode.rows[0]?.[0];
      if (journalMode !== WAL) {
        throw new Error(
          `@orb/db: PRAGMA journal_mode did not stick (read back ${JSON.stringify(journalMode)}, expected ${WAL}); refusing to boot — the WAL shutdown checkpoint + busy_timeout wait assume WAL on a file db.`,
        );
      }
    }
    const db = drizzleOver(client, fullSchema);
    builtClients.set(db, client);
    return db;
  } catch (err) {
    base.close();
    throw err;
  }
}

/**
 * Is `path` a COMPLETE sqlite db (i.e. a finished backup), or the debris of an interrupted one? Opens it
 * with a bare client (no pragmas, read-only in effect) and asks SQLite. A SQLite refusal ⇒ not usable.
 */
async function isCompleteBackup(path: string): Promise<boolean> {
  // this asks "does the file read as a complete db?"; `false` is SQLite's answer for
  // an unreadable file. `backupBeforeMigrate` is the only caller: it removes the debris and retries `VACUUM INTO`,
  // and that retry's own failure throws with the cause and aborts boot. Any fault that is not SQLite's refusal rejects.
  let client: DbClient | undefined;
  try {
    client = openDbClient(path);
    const result = await client.execute("PRAGMA quick_check");
    return result.rows[0]?.[0] === "ok";
  } catch (error) {
    if (!(error instanceof DbDriverError)) {
      throw error;
    }
    return false;
  } finally {
    client?.close();
  }
}

/** Remove a backup copy and its sqlite sidecars (a failed `VACUUM INTO` can leave a partial destination). */
function removeBackupFiles(backupPath: string): void {
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${backupPath}${suffix}`, { force: true });
  }
}

/**
 * Snapshot the live db BEFORE migrating (NON-OPTIONAL — `assertReferentialIntegrity` is the only
 * post-migration FK gate, so a corrupting migration must be restorable). `VACUUM INTO` runs through the
 * app connection: unlike copying the main file, its consistent snapshot includes committed WAL pages.
 * The copy lands in `backupDir` (created if absent) as `<db basename>.backup-<stamp>`; the caller owns
 * the directory choice so the backup unit and the live db can sit in sibling directories.
 * No-op for `:memory:` / a not-yet-created db. Returns the backup path, or undefined if none.
 *
 * RETRYABLE BY CONSTRUCTION. The name derives from the source's own mtimes, and `VACUUM INTO`
 * refuses an existing destination — so a failed boot (which writes nothing, leaving the mtimes unchanged)
 * used to compute the identical name, fail identically, and WEDGE BOOT PERMANENTLY, recoverable only by
 * deleting a file nothing told the operator about. The naming stays (`pruneDbBackups` matches
 * `.backup-<digits>` exactly, and a disambiguating suffix would age out of the retention sweep never); what
 * changed is what an existing destination MEANS:
 *  · complete backup of this exact source ⇒ SUCCESS, reused. The source is provably unchanged (its mtimes
 *    are what named the file), so re-copying it would produce a byte-equivalent file. Idempotent.
 *  · anything else (a partial copy from an interrupted vacuum) ⇒ debris, removed, and the vacuum retried.
 * A vacuum that fails cleans up its own partial destination — so the NEXT boot retries from scratch rather
 * than inheriting debris — and throws with the remedy spelled out. Boot stays FATAL on a failed backup
 * (a skipped pre-migration snapshot is worse than a loud refusal); the point is that the refusal is now
 * recoverable rather than permanent.
 */
export async function backupBeforeMigrate(db: DatabaseFile, url: string, backupDir: string): Promise<string | undefined> {
  const path = localPath(url);
  if (path === undefined || !existsSync(path)) {
    return;
  }
  const walPath = `${path}-wal`;
  const stamp = Math.round(Math.max(statSync(path).mtimeMs, existsSync(walPath) ? statSync(walPath).mtimeMs : 0));
  mkdirSync(backupDir, { recursive: true });
  const backupPath = join(backupDir, `${basename(path)}.backup-${stamp}`);
  if (existsSync(backupPath)) {
    if (await isCompleteBackup(backupPath)) {
      return backupPath;
    }
    removeBackupFiles(backupPath);
  }
  try {
    await clientOf(db).execute({ sql: "VACUUM INTO ?", args: [backupPath] });
  } catch (err) {
    removeBackupFiles(backupPath);
    throw new Error(
      `@orb/db: the pre-migrate backup of ${path} to ${backupPath} FAILED (${err instanceof Error ? err.message : String(err)}); boot is aborting rather than migrating an un-backed-up database. The partial copy was removed, so a retry starts clean — free space or fix permissions in ${backupDir} and start again. If it keeps failing, move ${path} aside by hand; nothing has been migrated.`,
      { cause: err },
    );
  }
  return backupPath;
}

// One backup instant: the base copy and/or its sqlite sidecars. `hasBase` false ⇒ orphaned sidecars.
interface BackupGroup {
  readonly files: string[];
  hasBase: boolean;
}

/** The sweep's view of the db directory: the backup groups by stamp, and the stamps a `.keep` marker pins. */
interface BackupInventory {
  readonly groups: Map<number, BackupGroup>;
  readonly pinned: Set<number>;
}

// Regular files only: a directory named like a backup is never a backup.
function backupDirFiles(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

/**
 * Every `<db>.backup-<stamp>` file (+ sidecars) in `dir`, grouped by stamp — the narrow match
 * {@link pruneDbBackups} documents — plus the stamps a `<db>.backup-<stamp>.keep` marker pins.
 * `matchAll` over an anchored `g` pattern rather than `exec`: it yields the single match or nothing, with
 * no `null` branch for the type-aware lint to mis-read.
 */
function collectBackupInventory(dir: string, base: string): BackupInventory {
  const { backupRe, pinRe } = backupNamePatterns(base);
  const groups = new Map<number, BackupGroup>();
  const pinned = new Set<number>();
  for (const name of backupDirFiles(dir)) {
    for (const match of name.matchAll(pinRe)) {
      pinned.add(Number(match[1]));
    }
    for (const match of name.matchAll(backupRe)) {
      const stamp = Number(match[1]);
      const group = groups.get(stamp) ?? { files: [], hasBase: false };
      group.files.push(join(dir, name));
      group.hasBase ||= match[2] === undefined;
      groups.set(stamp, group);
    }
  }
  return { groups, pinned };
}

/**
 * The names (not paths) of every backup copy, sidecar and pin marker for `base` in `dir`, by the same
 * anchored patterns the sweep uses — so a caller relocating a backup set moves exactly what the sweep
 * would later manage, and nothing a neighbouring file's name happens to resemble.
 */
export function listBackupFiles(dir: string, base: string): readonly string[] {
  return backupDirFiles(dir).filter((name) => isBackupFileName(name, base));
}

/**
 * The stamps to KEEP: every PINNED stamp (`PIN_SUFFIX`), plus the {@link KEEP_RECENT_BACKUPS}
 * newest, plus the newest of each of the last {@link KEEP_DAILY_BACKUPS} distinct days. Only stamps with
 * a real base file are candidates — an orphan sidecar group restores nothing, so it is never kept, pinned
 * or not.
 */
function retainedStamps({ groups, pinned }: BackupInventory): ReadonlySet<number> {
  // Newest-first, so the first stamp seen for a day IS that day's newest. The day bucket is
  // floor(epoch-ms / 1 day): TZ-independent and clock-free.
  const stamps = [...groups]
    .filter(([, group]) => group.hasBase)
    .map(([stamp]) => stamp)
    .sort((a, b) => b - a);
  const keep = new Set(stamps.slice(0, KEEP_RECENT_BACKUPS));
  for (const stamp of stamps) {
    if (pinned.has(stamp)) {
      keep.add(stamp);
    }
  }
  const days = new Set<number>();
  for (const stamp of stamps) {
    const day = Math.floor(stamp / MS_PER_DAY);
    if (days.has(day)) {
      continue;
    }
    if (days.size >= KEEP_DAILY_BACKUPS) {
      break;
    }
    days.add(day);
    keep.add(stamp);
  }
  return keep;
}

/**
 * Delete stale `<db>.backup-<epoch>` copies (with their `-wal`/`-shm` sidecars), keeping every PINNED
 * stamp (`PIN_SUFFIX`) plus the {@link KEEP_RECENT_BACKUPS} newest plus the newest of each of the
 * last {@link KEEP_DAILY_BACKUPS} days. Returns the deleted paths. No-op for `:memory:` / non-file URLs.
 * Called by the boot migrate step AFTER a successful migration — never on a no-op boot.
 *
 * This runs at BOOT against a LIVE data directory, so the match is deliberately narrow: an anchored,
 * regex-ESCAPED basename (its `.` separators must not wildcard onto a neighbour), `\d+` for the stamp (so
 * `.backup-`, `.backup-12a`, `.backup-1.zip`, `-shmx` all fall through), only `backupDir` itself, no
 * recursion, and regular FILES only (a directory named like a backup is never touched). A stamp group with
 * no base file is an orphaned sidecar and is always removed — it restores nothing on its own.
 */
export function pruneDbBackups(url: string, backupDir: string): readonly string[] {
  const path = localPath(url);
  if (path === undefined) {
    return [];
  }
  if (!existsSync(backupDir)) {
    return [];
  }
  const inventory = collectBackupInventory(backupDir, basename(path));
  const keep = retainedStamps(inventory);
  const deleted: string[] = [];
  for (const [stamp, group] of inventory.groups) {
    if (keep.has(stamp)) {
      continue;
    }
    for (const file of group.files) {
      rmSync(file, { force: true });
      deleted.push(file);
    }
  }
  return deleted;
}

const MIGRATIONS_TABLE = "__drizzle_migrations";
// The journal row's `created_at` column, by position in the newest-row read below.
const CREATED_AT_COLUMN = 2;

/**
 * Apply every shipped migration newer than the newest one this db recorded, as drizzle's migrator selects them:
 * one transaction holding every pending statement and its `__drizzle_migrations` row. The client's `migrate` runs
 * it with FK enforcement OFF on the CONNECTION: drizzle's 12-step table rebuild DROPs + recreates tables, and with
 * FKs ON a `DROP TABLE parent` silently cascade-DELETEs a populated db. The in-FILE `PRAGMA foreign_keys=OFF` is a
 * no-op, because SQLite ignores the toggle inside a transaction. A failed migration rolls back and still leaves
 * enforcement ON.
 */
export async function runMigrations(db: DatabaseFile, migrationsFolder: string): Promise<void> {
  const table = sql.identifier(MIGRATIONS_TABLE);
  await db.run(sql`CREATE TABLE IF NOT EXISTS ${table} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)`);
  const newest = (await db.values(sql`SELECT id, hash, created_at FROM ${table} ORDER BY created_at DESC LIMIT 1`))[0];
  const statements: DbStatement[] = [];
  for (const migration of readMigrationFiles({ migrationsFolder })) {
    if (newest === undefined || Number(newest[CREATED_AT_COLUMN]) < migration.folderMillis) {
      statements.push(...migration.sql.map((text) => ({ sql: text })));
      statements.push({ sql: `INSERT INTO "${MIGRATIONS_TABLE}" ("hash", "created_at") VALUES(?, ?)`, args: [migration.hash, migration.folderMillis] });
    }
  }
  await clientOf(db).migrate(statements);
}

/**
 * Run `PRAGMA foreign_key_check` AFTER migration; throw on ANY orphan FK row. This is the one runtime FK
 * gate — it catches a drizzle table-rebuild that dropped an FK clause (the exact
 * `pinnedPersonaId→anchorPersonaId` RENAME-doesn't-rewrite-FK bug) and any pre-existing orphan. Called
 * by `entry/boot/migrate.ts` right after `runMigrations`.
 */
export async function assertReferentialIntegrity(db: DatabaseFile): Promise<void> {
  const violations = await db.all(sql`PRAGMA foreign_key_check`);
  if (violations.length > 0) {
    throw new Error(
      `@orb/db: foreign_key_check found ${violations.length} orphan FK row(s) after migration — aborting. First: ${JSON.stringify(violations[0])}`,
    );
  }
}

// The migration-chain drift check. Compares what THIS db recorded in `__drizzle_migrations` (the newest
// `hash` + `created_at` = folderMillis drizzle's own migrator writes) against the identity of EVERY
// shipped migration (sha256 of each `<tag>.sql` + its journal `when`), computed identically to drizzle so
// a byte-identical file compares equal.
//
// MATCH ANY ENTRY, NOT THE NEWEST ONE. Until launch the chain was a single
// regenerated `0000_baseline` and "the newest shipped entry" and "the chain" were the same fact, so this
// compared against `.at(-1)` alone. Post-launch that read is a trap: a db sitting at `0000` with a freshly
// committed `0001` is BEHIND, not diverged, and `.at(-1)` reports it `regenerated` — which the
// boot refuses, so no forward migration could ever be applied. A db whose newest
// applied migration IS one of the shipped entries is `current` on this axis; `pendingMigrations` owns
// the orthogonal "is there anything left to apply" question and drizzle's migrator applies it.
//
// `regenerated` therefore now means: this db applied a migration that is in no shipped entry — an applied
// `.sql` was edited or deleted (pre-launch that was the routine baseline squash; post-launch it is the
// thing that must never happen, because drizzle would RE-APPLY over existing tables and die on "table
// already exists"). `entry/boot/migrate.ts` reads this and refuses a `regenerated` database.
type BaselineCheck =
  | { readonly status: "fresh" }
  | { readonly status: "current" }
  | { readonly status: "regenerated"; readonly appliedHash: string; readonly currentHash: string };

/** The most-recently-applied migration's (hash, folderMillis), or undefined when `__drizzle_migrations`
 *  doesn't exist / has no rows (a fresh db). Columns are read off a `Record` (not typed literals) to
 *  sidestep the biome⇄tsc snake_case literal-key friction. */
async function readAppliedBaseline(db: DatabaseFile): Promise<{ hash: string; folderMillis: number } | undefined> {
  const present = await db.all<Record<string, unknown>>(sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'`);
  if (present.length === 0) {
    return;
  }
  const rows = await db.all<Record<string, unknown>>(sql`SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at DESC LIMIT 1`);
  const row = rows[0];
  if (row === undefined) {
    return;
  }
  return { hash: typeof row["hash"] === "string" ? row["hash"] : JSON.stringify(row["hash"]), folderMillis: Number(row["created_at"]) };
}

// The migrations journal drizzle itself reads: one `{ when, tag }` per migration file, in apply order.
//
// VALIDATED, not cast. This used to trust `JSON.parse` as the entry shape outright, so a
// truncated or hand-edited journal produced entries whose `when` was `undefined` — and every comparison
// against it (`entry.when > applied.folderMillis`) is then silently `false`, which reads as "no pending
// migrations" rather than as a broken journal. Both consumers below decide whether the DEV DB gets
// migrated (and therefore dropped), so a wrong-shaped journal must be loud here rather than quiet there.
// A hand-rolled check, not zod: `@orb/db` sits below `@orb/contracts` in the cake.
function readJournalEntries(migrationsFolder: string): readonly { readonly when: number; readonly tag: string }[] {
  const path = join(migrationsFolder, "meta", "_journal.json");
  const parsed: unknown = JSON.parse(readFileSync(path, "utf-8"));
  if (!isPlainObject(parsed)) {
    throw new Error(`@orb/db: migrations journal at ${path} is not an object`);
  }
  const raw = parsed["entries"];
  if (raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error(`@orb/db: migrations journal at ${path} has a non-array 'entries'`);
  }
  const entries = raw.map((entry: unknown, index): { readonly when: number; readonly tag: string } => {
    if (!(isPlainObject(entry) && typeof entry["when"] === "number" && Number.isFinite(entry["when"]) && typeof entry["tag"] === "string")) {
      throw new Error(`@orb/db: migrations journal entry ${index} is not { when: number, tag: string }`);
    }
    return { when: entry["when"], tag: entry["tag"] };
  });
  // ORDER IS AN ASSUMPTION EVERY CONSUMER MAKES — `shippedMigrationChain` takes `.at(-1)`
  // as "the newest" and `pendingMigrations` walks the list in apply order. Drizzle generates the file in
  // apply order, so this asserts an invariant rather than imposing one; stating it means a generator that
  // ever stopped sorting is a loud error instead of a chain tip computed off the wrong migration.
  for (let i = 1; i < entries.length; i += 1) {
    if ((entries[i]?.when ?? 0) < (entries[i - 1]?.when ?? 0)) {
      throw new Error(`@orb/db: migrations journal at ${path} is not ordered by 'when' (entry ${i} predates ${i - 1})`);
    }
  }
  return entries;
}

/**
 * The tag of every journal entry {@link runMigrations} would still apply to this db, in apply order. Mirrors
 * drizzle's migrator selection exactly: every journal entry whose `when` is newer than the newest `created_at` in
 * `__drizzle_migrations` (and all of them when that table is absent/empty). Read-only.
 *
 * The boot step gates the pre-migration backup on this: a no-op boot (every dev-stack restart) must NOT
 * copy the db aside, while the backup-before-change guarantee is unchanged for boots that change anything.
 */
export async function pendingMigrations(db: DatabaseFile, migrationsFolder: string): Promise<readonly string[]> {
  const entries = readJournalEntries(migrationsFolder);
  const applied = await readAppliedBaseline(db);
  return entries.filter((entry) => applied === undefined || entry.when > applied.folderMillis).map((entry) => entry.tag);
}

interface MigrationIdentity {
  readonly hash: string;
  readonly folderMillis: number;
}

interface ShippedChain {
  /** Every shipped migration, in journal (apply) order. */
  readonly all: readonly MigrationIdentity[];
  /** The last entry — the identity a fresh db ends at once the whole chain has been applied. */
  readonly newest: MigrationIdentity;
}

// Every shipped migration's identity, computed EXACTLY as drizzle's `readMigrationFiles` records it:
// sha256 of the raw `<tag>.sql` bytes + the journal entry's `when`, in journal (apply) order. The whole
// chain rather than its tip, because "the db recorded something we no longer ship" is a claim about the
// SET (the drift check above), while the tip is only the identity a full apply ends at.
function shippedMigrationChain(migrationsFolder: string): ShippedChain {
  const all = readJournalEntries(migrationsFolder).map((entry) => ({
    hash: createHash("sha256")
      .update(readFileSync(join(migrationsFolder, `${entry.tag}.sql`), "utf-8"))
      .digest("hex"),
    folderMillis: entry.when,
  }));
  const newest = all.at(-1);
  if (newest === undefined) {
    throw new Error("@orb/db: migrations journal has no entries — cannot compute migration identities");
  }
  return { all, newest };
}

/** Is this db's newest applied migration one of the shipped ones? Identity is (hash, folderMillis) — the
 *  two fields drizzle's own migrator writes and compares on. */
function isShippedMigration(applied: MigrationIdentity, shipped: readonly MigrationIdentity[]): boolean {
  return shipped.some((entry) => entry.hash === applied.hash && entry.folderMillis === applied.folderMillis);
}

/** Classify this db against the shipped migration chain (see {@link BaselineCheck}). */
export async function checkBaseline(db: DatabaseFile, migrationsFolder: string): Promise<BaselineCheck> {
  const applied = await readAppliedBaseline(db);
  if (applied === undefined) {
    return { status: "fresh" };
  }
  const shipped = shippedMigrationChain(migrationsFolder);
  if (isShippedMigration(applied, shipped.all)) {
    return { status: "current" };
  }
  // The newest shipped identity is what a fresh db would end at — the most useful thing to print beside
  // the orphaned one the db actually holds.
  return { status: "regenerated", appliedHash: applied.hash, currentHash: shipped.newest.hash };
}

const PLANNER_ANALYSIS_LIMIT = 1000;

/** Refresh planner statistics at lifecycle boundaries, with the sample bounded per index. */
export async function optimizeDb(db: DatabaseFile): Promise<void> {
  // Older SQLite ignores optimize's all-table bit; a fresh connection otherwise keeps stale import stats.
  await db.run(sql.raw(`PRAGMA analysis_limit = ${PLANNER_ANALYSIS_LIMIT}`));
  await db.run(sql`ANALYZE`);
}

const ROLLBACK_JOURNAL = "delete";

/**
 * Switch the file out of WAL into the rollback journal, which SQLite grants only to the sole connection on
 * the file: every other open connection, busy or idle between queries, holds the WAL's shared lock and the
 * switch answers `SQLITE_BUSY` at once (a checkpoint cannot tell an idle holder apart; this can). On
 * `sole: true` the WAL is folded into the main file and both sidecars are gone, so the file can be moved
 * as one; the next {@link createDb} on it restores WAL.
 */
export async function detachWal(db: DatabaseFile): Promise<{ readonly sole: boolean }> {
  try {
    const mode = await clientOf(db).execute(`PRAGMA journal_mode=${ROLLBACK_JOURNAL}`);
    return { sole: mode.rows[0]?.[0] === ROLLBACK_JOURNAL };
  } catch (err) {
    if (err instanceof DbDriverError && err.code === "SQLITE_BUSY") {
      return { sole: false };
    }
    throw err;
  }
}

/** Close the connection with no housekeeping — for a handle opened only to inspect or snapshot a file. */
export function closeDb(db: Db): void {
  clientOf(db).close();
}

/** {@link closeDb} for the buddy database. */
export function closeBuddyDb(db: BuddyDb): void {
  clientOf(db).close();
}

/**
 * Optimize, truncate the WAL, then close the connection — the graceful-shutdown housekeeping.
 *
 * The close is in a `finally`: either PRAGMA can throw (a busy checkpoint, a disk error), and
 * that throw must not skip `close()`, or the connection leaks and the WAL stays un-checkpointed on the way
 * out. The REJECTION is deliberately preserved: a failed checkpoint is a real
 * problem the shutdown path should report loudly (`entry/lifecycle.ts` → `entry/index.ts` exits non-zero);
 * what must not also happen is losing the handle.
 */
export async function preCloseHousekeeping(db: DatabaseFile): Promise<void> {
  try {
    await optimizeDb(db);
    await db.run(sql`PRAGMA wal_checkpoint(TRUNCATE)`);
  } finally {
    clientOf(db).close();
  }
}
