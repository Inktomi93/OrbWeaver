// @subject packages/db/src/migrations/0040_rule-origin-check.sql
// @subject packages/db/src/migrations/0041_buddies.sql
import { assertReferentialIntegrity, createDb, runMigrations } from "@orb/db";
import { isConstraintViolation } from "@orb/db/query";
import { createIdSource } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { migrationsBefore, ownDb, SHIPPED_MIGRATIONS } from "@orb/testkit/node/composed";
import { seedPriorUser } from "@orb/testkit/node/rows";
import { sql } from "drizzle-orm";

const RULE_ORIGIN_CHECK_MIGRATION = "0040_rule-origin-check";

/**
 * 0040, 0041 and 0042 each rebuild `agent_grants`; 0041 narrows the action list and drops a grant for an action the new
 * set no longer has. The copy must carry every surviving row's stamp unchanged, and the narrowed CHECK must survive the
 * later rebuilds, or a removed action the rebuild dropped the filter for would walk back in.
 */
test("the agent-grant rebuilds keep every surviving grant and keep refusing an action the narrowed set dropped", async () => {
  await using previousChain = await migrationsBefore(RULE_ORIGIN_CHECK_MIGRATION);
  using opened = ownDb(await createDb(":memory:"));
  const db = opened.db;
  await runMigrations(db, previousChain.path);
  const ids = createIdSource(createSeededIds().next);
  const agent = await seedPriorUser(db, ids);
  // Read raw: the live schema's action union is the narrowed set, so a typed read cannot name the dropped action either.
  const grants = (): Promise<readonly { readonly agentUserId: string; readonly action: string; readonly grantedAt: number }[]> =>
    db.all<{ readonly agentUserId: string; readonly action: string; readonly grantedAt: number }>(
      sql`select agent_user_id as agentUserId, action, granted_at as grantedAt from agent_grants order by action`,
    );
  // This chain carries the wide action set (0040 adds `settings`), so a `speak` grant is legal here.
  await db.run(sql`insert into agent_grants (agent_user_id, action, granted_at) values
    (${agent.id}, 'workspace-write', 1000),
    (${agent.id}, 'build', 2500),
    (${agent.id}, 'speak', 3000)`);
  const before = await grants();
  expect(before.map((row) => row.action)).toEqual(["build", "speak", "workspace-write"]);

  await runMigrations(db, SHIPPED_MIGRATIONS);

  await expect(assertReferentialIntegrity(db)).resolves.toBeUndefined();
  // 0041's narrowing drops the `speak` grant by design; every row it keeps survives with every stored value unchanged.
  expect(await grants()).toEqual(before.filter((row) => row.action !== "speak"));
  // Positive control: the narrowed CHECK survived the 0042 rebuild and still refuses a dropped action.
  await expect(db.run(sql`insert into agent_grants (agent_user_id, action, granted_at) values (${agent.id}, 'speak', 4000)`)).rejects.toSatisfy(
    (error) => isConstraintViolation(error)?.kind === "check",
  );
  // The composite primary key's unique index was recreated with the table.
  await expect(db.run(sql`insert into agent_grants (agent_user_id, action, granted_at) values (${agent.id}, 'build', 5000)`)).rejects.toSatisfy(
    (error) => isConstraintViolation(error)?.kind === "unique",
  );
});
