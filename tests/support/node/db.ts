// tests/support/node/db — freshDb (docs/law/Spine-Testing.md §2): a `:memory:` db per call for the `.int` lane.
// freshDb PUSHES the LIVE schema (it diffs `@orb/db/schema` against an empty snapshot via drizzle-kit's
// programmatic API and applies the resulting CREATE statements over the real createDb handle), so a slice
// test always runs against the current schema — fast for per-table tests. That the push equals the schema
// `runMigrations(db, SHIPPED_MIGRATIONS)` builds is covered by `tests/support/node/db.int.test.ts`.
//
// freshCountedDb adds a QUERY-BUDGET counter over the same handle: the counting wrap rides `createDb`'s
// `DbClientWrap` seam — the SAME seam `foundation/observability`'s `wrapDbClient` uses for OTel spans
// in production — so what a budget test counts is exactly what shows up as `db.*` spans at runtime.

import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BuddyDb, Db, DbClient, DbClientWrap, DbResultSet, DbStatement } from "@orb/db";
import { closeBuddyDb, closeDb, createBuddyDb, createDb, preCloseHousekeeping } from "@orb/db";
// biome-ignore lint/performance/noNamespaceImport: the buddy database's schema module, passed whole to the snapshot API like the main one.
import * as buddySchema from "@orb/db/buddy-schema";
// biome-ignore lint/performance/noNamespaceImport: drizzle-kit's snapshot API takes the whole schema module as a Record — namespace import is the canonical way to pass every table.
import * as schema from "@orb/db/schema";
import { isPlainObject } from "@orb/kit/guards";
import { jsonValueSchema } from "@orb/kit/json";
import type { DrizzleSQLiteSnapshotJSON } from "drizzle-kit/api";
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from "drizzle-kit/api";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { workerOnce } from "./worker-once.ts";

// drizzle-kit's API bundle assigns helper methods onto `Array.prototype` and `String.prototype` as enumerable
// properties when it loads. A built-in prototype has no enumerable members, so whatever is enumerable there leaked.
// pdfjs refuses to run in a realm where `for...in` over an array yields a key, so the pdf loader failed in every
// composed root, which imports this module. Production never loads drizzle-kit, so only the test world hides them.
// The sweep sits in this module's body, after the static drizzle-kit import above has evaluated.
for (const prototype of [Array.prototype, String.prototype]) {
  for (const name of Object.keys(prototype)) {
    Object.defineProperty(prototype, name, { enumerable: false });
  }
}

// The diff depends only on the schema module, so a worker generates it once and every freshDb applies it.
const liveSchemaStatements = workerOnce(
  async (): Promise<string[]> => await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(schema)),
);

const buddySchemaStatements = workerOnce(
  async (): Promise<string[]> => await generateSQLiteMigration(await generateSQLiteDrizzleJson({}), await generateSQLiteDrizzleJson(buddySchema)),
);

/** Make the next schema generation reject with `error`, so a case can show the generation after it runs again. */
export const __failNextSchemaGenerationForTest = liveSchemaStatements.__failNextForTest;

/** Diff the live schema against empty and apply the CREATE statements (see the header). */
async function pushLiveSchema(db: Db): Promise<void> {
  for (const statement of await liveSchemaStatements.read()) {
    await db.run(sql.raw(statement));
  }
}

/** The shipped migration chain, relative to the repo root the test runner starts in. */
export const SHIPPED_MIGRATIONS = "packages/db/src/migrations";

/** The buddy database's shipped migration chain (D363), relative to the same root. */
export const SHIPPED_BUDDY_MIGRATIONS = "packages/db/src/buddy/migrations";

interface ShippedJournal {
  readonly journal: Record<string, unknown>;
  readonly entries: readonly unknown[];
}

/** The migration journal under `chainDir`, parsed once for every reader of it. */
async function readJournal(chainDir: string): Promise<ShippedJournal> {
  const journal = jsonValueSchema.parse(JSON.parse(await readFile(join(chainDir, "meta", "_journal.json"), "utf8")));
  if (journal === null || typeof journal !== "object" || Array.isArray(journal) || !Array.isArray(journal["entries"])) {
    throw new Error("shipped migration journal has no entries");
  }
  return { journal, entries: journal["entries"] };
}

const tagOf = (entry: unknown): unknown => (entry !== null && typeof entry === "object" && "tag" in entry ? entry.tag : undefined);

/** A drizzle-kit SQLite snapshot: what `generate` writes beside each migration and diffs the next one from. */
export type SchemaSnapshot = DrizzleSQLiteSnapshotJSON;

const SNAPSHOT_SUFFIX = "_snapshot.json";
const TAG_NUMBER_SEPARATOR = "_";
const SQLITE_DIALECT = "sqlite";
const schemaSnapshotSchema = z.custom<SchemaSnapshot>(
  (value) => isPlainObject(value) && value["dialect"] === SQLITE_DIALECT && isPlainObject(value["tables"]),
  "not a drizzle-kit SQLite snapshot",
);

/** The snapshot of the newest migration in `chainDir`: the schema the next `drizzle-kit generate` diffs from. Its
 *  file carries the tag's number, as drizzle-kit names it. */
export async function latestSchemaSnapshot(chainDir: string = SHIPPED_MIGRATIONS): Promise<SchemaSnapshot> {
  const tag = tagOf((await readJournal(chainDir)).entries.at(-1));
  if (typeof tag !== "string") {
    throw new Error("migration journal has no newest entry");
  }
  const [number] = tag.split(TAG_NUMBER_SEPARATOR, 1);
  return schemaSnapshotSchema.parse(JSON.parse(await readFile(join(chainDir, "meta", `${number}${SNAPSHOT_SUFFIX}`), "utf8")));
}

/** A schema module as drizzle-kit's snapshot API takes it: every table of one database, passed whole. */
type LiveSchema = Parameters<typeof generateSQLiteDrizzleJson>[0];

/** The statements drizzle-kit generates from `snapshot` to `liveSchema`: none when the snapshot already holds it.
 *  Defaults to the main schema; the buddy database has its own chain and its own schema (D363). */
export async function schemaStatementsSince(snapshot: SchemaSnapshot, liveSchema: LiveSchema = schema): Promise<readonly string[]> {
  return await generateSQLiteMigration(snapshot, await generateSQLiteDrizzleJson(liveSchema));
}

/** The tables a migration's SQL names, lowercased: what it reads or rewrites. Deliberately a scan of the shipped
 *  statement text rather than a parser — the only caller is the hold-soundness check below, and a miss there is
 *  caught by the migration failing loudly instead of silently. */
function tablesNamedIn(statement: string): ReadonlySet<string> {
  const named = new Set<string>();
  for (const match of statement.matchAll(/\b(?:from|into|update|table|join)\s+[`"[]?([a-z_][a-z0-9_]*)/giu)) {
    const table = match[1];
    if (table !== undefined) {
      named.add(table.toLowerCase());
    }
  }
  return named;
}

/** `tag`'s own statements, and every later migration that DROPS or ALTERs a table `tag` names. */
async function tablesRewrittenLater(
  root: string,
  entries: readonly unknown[],
  index: number,
): Promise<readonly { readonly tag: string; readonly table: string }[]> {
  const read = async (entry: unknown): Promise<string> => {
    const tag = tagOf(entry);
    return await readFile(join(root, `${String(tag)}.sql`), "utf8").catch(() => "");
  };
  const mine = tablesNamedIn(await read(entries[index]));
  const clashes: { tag: string; table: string }[] = [];
  for (const later of entries.slice(index + 1)) {
    const laterSql = await read(later);
    for (const match of laterSql.matchAll(/\b(?:drop|alter)\s+table\s+(?:if\s+exists\s+)?[`"[]?([a-z_][a-z0-9_]*)/giu)) {
      const table = match[1]?.toLowerCase();
      if (table !== undefined && mine.has(table)) {
        clashes.push({ tag: String(tagOf(later)), table });
      }
    }
  }
  return clashes;
}

/** A temporary copy of the chain under `chainDir` that stops before `tag`, so a forward-migration test can build
 *  rows at the schema the migration upgrades from. Disposing removes the copy. */
export async function migrationsBefore(tag: string, chainDir: string = SHIPPED_MIGRATIONS): Promise<AsyncDisposable & { readonly path: string }> {
  const path = await mkdtemp(join(tmpdir(), "orb-migrations-before-"));
  try {
    await cp(chainDir, path, { recursive: true });
    const { journal, entries } = await readJournal(path);
    const index = entries.findIndex((entry) => tagOf(entry) === tag);
    if (index < 1) {
      throw new Error(`migration ${tag} has no preceding chain`);
    }
    await writeFile(join(path, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: entries.slice(0, index) }));
    return { path, [Symbol.asyncDispose]: () => rm(path, { recursive: true, force: true }) };
  } catch (error) {
    await rm(path, { recursive: true, force: true });
    throw error;
  }
}

/** The shipped chain with one migration held back, for a suite that needs today's services over rows from before
 *  `tag`. `paths.rest` is every other migration in order; `paths.held` is `tag` alone, stamped after the rest so the production
 *  migrator applies it last. A chain cut before `tag` also drops every later migration, and services read the tables
 *  those add. The held migration then runs later than it shipped, which is the same ONLY while no later migration
 *  rewrites a table it names — and that is checked here rather than left to the migration failing on a column that no
 *  longer exists. Disposing removes both copies. */
export async function migrationsHolding(tag: string): Promise<AsyncDisposable & { readonly paths: { readonly rest: string; readonly held: string } }> {
  const root = await mkdtemp(join(tmpdir(), "orb-migrations-holding-"));
  try {
    const rest = join(root, "rest");
    const held = join(root, "held");
    await cp(SHIPPED_MIGRATIONS, rest, { recursive: true });
    await cp(SHIPPED_MIGRATIONS, held, { recursive: true });
    const { journal, entries } = await readJournal(rest);
    const index = entries.findIndex((candidate) => tagOf(candidate) === tag);
    const entry = entries[index];
    const last = Math.max(...entries.map((candidate) => (isPlainObject(candidate) && typeof candidate["when"] === "number" ? candidate["when"] : 0)));
    if (!isPlainObject(entry)) {
      throw new Error(`migration ${tag} is not in the shipped chain`);
    }
    const clashes = await tablesRewrittenLater(rest, entries, index);
    if (clashes.length > 0) {
      const named = [...new Set(clashes.map(({ tag: later, table }) => `${later} rewrites "${table}"`))].join(", ");
      throw new Error(
        `migration ${tag} cannot be held: a later migration rewrites a table it names, so holding it applies it to a schema it never shipped against (${named})`,
      );
    }
    await writeFile(join(rest, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: entries.filter((candidate) => candidate !== entry) }));
    await writeFile(join(held, "meta", "_journal.json"), JSON.stringify({ ...journal, entries: [{ ...entry, idx: 0, when: last + 1 }] }));
    return { paths: { rest, held }, [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }) };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}

/** {@link migrationsBefore} the newest migration in `chainDir`: the chain a database holds just before the latest
 *  one runs. */
export async function migrationsBeforeLatest(chainDir: string = SHIPPED_MIGRATIONS): Promise<AsyncDisposable & { readonly path: string }> {
  const latest = tagOf((await readJournal(chainDir)).entries.at(-1));
  if (typeof latest !== "string") {
    throw new Error("shipped migration journal has no newest entry");
  }
  return await migrationsBefore(latest, chainDir);
}

/** A database with exactly one owner: disposing it closes the connection. Declare it with `using` before the graph
 *  that borrows `db`, so the graph closes first. */
export interface OwnedDb extends Disposable {
  // Spelled through `closeDb`'s parameter because Biome cannot resolve that spelling: typed `Db`, the member reaches drizzle's driver types and useDisposables goes silent on every acquisition.
  readonly db: Parameters<typeof closeDb>[0];
}

/** Give a {@link createDb} handle its owner, in the same expression that opens it. */
export function ownDb(db: Db): OwnedDb {
  return { db, [Symbol.dispose]: () => closeDb(db) };
}

/** A file-backed database with exactly one owner: disposing it truncates the WAL and closes, so the file is whole for the next reader. */
export interface OwnedFileDb extends AsyncDisposable {
  // Spelled through `closeDb` for the reason on {@link OwnedDb}.
  readonly db: Parameters<typeof closeDb>[0];
}

/** Give a file-backed {@link createDb} handle its owner, in the same expression that opens it. */
export function ownFileDb(db: Db): OwnedFileDb {
  return { db, [Symbol.asyncDispose]: () => preCloseHousekeeping(db) };
}

/** A fresh in-memory db with the full schema applied (FK enforcement ON, via createDb). */
export function freshDb(wrap?: DbClientWrap): Promise<OwnedDb> {
  return prepareFreshDb(wrap);
}

async function prepareFreshDb(wrap?: DbClientWrap): Promise<OwnedDb> {
  const db = await createDb(":memory:", wrap);
  try {
    await pushLiveSchema(db);
    return ownDb(db);
  } catch (err) {
    closeDb(db);
    throw err;
  }
}

/** The buddy database (D363) with exactly one owner: disposing it closes the connection. */
export interface OwnedBuddyDb extends Disposable {
  readonly db: BuddyDb;
}

/** Give a {@link createBuddyDb} handle its owner, in the same expression that opens it. */
export function ownBuddyDb(db: BuddyDb): OwnedBuddyDb {
  return { db, [Symbol.dispose]: () => closeBuddyDb(db) };
}

/** A fresh in-memory buddy database with its live schema pushed, the way {@link freshDb} pushes the main one. */
export async function freshBuddyDb(wrap?: DbClientWrap): Promise<OwnedBuddyDb> {
  const owned = ownBuddyDb(await createBuddyDb(":memory:", wrap));
  try {
    for (const statement of await buddySchemaStatements.read()) {
      await owned.db.run(sql.raw(statement));
    }
    return owned;
  } catch (err) {
    owned[Symbol.dispose]();
    throw err;
  }
}

interface StatementGate {
  readonly pattern: RegExp;
  remaining: number;
  readonly reached: PromiseWithResolvers<void>;
  readonly released: PromiseWithResolvers<void>;
}

export interface HeldStatement {
  /** Resolves only after every expected statement reached the real client wrapper. */
  readonly reached: Promise<void>;
  /** Let the held statements enter the real driver. */
  readonly release: () => void;
  /** Stop matching new arrivals: statements already parked stay parked until {@link release}, later ones pass.
   *  A race needs this when the competing request runs the same SQL as the held one. */
  readonly disarm: () => void;
}

export interface HeldDb extends OwnedDb {
  /** Hold the next `arrivals` statements whose SQL matches `pattern`. Only one hold may be armed at once. */
  readonly hold: (pattern: RegExp, arrivals?: number) => HeldStatement;
}

export interface DbStatementHold extends Pick<HeldDb, "hold"> {
  readonly wrap: DbClientWrap;
}

/**
 * A real freshDb whose client wrapper can hold one statement class before it enters the driver. Tests use
 * this to make read-then-write races deterministic: both requests finish their reads, the matching writes
 * park here, then the test releases them together. The database, schema, and statements are all real.
 */
export async function freshHeldDb(): Promise<HeldDb> {
  const controller = createDbStatementHold();
  return { ...(await prepareFreshDb(controller.wrap)), hold: controller.hold };
}

/** Use the same physical statement fence with a migrated file DB or the fresh in-memory helper. */
export function createDbStatementHold(): DbStatementHold {
  let active: StatementGate | undefined;
  const wrap: DbClientWrap = (client) => holdingClient(client, () => active);
  return {
    wrap,
    hold: (pattern: RegExp, arrivals = 1): HeldStatement => {
      if (active !== undefined) {
        throw new Error("a DB statement hold is already armed");
      }
      if (arrivals < 1) {
        throw new Error("a DB statement hold needs at least one arrival");
      }
      const gate: StatementGate = {
        pattern,
        remaining: arrivals,
        reached: Promise.withResolvers<void>(),
        released: Promise.withResolvers<void>(),
      };
      active = gate;
      return {
        reached: gate.reached.promise,
        disarm: (): void => {
          if (active === gate) {
            active = undefined;
          }
        },
        release: (): void => {
          if (active === gate) {
            active = undefined;
          }
          gate.released.resolve();
        },
      };
    },
  };
}

export interface CountedDb extends OwnedDb {
  readonly queries: DbQueryCounter;
}

interface DbQueryCounter {
  /** Statements issued since the last reset. `db.batch([...])` counts each statement. */
  readonly count: () => number;
  /** SQL texts in issue order — print these in the failure message when a budget trips. */
  readonly statements: () => readonly string[];
  readonly reset: () => void;
}

/**
 * freshDb + a query counter, for QUERY-BUDGET tests: assert a verb stays within its expected round-trip
 * count so an accidental per-row loop (N+1) fails loud instead of scaling silently with data size.
 * Budgets assert `toBeLessThanOrEqual(n)` (a ceiling), not an exact count — the test guards efficiency,
 * not the implementation's statement-by-statement shape.
 *
 * The counter resets after the schema push so it covers only what the test body runs. `db.batch` and a
 * migration count each statement.
 */
export async function freshCountedDb(): Promise<CountedDb> {
  const log: string[] = [];
  const wrap: DbClientWrap = (client) => countingClient(client, log);
  const queries: DbQueryCounter = {
    count: (): number => log.length,
    statements: (): readonly string[] => [...log],
    reset: (): void => {
      log.length = 0;
    },
  };
  return await prepareFreshDb(wrap).then((owned) => {
    queries.reset(); // the schema push isn't the test's budget
    return { ...owned, queries };
  });
}

function sqlOf(statement: DbStatement | string): string {
  return typeof statement === "string" ? statement : statement.sql;
}

/** The counting wrap over the planes observability's `wrapDbClient` traces: execute, batch and migrate. */
function countingClient(client: DbClient, log: string[]): DbClient {
  const logEach = (statements: readonly (DbStatement | string)[]): void => {
    log.push(...statements.map(sqlOf));
  };
  return {
    get closed(): boolean {
      return client.closed;
    },
    execute: (statement): Promise<DbResultSet> => {
      log.push(sqlOf(statement));
      return client.execute(statement);
    },
    batch: (statements): Promise<DbResultSet[]> => {
      logEach(statements);
      return client.batch(statements);
    },
    migrate: (statements): Promise<DbResultSet[]> => {
      logEach(statements);
      return client.migrate(statements);
    },
    close: (): void => {
      client.close();
    },
  };
}

/** A regex's `lastIndex` survives across calls when it carries the `g`/`y` flag — reset it on both sides
 *  of a test so a caller's own `/pattern/g` cannot silently start matching from the wrong offset. */
function gateMatches(gate: StatementGate, sqlText: string): boolean {
  gate.pattern.lastIndex = 0;
  const hit = gate.pattern.test(sqlText);
  gate.pattern.lastIndex = 0;
  return hit;
}

/** Advance `gate` by `arrivals` matched statements and return the promise the call should await before
 *  actually entering the driver — the shared tail of both `execute` and `batch`'s held path. */
function parkOnGate(gate: StatementGate, arrivals: number): Promise<void> {
  gate.remaining -= arrivals;
  if (gate.remaining <= 0) {
    gate.reached.resolve();
  }
  return gate.released.promise;
}

/** A batch is held as ONE UNIT, never per inner statement: it is the atomic write this house's own law names
 *  it (`batch-is-the-only-atomic-unit-and-it-bans-read-first`) — there is no way to let a batch's non-matching
 *  statements through while holding only the matching one, so a hold that matches ANY statement inside the
 *  array parks the WHOLE call. */
function heldStatements(gate: StatementGate | undefined, statements: readonly (DbStatement | string)[]): Promise<void> | undefined {
  if (gate === undefined) {
    return;
  }
  const matches = statements.filter((statement) => gateMatches(gate, sqlOf(statement))).length;
  return matches === 0 ? undefined : parkOnGate(gate, matches);
}

/** The hold intercepts `execute` AND `batch` — the two planes a domain statement can arrive on. A held
 *  invocation has not entered SQLite yet, so unrelated statements can establish the exact mid-race state
 *  before release. Intercepting only `execute` would miss a statement that only ever runs inside `db.batch`:
 *  the gate would never decrement and the pin would hang to the vitest timeout, which reads as "flaky", not
 *  "the fence is on the wrong plane". */
function holdingClient(client: DbClient, current: () => StatementGate | undefined): DbClient {
  return {
    get closed(): boolean {
      return client.closed;
    },
    // An unheld statement enters the driver in the same tick, as it would without the wrap.
    execute: (statement) => heldStatements(current(), [statement])?.then(() => client.execute(statement)) ?? client.execute(statement),
    batch: (statements) => heldStatements(current(), statements)?.then(() => client.batch(statements)) ?? client.batch(statements),
    migrate: (statements) => client.migrate(statements),
    close: (): void => {
      client.close();
    },
  };
}
