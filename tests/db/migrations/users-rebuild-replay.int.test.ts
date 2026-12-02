// 0041 rebuilds `users` to add `external_issuer`, and its `INSERT … SELECT` carries each row's `external_id` while it
// writes NULL into the new column. A replay from the chain just before it proves an SSO account's subject survives
// that rebuild and its issuer reads NULL, so a later rebuild cannot drop or invent either unnoticed.
// Red: an `INSERT … SELECT` that omits `external_id`, or that fills `external_issuer` from anything but NULL.
// @subject packages/db/src/migrations/0041_buddies.sql
// @subject packages/db/src/schema/users.ts

import { externalIdSchema, handleSchema } from "@orb/contracts/identity";
import { createDb, runMigrations } from "@orb/db";
import { handleKey } from "@orb/kit/handle-key";
import { createIdSource } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";
import { z } from "zod";

const SUBJECT = "sso-subject-1";
const REBUILT_AT = 1_791_273_010_540;
const rowSchema = z.object({ externalId: externalIdSchema.nullable(), externalIssuer: z.string().nullable() });

test("an SSO account keeps its subject through 0041's users rebuild, and its issuer reads NULL", async () => {
  await using before = await migrationsBefore("0041_buddies");
  using owned = ownDb(await createDb(":memory:"));
  await runMigrations(owned.db, before.path);

  // An account made before the issuer column existed: the column holds its subject and nothing names the provider.
  const id = createIdSource(createSeededIds().next).userId();
  const handle = handleSchema.parse("sso-account");
  await owned.db.run(
    sql`insert into users (id, handle, handle_key, external_id, created_at) values (${id}, ${handle}, ${handleKey(handle)}, ${SUBJECT}, ${REBUILT_AT})`,
  );
  // Positive control: the row the replay starts from is the SSO row, in the chain that has no issuer column yet.
  expect(await owned.db.all(sql`select external_id as externalId from users where id = ${id}`)).toStrictEqual([{ externalId: SUBJECT }]);

  await runMigrations(owned.db, SHIPPED_MIGRATIONS);

  const rebuilt = await owned.db.all(sql`select external_id as externalId, external_issuer as externalIssuer from users where id = ${id}`);
  expect(rebuilt.map((row) => rowSchema.parse(row))).toStrictEqual([{ externalId: SUBJECT, externalIssuer: null }]);
});
