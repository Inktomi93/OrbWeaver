// The `custom-openai` row stopped baking vLLM's values, so a saved Custom connection states them itself: the migration
// writes the server's image route and error spelling, the thinking switch on both route keys of the row, and the vLLM
// sampler set onto its stored declaration where it states none of its own. Each case plants a declaration an older build
// wrote, reads it back through the production parse before the migration (the facts are absent) and after it, and holds the
// result equal to `backfillCustomBake`, the oracle the fixtures describe the saved state with. A connection that states its
// own values keeps them, a foreign route entry is kept, a connection with its own routes is left as written, and a second
// pass changes nothing.
// Red: before the migration lands, every backfilled fact reads back absent.
// @subject packages/db/src/migrations/0059_custom-bake-backfill.sql

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DeclaredCapability, DeclaredRouteKey } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, declaredCapabilitySchema, providerIdSchema, VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { createDb, runMigrations } from "@orb/db";
import type { IdSource, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { backfillCustomBake, migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const MIGRATION = "0059_custom-bake-backfill";
const STATEMENT_BREAKPOINT = "--> statement-breakpoint";
const STAMP = 1_797_100_000_000;
const CUSTOM = providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID);
const VLLM = providerIdSchema.parse(VLLM_PROVIDER_ID);
const CHAT: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: "chat-completions", path: null };
const WHOLE: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: null, path: null };
const RESPONSES: DeclaredRouteKey = { wire: WIRE.openaiCompat, api: "responses", path: null };

/** The declarations a Custom connection holds before the migration, each stated as an older build wrote it. */
const SAVED = [
  {
    name: "an embedding model with its probe off",
    image: "vllm-messages",
    declared: { kind: "embedding", embedding: { dims: 3 }, server: { detectServer: false } },
  },
  {
    name: "a generation model that draws pictures",
    image: "vllm-messages",
    declared: { kind: "generation", generation: { output: { modalities: ["text", "image"] } }, server: { detectServer: false } },
  },
  { name: "a declaration with no kind", image: "vllm-messages", declared: { generation: { context: { window: 1000 } } } },
  { name: "no declaration at all", image: "vllm-messages", declared: null },
  { name: "its own sampler set", image: "vllm-messages", declared: { kind: "generation", generation: { sampling: { temperature: { min: 0, max: 1 } } } } },
  {
    name: "its own image route and error spellings",
    image: "embedding-items",
    declared: { kind: "embedding", server: { detectServer: false, imageEmbedApi: "embedding-items", errorSpellings: [] } },
  },
  {
    name: "its own route entries",
    image: "vllm-messages",
    declared: {
      kind: "generation",
      routes: [
        { route: CHAT, features: { thinkingOff: "none", structuredMode: "guided-decoding" } },
        { route: WHOLE, features: { images: "images-api" } },
      ],
    },
  },
  {
    name: "an entry for a route its row does not key",
    image: "vllm-messages",
    declared: {
      kind: "embedding",
      routes: [
        { route: RESPONSES, features: { effort: "none" } },
        { route: CHAT, extras: { ["top_k"]: 5 } },
      ],
    },
  },
  {
    name: "its own server's routes",
    image: undefined,
    declared: { kind: "generation", ownRoutes: [{ wire: "openai-compat", dialect: "openai-compatible", apis: ["chat-completions"] }] },
  },
] as const satisfies readonly { readonly name: string; readonly image: string | undefined; readonly declared: object | null }[];

/** A connection row as an older build stored it. */
async function seedConnection(db: Db, ids: IdSource, providerId: typeof CUSTOM, declared: object | null): Promise<UserConnectionId> {
  const owner = await seedPriorUser(db, ids);
  const credential: UserCredentialId = ids.typeId(ID_PREFIX.userCredential);
  const connection: UserConnectionId = ids.typeId(ID_PREFIX.userConnection);
  await db.run(
    sql`insert into user_credentials (id, owner_id, provider, ciphertext, iv, tag, created_at) values (${credential}, ${owner.id}, ${providerId}, 'c', 'i', 't', ${STAMP})`,
  );
  await db.run(
    sql`insert into user_connections (id, owner_id, label, provider_id, credential_id, model, api, declared, created_at, updated_at)
        values (${connection}, ${owner.id}, 'Old', ${providerId}, ${credential}, 'old-model', 'auto', ${declared === null ? null : JSON.stringify(declared)}, ${STAMP}, ${STAMP})`,
  );
  return connection;
}

/** The stored declaration through the production parse, or `null` where none is stored. */
async function declaredOf(db: Db, id: UserConnectionId): Promise<DeclaredCapability | null> {
  const row = present(await db.get<{ declared: string | null }>(sql`select declared from user_connections where id = ${id}`));
  return row.declared === null ? null : declaredCapabilitySchema.parse(JSON.parse(row.declared));
}

/** The declaration with its route entries in a fixed order, since the migration orders them as its query yields them. */
function canonical(declared: DeclaredCapability): DeclaredCapability {
  const { routes, ...rest } = declared;
  return routes === undefined ? rest : { ...rest, routes: routes.toSorted((a, b) => JSON.stringify(a.route).localeCompare(JSON.stringify(b.route))) };
}

/** Run the migration's own statements again, as a second pass over rows it already rewrote. */
async function reapply(db: Db): Promise<void> {
  const text = readFileSync(join(SHIPPED_MIGRATIONS, `${MIGRATION}.sql`), "utf8");
  for (const statement of text.split(STATEMENT_BREAKPOINT)) {
    await db.run(sql.raw(statement));
  }
}

test.for(SAVED)("a saved Custom connection with $name reads back as the backfill states it, and a second pass changes nothing", async ({ declared, image }) => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const id = await seedConnection(chain.db, ids, CUSTOM, declared);
  // The control: before the migration the row reads back as it was saved, with nothing the row used to bake added.
  const saved = declared === null ? null : declaredCapabilitySchema.parse(declared);
  expect(await declaredOf(chain.db, id)).toStrictEqual(saved);

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const stored = present(await declaredOf(chain.db, id));
  const expected = backfillCustomBake(declared === null ? null : declaredCapabilitySchema.parse(declared));
  expect(canonical(stored)).toStrictEqual(canonical(expected));
  // Own values win, what the connection left unsaid is stated, and a connection with its own routes is left as written.
  expect(stored.server?.imageEmbedApi).toBe(image);

  await reapply(chain.db);
  expect(canonical(present(await declaredOf(chain.db, id)))).toStrictEqual(canonical(stored));
});

test("a connection on another row keeps the declaration it was saved with", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const declared = { kind: "embedding", embedding: { dims: 3 }, server: { detectServer: false } } satisfies DeclaredCapability;
  const other = await seedConnection(chain.db, ids, VLLM, declared);
  const custom = await seedConnection(chain.db, ids, CUSTOM, declared);

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  expect(await declaredOf(chain.db, other)).toStrictEqual(declared);
  // The positive control: the same declaration on the Custom row was rewritten.
  expect(present(await declaredOf(chain.db, custom)).server?.imageEmbedApi).toBe("vllm-messages");
});
