// A CEL evaluation spends a cost meter: a program whose work grows past the limit is refused with a typed
// `CelEvalError`, and `matches` answers in steps linear in its subject. The bound is a deterministic work count, not a
// wall-clock budget, because a timing verdict qualifies only on a named hardware class (D308); each case reads the
// meter the evaluation spent. Each slow case below ran for seconds before the meter existed.
// @subject packages/kit/src/cel/index.ts

import type { CelBindings, CelProgram } from "@orb/kit/cel";
import { CelEvalError, createCelMeter, evalCel, isCelParseError, parseCel } from "@orb/kit/cel";
import { expect, test } from "@orb/testkit/node";

// The list the nested comprehensions walk: 200 elements, as a chat binding or a split string can hold.
const LIST = Array.from({ length: 200 }, (_, index) => index);
const TRIPLE_NESTED = "l.map(a, l.map(b, l.map(c, a+b+c))).size()";
const DOUBLE_NESTED = "l.map(a, l.map(b, a+b)).size()";
// The furthest past the limit one charge may land: a node, or the size of the value it produced.
const REFUSAL_OVERSHOOT = 1000;

function compiled(source: string): CelProgram {
  const program = parseCel(source);
  if (isCelParseError(program)) {
    throw new Error(`the case's own CEL did not parse: ${program.message}`);
  }
  return program;
}

function refusal(run: () => unknown): unknown {
  try {
    run();
  } catch (err) {
    return err;
  }
  throw new Error("the evaluation completed instead of being refused");
}

test("a backtracking-shaped pattern is answered in steps linear in its subject", () => {
  const meter = createCelMeter();
  expect(evalCel(compiled('"aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!".matches("^(a+)+$")'), {}, meter)).toBe(false);
  // A backtracking engine takes about 2^29 steps here; the linear walk is metered, and fewer than n^2.
  expect(meter.spent).toBeGreaterThan(0);
  expect(meter.spent).toBeLessThan(29 * 29);

  const spentOn = (subject: string): number => {
    const sized = createCelMeter();
    expect(evalCel(compiled('s.matches("^(x+x+)+y$")'), { s: subject }, sized)).toBe(false);
    return sized.spent;
  };
  // Doubling the subject at most doubles the walk, plus the program's fixed compile.
  expect(spentOn(`${"x".repeat(5000)}!`)).toBeLessThan(2.1 * spentOn(`${"x".repeat(2500)}!`));
  expect(evalCel(compiled('"aaaa".matches("^(a+)+$")'), {})).toBe(true);
});

test("a comprehension nested three deep over a 200-element list is refused at the cost limit", () => {
  const meter = createCelMeter();
  const err = refusal(() => evalCel(compiled(TRIPLE_NESTED), { l: LIST }, meter));
  expect(err).toBeInstanceOf(CelEvalError);
  expect(err).toMatchObject({ code: "cel_cost_exceeded" });
  // The work stopped at the limit rather than running the 8,000,000 inner steps.
  expect(meter.spent - meter.limit).toBeLessThan(REFUSAL_OVERSHOOT);
  // The same shape two deep finishes inside the limit.
  expect(evalCel(compiled(DOUBLE_NESTED), { l: LIST })).toBe(200);
});

test("a value doubled through cel.bind is refused for the size it reaches, not for a host string limit", () => {
  const doublings = 40;
  const source = `cel.bind(s, "xxxxxxxx", ${"cel.bind(s, s+s, ".repeat(doublings)}s.size()${")".repeat(doublings)})`;
  expect(refusal(() => evalCel(compiled(source), {}))).toMatchObject({ code: "cel_cost_exceeded" });
  const short = `cel.bind(s, "xxxxxxxx", ${"cel.bind(s, s+s, ".repeat(4)}s.size()${")".repeat(4)})`;
  expect(evalCel(compiled(short), {})).toBe(128);
});

test("a refused step is not answered by the operand CEL lets absorb an error", () => {
  const err = refusal(() => evalCel(compiled(`${TRIPLE_NESTED} > 0 || true`), { l: LIST }));
  expect(err).toMatchObject({ code: "cel_cost_exceeded" });
  expect(evalCel(compiled(`${DOUBLE_NESTED} > 0 || true`), { l: LIST })).toBe(true);
});

test("evaluations that share one meter share one budget", () => {
  const program = compiled(DOUBLE_NESTED);
  const bindings: CelBindings = { l: LIST };
  const shared = createCelMeter();
  expect(evalCel(program, bindings, shared)).toBe(200);
  expect(refusal(() => evalCel(program, bindings, shared))).toMatchObject({ code: "cel_cost_exceeded" });
  expect(evalCel(program, bindings, createCelMeter())).toBe(200);
});

test("a source that closes the metered root early is refused, and one expression parses with its comments", () => {
  const escaped = parseCel("true\n) || size(");
  expect(isCelParseError(escaped) ? escaped.message : "parsed").toBe("CEL source must be one expression");
  const program = compiled("chat.messageCount > int(vars.x) // a trailing comment");
  expect(program.rootIdentifiers()).toEqual(["chat", "vars"]);
  expect(evalCel(program, { chat: { messageCount: 3n }, vars: { x: "2" } })).toBe(true);
});
