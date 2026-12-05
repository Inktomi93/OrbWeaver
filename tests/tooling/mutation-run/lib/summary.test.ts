import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import type { MutantStatus } from "@orb/tooling/mutation-arid";
import { countStatuses, exitForCounts, survivorLines, testedCount, untestedReason } from "@orb/tooling/mutation-run";

function mutants(...statuses: readonly MutantStatus[]): readonly { readonly status: MutantStatus }[] {
  return statuses.map((status) => ({ status }));
}

test("a run that killed any mutant is clean, survivors or not", () => {
  expect(exitForCounts(countStatuses(mutants("Killed", "Survived", "Survived")))).toBe(EXIT.clean);
});

test("a timeout is the runner giving up, never a kill: a timeout-only run is violations", () => {
  expect(exitForCounts(countStatuses(mutants("Timeout", "NoCoverage")))).toBe(EXIT.violations);
});

test("zero killed is never clean: an escaped sandbox and useless tests read the same", () => {
  expect(exitForCounts(countStatuses(mutants("Survived", "NoCoverage", "Ignored")))).toBe(EXIT.violations);
});

test("ignored and compile-error mutants never count as tested", () => {
  expect(testedCount(countStatuses(mutants("Ignored", "CompileError", "Pending")))).toBe(0);
  expect(testedCount(countStatuses(mutants("Killed", "Survived", "NoCoverage", "Timeout", "RuntimeError", "Ignored")))).toBe(5);
});

test("a run that tested no mutant is no verdict and names why: compile errors, ignored mutants or no mutant at all", () => {
  const compileErrors = countStatuses(mutants("CompileError", "CompileError", "Ignored"));
  expect(exitForCounts(compileErrors)).toBe(EXIT.toolError);
  expect(untestedReason(compileErrors)).toContain("2 CompileError, 1 Ignored");
  const empty = countStatuses([]);
  expect(exitForCounts(empty)).toBe(EXIT.toolError);
  expect(untestedReason(empty)).toContain("generated no mutant");
  const tested = countStatuses(mutants("Killed", "CompileError"));
  expect(untestedReason(tested)).toBeNull();
  expect(exitForCounts(tested)).toBe(EXIT.clean);
});

test("a survivor whose run completed no test is no evidence: counted apart, untested, and never clean", () => {
  const counts = countStatuses([{ status: "Killed" }, { status: "Survived", testsCompleted: 0 }, { status: "Survived", testsCompleted: 3 }]);
  expect([counts.Killed, counts.Survived, counts.NotMeasured]).toEqual([1, 1, 1]);
  expect(testedCount(counts)).toBe(2);
  expect(exitForCounts(counts)).toBe(EXIT.toolError);
});

test("a NoCoverage mutant with no completed test stays NoCoverage", () => {
  const counts = countStatuses([{ status: "NoCoverage", testsCompleted: 0 }]);
  expect([counts.NoCoverage, counts.NotMeasured]).toEqual([1, 0]);
});

test("survivors list by file and place with what they became and the line they came from", () => {
  const source = new Map([
    ["a.ts:9", "  if (limit === 0) {"],
    ["b.ts:3", "throw new Error(message);"],
  ]);
  const lines = survivorLines(
    [
      { file: "b.ts", status: "Timeout", line: 3, column: 1, mutator: "StringLiteral", replacement: "``" },
      { file: "a.ts", status: "Survived", line: 9, column: 14, mutator: "ConditionalExpression", replacement: "false" },
      { file: "a.ts", status: "NoCoverage", line: 2, column: 5, mutator: "BlockStatement", replacement: "{}" },
    ],
    (file, line) => source.get(`${file}:${String(line)}`) ?? "",
  );
  expect(lines).toEqual([
    "NoCoverage a.ts:2:5 BlockStatement -> {} | ",
    "Survived   a.ts:9:14 ConditionalExpression -> false | if (limit === 0) {",
    "Timeout    b.ts:3:1 StringLiteral -> `` | throw new Error(message);",
  ]);
});
