// A stats rollup counter carries no CHECK in the generated SQL: the delta writer inserts a negative delta as a fresh
// row and only the conflict arm accumulates, so a non-negative CHECK refuses ordinary chat edits (.claude/rules/db.md).
// The tables' CREATE statements are read back from a database the live schema built.
// @subject packages/db/src/schema/spend.ts
import { characterStats, dailyStats, modelStats, ownerStats } from "@orb/db/schema";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { freshDb } from "@orb/testkit/node/composed";
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

const STATS_TABLES = [ownerStats, characterStats, dailyStats, modelStats].map((table) => getTableConfig(table).name);

// Each `CHECK (...)` clause's body, by balanced parentheses.
function checkClauses(createSql: string): readonly string[] {
  const clauses: string[] = [];
  for (const match of createSql.matchAll(/\bcheck\s*\(/giu)) {
    let depth = 1;
    let at = match.index + match[0].length;
    const start = at;
    while (depth > 0 && at < createSql.length) {
      if (createSql[at] === "(") {
        depth += 1;
      } else if (createSql[at] === ")") {
        depth -= 1;
      }
      at += 1;
    }
    clauses.push(createSql.slice(start, at - 1));
  }
  return clauses;
}

test("no stats rollup counter column is named by a CHECK", async () => {
  using owned = await freshDb();
  for (const table of STATS_TABLES) {
    const [created] = await owned.db.all<{ readonly sql: string }>(sql`select sql from sqlite_master where type = 'table' and name = ${table}`);
    const counters = await owned.db.all<{ readonly name: string }>(sql`select name from pragma_table_info(${table}) where dflt_value = '0'`);
    const clauses = checkClauses(created?.sql ?? "");
    const checked = nonEmpty(counters).filter(({ name }) => clauses.some((clause) => new RegExp(String.raw`\b${name}\b`, "u").test(clause)));
    expect(checked, table).toEqual([]);
  }
});
