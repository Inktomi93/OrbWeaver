---
kind: adr
status: active
updated: 2026-11-28
---

# The database runs on node:sqlite through our own Drizzle driver

## Context

`@orb/db` ran on a patched native libSQL client, a per-platform binary the install had to build or download. Node ships SQLite as `node:sqlite`, so the database needs no native dependency. Drizzle 0.45 has no `node:sqlite` driver, and the house contract leans on the libSQL client's surface: `db.batch` as the one atomic unit, `rowsAffected`, SQLite result-code names on errors, a client wrap for tracing, and the SQL functions `vector32` and `vector_distance_cos`.

## Decision

- `@orb/db` opens every database through `node:sqlite`'s `DatabaseSync`, one connection per `createDb`. Use the SQLite version Node reports.
- The driver is ours, on Drizzle 0.45's public `sqlite-core` extension points: `packages/db/src/client/driver/`.
  - `client.ts` is the `DbClient` contract: `execute`, `batch`, `migrate`, `close`. A `DbClientWrap` decorates it before Drizzle binds it; `wrapDbClient` in `packages/server/src/foundation/observability/span-text.ts` is the production wrap.
  - `batch` runs every statement in one `BEGIN IMMEDIATE` transaction inside one synchronous call. A failure rolls it back and names its `statementIndex`.
  - `migrate` turns foreign keys off on the connection, runs the statements in one transaction, and turns them back on. It refuses a statement that returns rows.
  - The value contract matches the libSQL client's: a non-finite number throws, a boolean binds as 0 or 1, a `Date` as epoch ms. An integer past the safe range throws on read.
  - The client's argument type excludes `undefined` and a plain object. Drizzle's parameters are untyped, so the session refuses both before they reach the client.
  - `errors.ts` names every SQLite result code on a `DbDriverError` (`code` primary, `extendedCode` extended), so `isConstraintViolation` classifies by name.
  - `session.ts` is the Drizzle session, prepared query and database with `batch`. It reads `mapResultRow` and `joinsNotNullableMap`, which the drizzle-orm patch declares.
  - `vector-functions.ts` registers `vector32` and `vector_distance_cos` as deterministic functions. The distance is `f32CosineDistance` in `packages/kit/src/vector-math/index.ts`: float32 accumulators rounded per operation, so it returns the bits libSQL returned. `tests/db/client/vector-functions.int.test.ts` compares it against distances recorded from libSQL over seeded synthetic vectors.
- `DATABASE_URL` is a `file:` URL or `:memory:`. It points a run at its own database file. The env parse refuses any other value without echoing it (`packages/server/src/foundation/env/record/index.ts`).

## Consequences

- The install has no native database dependency on Windows, macOS or Linux.
- A remote database is no longer possible. Nothing used one.
- The vector scan runs in JavaScript. It is slower than libSQL's C scan and stays exact.
- A text value keeps an embedded NUL. The NUL rule in `packages/kit/src/strings/index.ts` still holds, because SQLite's text functions stop at a NUL.
- A Drizzle bump that drops a driver internal fails tsc in `packages/db/src/client/driver/session.ts`.
- A statement resolves in a microtask, with no thread hop. A test that orders two concurrent flows waits on the statement it means, never on driver latency. `tests/server/domain/automation/engine/disabled-installer-events.int.test.ts` parks the delivery's account read until it has read the disable. `tests/server/domain/workloads/engine/boot-reclaim.int.test.ts` runs on a root with no job runner, so the reclaim sees only its own row.

## Alternatives rejected

- Drizzle's `sqlite-proxy` driver: a raw read and a mapped select reach it the same way, so raw rows would become arrays, and a run has no typed `rowsAffected`.
- The sqlite-vec extension for the vector functions: a native per-platform binary again, pre-1.0, and its distances differ from libSQL's in the last bits.
- Keeping `@libsql/client` as a type-only dependency for drizzle-kit's API types: it keeps the native install. The drizzle-kit patch types `pushSQLiteSchema` over `BaseSQLiteDatabase` instead.
- Drizzle 1.0.0-rc.6 with its `drizzle-orm/node-sqlite` driver, sized against this tree:
  - Breakage: the first typecheck program failed before the test worlds and tooling ran. Drizzle's own declarations stay defective under `skipLibCheck: false`, the tenancy table-config shape changed (`fullSchema` is gone), `relations` became `defineRelations` (the D356 seam), and several select, insert and type names changed.
  - `drizzle-kit/api` is gone; the schema diff moves to `drizzle-kit/payload/sqlite` on snapshot v7, so `freshDb` in `tests/support/node/db.ts` changes too.
  - Integer `sql` fields without `.mapWith()` decode as `bigint` on node-sqlite, so every `sql<number>` count and sum would change type at runtime.
  - Both patches must be rewritten. No drizzle-orm hunk applies, and the patch cannot shrink to sqlite-core, because `drizzle-orm/column-builder.d.ts` imports every dialect. The drizzle-kit `api.d.ts` is gone, and its successors still name `D1Database` without importing it.
  - Migrations: the 1.0 migrator refuses a folder with `meta/_journal.json`. `drizzle-kit up` converts it to one timestamped folder per migration. On first boot every database gets `ALTER TABLE __drizzle_migrations ADD COLUMN name, applied_at` and stores second-precision `created_at`. `checkBaseline` and `pendingMigrations` would move to folder names. A migration hash is unchanged.
  - The rc.6 node-sqlite driver has no `batch`, no `rowsAffected`, no result-code names, no wrap seam for tracing, and a `"sync"` session. A custom session would still be needed for batch and errors.
  - Each release candidate lists breaking changes.
  - The 1.0 move waits for a stable 1.0. The `DbClient` contract is the seam its driver either covers or keeps.
