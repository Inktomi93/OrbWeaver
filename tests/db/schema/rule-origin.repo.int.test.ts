// @subject packages/db/src/schema/automation.ts
import { RULE_ORIGINS } from "@orb/contracts/automation";
import { assertReferentialIntegrity, automationRules, createDb, runMigrations } from "@orb/db";
import { createIdSource, ID_PREFIX } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { eq, sql } from "drizzle-orm";

const ORIGIN_MIGRATION = "0039_rule-origin";
const [USER_ORIGIN, BUDDY_ORIGIN] = RULE_ORIGINS;

test("a rule stored before origin existed reads back as its user's own, and only a known origin is admitted", async () => {
  await using previousChain = await migrationsBefore(ORIGIN_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previousChain.path);
  const ids = createIdSource(createSeededIds().next);
  const owner = await seedPriorUser(db, ids);
  const ruleId = ids.typeId(ID_PREFIX.automationRule);
  // Database-subject input spelled in the preceding schema's own columns, which carry no origin.
  await db.run(sql`insert into automation_rules (id, owner_id, name, position, trigger_bus, trigger_type, actions, created_at, updated_at)
    values (${ruleId}, ${owner.id}, 'Older rule', 0, 'domain', 'character.updated', '[]', 0, 0)`);
  await runMigrations(db, SHIPPED_MIGRATIONS);
  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  expect(await db.select({ origin: automationRules.origin }).from(automationRules).where(eq(automationRules.id, ruleId))).toEqual([{ origin: USER_ORIGIN }]);
  await db.run(sql`update automation_rules set origin = ${BUDDY_ORIGIN} where id = ${ruleId}`);
  expect(await db.select({ origin: automationRules.origin }).from(automationRules).where(eq(automationRules.id, ruleId))).toEqual([{ origin: BUDDY_ORIGIN }]);
  // An origin outside the tuple is deliberate invalid boundary input.
  await expect(db.run(sql`update automation_rules set origin = 'plugin' where id = ${ruleId}`)).rejects.toMatchObject({ cause: { code: "SQLITE_CONSTRAINT" } });
});
