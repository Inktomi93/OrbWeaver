// A credit read states the body it answers with, so a saved declaration that stated only a credits path would stop being read.
// The migration gives each such declaration, on the server, the one shape that read assumed, keeps a
// shape the connection states, leaves a declaration with no path alone, and a second pass changes nothing.
// Red: before the migration lands, the path-only declarations read back with no shape.
// @subject packages/db/src/migrations/0060_openrouter-credits-reply.sql

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema, providerIdSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { createDb, runMigrations } from "@orb/db";
import type { IdSource, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const MIGRATION = "0060_openrouter-credits-reply";
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";
const STAMP = 1_797_100_000_000;
const CUSTOM = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const PATH = "/billing/credits";

const SAVED = [
  {
    name: "a credits path on the server",
    saved: { kind: "generation", server: { creditsPath: PATH } },
    shaped: { kind: "generation", server: { creditsPath: PATH, creditsReply: "openrouter" } },
  },
  { name: "a path and the shape it states", saved: { kind: "generation", server: { creditsPath: PATH, creditsReply: "openrouter" } }, shaped: null },
  { name: "no credits path", saved: { kind: "generation", server: { detectServer: false } }, shaped: null },
  { name: "no declaration", saved: null, shaped: null },
] as const;

async function seedConnection(db: Db, ids: IdSource, declared: object | null): Promise<UserConnectionId> {
  const owner = await seedPriorUser(db, ids);
  const credential: UserCredentialId = ids.typeId(ID_PREFIX.userCredential);
  const connection: UserConnectionId = ids.typeId(ID_PREFIX.userConnection);
  await db.run(
    sql`insert into user_credentials (id, owner_id, provider, ciphertext, iv, tag, created_at) values (${credential}, ${owner.id}, ${CUSTOM}, 'c', 'i', 't', ${STAMP})`,
  );
  await db.run(
    sql`insert into user_connections (id, owner_id, label, provider_id, credential_id, model, api, declared, created_at, updated_at)
        values (${connection}, ${owner.id}, 'Old', ${CUSTOM}, ${credential}, 'old-model', 'auto', ${declared === null ? null : JSON.stringify(declared)}, ${STAMP}, ${STAMP})`,
  );
  return connection;
}

async function declaredOf(db: Db, id: UserConnectionId): Promise<unknown> {
  const row = present(await db.get<{ declared: string | null }>(sql`select declared from user_connections where id = ${id}`));
  return row.declared === null ? null : declaredCapabilitySchema.parse(JSON.parse(row.declared));
}

async function reapply(db: Db): Promise<void> {
  const text = readFileSync(join(SHIPPED_MIGRATIONS, `${MIGRATION}.sql`), "utf8");
  for (const statement of text.split(STATEMENT_BREAKPOINT)) {
    await db.run(sql.raw(statement));
  }
}

test.for(SAVED)("a saved connection with $name reads back as the migration states it, and a second pass changes nothing", async ({ saved, shaped }) => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const id = await seedConnection(chain.db, createIdSource(createSeededIds().next), saved);
  const control = saved === null ? null : declaredCapabilitySchema.parse(saved);
  expect(await declaredOf(chain.db, id)).toStrictEqual(control);

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const stored = await declaredOf(chain.db, id);
  expect(stored).toStrictEqual(shaped === null ? control : declaredCapabilitySchema.parse(shaped));
  await reapply(chain.db);
  expect(await declaredOf(chain.db, id)).toStrictEqual(stored);
});
