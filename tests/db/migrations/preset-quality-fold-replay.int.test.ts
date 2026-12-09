// The retired quality dial folds out of a variant's recorded params and the presets table is rebuilt without losing a row.
// The corpus holds no params that state a quality, so this plants every shape the fold decides on and reads them back
// after the chain runs: a stated effort or temperature is never overwritten, an odd level leaves the key out, and a
// params blob that is not JSON is left as written.
// @subject packages/db/src/migrations/

import type { Db } from "@orb/db";
import { createDb, runMigrations } from "@orb/db";
import type { IdSource } from "@orb/kit/ids";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedChatRow } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const MIGRATION = "0061_preset-quality-folded";
const STAMP = 1_797_300_000_000;

async function seedVariants(db: Db, ids: IdSource, params: readonly string[]): Promise<readonly string[]> {
  const chat = await seedChatRow(db, {}, ids);
  const message = ids.typeId(ID_PREFIX.message);
  await db.run(
    sql`insert into messages (id, chat_id, seq, role, kind, initiator, automation_depth, excluded_from_prompt, created_at) values (${message}, ${chat.id}, 1, 'assistant', 'standard', 'human', 0, 0, ${STAMP})`,
  );
  const variantIds: string[] = [];
  for (const [index, value] of params.entries()) {
    const id: string = ids.typeId(ID_PREFIX.messageVariant);
    await db.run(
      sql`insert into message_variants (id, message_id, idx, content, params, created_at) values (${id}, ${message}, ${index}, 'reply', ${value}, ${STAMP})`,
    );
    variantIds.push(id);
  }
  return variantIds;
}

async function paramsOf(db: Db, id: string): Promise<string | null> {
  const row = await db.get<{ readonly params: string | null }>(sql`select params from message_variants where id = ${id}`);
  return present(row).params;
}

test("a recorded quality folds into the effort and temperature it supplied, only where none was stated, and the key goes", async () => {
  const ids = createIdSource(createSeededIds().next);
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  const [fast, balanced, deep, stated, nulled, odd, empty, malformed, plain] = await seedVariants(chain.db, ids, [
    '{"quality":"fast"}',
    '{"quality":"balanced"}',
    '{"quality":"deep","topP":0.9}',
    '{"quality":"deep","effort":"low","temperature":0.2}',
    '{"quality":"fast","effort":null,"temperature":null}',
    '{"quality":"turbo"}',
    '{"quality":""}',
    "not json",
    '{"temperature":0.4}',
  ]);

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const read = async (id: string | undefined): Promise<unknown> => JSON.parse(present(await paramsOf(chain.db, present(id))));
  expect(await read(fast)).toEqual({ effort: "minimal", temperature: 0.5 });
  expect(await read(balanced)).toEqual({ effort: "medium", temperature: 0.7 });
  expect(await read(deep)).toEqual({ topP: 0.9, effort: "high", temperature: 1 });
  expect(await read(stated)).toEqual({ effort: "low", temperature: 0.2 });
  expect(await read(nulled)).toEqual({ effort: "minimal", temperature: 0.5 });
  // An unknown level states nothing to fold, and the retired key still leaves.
  expect(await read(odd)).toEqual({});
  expect(await read(empty)).toEqual({});
  expect(await paramsOf(chain.db, present(malformed))).toBe("not json");
  expect(await read(plain)).toEqual({ temperature: 0.4 });
});

test("the presets table rebuild keeps every row and its columns", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using chain = ownDb(await createDb(":memory:"));
  await runMigrations(chain.db, before.path);
  await chain.db.run(
    sql`insert into presets (id, owner_id, name, kind, config, schema_version, forked_from, created_at, updated_at) values ('preset_a', null, 'A', 'generation', '{"quality":"deep"}', 8, null, ${STAMP}, ${STAMP})`,
  );
  await chain.db.run(
    sql`insert into presets (id, owner_id, name, kind, config, schema_version, forked_from, created_at, updated_at) values ('preset_b', null, 'B', 'generation', '{}', 8, 'preset_a', ${STAMP}, ${STAMP})`,
  );

  await runMigrations(chain.db, SHIPPED_MIGRATIONS);

  const rows = await chain.db.all<{
    readonly id: string;
    readonly name: string;
    readonly config: string;
    readonly schemaVersion: number;
    readonly forkedFrom: string | null;
  }>(sql`select id, name, config, schema_version as schemaVersion, forked_from as forkedFrom from presets order by id`);
  expect(rows).toEqual([
    { id: "preset_a", name: "A", config: '{"quality":"deep"}', schemaVersion: 8, forkedFrom: null },
    { id: "preset_b", name: "B", config: "{}", schemaVersion: 8, forkedFrom: "preset_a" },
  ]);
});
