// What the macro engine flags in a text an author is writing: an unknown macro, a wrong argument, an `{{expr}}` that does not
// parse or spends the CEL budget. An `{{expr}}` that only fails to evaluate is not flagged, because the turn's bindings
// decide that, and a macro the surface's registry carries is not unknown.
// @subject packages/kit/src/macro/authoring.ts

import { CEL_EVAL_ERROR_CODES } from "@orb/kit/cel";
import { createDefaultRegistry, diagnoseMacros } from "@orb/kit/macro";
import { expect, test } from "@orb/testkit/node";

const [, CEL_COST_EXCEEDED] = CEL_EVAL_ERROR_CODES;
const RUNAWAY = `{{expr::cel.bind(l, "${"a".repeat(200)}".split(""), l.map(a, l.map(b, l.map(c, a+b+c))).size())}}`;

test("an unknown macro is a warning at its call", () => {
  const text = "Hello {{nosuchmacro}}";
  expect(diagnoseMacros(text)).toMatchObject([{ severity: "warning", code: "unknown-macro", span: { offset: 6, line: 1, col: 7, length: 15 } }]);
});

test("an expression that does not parse is an error at its call, on the line it sits on", () => {
  const diagnostics = diagnoseMacros("one\ntwo {{expr::1 +}}");
  expect(diagnostics).toMatchObject([{ severity: "error", code: "expr-error", span: { line: 2, col: 5 } }]);
  expect(diagnostics[0]).not.toHaveProperty("refusal");
});

test("an expression that spends the CEL budget is an error", () => {
  expect(diagnoseMacros(RUNAWAY)).toMatchObject([{ severity: "error", code: "expr-error", refusal: CEL_COST_EXCEEDED }]);
});

test("an expression that fails only for want of a binding is not flagged", () => {
  expect(diagnoseMacros("{{expr::chat.messageCount > 3}}")).toEqual([]);
});

test("a macro the registry carries is not unknown, and one it lacks is", () => {
  const registry = createDefaultRegistry();
  registry.register("house_rule", () => "");
  expect(diagnoseMacros("{{house_rule}}", registry)).toEqual([]);
  expect(diagnoseMacros("{{house_rule}}")).toMatchObject([{ code: "unknown-macro" }]);
});
