// `{{expr::…}}` in card prose runs CEL during a render, so a downloaded card's expression is bounded by the CEL cost
// meter: past the limit it renders as a refused macro ("" plus an `expr-error` diagnostic), never a hang. Every
// expression of one render spends one meter, and a caller rendering several texts for one request passes one meter to
// all of them, so neither the number of expressions nor the number of texts multiplies the bound.
// @subject packages/kit/src/macro/registry.ts
// @subject packages/kit/src/macro/engine.ts

import type { CelMeter } from "@orb/kit/cel";
import { createCelMeter } from "@orb/kit/cel";
import type { MacroDiagnostic, ProcessMacroOptions } from "@orb/kit/macro";
import { processMacros } from "@orb/kit/macro";
import { expect, test } from "@orb/testkit/node";

// A list built from the card's own text, so the expression needs no binding a chat would supply.
const CARD_LIST = `"${"a".repeat(200)}".split("")`;
const TRIPLE = `{{expr::cel.bind(l, ${CARD_LIST}, l.map(a, l.map(b, l.map(c, a+b+c))).size())}}`;
// Two deep over 350 elements: more than half of one meter, so a second one in the same render is past the limit.
const DOUBLE = `{{expr::cel.bind(l, "${"a".repeat(350)}".split(""), l.map(a, l.map(b, a+b)).size())}}`;
const BACKTRACKING = '{{expr::"aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!".matches("^(a+)+$")}}';

// A meter whose clock never advances, so the 250 ms deadline cannot refuse before the cost limit does on a loaded box.
function frozenMeter(): CelMeter {
  return createCelMeter(() => 0);
}

// The render options with no meter: the engine gives the render its own, on the host clock.
function withoutMeter(description: string, diagnostics: MacroDiagnostic[]): ProcessMacroOptions {
  return { char: "Aria", user: "Bob", persona: "", scenario: "", env: {}, description, diagnostics };
}

function options(description: string, diagnostics: MacroDiagnostic[]): ProcessMacroOptions {
  return { ...withoutMeter(description, diagnostics), celMeter: frozenMeter() };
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
  expect(processMacros("{{description}}", options(`${DOUBLE}|${DOUBLE}|${DOUBLE}`, diagnostics))).toBe("350||");
  expect(diagnostics).toHaveLength(2);
});

test("an expression returning a list shared 22 levels deep is refused before the result is copied out", () => {
  // `cel.bind(x, [x, x], …)` 22 times: 22 lists, 4,194,304 leaves along every path the render would copy and print.
  const depth = 22;
  const shared = `{{expr::cel.bind(x, [1], ${"cel.bind(x, [x, x], ".repeat(depth)}x${")".repeat(depth)})}}`;
  const diagnostics: MacroDiagnostic[] = [];
  const meter = frozenMeter();
  expect(processMacros("{{description}}", { ...options(`<${shared}>`, diagnostics), celMeter: meter })).toBe("<>");
  expect(diagnostics).toMatchObject([{ severity: "error", code: "expr-error", message: expect.stringMatching(/exceeded its cost limit/) }]);
  expect(meter.spent).toBeGreaterThan(meter.limit);
  expect(meter.spent).toBeLessThan(2 * meter.limit);
});

test("renders a caller gives one meter share it, and a render without one gets its own", () => {
  const meter = frozenMeter();
  const shared = { ...options(DOUBLE, []), celMeter: meter };
  expect(processMacros("{{description}}", shared)).toBe("350");
  expect(processMacros("{{description}}", shared)).toBe("");
  expect(processMacros("{{description}}", withoutMeter(DOUBLE, []))).toBe("350");
});
