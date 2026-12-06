// insert-chunk — the SQLite bound-variable cap, made safe. A single prepared statement may bind at most
// SQLITE_MAX_VARIABLE_NUMBER variables (the default SQLite build `node:sqlite` ships with); past it the statement fails
// with "too many SQL variables". A db-layer primitive (the cap is a SQLite fact, cross-feature), NOT a domain helper.
//
// A multi-row insert binds one variable per column of the table for every row: drizzle writes a column the row leaves
// out as its default, bound like a value. So the per-row count is the table's column count, read from the table and
// never stated by the caller: a stated count drifts when a migration adds a column, and the next large write fails.

import type { Table } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";

const SQLITE_MAX_BOUND_VARS = 32_766;

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/** Split the rows of one multi-row insert into `table` so each statement stays under the bound-variable cap. A row
 *  value given as an SQL expression binds that expression's own parameters, which this count does not see; never an
 *  empty chunk. */
export function chunkInsertRows<R>(table: Table, rows: readonly R[]): R[][] {
  const columnsPerRow = Object.keys(getTableColumns(table)).length;
  return chunked(rows, Math.max(1, Math.floor(SQLITE_MAX_BOUND_VARS / columnsPerRow)));
}

/** Split the values of one `IN (…)` list so each statement stays under the bound-variable cap, leaving
 *  `reservedBinds` for the statement's other parameters (an owner or a scope id); never an empty chunk.
 *  @throws RangeError when `reservedBinds` leaves no room for a value. */
export function chunkBoundValues<V extends string | number>(values: readonly V[], reservedBinds: number): V[][] {
  const size = SQLITE_MAX_BOUND_VARS - reservedBinds;
  if (!Number.isInteger(reservedBinds) || reservedBinds < 0 || size < 1) {
    throw new RangeError(`chunkBoundValues: reservedBinds must be an integer from 0 to ${SQLITE_MAX_BOUND_VARS - 1}, got ${reservedBinds}`);
  }
  return chunked(values, size);
}
