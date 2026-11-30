// @orb/db — the public barrel. The package is consumed two ways, both DOWNWARD: server persistence
// closes over `Db` + reads the schema tables; the sanctioned bulk serializer (import/export, search,
// discovery) reads the schema rows directly. Domains import the row types off the schema tables here.
//
// Note: the granular subpaths also resolve (`@orb/db/schema`, `@orb/db/query`) via the package.json
// exports map; this top-level barrel re-exports the surface for the common single-import case.
//
// `./kit` is DELIBERATELY NOT re-exported here. `Tier-1-DB.md` §Invariants #5 has always
// said "`@orb/db/query` is also their documented IMPORT PATH", but the barrel re-export made the wrong path
// compile, so half the tree reached `batchMany`/`fetchOwned`/`isConstraintViolation`/`parseStringArrayColumn`
// through `@orb/db` — which reads as "a table-ish thing from the schema barrel" and blurs the one line between
// OWNED tables and the kit primitives that are legal everywhere. Dropping the
// re-export makes the documented path the ONLY path: `@orb/db/query` for primitives, `@orb/db` for rows +
// tables + the client.

// The client + lifecycle (Db, createDb, the migration/integrity/backup/housekeeping helpers, the client wrap seam).
export type { BuddyDb, DatabaseFile, Db, DbClient, DbClientWrap, DbResultSet, DbStatement, ReadOnlyDb } from "./client/index.ts";
export {
  assertReferentialIntegrity,
  backupBeforeMigrate,
  checkBaseline,
  closeBuddyDb,
  closeDb,
  createBuddyDb,
  createDb,
  detachWal,
  listBackupFiles,
  optimizeDb,
  pendingMigrations,
  preCloseHousekeeping,
  pruneDbBackups,
  runMigrations,
} from "./client/index.ts";
export { buddyDatabaseUrl, localPath } from "./client/local-path.ts";
export type { RegexTwoAxisChangedScript } from "./client/regex-two-axis-report.ts";
export { REGEX_TWO_AXIS_MIGRATION, readRegexTwoAxisChanges } from "./client/regex-two-axis-report.ts";
// Every drizzle table + the relations (the db-row producers).
export * from "./schema/index.ts";
