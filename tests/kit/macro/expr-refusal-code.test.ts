// An `{{expr}}` the CEL evaluator refuses carries the evaluator's own code on its diagnostic, a closed vocabulary a log can
// print where the message can quote the expression; an expression that fails to parse carries none.
// @subject packages/kit/src/macro/registry.ts

import { CEL_EVAL_ERROR_CODES } from "@orb/kit/cel";
import type { MacroDiagnostic, ProcessMacroOptions } from "@orb/kit/macro";
import { processMacros } from "@orb/kit/macro";
import { expect, test } from "@orb/testkit/node";

function render(text: string, diagnostics: MacroDiagnostic[]): string {
  const options: ProcessMacroOptions = { char: "Aria", user: "Bob", persona: "", scenario: "", env: {}, diagnostics };
  return processMacros(text, options);
}

const [CEL_EVAL_FAILED, CEL_COST_EXCEEDED] = CEL_EVAL_ERROR_CODES;
const RUNAWAY = `{{expr::cel.bind(l, "${"a".repeat(200)}".split(""), l.map(a, l.map(b, l.map(c, a+b+c))).size())}}`;

test("a spent cost meter is reported as the cost refusal", () => {
  const diagnostics: MacroDiagnostic[] = [];
  expect(render(`<${RUNAWAY}>`, diagnostics)).toBe("<>");
  expect(diagnostics).toMatchObject([{ severity: "error", code: "expr-error", refusal: CEL_COST_EXCEEDED }]);
});

test("an invalid pattern is reported as a failed evaluation", () => {
  const diagnostics: MacroDiagnostic[] = [];
  expect(render('<{{expr::"a".matches("(")}}>', diagnostics)).toBe("<>");
  expect(diagnostics).toMatchObject([{ severity: "error", code: "expr-error", refusal: CEL_EVAL_FAILED }]);
});

test("an expression that does not parse carries no refusal code", () => {
  const diagnostics: MacroDiagnostic[] = [];
  expect(render("<{{expr::1 +}}>", diagnostics)).toBe("<>");
  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0]).toMatchObject({ severity: "error", code: "expr-error" });
  expect(diagnostics[0]).not.toHaveProperty("refusal");
});
