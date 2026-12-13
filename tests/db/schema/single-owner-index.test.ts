// @subject packages/db/src/schema/users.ts
// The single-owner partial index takes its owner rows from OWNER_ROLES. drizzle-kit renders an index WHERE through the
// dialect's `sqlToQuery` and writes the SQL text into the migration, so a bound parameter there becomes a literal `?`
// that SQLite refuses in an index definition. The WHERE must render with its roles inlined.
import { users } from "@orb/db/schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { getTableConfig, SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

test("the single-owner index WHERE renders the owner rows inline, with no bound parameter", () => {
  const index = present(getTableConfig(users).indexes.find(({ config }) => config.name === "users_single_owner_unique"));
  expect(index.config.unique).toBe(true);
  expect(new SQLiteSyncDialect().sqlToQuery(present(index.config.where))).toEqual({ sql: `"users"."role" in ('owner')`, params: [] });
});
