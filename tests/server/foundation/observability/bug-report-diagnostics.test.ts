// The owner's error census never carries the box's database URL, as it carries no other secret value.
// @subject packages/server/src/foundation/observability/bug-report-diagnostics.ts
// @subject packages/server/src/foundation/observability/debug/bug-report.ts
import { createBoundedRing } from "@orb/kit/bounded-ring";
import { DATABASE_URL_KEY } from "@orb/server/foundation/data-layout";
import { createBugReportDiagnosticsRead } from "@orb/server/foundation/observability";
import { expect, test } from "@orb/testkit/node";
import { createTestEnv } from "@orb/testkit/node/composed";

const DATABASE_URL = "file:/srv/orb/primary.db";
const LOGGED_AT = "2026-10-31T00:00:00.000Z";
const RING_CAPACITY = 8;

function errorLine(msg: string): string {
  return JSON.stringify({ level: "error", time: LOGGED_AT, msg });
}

test("a record that opens with the database URL keeps no trace of it in the census, and an unrelated record stays", () => {
  const ring = createBoundedRing<string>(RING_CAPACITY);
  ring.push(errorLine(`${DATABASE_URL}: connection refused`));
  ring.push(errorLine("boot: refused"));
  const read = createBugReportDiagnosticsRead(createTestEnv({ [DATABASE_URL_KEY]: DATABASE_URL }), ring);
  const census = read({ includeServerErrors: true }).serverErrors;
  expect(census).toMatchObject({ kind: "included", records: expect.arrayContaining([expect.objectContaining({ source: "boot" })]) });
  expect(JSON.stringify(census)).not.toContain(DATABASE_URL);
});
