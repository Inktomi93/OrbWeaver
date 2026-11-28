// `{{expr::…}}` in card prose runs CEL during a render, so a downloaded card's expression is bounded by the CEL cost
// meter: past the limit it renders as a refused macro ("" plus an `expr-error` diagnostic), never a hang. Every
// expression of one render spends one meter, and a caller rendering several texts for one request passes one meter to
// all of them, so neither the number of expressions nor the number of texts multiplies the bound.
// @subject packages/kit/src/macro/registry.ts
// @subject packages/kit/src/macro/engine.ts

import { createCelMeter } from "@orb/kit/cel";
import type { MacroDiagnostic, ProcessMacroOptions } from "@orb/kit/macro";
import { processMacros } from "@orb/kit/macro";
import { expect, test } from "@orb/testkit/node";

// A list built from the card's own text, so the expression needs no binding a chat would supply.
const CARD_LIST = `"${"a".repeat(200)}".split("")`;
const TRIPLE = `{{expr::cel.bind(l, ${CARD_LIST}, l.map(a, l.map(b, l.map(c, a+b+c))).size())}}`;
// Two deep: about two thirds of one meter, so a second one in the same render is past the limit.
const DOUBLE = `{{expr::cel.bind(l, ${CARD_LIST}, l.map(a, l.map(b, a+b)).size())}}`;
const BACKTRACKING = '{{expr::"aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!".matches("^(a+)+$")}}';

function options(description: string, diagnostics: MacroDiagnostic[]): ProcessMacroOptions {
  return { char: "Aria", user: "Bob", persona: "", scenario: "", env: {}, description, diagnostics };
}

test("a card description's runaway expression renders as a refused macro beside the text around it", () => {
  const diagnostics: MacroDiagnostic[] = [];
  expect(processMacros("{{description}}", options(`A${TRIPLE}B`, diagnostics))).toBe("AB");
  expect(diagnostics).toMatchObject([{ severity: "error", code: "expr-error", message: expect.stringMatching(/exceeded its cost limit/) }]);
});

test("a card description's backtracking-shaped match renders its answer", () => {
  const diagnostics: MacroDiagnostic[] = [];
  expect(processMacros("{{description}}", options(`<${BACKTRACKING}>`, diagnostics))).toBe("<false>");
  expect(diagnostics).toEqual([]);
});

test("the expressions of one render share one meter", () => {
  const diagnostics: MacroDiagnostic[] = [];
  expect(processMacros("{{description}}", options(`${DOUBLE}|${DOUBLE}|${DOUBLE}`, diagnostics))).toBe("200||");
  expect(diagnostics).toHaveLength(2);
});

test("renders a caller gives one meter share it, and a render without one gets its own", () => {
  const meter = createCelMeter();
  const shared = { ...options(DOUBLE, []), celMeter: meter };
  expect(processMacros("{{description}}", shared)).toBe("200");
  expect(processMacros("{{description}}", shared)).toBe("");
  expect(processMacros("{{description}}", options(DOUBLE, []))).toBe("200");
});
