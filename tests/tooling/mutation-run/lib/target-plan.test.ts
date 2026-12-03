// The mutation score is the one number a target's row carries, and a timeout is the runner giving up: it may never read
// as a kill. The score therefore counts only Killed as detected and keeps the timeout in the denominator.
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import type { MutantStatus } from "@orb/tooling/mutation-arid";
import { countStatuses, exitForCounts, formatTargetTable } from "@orb/tooling/mutation-run";

function countsOf(...statuses: readonly MutantStatus[]): ReturnType<typeof countStatuses> {
  return countStatuses(statuses.map((status) => ({ status })));
}

test("a timeout scores as undetected: a run of only timeouts reads 0% and violations, never a kill", () => {
  const timeoutOnly = countsOf("Timeout", "Timeout");
  const table = formatTargetTable([{ file: "a.ts", exit: exitForCounts(timeoutOnly), counts: timeoutOnly, report: null }]);
  expect(table).toContain("0.0%");
  expect(exitForCounts(timeoutOnly)).toBe(EXIT.violations);
});

test("the score divides kills by every outcome a test could have explained, timeouts included", () => {
  const counts = countsOf("Killed", "Survived", "Timeout", "NoCoverage");
  expect(formatTargetTable([{ file: "a.ts", exit: EXIT.clean, counts, report: null }])).toContain("25.0%");
});
