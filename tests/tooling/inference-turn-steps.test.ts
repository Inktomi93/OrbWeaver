// Each chat runner's answer to a shared turn step is borne out by its own file: a step it says it runs is called there,
// and a step it says it skips is not called, and every skip states a reason.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import ts from "typescript";
import type { TurnRunner, TurnStep } from "../../tooling/src/eslint/inference-turn-steps.ts";
import { TURN_RUNNER_FILES, TURN_STEP_TABLE, TURN_STEPS } from "../../tooling/src/eslint/inference-turn-steps.ts";

const ROOT = join(import.meta.dirname, "..", "..");
const MIN_REASON_LENGTH = 30;

/** The names a file calls: a declaration or a comment that spells a helper is not a call. */
function calledNames(source: string): ReadonlySet<string> {
  const names = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee)) {
        names.add(callee.text);
      } else if (ts.isPropertyAccessExpression(callee)) {
        names.add(callee.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("runner.ts", source, ts.ScriptTarget.Latest, true));
  return names;
}

const CELLS = (Object.keys(TURN_RUNNER_FILES) as TurnRunner[]).flatMap((runner) =>
  (Object.keys(TURN_STEPS) as TurnStep[]).map((step) => ({ runner, step, answer: TURN_STEP_TABLE[runner][step] })),
);

test.for(CELLS)("$runner answers $step as the file bears out", ({ runner, step, answer }) => {
  const source = readFileSync(join(ROOT, TURN_RUNNER_FILES[runner]), "utf8");
  const names = calledNames(source);
  const called = TURN_STEPS[step].some((helper) => names.has(helper));
  expect(
    called,
    `${runner} answers ${step} with ${JSON.stringify(answer)}, and its file calls ${called ? "one of" : "none of"} ${TURN_STEPS[step].join(", ")}`,
  ).toBe("runs" in answer);
  expect("runs" in answer ? MIN_REASON_LENGTH : answer.skips.length).toBeGreaterThanOrEqual(MIN_REASON_LENGTH);
});
