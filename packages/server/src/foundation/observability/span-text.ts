// The span-text mint and the database span writer that mints its SQL. They stay out of `tracing.ts` because every
// guest Worker loads that module, and the mint's door would add its whole module graph to each Worker's heap;
// `tests/server/infra/plugin-host/worker-module-graph.int.test.ts` refuses that reach.

import type { DbClient, DbStatement } from "@orb/db/driver-contract";
import type { ScrubbedText } from "@orb/inference";
import { NO_PROVIDER_SECRETS, quotedText } from "@orb/inference";
import { redactSecretShapes } from "@orb/kit/secret-redaction";
import { setSpanAttrs, span } from "./tracing.ts";

/** A runtime string as a span attribute carries it: a request path, a plugin's name, SQL, an error's message. No
 *  connection's secret set is at hand here, so every credential shape the kit knows is removed before the mint. */
export function spanText(raw: string): ScrubbedText {
  return quotedText(redactSecretShapes(raw), NO_PROVIDER_SECRETS);
}

// The right seam for query timing is the database client itself (drizzle's logger is pre-query only). The wrap
// decorates execute/batch/migrate so every query opens a child span attached to the active span (the procedure →
// verb chain). It lives here but is INJECTED into `@orb/db`'s `createDb` at the composition root (db cannot import
// server — the cake), as `@orb/db`'s `DbClientWrap`.

function statementSql(statement: DbStatement | string): string {
  return typeof statement === "string" ? statement : statement.sql;
}

/** Decorate a database client so every query opens a child span; injected into `createDb` at `entry/`. */
export function wrapDbClient(client: DbClient): DbClient {
  return {
    get closed(): boolean {
      return client.closed;
    },
    execute: (statement) =>
      span(
        "db.execute",
        async () => {
          const result = await client.execute(statement);
          setSpanAttrs({ "db.rows": result.rows.length, "db.rowsAffected": result.rowsAffected });
          return result;
        },
        { "db.method": "execute", "db.sql": spanText(statementSql(statement)) },
      ),
    batch: (statements) => span("db.batch", () => client.batch(statements), { "db.method": "batch", "db.batch.size": statements.length }),
    migrate: (statements) => span("db.migrate", () => client.migrate(statements), { "db.method": "migrate", "db.batch.size": statements.length }),
    close: (): void => {
      client.close();
    },
  };
}
