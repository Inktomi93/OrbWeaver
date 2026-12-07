// A stored long prompt-cache lifetime resets to the short one: autosave wrote the whole settings document, so a
// connection whose owner never picked a lifetime may hold the long one from when it was the default. Every other setting
// on the row stays, a row with the short lifetime or no settings is untouched, and a long lifetime the owner saves through
// the connection update verb after the migration ran stays long. Each row reads back through the production parse.
// Red: before the migration lands, the long lifetime reads back long.
// @subject packages/db/src/schema/connection.ts

import type { PromptCacheSettings } from "@orb/contracts/inference";
import { PROMPT_CACHE_LONG_TTL, promptCacheSettingsSchema, SHIPPED_PROMPT_CACHE } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { createDb, runMigrations } from "@orb/db";
import type { IdSource, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness, migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

// Main generates the migration and prefixes its number at merge.
const MIGRATION = "0057_prompt-cache-short-lifetime";
const STAMP = 1_797_300_000_000;
// Any 32-byte key turns on per-user credential storage, so the re-pick case saves through the product.
const SECRET_BOX_KEY = Buffer.alloc(32, 7);

/** Settings an older autosave stored: the long lifetime beside choices the owner did make. */
const AUTOSAVED_LONG: PromptCacheSettings = { enabled: true, cacheSystem: false, historyDepth: 6, ttl: PROMPT_CACHE_LONG_TTL, retention: "24h" };

/** A connection row holding `promptCache` as stored JSON, or NULL. */
async function seedConnection(db: Db, ids: IdSource, promptCache: PromptCacheSettings | null): Promise<UserConnectionId> {
  const owner = await seedPriorUser(db, ids);
  const credential: UserCredentialId = ids.typeId(ID_PREFIX.userCredential);
  const connection: UserConnectionId = ids.typeId(ID_PREFIX.userConnection);
  await db.run(
    sql`insert into user_credentials (id, owner_id, provider, ciphertext, iv, tag, created_at) values (${credential}, ${owner.id}, 'anthropic', 'c', 'i', 't', ${STAMP})`,
  );
  await db.run(
    sql`insert into user_connections (id, owner_id, label, provider_id, credential_id, model, api, prompt_cache, created_at, updated_at)
        values (${connection}, ${owner.id}, 'Stored', 'anthropic', ${credential}, 'claude-sonnet-5-5', 'auto',
          ${promptCache === null ? null : JSON.stringify(promptCache)}, ${STAMP}, ${STAMP})`,
  );
  return connection;
}

/** The stored settings through the production parse, or `null` for a row that stores none. */
async function storedOf(db: Db, id: UserConnectionId): Promise<PromptCacheSettings | null> {
  const row = present(await db.get<{ promptCache: string | null }>(sql`select prompt_cache as promptCache from user_connections where id = ${id}`));
  return row.promptCache === null ? null : promptCacheSettingsSchema.parse(JSON.parse(row.promptCache));
}

test("a stored long lifetime resets to the short one and keeps every other setting; short and unset rows are untouched", async () => {
  const ids = createIdSource(createSeededIds().next);
  await using before = await migrationsBefore(MIGRATION);
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, before.path);
  const long = await seedConnection(owned.db, ids, AUTOSAVED_LONG);
  const short = await seedConnection(owned.db, ids, SHIPPED_PROMPT_CACHE);
  const unset = await seedConnection(owned.db, ids, null);

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  expect(await storedOf(owned.db, long)).toEqual({ enabled: true, cacheSystem: false, historyDepth: 6, ttl: "5m", retention: "24h" });
  expect(await storedOf(owned.db, short)).toEqual(SHIPPED_PROMPT_CACHE);
  expect(await storedOf(owned.db, unset)).toBeNull();
});

test("a long lifetime the owner saves after the migration ran stays long", async () => {
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, SHIPPED_MIGRATIONS);
  await using root = await createServerHarness({ db: owned.db, logLevel: "error", secretBoxKey: SECRET_BOX_KEY });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: "anthropic", key: "prompt-cache-repick-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: "anthropic",
    credentialId: credential.id,
    baseUrl: null,
    model: "claude-sonnet-5-5",
  });
  await root.services.connection.update({ principal, connectionId: connection.id, patch: { promptCache: AUTOSAVED_LONG } });

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  expect(await storedOf(owned.db, connection.id)).toEqual(AUTOSAVED_LONG);
});
