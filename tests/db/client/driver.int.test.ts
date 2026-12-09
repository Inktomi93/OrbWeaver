// The node:sqlite driver under `createDb` keeps the client contract the house was built on: a batch commits whole or
// rolls back whole and names the failed statement, a migration runs with foreign keys off and refuses a row read,
// values bind and read as the libSQL client bound and read them, and a failure carries SQLite's result-code names.
// @subject packages/db/src/client/driver/client.ts
// @subject packages/db/src/client/driver/errors.ts
// @subject packages/db/src/client/index.ts

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { DbClient, DbClientWrap } from "@orb/db";
import { createDb, detachWal } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { expect, test } from "@orb/testkit/node";
import { ownDb } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";
import { vi } from "vitest";

const PROBE = "CREATE TABLE probe(id INTEGER PRIMARY KEY, value INTEGER UNIQUE NOT NULL CHECK (value > 0))";

function capture(): { readonly wrap: DbClientWrap; readonly client: () => DbClient } {
  let opened: DbClient | undefined;
  return {
    wrap: (client): DbClient => {
      opened = client;
      return client;
    },
    client: (): DbClient => {
      if (opened === undefined) {
        throw new Error("createDb never handed over its client");
      }
      return opened;
    },
  };
}

async function failureOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("the statement unexpectedly succeeded");
}

test("a batch commits every statement, and a failing one rolls all of them back and names its index", async () => {
  const captured = capture();
  using owned = ownDb(await createDb(":memory:", captured.wrap));
  await owned.db.run(sql.raw(PROBE));
  const committed = await captured.client().batch(["INSERT INTO probe(value) VALUES (1)", { sql: "INSERT INTO probe(value) VALUES (?)", args: [2] }]);
  expect(committed.map((result) => result.rowsAffected)).toEqual([1, 1]);
  const failure = await failureOf(() =>
    captured.client().batch(["INSERT INTO probe(value) VALUES (3)", "INSERT INTO probe(value) VALUES (1)", "INSERT INTO probe(value) VALUES (4)"]),
  );
  expect(failure).toMatchObject({ code: "SQLITE_CONSTRAINT", extendedCode: "SQLITE_CONSTRAINT_UNIQUE", statementIndex: 1 });
  expect(await owned.db.all(sql`SELECT value FROM probe ORDER BY value`)).toEqual([{ value: 1 }, { value: 2 }]);
});

test("every constraint failure classifies by its SQLite name through drizzle's error", async () => {
  using owned = ownDb(await createDb(":memory:"));
  await owned.db.run(sql.raw(PROBE));
  await owned.db.run(sql.raw("CREATE TABLE child(probe_id INTEGER REFERENCES probe(id))"));
  await owned.db.run(sql`INSERT INTO probe(id, value) VALUES (1, 1)`);
  const cases = [
    { statement: sql`INSERT INTO probe(value) VALUES (1)`, kind: "unique", extendedCode: "SQLITE_CONSTRAINT_UNIQUE" },
    { statement: sql`INSERT INTO probe(value) VALUES (NULL)`, kind: "not-null", extendedCode: "SQLITE_CONSTRAINT_NOTNULL" },
    { statement: sql`INSERT INTO probe(value) VALUES (-1)`, kind: "check", extendedCode: "SQLITE_CONSTRAINT_CHECK" },
    { statement: sql`INSERT INTO child(probe_id) VALUES (7)`, kind: "foreign-key", extendedCode: "SQLITE_CONSTRAINT_FOREIGNKEY" },
  ] as const;
  for (const { statement, kind, extendedCode } of cases) {
    const failure = await failureOf(() => owned.db.run(statement));
    expect(isConstraintViolation(failure), extendedCode).toEqual({ kind });
    expect(failure, extendedCode).toMatchObject({ cause: { code: "SQLITE_CONSTRAINT", extendedCode } });
  }
  // The primary key names itself in the extended code; its message reads as a UNIQUE failure.
  const primaryKey = await failureOf(() => owned.db.run(sql`INSERT INTO probe(id, value) VALUES (1, 9)`));
  expect(primaryKey).toMatchObject({ cause: { code: "SQLITE_CONSTRAINT", extendedCode: "SQLITE_CONSTRAINT_PRIMARYKEY" } });
  // Control: a write that breaks no constraint lands.
  await owned.db.run(sql`INSERT INTO child(probe_id) VALUES (1)`);
  expect(await owned.db.all(sql`SELECT probe_id FROM child`)).toEqual([{ ["probe_id"]: 1 }]);
});

test("values bind as the libSQL client bound them and an unsafe integer refuses to read", async () => {
  using owned = ownDb(await createDb(":memory:"));
  const stamp = new Date(1_700_000_000_123);
  const bytes = new Uint8Array([0, 17, 255]);
  expect(
    await owned.db.get(
      sql`SELECT ${true} AS yes, ${false} AS no, ${stamp} AS stamp, ${bytes.buffer} AS raw, typeof(${bytes}) AS kind, ${9_007_199_254_740_991n} AS big, ${null} AS absent, ${"text"} AS text`,
    ),
  ).toEqual({ yes: 1, no: 0, stamp: stamp.valueOf(), raw: Buffer.from(bytes), kind: "blob", big: Number.MAX_SAFE_INTEGER, absent: null, text: "text" });
  for (const refused of [Number.NaN, Number.POSITIVE_INFINITY]) {
    await expect(owned.db.get(sql`SELECT ${refused} AS value`)).rejects.toMatchObject({ cause: expect.any(RangeError) });
  }
  await expect(owned.db.get(sql`SELECT ${sql.param(undefined)} AS value`)).rejects.toMatchObject({ cause: expect.any(TypeError) });
  await expect(owned.db.get(sql`SELECT 9007199254740993 AS value`)).rejects.toMatchObject({ cause: { code: "ERR_OUT_OF_RANGE" } });
});

test("a bigint past int64 refuses to bind as a RangeError, and int64's own bounds bind", async () => {
  using owned = ownDb(await createDb(":memory:"));
  const [min, max] = [-9_223_372_036_854_775_808n, 9_223_372_036_854_775_807n];
  for (const refused of [min - 1n, max + 1n]) {
    await expect(owned.db.get(sql`SELECT ${refused} AS value`)).rejects.toMatchObject({ cause: expect.any(RangeError) });
  }
  expect(await owned.db.get(sql`SELECT typeof(${min}) AS low, typeof(${max}) AS high`)).toEqual({ low: "integer", high: "integer" });
});

test("a batch SQLite already rolled back fails with its own statement's error, and the next batch runs", async () => {
  const captured = capture();
  using owned = ownDb(await createDb(":memory:", captured.wrap));
  await owned.db.run(sql.raw(PROBE));
  // RAISE(ROLLBACK) ends the transaction inside the failing statement, so there is none left to roll back.
  await owned.db.run(sql.raw("CREATE TRIGGER refuse_seven BEFORE INSERT ON probe WHEN NEW.value = 7 BEGIN SELECT RAISE(ROLLBACK, 'seven refused'); END"));
  const failure = await failureOf(() => captured.client().batch(["INSERT INTO probe(value) VALUES (1)", "INSERT INTO probe(value) VALUES (7)"]));
  expect(failure).toMatchObject({ name: "DbDriverError", code: "SQLITE_CONSTRAINT", extendedCode: "SQLITE_CONSTRAINT_TRIGGER", statementIndex: 1 });
  expect(await owned.db.all(sql`SELECT value FROM probe`)).toEqual([]);
  expect((await captured.client().batch(["INSERT INTO probe(value) VALUES (2)"])).map((result) => result.rowsAffected)).toEqual([1]);
});

test("a closed client refuses every statement, batch and migration by name without calling SQLite", async () => {
  const captured = capture();
  {
    using _owned = ownDb(await createDb(":memory:", captured.wrap));
    expect(captured.client().closed).toBe(false);
  }
  const client = captured.client();
  expect(client.closed).toBe(true);
  const refused: readonly (() => Promise<unknown>)[] = [
    (): Promise<unknown> => client.execute("SELECT 1"),
    (): Promise<unknown> => client.batch(["SELECT 1"]),
    (): Promise<unknown> => client.migrate(["CREATE TABLE never(id INTEGER)"]),
  ];
  for (const run of refused) {
    await expect(run()).rejects.toMatchObject({ name: "DbClientClosedError", code: "CLIENT_CLOSED" });
  }
  // Closing a closed client does nothing.
  client.close();
});

test("a raw read keys each row by column, the first of a repeated name winning", async () => {
  using owned = ownDb(await createDb(":memory:"));
  expect(await owned.db.all(sql`SELECT 1 AS a, 2 AS a, 3 AS b`)).toEqual([{ a: 1, b: 3 }]);
  expect(await owned.db.values(sql`SELECT 1 AS a, 2 AS a`)).toEqual([[1, 2]]);
});

test("a migration runs with foreign keys off, restores them, and refuses a statement that returns rows", async () => {
  const captured = capture();
  using owned = ownDb(await createDb(":memory:", captured.wrap));
  await owned.db.run(sql.raw("CREATE TABLE parent(id INTEGER PRIMARY KEY)"));
  await owned.db.run(sql.raw("CREATE TABLE child(parent_id INTEGER REFERENCES parent(id))"));
  await owned.db.run(sql`INSERT INTO parent VALUES (1)`);
  await owned.db.run(sql`INSERT INTO child VALUES (1)`);
  // A DROP of a referenced parent with enforcement on would fail; inside `migrate` it rebuilds the table.
  await captured
    .client()
    .migrate([
      "CREATE TABLE parent_next(id INTEGER PRIMARY KEY)",
      "INSERT INTO parent_next SELECT id FROM parent",
      "DROP TABLE parent",
      "ALTER TABLE parent_next RENAME TO parent",
    ]);
  expect(await owned.db.all(sql`SELECT parent_id FROM child`)).toEqual([{ ["parent_id"]: 1 }]);
  expect(await owned.db.get(sql`PRAGMA foreign_keys`)).toEqual({ ["foreign_keys"]: 1 });

  await expect(captured.client().migrate(["CREATE TABLE rolled_back(id INTEGER)", "SELECT 1"])).rejects.toThrow(/returns rows/u);
  expect(await owned.db.get(sql`SELECT count(*) AS n FROM sqlite_master WHERE name = 'rolled_back'`)).toEqual({ n: 0 });
  expect(await owned.db.get(sql`PRAGMA foreign_keys`)).toEqual({ ["foreign_keys"]: 1 });
});

test("a writer blocked by another process's lock fails SQLITE_BUSY, and WAL detaches only from the sole connection", async ({ importStagingDir }) => {
  const path = join(importStagingDir, "busy.db");
  using owned = ownDb(await createDb(pathToFileURL(path).href));
  await owned.db.run(sql.raw(PROBE));
  await owned.db.run(sql`PRAGMA busy_timeout = 0`);
  const other = new DatabaseSync(path);
  try {
    other.exec("BEGIN IMMEDIATE");
    const failure = await failureOf(() => owned.db.run(sql`INSERT INTO probe(value) VALUES (1)`));
    expect(failure).toMatchObject({ cause: { code: "SQLITE_BUSY" } });
    expect(await detachWal(owned.db)).toEqual({ sole: false });
  } finally {
    other.close();
  }
  await owned.db.run(sql`INSERT INTO probe(value) VALUES (1)`);
  expect(await detachWal(owned.db)).toEqual({ sole: true });
});

test("a batch takes the write lock before its first statement, so a read ahead of a write never runs under another writer", async ({ importStagingDir }) => {
  const path = join(importStagingDir, "immediate.db");
  const captured = capture();
  using owned = ownDb(await createDb(pathToFileURL(path).href, captured.wrap));
  await owned.db.run(sql.raw(PROBE));
  await owned.db.run(sql`PRAGMA busy_timeout = 0`);
  const other = new DatabaseSync(path);
  try {
    other.exec("BEGIN IMMEDIATE");
    const failure = await failureOf(() => captured.client().batch(["SELECT count(*) FROM probe", "INSERT INTO probe(value) VALUES (1)"]));
    // The lock is refused at BEGIN, so no statement of the batch ran: the failure names none.
    expect(failure).toMatchObject({ code: "SQLITE_BUSY", statementIndex: undefined });
  } finally {
    other.close();
  }
  // Control: with the other writer gone the same batch commits.
  expect((await captured.client().batch(["SELECT count(*) FROM probe", "INSERT INTO probe(value) VALUES (1)"])).map((result) => result.rowsAffected)).toEqual([
    0, 1,
  ]);
});

test("a rollback that itself fails throws one error holding both failures, and its message names both", async () => {
  const captured = capture();
  using owned = ownDb(await createDb(":memory:", captured.wrap));
  await owned.db.run(sql.raw(PROBE));
  await owned.db.run(sql`INSERT INTO probe(value) VALUES (1)`);
  const exec = DatabaseSync.prototype.exec;
  const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (this: DatabaseSync, statement: string): void {
    if (statement === "ROLLBACK") {
      throw new Error("disk I/O error");
    }
    exec.call(this, statement);
  });
  let failure: unknown;
  try {
    failure = await failureOf(() => captured.client().batch(["INSERT INTO probe(value) VALUES (1)"]));
  } finally {
    spy.mockRestore();
  }
  expect(failure).toBeInstanceOf(SuppressedError);
  expect(failure).toMatchObject({
    message: expect.stringMatching(/ROLLBACK failed \(.*disk I\/O error.*\) after a failed transaction \(.*UNIQUE.*\)/),
    error: { message: expect.stringContaining("disk I/O error") },
    suppressed: { extendedCode: "SQLITE_CONSTRAINT_UNIQUE" },
  });
  // The failed rollback left the transaction open; closing the handle discards it.
  await captured.client().execute("ROLLBACK");
});
