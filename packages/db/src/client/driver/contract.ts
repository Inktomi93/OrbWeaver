// The database client contract: the shapes a statement, a result and a client take, and the wrap seam. Import-free,
// so a module that only types a wrap (`foundation/observability`'s tracer, which a plugin Worker loads) never loads
// the driver, drizzle or the schema (the plugin-worker-no-db depcruise rule holds that line).

/** A value SQLite stores. */
export type SqlValue = null | number | bigint | string | Uint8Array;

/** A value a statement may bind; `./client.ts` converts each at the boundary. */
export type DbArg = SqlValue | boolean | Date | ArrayBuffer;

/** One SQL statement and its positional arguments. */
export interface DbStatement {
  readonly sql: string;
  readonly args?: readonly DbArg[];
}

/** A statement's result. A statement that returns rows reports `rowsAffected` 0; its rows are the result. */
export interface DbResultSet {
  readonly columns: readonly string[];
  readonly rows: readonly (readonly SqlValue[])[];
  readonly rowsAffected: number;
  readonly lastInsertRowid: bigint | undefined;
}

/** The connection surface `createDb` builds and a {@link DbClientWrap} decorates. */
export interface DbClient {
  readonly closed: boolean;
  readonly execute: (statement: DbStatement | string) => Promise<DbResultSet>;
  /** Run every statement in one `BEGIN IMMEDIATE` transaction; a failure rolls all of them back. */
  readonly batch: (statements: readonly (DbStatement | string)[]) => Promise<DbResultSet[]>;
  /** Run a migration's statements in one transaction with foreign-key enforcement off around it. */
  readonly migrate: (statements: readonly (DbStatement | string)[]) => Promise<DbResultSet[]>;
  /** Close the connection. Closing a closed client does nothing. */
  readonly close: () => void;
}

/** Decorates the client before drizzle binds it; `foundation/observability` passes its tracer in this way. */
export type DbClientWrap = (client: DbClient) => DbClient;
