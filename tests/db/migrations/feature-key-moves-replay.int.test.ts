// Stored feature keys follow the route-keyed facts: `samplerOrder` and `bannedStrings` are spelled
// `samplerOrderSpelling` and `bannedStringsSpelling`, `keepAlive` and `numBatch` are route features, and a beta chat path
// is a route of its own. Each level's parse strips a key it does not know, so a row the migration missed would read back
// without its value and no error; each case reads an old-shaped row back through the production parse after the chain
// runs. Catalog snapshots in the old price spelling are deleted, since their parse would read every model unpriced.
// Red: before the migration lands, every old key reads back absent. The chain runs on past this migration, so each
// connection case reads the route entry the later route-scoped move puts the connection's api features in.
// @subject packages/db/src/migrations/0051_feature-key-moves.sql

import type { DeclaredCapability, ProviderDef } from "@orb/contracts/inference";
import { declaredCapabilitySchema, declaredRouteOf, providerIdSchema, storedProviderDefSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { createDb, providerRows, runMigrations, settings, userConnections } from "@orb/db";
import type { IdSource, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

/** The chain stops here: the backfill that follows states values on a Custom connection this case's declarations must not gain. */
const BACKFILL_MIGRATION = "0059_custom-bake-backfill";
const MIGRATION = "0051_feature-key-moves";
const STAMP = 1_796_000_000_000;
const ADMIN_ROW = providerIdSchema.parse("acme-local");
const CHAT_ROUTE = { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] } as const;

/** A connection row whose declaration is `declared` as an older build stored it. */
async function seedConnection(db: Db, ids: IdSource, declared: object): Promise<UserConnectionId> {
  const owner = await seedPriorUser(db, ids);
  const credential: UserCredentialId = ids.typeId(ID_PREFIX.userCredential);
  const connection: UserConnectionId = ids.typeId(ID_PREFIX.userConnection);
  await db.run(
    sql`insert into user_credentials (id, owner_id, provider, ciphertext, iv, tag, created_at) values (${credential}, ${owner.id}, 'custom-openai', 'c', 'i', 't', ${STAMP})`,
  );
  await db.run(
    sql`insert into user_connections (id, owner_id, label, provider_id, credential_id, model, api, declared, created_at, updated_at)
        values (${connection}, ${owner.id}, 'Local', 'custom-openai', ${credential}, 'local-model', 'auto', ${JSON.stringify(declared)}, ${STAMP}, ${STAMP})`,
  );
  return connection;
}

async function declaredOf(db: Db, id: UserConnectionId): Promise<DeclaredCapability> {
  const [row] = await db.select({ declared: userConnections.declared }).from(userConnections).where(eq(userConnections.id, id));
  return declaredCapabilitySchema.parse(present(row?.declared));
}

/** The features a connection states for the custom row's chat api. */
async function chatFeaturesOf(db: Db, id: UserConnectionId): Promise<object | undefined> {
  return declaredRouteOf(await declaredOf(db, id), { wire: CHAT_ROUTE.wire, api: "chat-completions", path: null })?.features;
}

/** An admin provider row stored as an older build wrote it. */
async function seedAdminRow(db: Db, row: { readonly features?: object; readonly routes: readonly object[] }): Promise<void> {
  await db.run(
    sql`insert into provider_rows (id, label, auth, catalog, metered, features, routes, definition_hash, origin_kind, created_at)
        values (${ADMIN_ROW}, 'Acme local', 'endpoint', 'url', 0, ${row.features === undefined ? null : JSON.stringify(row.features)}, ${JSON.stringify(row.routes)}, 'stored-hash', 'admin', ${STAMP})`,
  );
}

/** The admin row as the provider store reads it. */
async function adminRowOf(db: Db): Promise<ProviderDef> {
  const row = nonEmpty(await db.select().from(providerRows).where(eq(providerRows.id, ADMIN_ROW)))[0];
  return storedProviderDefSchema.parse({
    id: row.id,
    label: row.label,
    auth: row.auth,
    catalog: row.catalog,
    metered: row.metered,
    ...(row.features === null ? {} : { features: row.features }),
    routes: row.routes,
  });
}

test("a connection's declared sampler-order and phrase-ban spellings read back under their route-feature names", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const id = await seedConnection(chain.db, ids, {
    kind: "generation",
    features: { samplerOrder: "llama-cpp", bannedStrings: "logit-bias-ban", detectServer: false },
  });
  // The control: the stored spelling is what the parse drops.
  expect(await chatFeaturesOf(chain.db, id)).toBeUndefined();

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect(await chatFeaturesOf(chain.db, id)).toStrictEqual({ samplerOrderSpelling: "llama-cpp", bannedStringsSpelling: "logit-bias-ban" });
  expect((await declaredOf(chain.db, id)).server).toStrictEqual({ detectServer: false });
});

test("a connection's declared beta chat path goes, and its base states the beta-gated fields it cannot carry", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const prefixed = await seedConnection(chain.db, ids, {
    kind: "generation",
    features: { betaChatPath: "/beta", prefill: "prefix-flag", strictJson: "default-on" },
  });
  const pathOnly = await seedConnection(chain.db, ids, { kind: "generation", features: { betaChatPath: "/beta", prefill: "continue-final-message" } });
  const untouched = await seedConnection(chain.db, ids, { kind: "generation", features: { prefill: "prefix-flag" } });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect(await chatFeaturesOf(chain.db, prefixed)).toStrictEqual({ prefill: "uncarried", strictJson: "never" });
  expect(await chatFeaturesOf(chain.db, pathOnly)).toStrictEqual({ prefill: "continue-final-message", strictJson: "never" });
  // The control: a declaration that named no beta path keeps every fact it stated.
  expect(await chatFeaturesOf(chain.db, untouched)).toStrictEqual({ prefill: "prefix-flag" });
});

test("an admin route's beta chat path becomes a second chat route on that path, right after the base route", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  await seedAdminRow(chain.db, {
    routes: [
      {
        ...CHAT_ROUTE,
        apis: ["chat-completions", "responses"],
        features: { betaChatPath: "/beta", prefill: "prefix-flag", strictJson: "default-on", detectServer: false },
      },
      { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"], path: "/v2", features: { detectServer: false } },
    ],
  });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  const routes = (await adminRowOf(chain.db)).routes.map(({ apis, path, features }) => ({ apis, path, features }));
  expect(routes).toStrictEqual([
    { apis: ["chat-completions", "responses"], path: undefined, features: { prefill: "uncarried", strictJson: "never" } },
    { apis: ["chat-completions"], path: "/beta", features: { prefill: "prefix-flag", strictJson: "default-on" } },
    { apis: ["responses"], path: "/v2", features: undefined },
  ]);
});

test("an admin route's sampler-order and phrase-ban spellings read back under their route-feature names", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  await seedAdminRow(chain.db, {
    routes: [{ ...CHAT_ROUTE, features: { samplerOrder: "koboldcpp", bannedStrings: "list", prefill: "continue-final-message" } }],
  });
  expect((await adminRowOf(chain.db)).routes[0]?.features).toStrictEqual({ prefill: "continue-final-message" });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect((await adminRowOf(chain.db)).routes[0]?.features).toStrictEqual({
    samplerOrderSpelling: "koboldcpp",
    bannedStringsSpelling: "list",
    prefill: "continue-final-message",
  });
});

test("an admin row's server-level keep-alive and batch size move onto each route, where a route's own value stands", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  await seedAdminRow(chain.db, {
    features: { keepAlive: "10m", numBatch: 512, detectServer: false },
    routes: [{ ...CHAT_ROUTE }, { wire: "openai-compat", dialect: "openai-compatible", apis: ["responses"], features: { numBatch: 256 } }],
  });
  // The control: the server level drops what it no longer holds.
  expect((await adminRowOf(chain.db)).features).toStrictEqual({ detectServer: false });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  const row = await adminRowOf(chain.db);
  expect(row.features).toStrictEqual({ detectServer: false });
  expect(row.routes.map((route) => route.features)).toStrictEqual([
    { keepAlive: "10m", numBatch: 512 },
    { keepAlive: "10m", numBatch: 256 },
  ]);
});

test("a catalog snapshot in the old price spelling is deleted so the next warm fetches it, and the price-free snapshots stay", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const keys = {
    router: "catalog:openrouter",
    list: "catalog:endpoint:http://h:8000#list",
    tenantList: "catalog:endpoint:http://h:8000#@cred#list",
    detect: "catalog:endpoint:http://h:8000#detect2",
    tokens: "catalog:endpoint:http://h:8000#tokens:local-model",
    agentSdk: "catalog:agent-sdk#owner/cred#",
  } as const;
  for (const key of Object.values(keys)) {
    await chain.db.run(sql`insert into settings (key, value, updated_at) values (${key}, ${JSON.stringify("{}")}, ${STAMP})`);
  }

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  const held = (await chain.db.select({ key: settings.key }).from(settings)).map(({ key }) => key);
  expect(held.toSorted()).toStrictEqual([keys.agentSdk, keys.detect, keys.tokens].toSorted());
});
