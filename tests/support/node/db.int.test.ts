// support/db — self-test for freshCountedDb (the query-budget counter), freshHeldDb/holdingClient (the statement
// fence) AND the schema both databases' fresh helpers push. Proves: the counter's window opens EMPTY (the schema
// push is not the test's budget), each execute counts once with its SQL recorded, a `db.batch` counts per
// statement, reset() reopens the window, the FENCE itself reaches a statement issued through `db.batch` rather
// than hanging to the vitest timeout, and each pushed schema equals the one its shipped chain builds — tables,
// columns, keys, and the CHECK constraints only the stored CREATE text carries. Runs against the real wrapped
// database client — the same `DbClientWrap` seam production uses for OTel.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUDDY_PROPOSAL_KINDS } from "@orb/contracts/buddy";
import type { DatabaseFile } from "@orb/db";
import { createBuddyDb, createDb, runMigrations, users } from "@orb/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { OwnedBuddyDb, OwnedDb } from "./db.ts";
import {
  __failNextSchemaGenerationForTest,
  freshBuddyDb,
  freshCountedDb,
  freshDb,
  freshHeldDb,
  migrationsBefore,
  migrationsBeforeLatest,
  migrationsHolding,
  ownBuddyDb,
  ownDb,
  SHIPPED_BUDDY_MIGRATIONS,
  SHIPPED_MIGRATIONS,
} from "./db.ts";
import { makeUser } from "./factories/rows.ts";
import { expect, test } from "./fixtures.ts";
import { createServerHarness } from "./server.ts";

const journalSchema = z.object({ entries: z.array(z.object({ tag: z.string() })) });
const INSERT_SQL = /insert into/iu;
const SELECT_SQL = /select/iu;
const CLOSED_CLIENT = { cause: { code: "CLIENT_CLOSED" } };

/** A short race against the gate's `reached` promise — the honest way to prove "this resolved" without
 *  actually waiting out a 5s vitest timeout when it doesn't. */
const TIMEOUT_TOKEN = Symbol("timeout");
function raceTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT_TOKEN> {
  return Promise.race([promise, new Promise<typeof TIMEOUT_TOKEN>((resolve) => setTimeout(() => resolve(TIMEOUT_TOKEN), ms))]);
}

// The scope's stack closes the handle the helper opened, so no case leaves a database client behind.
async function countedDb(resources: AsyncDisposableStack): Promise<Awaited<ReturnType<typeof freshCountedDb>>> {
  return resources.use(await freshCountedDb());
}

async function heldDb(resources: AsyncDisposableStack): Promise<Awaited<ReturnType<typeof freshHeldDb>>> {
  return resources.use(await freshHeldDb());
}

const readUsers = (db: OwnedDb["db"]): Promise<unknown> => db.select().from(users);

test("a held database refuses a read after its scope exits, on the normal path and after a throw", async () => {
  const scopes = [freshDb, freshHeldDb, freshCountedDb];
  for (const acquire of scopes) {
    let escaped: OwnedDb["db"] | undefined;
    {
      using owned = await acquire();
      escaped = owned.db;
      // Positive control: the same read answers while the owner is in scope.
      await expect(readUsers(escaped)).resolves.toEqual([]);
    }
    await expect(readUsers(escaped)).rejects.toMatchObject(CLOSED_CLIENT);
  }

  let thrown: OwnedDb["db"] | undefined;
  const failingCase = async (): Promise<void> => {
    using owned = await freshDb();
    thrown = owned.db;
    throw new Error("the case failed");
  };
  await expect(failingCase()).rejects.toThrow("the case failed");
  assert(thrown !== undefined);
  await expect(readUsers(thrown)).rejects.toMatchObject(CLOSED_CLIENT);
});

test("a failed schema generation is not kept, so the next database generates it again", async () => {
  const planted = new Error("planted schema generation failure");
  __failNextSchemaGenerationForTest(planted);
  const failing = async (): Promise<void> => {
    using _refused = await freshDb();
  };
  await expect(failing()).rejects.toBe(planted);
  using next = await freshDb();
  await expect(readUsers(next.db)).resolves.toEqual([]);
});

test("ownDb closes a createDb handle at scope exit", async () => {
  let escaped: OwnedDb["db"] | undefined;
  {
    using owned = ownDb(await createDb(":memory:"));
    escaped = owned.db;
    await expect(escaped.run(sql`select 1`)).resolves.toBeDefined();
  }
  await expect(escaped.run(sql`select 1`)).rejects.toMatchObject(CLOSED_CLIENT);
});

test("a borrowed database outlives a refused root and closes with its owner", async () => {
  const missingParent = join(tmpdir(), "orb-db-owner-missing", "parent");
  let borrowed: OwnedDb["db"] | undefined;
  {
    using owned = await freshDb();
    borrowed = owned.db;
    await expect(createServerHarness({ db: owned.db, temporaryParentDir: missingParent })).rejects.toMatchObject({ code: "ENOENT" });
    // The refused root borrowed it, so the owner's handle still answers.
    await expect(readUsers(owned.db)).resolves.toEqual([]);
  }
  await expect(readUsers(borrowed)).rejects.toMatchObject(CLOSED_CLIENT);
});

test("a root's disposal leaves a borrowed database open for its owner", async () => {
  using owned = await freshDb();
  {
    await using root = await createServerHarness({ db: owned.db });
    await root.settleBackground();
  }
  expect(await readUsers(owned.db)).toHaveLength(1);
});

test("the chain cut before the latest migration drops exactly the newest journal entry", async () => {
  const tags = async (path: string): Promise<readonly string[]> => {
    const journal = journalSchema.parse(JSON.parse(await readFile(join(path, "meta", "_journal.json"), "utf8")));
    return journal.entries.map(({ tag }) => tag);
  };
  const shipped = await tags(SHIPPED_MIGRATIONS);
  await using before = await migrationsBeforeLatest();
  expect(await tags(before.path)).toEqual(shipped.slice(0, -1));
});

test("migrationsBefore cuts the chain it is pointed at, so a buddy tag resolves against the buddy journal", async () => {
  const tags = async (path: string): Promise<readonly string[]> => {
    const journal = journalSchema.parse(JSON.parse(await readFile(join(path, "meta", "_journal.json"), "utf8")));
    return journal.entries.map(({ tag }) => tag);
  };
  const buddyTag = "0002_buddy-build-stamp";
  const buddy = await tags(SHIPPED_BUDDY_MIGRATIONS);
  const index = buddy.indexOf(buddyTag);
  // Positive control: the tag is in the buddy journal, so a helper that returned an empty or unchanged copy fails here.
  expect(index).toBeGreaterThan(0);
  await using previousChain = await migrationsBefore(buddyTag, SHIPPED_BUDDY_MIGRATIONS);
  expect(await tags(previousChain.path)).toEqual(buddy.slice(0, index));
  // The default chain is the MAIN one and holds no buddy tag, so the same call without the chain refuses — the
  // argument is what selected the journal, not a coincidence of the tag.
  await expect(migrationsBefore(buddyTag)).rejects.toThrow("has no preceding chain");
});

test("the handles a case opens close with its scope", async () => {
  const resources = new AsyncDisposableStack();
  const counted = await countedDb(resources);
  const held = await heldDb(resources);
  expect(await counted.db.select().from(users)).toEqual([]);
  expect(await held.db.select().from(users)).toEqual([]);
  await resources.disposeAsync();
  await expect(counted.db.select().from(users)).rejects.toMatchObject({ cause: { code: "CLIENT_CLOSED" } });
  await expect(held.db.select().from(users)).rejects.toMatchObject({ cause: { code: "CLIENT_CLOSED" } });
});

test("the counter window opens empty — the schema push is excluded", async () => {
  await using resources = new AsyncDisposableStack();
  const { queries } = await countedDb(resources);
  expect(queries.count()).toBe(0);
  expect(queries.statements()).toEqual([]);
});

test("each statement counts once and records its SQL text", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, queries } = await countedDb(resources);
  await db.insert(users).values(makeUser());
  expect(queries.count()).toBe(1);
  expect(queries.statements()[0]).toMatch(INSERT_SQL);

  await db.select().from(users);
  expect(queries.count()).toBe(2);
  expect(queries.statements()[1]).toMatch(SELECT_SQL);
});

test("db.batch counts each inner statement (a budget can see through batching)", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, queries } = await countedDb(resources);
  await db.batch([db.insert(users).values(makeUser()), db.insert(users).values(makeUser())]);
  expect(queries.count()).toBe(2);
});

test("reset() reopens the window", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, queries } = await countedDb(resources);
  await db.insert(users).values(makeUser());
  queries.reset();
  expect(queries.count()).toBe(0);
  await db.select().from(users);
  expect(queries.count()).toBe(1);
});

// ── freshHeldDb's fence, and the plane a hold must reach ─────────────────────────────────────

test("a hold on a plain execute() reaches, holds, and releases normally", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, hold } = await heldDb(resources);
  const gate = hold(INSERT_SQL);
  // `db.insert(...).values(...)` is a LAZY thenable — nothing is issued until something subscribes via
  // `.then()`/`await`. `Promise.resolve(...)` kicks it off on the next microtask without waiting it out.
  const write = Promise.resolve(db.insert(users).values(makeUser()));
  expect(await raceTimeout(gate.reached, 300)).not.toBe(TIMEOUT_TOKEN);
  gate.release();
  await write;
});

test("a hold on a statement issued INSIDE db.batch is fenced too — the batch is one atomic unit", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, hold } = await heldDb(resources);
  const gate = hold(INSERT_SQL, 2);
  const write = db.batch([db.insert(users).values(makeUser()), db.insert(users).values(makeUser())]);
  // Pre-fix, `holdingClient` intercepted `execute` only — a statement that only ever arrives through
  // `db.batch` never reached the gate, and this raced the vitest timeout instead of the gate.
  expect(await raceTimeout(gate.reached, 300)).not.toBe(TIMEOUT_TOKEN);
  const before = await db.select().from(users);
  expect(before).toHaveLength(0); // the batch's writes are still PARKED — nothing entered the driver yet
  gate.release();
  await write;
  const after = await db.select().from(users);
  expect(after).toHaveLength(2); // released together — a batch cannot be partially released
});

test("a batch with only SOME matching statements holds the WHOLE call, never a partial release", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, hold } = await heldDb(resources);
  const gate = hold(INSERT_SQL, 1);
  const write = db.batch([db.select().from(users), db.insert(users).values(makeUser())]);
  expect(await raceTimeout(gate.reached, 300)).not.toBe(TIMEOUT_TOKEN);
  gate.release();
  await write;
  expect(await db.select().from(users)).toHaveLength(1);
});

test("disarm lets later matching statements through while the parked one stays parked until release", async () => {
  await using resources = new AsyncDisposableStack();
  const { db, hold } = await heldDb(resources);
  const gate = hold(INSERT_SQL);
  const parked = Promise.resolve(db.insert(users).values(makeUser()));
  expect(await raceTimeout(gate.reached, 300)).not.toBe(TIMEOUT_TOKEN);
  gate.disarm();
  await db.insert(users).values(makeUser());
  expect(await db.select().from(users)).toHaveLength(1); // the later insert passed; the parked one has not entered the driver
  gate.release();
  await parked;
  expect(await db.select().from(users)).toHaveLength(2);
});

// ── freshDb parity: the pushed schema is the schema the shipped chain builds ─────────────────────────

interface MasterRow {
  readonly type: string;
  readonly name: string;
  readonly tableName: string;
}
interface ColumnRow {
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly defaultValue: string | null;
  readonly pk: number;
  readonly hidden: number;
}
interface IndexRow {
  readonly name: string;
  readonly unique: number;
  readonly origin: string;
  readonly partial: number;
}
interface IndexColumnRow {
  readonly name: string | null;
  readonly desc: number;
}
interface ForeignKeyRow {
  readonly table: string;
  readonly from: string;
  readonly to: string | null;
  readonly onUpdate: string;
  readonly onDelete: string;
}

const SQLITE_INTERNAL = "sqlite_%";
const DRIZZLE_LEDGER = "__drizzle_migrations";

/** Every table, column, index, unique constraint and foreign key of `db`, one line each. Column position is
 *  left out on purpose: an ADD COLUMN migration appends where a push follows the declaration. */
async function schemaLines(db: DatabaseFile): Promise<readonly string[]> {
  const lines: string[] = [];
  const objects = await db.all<MasterRow>(
    sql`SELECT type, name, tbl_name AS tableName FROM sqlite_master WHERE name NOT LIKE ${SQLITE_INTERNAL} AND name <> ${DRIZZLE_LEDGER} ORDER BY type, name`,
  );
  for (const { type, name, tableName } of objects) {
    lines.push(`${type} ${name} on ${tableName}`);
    if (type === "table") {
      lines.push(...(await tableLines(db, name)));
    }
  }
  return lines.toSorted();
}

async function tableLines(db: DatabaseFile, table: string): Promise<readonly string[]> {
  const lines: string[] = [];
  const columns = await db.all<ColumnRow>(sql`SELECT name, type, "notnull", dflt_value AS defaultValue, pk, hidden FROM pragma_table_xinfo(${table})`);
  for (const c of columns) {
    lines.push(`  column ${table}.${c.name} ${c.type} notnull=${c.notnull} default=${c.defaultValue} pk=${c.pk} hidden=${c.hidden}`);
  }
  const keys = await db.all<ForeignKeyRow>(
    sql`SELECT "table", "from", "to", on_update AS onUpdate, on_delete AS onDelete FROM pragma_foreign_key_list(${table})`,
  );
  for (const f of keys) {
    lines.push(`  fk ${table}.${f.from} -> ${f.table}.${f.to} update=${f.onUpdate} delete=${f.onDelete}`);
  }
  for (const i of await db.all<IndexRow>(sql`SELECT name, "unique", origin, partial FROM pragma_index_list(${table})`)) {
    const members = await db.all<IndexColumnRow>(sql`SELECT name, "desc" FROM pragma_index_xinfo(${i.name}) WHERE key = 1 ORDER BY seqno`);
    // A unique constraint owns an auto-named index; the name carries no meaning, the columns do.
    const label = i.origin === "c" ? i.name : `${i.origin}-constraint`;
    lines.push(
      `  index ${table} ${label} unique=${i.unique} partial=${i.partial} (${members.map((m) => `${m.name}${m.desc === 1 ? " desc" : ""}`).join(", ")})`,
    );
  }
  return lines;
}

function differences(left: readonly string[], right: readonly string[]): readonly string[] {
  const inRight = new Set(right);
  const inLeft = new Set(left);
  return [...left.filter((line) => !inRight.has(line)).map((line) => `- ${line}`), ...right.filter((line) => !inLeft.has(line)).map((line) => `+ ${line}`)];
}

const SQL_QUOTES = new Set(["'", '"', "`"]);
const NESTING: Readonly<Record<string, number>> = { "(": 1, ")": -1 };

// The comma-separated clauses of one CREATE statement's outer parentheses, outside quotes and nested parentheses.
function topLevelClauses(body: string): readonly string[] {
  const clauses: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  // Every character this scan acts on is ASCII, so a UTF-16 index walk splits nothing it reads.
  for (let index = 0; index < body.length; index += 1) {
    const char = body.charAt(index);
    if (quote !== null) {
      quote = char === quote ? null : quote;
      continue;
    }
    if (SQL_QUOTES.has(char)) {
      quote = char;
      continue;
    }
    depth += NESTING[char] ?? 0;
    if (char === "," && depth === 0) {
      clauses.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  return [...clauses, body.slice(start).trim()];
}

const INLINE_REFERENCE =
  /^(?<column>`[^`]+`|\w+)\s+(?<rest>.*?)\s*REFERENCES\s+(?<table>`[^`]+`|\w+)\s*\((?<target>`[^`]+`|\w+)\)(?<actions>(?:\s+ON\s+(?:UPDATE|DELETE)\s+(?:SET\s+NULL|SET\s+DEFAULT|CASCADE|RESTRICT|NO\s+ACTION))*)\s*$/iu;
const REFERENCE_ACTION = /ON\s+(?<event>UPDATE|DELETE)\s+(?<action>SET\s+NULL|SET\s+DEFAULT|CASCADE|RESTRICT|NO\s+ACTION)/giu;
const TABLE_CONSTRAINT = /^(?:FOREIGN|CONSTRAINT|CHECK|UNIQUE|PRIMARY)\b/iu;

const backticked = (name: string): string => (name.startsWith("`") ? name : `\`${name}\``);

// An ADD COLUMN migration can only declare a reference inline on the column, where a push writes it as a table-level
// FOREIGN KEY with both actions spelled. Split an inline reference into that table-level spelling, absent actions as
// SQLite's NO ACTION, so the two read as one schema and a different action or a missing reference still differs.
function tableLevelReference(clause: string): readonly string[] {
  const match = TABLE_CONSTRAINT.test(clause) ? null : INLINE_REFERENCE.exec(clause);
  if (match?.groups === undefined) {
    return [clause];
  }
  const { column = "", rest = "", table = "", target = "", actions = "" } = match.groups;
  const action = { update: "no action", delete: "no action" };
  for (const found of actions.matchAll(REFERENCE_ACTION)) {
    const event = found.groups?.["event"]?.toLowerCase() === "update" ? "update" : "delete";
    action[event] = (found.groups?.["action"] ?? "").toLowerCase().replace(/\s+/gu, " ");
  }
  return [
    `${backticked(column)} ${rest}`.trim(),
    `FOREIGN KEY (${backticked(column)}) REFERENCES ${backticked(table)}(${backticked(target)}) ON UPDATE ${action.update} ON DELETE ${action.delete}`,
  ];
}

/** Every schema object's stored SQL, one line each, with a table's clauses sorted and its `CREATE TABLE <name>` head
 *  dropped. An ADD COLUMN migration appends its column after the last one, where a push declares it in place, a
 *  rebuilt table's name comes back double-quoted where a push backticks it, and an added column's reference sits on
 *  the column where a push writes a table-level FOREIGN KEY; none is schema. The text carries the CHECK constraints
 *  the pragma lines above cannot see. */
async function schemaTexts(db: DatabaseFile): Promise<readonly string[]> {
  const objects = await db.all<{ readonly type: string; readonly name: string; readonly text: string | null }>(
    sql`SELECT type, name, sql AS text FROM sqlite_master WHERE name NOT LIKE ${SQLITE_INTERNAL} AND name <> ${DRIZZLE_LEDGER} ORDER BY type, name`,
  );
  return objects.map(({ type, name, text }) => {
    const statement = text ?? "";
    const open = statement.indexOf("(");
    const close = statement.lastIndexOf(")");
    if (type !== "table" || open === -1 || close < open) {
      return `${type} ${name}: ${statement}`;
    }
    const clauses = topLevelClauses(statement.slice(open + 1, close))
      .flatMap(tableLevelReference)
      .toSorted();
    return `${type} ${name}: (${clauses.join(", ")})`;
  });
}

interface SchemaPair extends AsyncDisposable {
  /** The database a slice suite runs on: its live schema pushed onto an empty file. */
  readonly pushed: DatabaseFile;
  /** The database a fresh install boots: built by running `chain` only. */
  readonly migrated: DatabaseFile;
}

/** Two databases of one schema: one pushed, one built by the shipped chain a real install runs. */
async function schemaPairWith(
  pushedDb: () => Promise<Disposable & { readonly db: DatabaseFile }>,
  migratedDb: () => Promise<Disposable & { readonly db: DatabaseFile }>,
  chain: string,
): Promise<SchemaPair> {
  const stack = new AsyncDisposableStack();
  try {
    const pushed = stack.use(await pushedDb()).db;
    const migrated = stack.use(await migratedDb()).db;
    await runMigrations(migrated, chain);
    const lifetime = stack.move();
    return { pushed, migrated, [Symbol.asyncDispose]: () => lifetime.disposeAsync() };
  } catch (error) {
    await stack.disposeAsync();
    throw error;
  }
}

/** An ownerless migrated-side database: the pair's stack registers the owner this returns. */
async function openMigratedDb(): Promise<OwnedDb> {
  return ownDb(await createDb(":memory:"));
}

/** {@link openMigratedDb} for the buddy database. */
async function openBuddyMigratedDb(): Promise<OwnedBuddyDb> {
  return ownBuddyDb(await createBuddyDb(":memory:"));
}

function schemaPair(): Promise<SchemaPair> {
  return schemaPairWith(freshDb, openMigratedDb, SHIPPED_MIGRATIONS);
}

function buddySchemaPair(): Promise<SchemaPair> {
  return schemaPairWith(freshBuddyDb, openBuddyMigratedDb, SHIPPED_BUDDY_MIGRATIONS);
}

test("freshDb's pushed schema equals the schema runMigrations builds from the shipped chain", async () => {
  await using pair = await schemaPair();
  const pushed = await schemaLines(pair.pushed);
  expect(pushed.length).toBeGreaterThan(100);
  expect(differences(pushed, await schemaLines(pair.migrated))).toEqual([]);
});

test("the parity comparison reports a planted extra column, extra index and missing table", async () => {
  await using pair = await schemaPair();
  const baseline = await schemaLines(pair.migrated);
  await pair.pushed.run(sql`ALTER TABLE users ADD COLUMN planted_drift text`);
  await pair.pushed.run(sql`CREATE INDEX planted_drift_idx ON users (planted_drift)`);
  const drifted = differences(await schemaLines(pair.pushed), baseline);
  expect(drifted).toContainEqual(expect.stringContaining("users.planted_drift"));
  expect(drifted).toContainEqual(expect.stringContaining("planted_drift_idx"));

  await pair.pushed.run(sql`DROP INDEX planted_drift_idx`);
  await pair.pushed.run(sql`ALTER TABLE users DROP COLUMN planted_drift`);
  await pair.pushed.run(sql`DROP TABLE settings`);
  expect(differences(await schemaLines(pair.pushed), baseline)).toContainEqual("+ table settings on settings");
});

test("freshDb's pushed schema text equals the shipped chain's, clause order aside", async () => {
  await using pair = await schemaPair();
  const pushed = await schemaTexts(pair.pushed);
  expect(pushed.length).toBeGreaterThan(50);
  expect(differences(pushed, await schemaTexts(pair.migrated))).toEqual([]);
});

test("the text comparison reads an inline reference as the pushed table-level one, and still reports a different action or a missing reference", async () => {
  await using pair = await schemaPair();
  await pair.pushed.run(
    sql`CREATE TABLE planted_ref (\`id\` text, \`user_id\` text, FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON UPDATE no action ON DELETE set null)`,
  );
  const plantedIn = async (column: string): Promise<readonly string[]> => {
    await pair.migrated.run(sql`DROP TABLE IF EXISTS planted_ref`);
    await pair.migrated.run(sql.raw(`CREATE TABLE planted_ref (\`id\` text, \`user_id\` ${column})`));
    return differences(await schemaTexts(pair.pushed), await schemaTexts(pair.migrated));
  };
  expect(await plantedIn("text REFERENCES users(id) ON DELETE SET NULL")).toEqual([]);
  expect(await plantedIn("text REFERENCES users(id) ON DELETE CASCADE")).toEqual([
    expect.stringMatching(/^- table planted_ref: .*ON DELETE set null/u),
    expect.stringMatching(/^\+ table planted_ref: .*ON DELETE cascade/u),
  ]);
  expect(await plantedIn("text")).toEqual([expect.stringMatching(/^- table planted_ref: .*FOREIGN KEY/u), expect.stringMatching(/^\+ table planted_ref: /u)]);
});

test("the text comparison still reports a planted column drift", async () => {
  await using pair = await schemaPair();
  const baseline = await schemaTexts(pair.migrated);
  await pair.pushed.run(sql`ALTER TABLE users ADD COLUMN planted_drift text`);
  expect(differences(await schemaTexts(pair.pushed), baseline)).toEqual([
    expect.stringMatching(/^- table users: .*planted_drift text/u),
    expect.stringMatching(/^\+ table users: /u),
  ]);
});

// ── the buddy database: its own chain and its own schema (D363) ────────────────────────────────

test("freshBuddyDb's pushed schema equals the schema runMigrations builds from the buddy chain", async () => {
  await using pair = await buddySchemaPair();
  const pushed = await schemaLines(pair.pushed);
  // Positive control for the read itself: a table, a column and a CHECK of the pushed schema are below, so an empty
  // or partial read cannot pass by comparing nothing.
  expect(pushed.length).toBeGreaterThan(50);
  expect(pushed).toContain("table buddy_snapshots on buddy_snapshots");
  expect(pushed).toContainEqual(expect.stringContaining("column buddy_snapshots.kind"));
  expect(differences(pushed, await schemaLines(pair.migrated))).toEqual([]);

  const pushedTexts = await schemaTexts(pair.pushed);
  expect(pushedTexts).toContainEqual(expect.stringContaining("buddy_snapshots_kind_check"));
  expect(differences(pushedTexts, await schemaTexts(pair.migrated))).toEqual([]);
});

test("the buddy comparison reports a column only the schema has and a column only the chain has", async () => {
  await using pair = await buddySchemaPair();
  await pair.pushed.run(sql`ALTER TABLE buddy_snapshots ADD COLUMN planted_schema_only text`);
  await pair.migrated.run(sql`ALTER TABLE buddy_drafts ADD COLUMN planted_chain_only text`);

  expect(differences(await schemaLines(pair.pushed), await schemaLines(pair.migrated))).toEqual([
    expect.stringMatching(/^- +column buddy_snapshots\.planted_schema_only /u),
    expect.stringMatching(/^\+ +column buddy_drafts\.planted_chain_only /u),
  ]);
});

// No pragma reports a CHECK: it rides the stored CREATE text, so a hand-written migration that stopped short of the
// schema's list drifts no line above and every slice suite still passes. This plants exactly that on the chain's copy.
test("the buddy text comparison reports a CHECK list the chain's table stopped short of", async () => {
  await using pair = await buddySchemaPair();
  await pair.migrated.run(sql`DROP TABLE buddy_drafts`);
  await pair.migrated.run(sql`CREATE TABLE \`buddy_drafts\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`owner_user_id\` text NOT NULL,
    \`agent_user_id\` text NOT NULL,
    \`kind\` text NOT NULL,
    \`value\` text NOT NULL,
    \`created_at\` integer DEFAULT (unixepoch() * 1000) NOT NULL,
    CONSTRAINT "buddy_drafts_kind_check" CHECK(kind in ('rule'))
  )`);
  await pair.migrated.run(sql`CREATE INDEX \`buddy_drafts_owner_idx\` ON \`buddy_drafts\` (\`owner_user_id\`,\`created_at\`)`);

  // The schema's own list, rendered from its tuple, so a new proposal kind cannot leave this expectation stale.
  const draftedKinds = BUDDY_PROPOSAL_KINDS.map((kind) => `'${kind}'`).join(", ");
  expect(differences(await schemaTexts(pair.pushed), await schemaTexts(pair.migrated))).toEqual([
    expect.stringMatching(new RegExp(`^- table buddy_drafts: .*CHECK\\(kind in \\(${draftedKinds}\\)\\)`, "u")),
    expect.stringMatching(/^\+ table buddy_drafts: .*CHECK\(kind in \('rule'\)\)/u),
  ]);
});

test("holding a migration a later one rewrites is refused, because it would run against a schema it never shipped on", async () => {
  // 0007 rewrites provider_rows and 0046 drops and recreates it. The hold trick stamps 0007 after the rest, so it would
  // meet a table with none of its columns — the refusal names both, instead of leaving the failure to the migration.
  await expect(migrationsHolding("0007_retire-agent-task")).rejects.toThrow(/cannot be held: .*0046_routes-on-provider-rows rewrites "provider_rows"/u);
});
