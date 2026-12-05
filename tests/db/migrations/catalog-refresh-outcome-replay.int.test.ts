// A refresh-model-catalog result stored before the refresh outcome existed holds `{ models, agentSdkModels }`; the data
// migration rewrites it to `{ catalog, agentSdkModels }`, so the Jobs list reads every stored run instead of calling
// the old ones unreadable. A count was only ever the held, complete catalog, and a null was a refresh that held nothing.
// Red: before the migration lands, the old rows still fail the result schema.
// @subject packages/db/src/migrations/0048_catalog-refresh-outcome.sql

import type { CatalogRefreshResult } from "@orb/contracts/inference";
import { catalogRefreshResultSchema } from "@orb/contracts/inference";
import { WORKLOAD_KINDS } from "@orb/contracts/workloads";
import { createDb, runMigrations } from "@orb/db";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";
import { z } from "zod";

const MIGRATION = "0048_catalog-refresh-outcome";
const REFRESH_KIND = "refresh-model-catalog";
const STAMP = 1_796_000_000_000;
const storedSchema = z.object({ result: z.string().nullable() });

function otherKind(): (typeof WORKLOAD_KINDS)[number] {
  const kind = WORKLOAD_KINDS.find((candidate) => candidate !== REFRESH_KIND);
  if (kind === undefined) {
    throw new Error("the workload kinds name nothing besides the catalog refresh");
  }
  return kind;
}

test("a stored catalog refresh result in the counts-only shape reads back as a refresh outcome, and nothing else moves", async () => {
  await using before = await migrationsBefore(MIGRATION);
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, before.path);
  const ids = createIdSource(createSeededIds().next);
  const counted = ids.typeId(ID_PREFIX.workload);
  const heldNothing = ids.typeId(ID_PREFIX.workload);
  const alreadyNew = ids.typeId(ID_PREFIX.workload);
  const unfinished = ids.typeId(ID_PREFIX.workload);
  const foreign = ids.typeId(ID_PREFIX.workload);
  const newShape = { catalog: { state: "cleared" }, agentSdkModels: null } satisfies CatalogRefreshResult;
  const foreignResult = JSON.stringify({ models: 5 });
  const insert = (id: string, kind: string, result: string | null): Promise<unknown> =>
    owned.db.run(
      sql`insert into workloads (id, kind, status, result, scheduled_at, created_at, updated_at) values (${id}, ${kind}, 'succeeded', ${result}, ${STAMP}, ${STAMP}, ${STAMP})`,
    );
  await insert(counted, REFRESH_KIND, JSON.stringify({ models: 412, agentSdkModels: 3 }));
  await insert(heldNothing, REFRESH_KIND, JSON.stringify({ models: null, agentSdkModels: null }));
  await insert(alreadyNew, REFRESH_KIND, JSON.stringify(newShape));
  await insert(unfinished, REFRESH_KIND, null);
  await insert(foreign, otherKind(), foreignResult);
  const resultOf = async (id: string): Promise<string | null> =>
    storedSchema.parse(nonEmpty(await owned.db.all(sql`select result from workloads where id = ${id}`))[0]).result;
  // The control: the old shape is what the Jobs list could not read.
  expect(catalogRefreshResultSchema.safeParse(JSON.parse((await resultOf(counted)) ?? "null")).success).toBe(false);

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  const read = async (id: string): Promise<CatalogRefreshResult> => catalogRefreshResultSchema.parse(JSON.parse((await resultOf(id)) ?? "null"));
  expect(await read(counted)).toStrictEqual({ catalog: { state: "complete", models: 412 }, agentSdkModels: 3 });
  expect(await read(heldNothing)).toMatchObject({ catalog: { state: "failed", reason: expect.stringMatching(/\S/u) }, agentSdkModels: null });
  expect(await read(alreadyNew)).toStrictEqual(newShape);
  expect(await resultOf(unfinished)).toBeNull();
  expect(await resultOf(foreign)).toBe(foreignResult);
});
