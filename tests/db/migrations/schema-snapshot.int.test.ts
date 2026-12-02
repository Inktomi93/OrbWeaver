// Every schema change ships as a numbered migration (.claude/rules/db.md). drizzle-kit writes a snapshot beside each
// migration and diffs the next one from it, so the newest snapshot must already hold the live schema: a schema edit
// with no generated migration leaves statements here, and a hand-written SQL file with no snapshot leaves them too.
// The buddy database has its own chain and its own schema (D363), so each chain runs both cases over its own pair.
// @subject packages/db/src/migrations/meta/_journal.json
// @subject packages/db/src/schema/index.ts
// @subject packages/db/src/buddy/migrations/meta/_journal.json
// @subject packages/db/src/buddy/schema.ts

import { users as usersTable } from "@orb/db";
// biome-ignore lint/performance/noNamespaceImport: drizzle-kit's snapshot API takes a whole schema module as a Record — the canonical way to pass every table.
import * as buddySchema from "@orb/db/buddy-schema";
import { expect, test } from "@orb/testkit/node";
import type { SchemaSnapshot } from "@orb/testkit/node/composed";
import { latestSchemaSnapshot, SHIPPED_BUDDY_MIGRATIONS, SHIPPED_MIGRATIONS, schemaStatementsSince } from "@orb/testkit/node/composed";
import { getTableName } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

interface Chain {
  readonly name: string;
  readonly chainDir: string;
  /** The database's own schema; absent for the main one, which {@link schemaStatementsSince} defaults to. */
  readonly schema?: Parameters<typeof schemaStatementsSince>[1];
  /** A table whose last column the planted case takes out of the snapshot, so the next migration owes an ADD. */
  readonly planted: SQLiteTable;
}

const CHAINS: readonly Chain[] = [
  { name: "main", chainDir: SHIPPED_MIGRATIONS, planted: usersTable },
  { name: "buddy", chainDir: SHIPPED_BUDDY_MIGRATIONS, schema: buddySchema, planted: buddySchema.buddySnapshots },
];

/** The newest snapshot of `chain` with one column of `planted` taken out: the live schema then carries a column no
 *  migration made. */
function withoutOneColumn(snapshot: SchemaSnapshot, planted: SQLiteTable): { readonly snapshot: SchemaSnapshot; readonly column: string } {
  const plantedSnapshot = structuredClone(snapshot);
  const table = plantedSnapshot.tables[getTableName(planted)];
  const column = Object.keys(table?.columns ?? {}).at(-1);
  if (table === undefined || column === undefined) {
    throw new Error(`the newest snapshot has no ${getTableName(planted)} column to take out`);
  }
  table.columns = Object.fromEntries(Object.entries(table.columns).filter(([name]) => name !== column));
  return { snapshot: plantedSnapshot, column };
}

for (const chain of CHAINS) {
  test(`the newest ${chain.name} migration snapshot holds the live schema`, async () => {
    expect(await schemaStatementsSince(await latestSchemaSnapshot(chain.chainDir), chain.schema)).toEqual([]);
  });

  test(`a ${chain.name} schema column the snapshot lacks is a statement the next migration must carry`, async () => {
    const { snapshot, column } = withoutOneColumn(await latestSchemaSnapshot(chain.chainDir), chain.planted);

    expect(await schemaStatementsSince(snapshot, chain.schema)).toEqual([
      expect.stringMatching(new RegExp(`ALTER TABLE \`${getTableName(chain.planted)}\` ADD \`${column}\``, "u")),
    ]);
  });
}
