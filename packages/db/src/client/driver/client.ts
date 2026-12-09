// The SQLite client over `node:sqlite`: one `DatabaseSync` connection behind the small async surface the drizzle
// session (`./session.ts`), the lifecycle helpers and the injected wraps (tracing, test holds) share.
//
// The connection is synchronous. Every method runs its whole statement, batch or migration inside one call, so no
// other work on the event loop can enter an open batch: a batch is atomic against this process by construction and
// against other processes by SQLite's lock (`BEGIN IMMEDIATE` waits up to the `busy_timeout` `createDb` sets).
//
// Values keep one contract at the boundary. Bound: a finite number, a bigint, a string, NULL, bytes (`Uint8Array`,
// `ArrayBuffer`), a boolean as 0 or 1 and a `Date` as epoch ms; a non-finite number throws, because `node:sqlite`
// would store it as NULL. `DbArg` excludes `undefined` and a plain object, which `node:sqlite` would also bind as
// NULL; the drizzle session's parameters are untyped, so {@link asDbArg} refuses both there. Read: an integer past
// the safe range throws `RangeError`, and a blob reads as a `Buffer` view.

import { DatabaseSync } from "node:sqlite";
import { errorMessage } from "@orb/kit/error-message";
import type { DbArg, DbClient, DbResultSet, DbStatement, SqlValue } from "./contract.ts";
import { DbClientClosedError, DbDriverError, toDriverError } from "./errors.ts";
import { registerVectorFunctions } from "./vector-functions.ts";

/** The one {@link DbResultSet} the client builds, so a mapper can tell a result set from any other value. */
export class SqliteResultSet implements DbResultSet {
  public readonly columns: readonly string[];
  public readonly rows: readonly (readonly SqlValue[])[];
  public readonly rowsAffected: number;
  public readonly lastInsertRowid: bigint | undefined;

  public constructor(fields: DbResultSet) {
    this.columns = fields.columns;
    this.rows = fields.rows;
    this.rowsAffected = fields.rowsAffected;
    this.lastInsertRowid = fields.lastInsertRowid;
  }
}

// A migration runs no statement that returns rows (`.claude/rules/db.md`); every other path reads them.
const ROWS_READ = "read";
const ROWS_REFUSED = "refused";
type RowPolicy = typeof ROWS_READ | typeof ROWS_REFUSED;

const BOOLEAN_TRUE = 1;
const BOOLEAN_FALSE = 0;

/** Narrow a drizzle parameter to a value this driver binds, refusing the rest by name. */
export function asDbArg(value: unknown): DbArg {
  if (
    value === null ||
    typeof value === "number" ||
    typeof value === "bigint" ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer ||
    value instanceof Date
  ) {
    return value;
  }
  if (value === undefined) {
    throw new TypeError("undefined cannot be passed as argument to the database");
  }
  throw new TypeError(`a ${typeof value} cannot be passed as argument to the database`);
}

const INT64_MIN = -9_223_372_036_854_775_808n;
const INT64_MAX = 9_223_372_036_854_775_807n;

function toSql(value: DbArg): SqlValue {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("Only finite numbers (not Infinity or NaN) can be passed as arguments");
    }
    return value;
  }
  // `node:sqlite` refuses one with a TypeError; the refusal of an out-of-range argument is a RangeError, as above.
  if (typeof value === "bigint" && (value < INT64_MIN || value > INT64_MAX)) {
    throw new RangeError("bigint is too large to be represented as a 64-bit integer and passed as argument");
  }
  if (typeof value === "boolean") {
    return value ? BOOLEAN_TRUE : BOOLEAN_FALSE;
  }
  if (value instanceof Date) {
    return value.valueOf();
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return value;
}

function fromSql(value: SqlValue): SqlValue {
  return value instanceof Uint8Array ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value;
}

function statementOf(statement: DbStatement | string): DbStatement {
  return typeof statement === "string" ? { sql: statement } : statement;
}

class NodeSqliteClient implements DbClient {
  readonly #database: DatabaseSync;

  public constructor(path: string) {
    try {
      this.#database = new DatabaseSync(path);
    } catch (error) {
      throw toDriverError(error);
    }
    registerVectorFunctions(this.#database);
  }

  public get closed(): boolean {
    return !this.#database.isOpen;
  }

  public execute(statement: DbStatement | string): Promise<DbResultSet> {
    return Promise.try(() => this.#run(statementOf(statement), ROWS_READ));
  }

  public batch(statements: readonly (DbStatement | string)[]): Promise<DbResultSet[]> {
    return Promise.try(() => this.#atomically("BEGIN IMMEDIATE", statements, ROWS_READ));
  }

  public migrate(statements: readonly (DbStatement | string)[]): Promise<DbResultSet[]> {
    return Promise.try(() => {
      this.#exec("PRAGMA foreign_keys = OFF");
      try {
        return this.#atomically("BEGIN DEFERRED", statements, ROWS_REFUSED);
      } finally {
        this.#exec("PRAGMA foreign_keys = ON");
      }
    });
  }

  public close(): void {
    if (this.#database.isOpen) {
      this.#database.close();
    }
  }

  #exec(sql: string): void {
    this.#assertOpen();
    try {
      this.#database.exec(sql);
    } catch (error) {
      throw toDriverError(error);
    }
  }

  #run(statement: DbStatement, policy: RowPolicy): DbResultSet {
    this.#assertOpen();
    try {
      const prepared = this.#database.prepare(statement.sql);
      const args = (statement.args ?? []).map(toSql);
      const columns = prepared.columns().map((column) => column.name);
      if (columns.length > 0) {
        if (policy === ROWS_REFUSED) {
          throw new Error(`@orb/db: a migration statement returns rows; a migration only changes the schema and its data: ${statement.sql}`);
        }
        prepared.setReturnArrays(true);
        // `setReturnArrays` makes each row a positional array; `Object.values` reads it in column order.
        const rows = prepared.all(...args).map((row) => Object.values(row).map(fromSql));
        return new SqliteResultSet({ columns, rows, rowsAffected: 0, lastInsertRowid: undefined });
      }
      const changes = prepared.run(...args);
      return new SqliteResultSet({ columns, rows: [], rowsAffected: Number(changes.changes), lastInsertRowid: BigInt(changes.lastInsertRowid) });
    } catch (error) {
      throw toDriverError(error);
    }
  }

  #assertOpen(): void {
    if (!this.#database.isOpen) {
      throw new DbClientClosedError();
    }
  }

  #atomically(begin: string, statements: readonly (DbStatement | string)[], policy: RowPolicy): DbResultSet[] {
    this.#exec(begin);
    try {
      const results = statements.map((statement, index) => {
        try {
          return this.#run(statementOf(statement), policy);
        } catch (error) {
          throw error instanceof DbDriverError ? error.at(index) : error;
        }
      });
      this.#exec("COMMIT");
      return results;
    } catch (error) {
      this.#rollBack(error);
      throw error;
    }
  }

  // A failed statement or COMMIT leaves the transaction open; SQLite rolls some failures back itself.
  #rollBack(failure: unknown): void {
    if (!this.#database.isTransaction) {
      return;
    }
    try {
      this.#exec("ROLLBACK");
    } catch (rollbackError) {
      // The fields a SuppressedError carries are non-enumerable, so the message names both failures for the log.
      // biome-ignore lint/style/useErrorCause: SuppressedError carries both errors in its `error` and `suppressed` fields, which the rule does not read.
      throw new SuppressedError(
        rollbackError,
        failure,
        `@orb/db: ROLLBACK failed (${errorMessage(rollbackError)}) after a failed transaction (${errorMessage(failure)})`,
      );
    }
  }
}

/** Open one connection to `path` (a file path or `:memory:`) with the vector functions registered. */
export function openDbClient(path: string): DbClient {
  return new NodeSqliteClient(path);
}
