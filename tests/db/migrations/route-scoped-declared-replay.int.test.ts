// A connection's route facts move onto route entries: its server features to `declared.server`, and its api features,
// its `extras` column and its request-body pair to an entry for every route key of its row, since the old facts held on
// every route the connection offers. Each level's parse strips a key it does not know, so a row the migration missed
// would read back without its facts and no error; each case reads an old-shaped row back through the production parse
// after the chain runs.
// Red: before the migration lands, every moved fact reads back absent.
// @subject packages/db/src/migrations/0053_route-scoped-declared.sql

import type { DeclaredCapability, DeclaredRouteKey, ProviderId } from "@orb/contracts/inference";
import {
  CUSTOM_OPENAI_PROVIDER_ID,
  connectionTransportSchema,
  declaredCapabilitySchema,
  declaredRouteKeySchema,
  declaredRouteOf,
  OPENAI_PROVIDER_ID,
  providerIdSchema,
  VLLM_PROVIDER_ID,
  WIRE,
} from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { createDb, runMigrations } from "@orb/db";
import type { IdSource, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const MIGRATION = "0053_route-scoped-declared";
const STAMP = 1_797_000_000_000;
const ADMIN_ROW = providerIdSchema.parse("acme-local");
const PRICE = { inputPerMTok: 1, outputPerMTok: 2 };
const CHAT: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: "chat-completions", path: null };
const RESPONSES: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: "responses", path: null };
const WHOLE: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: null, path: null };
const PLUGIN_ROW = providerIdSchema.parse("plugin:acme/srv");
const MESSAGES_PATH = declaredRouteKeySchema.parse({ wire: "anthropic-messages", api: "anthropic-messages", path: "/anthropic" });
const byKey = (keys: readonly DeclaredRouteKey[]): readonly DeclaredRouteKey[] => keys.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

/** A stored provider row of `kind`, its routes as given. */
async function seedProviderRow(
  db: Db,
  row: { readonly id: ProviderId; readonly hash: string; readonly kind: "admin" | "plugin"; readonly routes: readonly object[] },
): Promise<void> {
  await db.run(
    sql`insert into provider_rows (id, label, auth, catalog, metered, features, routes, definition_hash, origin_kind, created_at)
        values (${row.id}, 'Acme', 'endpoint', 'url', 0, null, ${JSON.stringify(row.routes)}, ${row.hash}, ${row.kind}, ${STAMP})`,
  );
}

interface OldConnection {
  readonly providerId: ProviderId;
  readonly api?: string;
  readonly declared: object | null;
  readonly extras?: object;
  readonly transport?: object;
}

/** A connection row as an older build stored it, with its `extras` column. */
async function seedConnection(db: Db, ids: IdSource, row: OldConnection): Promise<UserConnectionId> {
  const owner = await seedPriorUser(db, ids);
  const credential: UserCredentialId = ids.typeId(ID_PREFIX.userCredential);
  const connection: UserConnectionId = ids.typeId(ID_PREFIX.userConnection);
  await db.run(
    sql`insert into user_credentials (id, owner_id, provider, ciphertext, iv, tag, created_at) values (${credential}, ${owner.id}, ${row.providerId}, 'c', 'i', 't', ${STAMP})`,
  );
  await db.run(
    sql`insert into user_connections (id, owner_id, label, provider_id, credential_id, model, api, declared, extras, transport, created_at, updated_at)
        values (${connection}, ${owner.id}, 'Old', ${row.providerId}, ${credential}, 'old-model', ${row.api ?? "auto"}, ${row.declared === null ? null : JSON.stringify(row.declared)},
          ${row.extras === undefined ? null : JSON.stringify(row.extras)}, ${row.transport === undefined ? null : JSON.stringify(row.transport)}, ${STAMP}, ${STAMP})`,
  );
  return connection;
}

/** The stored declaration and transport, through the production parses. */
async function storedOf(db: Db, id: UserConnectionId): Promise<{ readonly declared: DeclaredCapability | null; readonly transport: unknown }> {
  const row = present(
    await db.get<{ declared: string | null; transport: string | null }>(sql`select declared, transport from user_connections where id = ${id}`),
  );
  return {
    declared: row.declared === null ? null : declaredCapabilitySchema.parse(JSON.parse(row.declared)),
    transport: row.transport === null ? null : connectionTransportSchema.parse(JSON.parse(row.transport)),
  };
}

/** Each entry's route keys, in a fixed order, so a case states the set. */
function routeKeysOf(declared: DeclaredCapability | null): readonly DeclaredRouteKey[] {
  return byKey((declared?.routes ?? []).map((entry) => entry.route));
}

test("an auto connection's api features, extras and body pair land on every route of its row, its server features on the server", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const id = await seedConnection(chain.db, ids, {
    providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID),
    declared: { kind: "generation", features: { detectServer: false, pricing: PRICE, antislop: true } },
    extras: { ["top_k"]: 40, stop: null },
    transport: { headers: { ["x-box"]: "lab" }, includeBody: { seed: 7 }, excludeBody: ["user"] },
  });

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const { declared, transport } = await storedOf(chain.db, id);
  expect(declared?.server).toStrictEqual({ detectServer: false });
  // The row's two chat routes and its route as a whole, which an image task reads.
  expect(routeKeysOf(declared)).toStrictEqual(byKey([CHAT, WHOLE, RESPONSES]));
  for (const key of [CHAT, RESPONSES, WHOLE]) {
    expect(declaredRouteOf(declared, key)).toStrictEqual({
      route: key,
      features: { pricing: PRICE, antislop: true },
      extras: { ["top_k"]: 40, stop: null },
      transport: { includeBody: { seed: 7 }, excludeBody: ["user"] },
    });
  }
  expect(transport).toStrictEqual({ headers: { ["x-box"]: "lab" } });
});

test("an embedder's extras land on the route a vector task resolves on, and the extras column is gone", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const id = await seedConnection(chain.db, ids, {
    providerId: providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID),
    declared: { kind: "embedding", embedding: { dims: 8 } },
    extras: { truncate: "END" },
  });
  // The control: a connection with nothing to move keeps its row as it was.
  const untouched = await seedConnection(chain.db, ids, {
    providerId: providerIdSchema.parse(VLLM_PROVIDER_ID),
    declared: { kind: "generation" },
    transport: { headers: { a: "b" } },
  });

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  expect(declaredRouteOf((await storedOf(chain.db, id)).declared, WHOLE)?.extras).toStrictEqual({ truncate: "END" });
  expect(await storedOf(chain.db, untouched)).toStrictEqual({ declared: { kind: "generation" }, transport: { headers: { a: "b" } } });
  const columns = await chain.db.all<{ name: string }>(sql`select name from pragma_table_info('user_connections')`);
  expect(columns.map((column) => column.name)).not.toContain("extras");
  expect(columns.map((column) => column.name)).toContain("declared");
});

test("a connection on an admin row takes the routes stored on that row, each route of a path its own entry", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  await seedProviderRow(chain.db, {
    id: ADMIN_ROW,
    hash: "stored-hash",
    kind: "admin",
    routes: [
      { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] },
      { wire: "anthropic-messages", apis: ["anthropic-messages"], path: "/anthropic" },
    ],
  });
  const ids = createIdSource(createSeededIds().next);
  const id = await seedConnection(chain.db, ids, { providerId: ADMIN_ROW, declared: { features: { prefill: "prefix-flag" } } });

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const { declared } = await storedOf(chain.db, id);
  expect(routeKeysOf(declared)).toStrictEqual(byKey([CHAT, WHOLE, MESSAGES_PATH]));
  expect(declaredRouteOf(declared, MESSAGES_PATH)?.features).toStrictEqual({ prefill: "prefix-flag" });
  expect(declared?.server).toBeUndefined();
});

test("a plugin connection takes the routes of the definition its owner's claim names, not another owner's", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const chatRoute = { wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] };
  await seedProviderRow(chain.db, { id: PLUGIN_ROW, hash: "hash-own", kind: "plugin", routes: [chatRoute] });
  // Another owner's definition of the same id speaks a second route.
  await seedProviderRow(chain.db, {
    id: PLUGIN_ROW,
    hash: "hash-other",
    kind: "plugin",
    routes: [chatRoute, { wire: "anthropic-messages", apis: ["anthropic-messages"], path: "/anthropic" }],
  });
  const ids = createIdSource(createSeededIds().next);
  const own = await seedConnection(chain.db, ids, { providerId: PLUGIN_ROW, declared: null, extras: { seed: 1 } });
  const other = await seedConnection(chain.db, ids, { providerId: PLUGIN_ROW, declared: null, extras: { seed: 2 } });
  for (const [id, hash] of [
    [own, "hash-own"],
    [other, "hash-other"],
  ] as const) {
    await chain.db.run(
      sql`insert into plugin_provider_claims (owner_id, provider_id, definition_hash, plugin_id)
          select owner_id, provider_id, ${hash}, null from user_connections where id = ${id}`,
    );
  }

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  expect(routeKeysOf((await storedOf(chain.db, own)).declared)).toStrictEqual(byKey([CHAT, WHOLE]));
  // The control: the other owner's connection reads its own definition, which has the Messages route.
  expect(routeKeysOf((await storedOf(chain.db, other)).declared)).toStrictEqual(byKey([CHAT, WHOLE, MESSAGES_PATH]));
});

test("a pinned connection's facts land on every route of its row, and the pin stays", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const id = await seedConnection(chain.db, ids, {
    providerId: providerIdSchema.parse(OPENAI_PROVIDER_ID),
    api: "responses",
    declared: { features: { pricing: PRICE } },
  });

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const { declared } = await storedOf(chain.db, id);
  expect(routeKeysOf(declared)).toStrictEqual(byKey([CHAT, WHOLE, RESPONSES]));
  expect(declaredRouteOf(declared, CHAT)?.features).toStrictEqual({ pricing: PRICE });
  const pin = present(await chain.db.get<{ api: string }>(sql`select api from user_connections where id = ${id}`));
  expect(pin.api).toBe("responses");
});

test("a connection whose row is gone keeps its server features and its headers, and a transport with no body pair keeps its bytes", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const gone = await seedConnection(chain.db, ids, {
    providerId: providerIdSchema.parse("acme-gone"),
    declared: { kind: "generation", features: { detectServer: false, pricing: PRICE } },
    extras: { seed: 3 },
    transport: { headers: { a: "b" }, includeBody: { seed: 4 } },
  });
  // An empty transport is part of an embedder's fingerprint: it must not turn into no transport.
  const emptyTransport = await seedConnection(chain.db, ids, {
    providerId: providerIdSchema.parse(VLLM_PROVIDER_ID),
    declared: { kind: "embedding" },
    extras: { truncate: "START" },
    transport: {},
  });

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  // No route of the gone row can resolve, so no entry holds the price, the extras or the body pair.
  expect(await storedOf(chain.db, gone)).toStrictEqual({
    declared: { kind: "generation", server: { detectServer: false } },
    transport: { headers: { a: "b" } },
  });
  const kept = await storedOf(chain.db, emptyTransport);
  expect(kept.transport).toStrictEqual({});
  expect(declaredRouteOf(kept.declared, WHOLE)?.extras).toStrictEqual({ truncate: "START" });
});
