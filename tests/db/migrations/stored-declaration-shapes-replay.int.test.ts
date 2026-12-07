// Stored connection declarations an earlier build wrote are rewritten to today's shape, so the read parses them as
// written and lifts nothing (`packages/server/src/domain/connection/contract/stored.ts`). Each case plants a row in the
// old shape before the migration, runs the chain, and reads it back through the production parse.
// Red: before the migration lands, the flat image leaves read back stripped and every other old shape fails the parse.
// @subject packages/db/src/migrations/

import type { DeclaredCapability } from "@orb/contracts/inference";
import { SUMMARIZE_CONCURRENCY_MAX, userConnectionSchema } from "@orb/contracts/inference";
import type { Db } from "@orb/db";
import { createDb, runMigrations, userConnections } from "@orb/db";
import type { IdSource, UserConnectionId, UserCredentialId } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

/** The migration that rewrites the shapes; main names it when it generates the chain. */
/** The chain stops here: the backfill that follows states values on a Custom connection this case's declarations must not gain. */
const BACKFILL_MIGRATION = "0059_custom-bake-backfill";
const MIGRATION = "0052_usage-leg-route";
const STAMP = 1_796_000_000_000;
const PLAIN = { keyCheckPath: "/v1/me", rerankPath: "/rerank", sleep: { isSleepingPath: "/is_sleeping", wakePath: "/wake_up" } } as const;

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
  const [row] = await db.select().from(userConnections).where(eq(userConnections.id, id));
  return present(userConnectionSchema.parse(present(row)).declared);
}

test("flat image leaves move into their own block, where a stated block wins and an unstated leaf stays absent", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const flat = await seedConnection(chain.db, ids, {
    kind: "generation",
    generation: { imageEdit: true, imageSizes: ["1K", "2K"], imageAspectRatios: ["1:1", "16:9"], output: { modalities: ["image"] } },
  });
  const both = await seedConnection(chain.db, ids, { kind: "generation", generation: { imageEdit: true, imageDetail: true, image: { edit: false } } });
  // The control: the parse strips the flat leaves, so before the migration the block is gone.
  expect((await declaredOf(chain.db, flat)).generation).toStrictEqual({ output: { modalities: ["image"] } });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect((await declaredOf(chain.db, flat)).generation).toStrictEqual({
    output: { modalities: ["image"] },
    image: { edit: true, sizes: ["1K", "2K"], aspectRatios: ["1:1", "16:9"] },
  });
  expect((await declaredOf(chain.db, both)).generation).toStrictEqual({ image: { edit: false, detail: true } });
});

test("a structured boolean becomes the carriers it meant", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const output = { maxTokens: { min: 1, max: 4096 }, modalities: ["text"] };
  const yes = await seedConnection(chain.db, ids, { kind: "generation", generation: { output: { ...output, structured: true } } });
  const no = await seedConnection(chain.db, ids, { kind: "generation", generation: { output: { ...output, structured: false } } });
  const carriers = await seedConnection(chain.db, ids, { kind: "generation", generation: { output: { ...output, structured: ["tool-forced"] } } });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect((await declaredOf(chain.db, yes)).generation?.output?.structured).toStrictEqual(["schema"]);
  expect((await declaredOf(chain.db, no)).generation?.output?.structured).toStrictEqual([]);
  expect((await declaredOf(chain.db, carriers)).generation?.output?.structured).toStrictEqual(["tool-forced"]);
});

test("the retired estimate marks leave the embedding and rerank blocks, and the stated values stay", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const embedding = await seedConnection(chain.db, ids, { kind: "embedding", embedding: { dims: 768, dimsEstimated: true, windowEstimated: true } });
  const rerank = await seedConnection(chain.db, ids, { kind: "rerank", rerank: { maxInputTokens: 512, windowEstimated: true } });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect(await declaredOf(chain.db, embedding)).toStrictEqual({ kind: "embedding", embedding: { dims: 768 } });
  expect(await declaredOf(chain.db, rerank)).toStrictEqual({ kind: "rerank", rerank: { maxInputTokens: 512 } });
});

test("a declared path that is not a plain path goes, the sleep pair as one, and a plain one stays", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const offOrigin = await seedConnection(chain.db, ids, {
    kind: "generation",
    features: {
      keyCheckPath: "//evil.example/me",
      rerankPath: ".evil.example/collect",
      sleep: { isSleepingPath: "/is_sleeping", wakePath: "/\\evil.example/wake" },
      detectServer: false,
    },
  });
  const dotted = await seedConnection(chain.db, ids, { kind: "generation", features: { keyCheckPath: "/v1/../me", rerankPath: "/" } });
  const plain = await seedConnection(chain.db, ids, { kind: "generation", features: { ...PLAIN, detectServer: false } });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  // The chain ends with the server features in `declared.server` (0053_route-scoped-declared), where a block left empty goes.
  expect((await declaredOf(chain.db, offOrigin)).server).toStrictEqual({ detectServer: false });
  expect((await declaredOf(chain.db, dotted)).server).toBeUndefined();
  expect((await declaredOf(chain.db, plain)).server).toStrictEqual({ ...PLAIN, detectServer: false });
});

test("a summarize fan-out above the cap is clamped to it, and one within it stays", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const over = await seedConnection(chain.db, ids, { kind: "generation", features: { concurrency: { summarize: SUMMARIZE_CONCURRENCY_MAX + 1, embed: 3 } } });
  const within = await seedConnection(chain.db, ids, { kind: "generation", features: { concurrency: { summarize: 2 } } });

  await using through = await migrationsBefore(BACKFILL_MIGRATION);
  await runMigrations(chain.db, through.path);

  expect((await declaredOf(chain.db, over)).server).toStrictEqual({ concurrency: { summarize: SUMMARIZE_CONCURRENCY_MAX, embed: 3 } });
  expect((await declaredOf(chain.db, within)).server).toStrictEqual({ concurrency: { summarize: 2 } });
});
