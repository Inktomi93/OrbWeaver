// The drizzle 0.45 driver over `DbClient` (`./client.ts`): the session, prepared query and database classes drizzle's
// own libSQL driver defines, built on the same public `sqlite-core` extension points. A mapped select reads
// positional rows through drizzle's `mapResultRow`; a raw read (`db.all(sql)`) gets one object per row keyed by
// column, the first column of a repeated name winning. A run reports `rowsAffected`.
//
// `mapResultRow` and `joinsNotNullableMap` are drizzle internals the libSQL driver reads too; the drizzle-orm
// package patch declares them, so a drizzle bump that drops either fails tsc here.
//
// `transaction` refuses: `db.transaction` is banned (`.claude/rules/db.md`) and `Db` omits it, so only an untyped
// caller reaches this, and the batch is the atomic unit.

import type { ExtractTablesWithRelations, Logger, Query, RelationalSchemaConfig, TablesRelationalConfig } from "drizzle-orm";
import { DrizzleQueryError, entityKind, fillPlaceholders, mapResultRow, NoopLogger } from "drizzle-orm";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import type { PreparedQuery } from "drizzle-orm/session";
import type { PreparedQueryConfig, SelectedFieldsOrdered, SQLiteAsyncDialect, SQLiteExecuteMethod } from "drizzle-orm/sqlite-core";
import { BaseSQLiteDatabase, SQLitePreparedQuery, SQLiteSession } from "drizzle-orm/sqlite-core";
import { asDbArg, SqliteResultSet } from "./client.ts";
import type { DbClient, DbResultSet, DbStatement, SqlValue } from "./contract.ts";

type QueryConfig = Omit<PreparedQueryConfig, "run">;
type ResultMapper = (rows: unknown[][], mapColumnValue?: (value: unknown) => unknown) => unknown;

// What drizzle's `prepareQuery` hands over for one query.
interface PreparedQueryParts {
  readonly query: Query;
  readonly fields: SelectedFieldsOrdered | undefined;
  readonly executeMethod: SQLiteExecuteMethod;
  readonly isResponseInArrayMode: boolean;
  readonly customResultMapper: ResultMapper | undefined;
}

const TRANSACTION_REFUSAL = "@orb/db: db.transaction is not supported; batch the statements with batchMany from @orb/db/query";

// The row as a raw read sees it: one key per column name, the first of a repeated name kept.
function rowObject(columns: readonly string[], row: readonly SqlValue[]): Record<string, SqlValue> {
  const out: Record<string, SqlValue> = {};
  columns.forEach((column, index) => {
    if (!Object.hasOwn(out, column)) {
      out[column] = row[index] ?? null;
    }
  });
  return out;
}

function queryError(query: Query, params: readonly unknown[], error: unknown): DrizzleQueryError {
  return new DrizzleQueryError(query.sql, [...params], Error.isError(error) ? error : new Error(String(error)));
}

/** One drizzle query over the client; every execution path wraps a failure in `DrizzleQueryError` with its cause. */
export class NodeSqlitePreparedQuery<T extends QueryConfig = QueryConfig> extends SQLitePreparedQuery<{
  type: "async";
  run: DbResultSet;
  all: T["all"];
  get: T["get"];
  values: T["values"];
  execute: T["execute"];
}> {
  static override readonly [entityKind]: string = "NodeSqlitePreparedQuery";

  readonly #client: DbClient;
  readonly #logger: Logger;
  readonly #fields: SelectedFieldsOrdered | undefined;
  readonly #isResponseInArrayMode: boolean;
  readonly #customResultMapper: ResultMapper | undefined;

  public constructor(client: DbClient, logger: Logger, parts: PreparedQueryParts) {
    super("async", parts.executeMethod, parts.query);
    this.#client = client;
    this.#logger = logger;
    this.#fields = parts.fields;
    this.#isResponseInArrayMode = parts.isResponseInArrayMode;
    this.#customResultMapper = parts.customResultMapper;
  }

  /** The statement this query runs with `placeholderValues` filled in. */
  public statement(placeholderValues?: Record<string, unknown>): DbStatement {
    const params = fillPlaceholders(this.query.params, placeholderValues ?? {});
    this.#logger.logQuery(this.query.sql, params);
    return { sql: this.query.sql, args: params.map(asDbArg) };
  }

  async #execute(placeholderValues: Record<string, unknown> | undefined): Promise<DbResultSet> {
    const params = fillPlaceholders(this.query.params, placeholderValues ?? {});
    try {
      return await this.#client.execute(this.statement(placeholderValues));
    } catch (error) {
      throw queryError(this.query, params, error);
    }
  }

  public run(placeholderValues?: Record<string, unknown>): Promise<DbResultSet> {
    return this.#execute(placeholderValues);
  }

  public async all(placeholderValues?: Record<string, unknown>): Promise<T["all"]> {
    return this.mapAllResult(await this.#execute(placeholderValues));
  }

  public async get(placeholderValues?: Record<string, unknown>): Promise<T["get"]> {
    return this.mapGetResult(await this.#execute(placeholderValues));
  }

  public async values(placeholderValues?: Record<string, unknown>): Promise<T["values"]> {
    return (await this.#execute(placeholderValues)).rows;
  }

  public override mapAllResult(result: unknown): unknown {
    const { columns, rows } = resultSetOf(result);
    if (this.#fields === undefined && this.#customResultMapper === undefined) {
      return rows.map((row) => rowObject(columns, row));
    }
    if (this.#customResultMapper !== undefined) {
      return this.#customResultMapper(rows.map((row) => [...row]));
    }
    return rows.map((row) => this.#mapRow(row));
  }

  public override mapGetResult(result: unknown): unknown {
    const { columns, rows } = resultSetOf(result);
    const row = rows[0];
    if (this.#fields === undefined && this.#customResultMapper === undefined) {
      return row === undefined ? undefined : rowObject(columns, row);
    }
    if (row === undefined) {
      return;
    }
    if (this.#customResultMapper !== undefined) {
      return this.#customResultMapper(rows.map((each) => [...each]));
    }
    return this.#mapRow(row);
  }

  #mapRow(row: readonly SqlValue[]): unknown {
    if (this.#fields === undefined) {
      return row;
    }
    return mapResultRow(this.#fields, [...row], this.joinsNotNullableMap);
  }

  /** @internal Drizzle reads this to pick the array-mode result path. */
  public isResponseInArrayMode(): boolean {
    return this.#isResponseInArrayMode;
  }
}

// A batch hands each prepared query its own result set back through `mapResult`.
function resultSetOf(result: unknown): DbResultSet {
  if (!(result instanceof SqliteResultSet)) {
    throw new TypeError("@orb/db: a query result is not a driver result set");
  }
  return result;
}

// Drizzle types a batch item by its result alone; every builder and raw query it accepts carries `_prepare`.
interface PreparableBatchItem {
  readonly _prepare: () => PreparedQuery;
}

function isPreparable(item: object): item is PreparableBatchItem {
  return typeof Reflect.get(item, "_prepare") === "function";
}

/** The drizzle session over one {@link DbClient}. */
export class NodeSqliteSession<TFullSchema extends Record<string, unknown>, TSchema extends TablesRelationalConfig> extends SQLiteSession<
  "async",
  DbResultSet,
  TFullSchema,
  TSchema
> {
  static override readonly [entityKind]: string = "NodeSqliteSession";

  readonly #client: DbClient;
  readonly #logger: Logger = new NoopLogger();

  public constructor(client: DbClient, dialect: SQLiteAsyncDialect) {
    super(dialect);
    this.#client = client;
  }

  // biome-ignore lint/complexity/useMaxParams: this overrides drizzle's abstract `SQLiteSession.prepareQuery`, whose positional signature drizzle calls; the arity is not ours to choose.
  public prepareQuery<T extends QueryConfig>(
    query: Query,
    fields: SelectedFieldsOrdered | undefined,
    executeMethod: SQLiteExecuteMethod,
    isResponseInArrayMode: boolean,
    customResultMapper?: ResultMapper,
  ): NodeSqlitePreparedQuery<T> {
    return new NodeSqlitePreparedQuery<T>(this.#client, this.#logger, { query, fields, executeMethod, isResponseInArrayMode, customResultMapper });
  }

  /** Run every item in one `BEGIN IMMEDIATE` transaction and map each result as its own query would. */
  public async batch(queries: readonly BatchItem<"sqlite">[]): Promise<unknown[]> {
    const prepared = queries.map((query): PreparedQuery => {
      if (!isPreparable(query)) {
        throw new TypeError("@orb/db: a batch item is not a drizzle query");
      }
      return query._prepare();
    });
    const statements = prepared.map((query): DbStatement => {
      const built = query.getQuery();
      return { sql: built.sql, args: built.params.map(asDbArg) };
    });
    const results = await this.#client.batch(statements);
    return results.map((result, index) => prepared[index]?.mapResult(result, true));
  }

  public transaction(): Promise<never> {
    return Promise.reject(new Error(TRANSACTION_REFUSAL));
  }

  public extractRawAllValueFromBatchResult(result: unknown): unknown {
    const { columns, rows } = resultSetOf(result);
    return rows.map((row) => rowObject(columns, row));
  }

  public extractRawGetValueFromBatchResult(result: unknown): unknown {
    const { columns, rows } = resultSetOf(result);
    const row = rows[0];
    return row === undefined ? undefined : rowObject(columns, row);
  }

  public extractRawValuesValueFromBatchResult(result: unknown): unknown {
    return resultSetOf(result).rows;
  }
}

/** The drizzle database over one {@link DbClient}, with drizzle's typed `batch`. */
export class NodeSqliteDatabase<TSchema extends Record<string, unknown> = Record<string, never>> extends BaseSQLiteDatabase<"async", DbResultSet, TSchema> {
  static override readonly [entityKind]: string = "NodeSqliteDatabase";

  readonly #session: NodeSqliteSession<TSchema, ExtractTablesWithRelations<TSchema>>;

  public constructor(
    dialect: SQLiteAsyncDialect,
    session: NodeSqliteSession<TSchema, ExtractTablesWithRelations<TSchema>>,
    schema: RelationalSchemaConfig<ExtractTablesWithRelations<TSchema>> | undefined,
  ) {
    super("async", dialect, session, schema);
    this.#session = session;
  }

  public async batch<U extends BatchItem<"sqlite">, T extends Readonly<[U, ...U[]]>>(batch: T): Promise<BatchResponse<T>> {
    // Each element is mapped by its own prepared query, so the tuple's element types hold.
    return (await this.#session.batch(batch)) as BatchResponse<T>;
  }
}
