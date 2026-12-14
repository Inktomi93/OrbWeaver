---
paths:
  - packages/db/**
---

# Database

## Schema changes use forward migrations

Every schema change ships as a numbered migration. Never regenerate the baseline. The boot guard never resets a diverged database automatically.

1. For a postlaunch schema change, edit the schema file, then run
   `pnpm --filter @orb/db exec drizzle-kit generate --name <what-changed> --config=drizzle.config.ts`.
2. Commit the generated SQL, snapshot, and journal. Review the SQL by hand.
3. Put any data backfill in the same migration file, after the DDL.
4. Run `pnpm --filter @orb/db exec drizzle-kit check --config=drizzle.config.ts` and `pnpm exec biome check --write` on the meta files.
5. Preserve the numbered migration and review its SQL before commit.
6. Land a migration's body in the same merge as its number. Boot compares recorded migration hashes, so a database that booted a placeholder body refuses the real one.
7. Write no row-returning statement in a migration. The driver's `migrate` refuses it and rolls the migration back.
8. State every stamp column in a migration's `INSERT`. The stored wall-clock default is not a value to rely on.
9. When a migration rebuilds a table for another reason, write its stamps as `integer(name).notNull()` in the schema, so that rebuild drops the stored default.

`pnpm seed:demo --fresh` is the only wipe. Never open the live db with the `sqlite3` CLI while
the server runs; it can checkpoint and delete the WAL out from under the server. Read live state
through the app or an immutable copy.

## Writes

- A row stamp column is `stampColumn` from `packages/db/src/custom-types/index.ts`. The schema type requires the
  stamp, so every insert states it from the injected clock (`tests/db/schema/stamp-columns-required.test-d.ts`).
  The stored `(unixepoch() * 1000)` default is a backstop that nothing may rely on: it exists only so the DDL is
  unchanged, and it goes when its table is next rebuilt for another reason. A raw SQL insert and an `INSERT ... SELECT`
  state their stamps too. The `STAMP_DEFAULT_SYNTAX` entry of `no-restricted-syntax` in `eslint.config.ts` refuses
  wall-clock SQL in a schema file (`tests/tooling/eslint-db-stamp-defaults.test.ts`).
- `db.transaction` is banned. `batchMany` is the one atomic unit and bans a `SELECT` ahead of
  writes. Guard a race with a scalar subquery in the write statement, or accept the batch's own
  latency as the check window.
- `INSERT ... SELECT` renders projection columns unqualified. Spell correlated subquery columns
  as `` sql`${table}.${sql.identifier(name)}` `` and dump the generated SQL to check.
- `UPDATE ... RETURNING` reports post-update values on SQLite. Read, then clear, in two
  statements, never one.
- Upsert against a partial unique index needs `onConflictDoUpdate` with `targetWhere` and an
  identity set; `onConflictDoNothing` cannot target it.
- A junction keyed only by parent and content-addressed asset id loses rows when two names share
  identical bytes. Key on parent, asset id, and name, with an empty-string sentinel, never null.
- A JSON column typed `Record<string, unknown>` or `unknown` lets a reader outrun its producer.
  Close the type with a shape both sides import; `JsonValue` from `@orb/kit/json` closes free-form JSON.
  `tests/db/schema/json-columns-closed.test-d.ts` (node world, `pnpm typecheck tsconfig.node.json`)
  names every column whose type still reaches an open type, including a column with no `$type`.
- A JSON column whose writers must pass one narrowing function types it `NarrowedJsonObject` from `@orb/kit/json`.
  tsc refuses a literal, a spread or a rest copy (`tests/db/schema/metadata-columns-narrowed.test-d.ts`).
  `orb/narrowed-json-brand` (`tooling/src/eslint/narrowed-json.ts`) refuses `Object.assign` and an assertion.
- A `Required<$inferInsert>` column allow-list names a column, not what is inside it. Give a JSON
  column its own exhaustive object-literal check with no spread.
- Before stating a biconditional between two columns, enumerate every writer of both, including
  security or projection strips.
- A refine on a parse-on-read schema bricks already-stored rows. Put coherence checks at the
  write-producing verb, not the reader's schema.
- A new table needs more than the schema file: `ASSET_REFS` if it holds an `AssetId`, the
  `TABLE_SCOPING` row in `packages/db/src/tenancy/index.ts`, the suppression/freshness registries, and a
  test per verb.
- A `stats` rollup column stores the raw delta and only accumulates on conflict, so a negative delta on
  a fresh row inserts negative. Never add a non-negative CHECK constraint on a stats counter column.
  `tests/db/schema/stats-counters-unchecked.int.test.ts` refuses a CHECK that names a counter column.
