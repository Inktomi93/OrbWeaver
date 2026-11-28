// batch — the `Db.batch` tuple bridge. drizzle types `batch()` as a non-empty readonly tuple of
// `BatchItem<'sqlite'>` (`[U, ...U[]]`); the insert/update builders callers compose don't structurally
// match that tuple without help, which is why the previous codebase had ~59 inline `as BatchItem` casts on the chat
// send path. These helpers centralize the ONE cast: build a plain array of statements, hand it to
// `batchMany`. A db-layer primitive — it bridges `Parameters<Db["batch"]>`, a drizzle type, so it cannot
// be `@orb/kit`-pure. (Core-0-Architecture-and-Structure.md §2, kit-purity.)
//
// TRANSACTION MODE — every batch runs in one `BEGIN IMMEDIATE` transaction (the driver's `batch` in
// `../client/driver/client.ts`). IMMEDIATE takes the write lock at BEGIN, waiting up to `busy_timeout` for a writer
// in another process, so no batch upgrades a read snapshot mid-transaction and none can fail with
// SQLITE_BUSY_SNAPSHOT. The driver runs the whole batch inside one synchronous call, so no other work in this
// process can enter it. A SELECT ahead of writes in a batch stays banned (`.claude/rules/db.md`): every statement is
// built before the batch runs, so a read's rows cannot gate the writes after it. A guard rides inside the write as a
// scalar subquery.

import type { RunnableQuery } from "drizzle-orm/runnable-query";
import type { DbResultSet } from "../client/driver/contract.ts";

/** One statement `Db.batch` accepts (a query builder / prepared statement) whose result rows are not known here.
 *  drizzle's own batch item types the result `any`; `unknown` keeps a result read from an erased list honest. */
export type BatchStmt = RunnableQuery<unknown, "sqlite">;

/**
 * A single statement that is BOTH batchable (assignable to {@link BatchStmt}, so it can ride a `db.batch`)
 * AND directly awaitable to its concrete RETURNING rows `TResult` — the honest type of a drizzle query
 * builder handed to a caller UNEXECUTED yet also runnable standalone. `BatchStmt` alone erases the
 * builder's thenability + result (drizzle types a batch item as the tag-only `RunnableQuery`, so a bare
 * `await` of it trips `await-thenable`); this names the dual nature the seam relies on
 * (markUserLeftStatement/setPendingHostStatement/buildInsertNotification: awaited inline OR handed to a
 * batch). `BatchStmt` itself stays the erased multi-table batch-INPUT type — modelling thenability THERE
 * would lie for the heterogeneous-array case.
 */
export type AwaitableBatchStmt<TResult> = RunnableQuery<TResult, "sqlite"> & PromiseLike<TResult>;

/** A write with no `.returning()`: awaited or batched, it reports the driver's {@link DbResultSet} (`rowsAffected`). */
export type RowsAffectedStmt = AwaitableBatchStmt<DbResultSet>;

/** Identity pass-through that checks a single statement is batchable at the build site. It keeps the
 *  statement's own type, so the row type `db.batch` reports for it survives. */
export function batchStmt<TStmt extends BatchStmt>(stmt: TStmt): TStmt {
  return stmt;
}

/**
 * Bridge a plain array of statements into the non-empty tuple `Db.batch` wants — the ONE sanctioned
 * cast. Replaces the scattered inline `as BatchItem[]` casts.
 *
 * AN EMPTY LIST IS A NO-OP, NOT AN ERROR: `db.batch([])` RESOLVES with `[]` (an empty transaction). The
 * type says non-empty, the runtime is total, and ~90 call sites hand this a computed array
 * whose empty case is a legitimate "nothing to write" (`setTagOrderBatch` among them). Refusing `[]` here
 * would convert every one of those silent no-ops into a crash, which is a regression wearing a
 * hardening's clothes — so the fix is to make the stated contract true rather than to narrow the runtime.
 *
 * A caller that needs "at least one statement" is asserting a DOMAIN invariant and must say so at its own
 * seam, where it knows what an empty list would mean.
 */
export function batchMany<const TStmts extends readonly BatchStmt[]>(stmts: TStmts): Readonly<[TStmts[number], ...TStmts[number][]]>;
export function batchMany(stmts: readonly BatchStmt[]): readonly BatchStmt[] {
  return stmts;
}

/** Bridge a batch whose first statement's rows the caller reads: `Db.batch` types `results[0]` as `lead`'s own
 *  rows, where {@link batchMany} erases them to `unknown`. */
export function batchLed<TLead extends BatchStmt>(lead: TLead, rest: readonly BatchStmt[]): Readonly<[TLead, ...BatchStmt[]]> {
  return [lead, ...rest];
}
