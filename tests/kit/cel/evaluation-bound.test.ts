// A CEL evaluation spends a cost meter: a program whose work grows past the limit is refused with a typed
// `CelEvalError`, and `matches` answers in steps linear in its subject. The bound is a deterministic work count, not a
// wall-clock budget, because a timing verdict qualifies only on a named hardware class (D308); each case reads the
// meter the evaluation spent. Each slow case below held the thread for seconds without the charge it pins: a node's
// cost, a value's deep size, the matcher's closure and class tests, the duration cap.
// @subject packages/kit/src/cel/index.ts
// @subject packages/kit/src/cel/linear-match.ts

import type { CelBindings, CelMeter, CelProgram } from "@orb/kit/cel";
import { CelEvalError, createCelMeter, evalCel, isCelParseError, parseCel } from "@orb/kit/cel";
import { expect, test } from "@orb/testkit/node";

// The list the nested comprehensions walk: 200 elements, as a chat binding or a split string can hold.
const LIST = Array.from({ length: 200 }, (_, index) => index);
const TRIPLE_NESTED = "l.map(a, l.map(b, l.map(c, a+b+c))).size()";
const DOUBLE_NESTED = "l.map(a, l.map(b, a+b)).size()";
// Two deep over 350 elements spends about two thirds of one meter, so a second run on the same meter is past it.
const WIDE_LIST = Array.from({ length: 350 }, (_, index) => index);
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
  const bindings: CelBindings = { l: WIDE_LIST };
  const shared = createCelMeter();
  expect(evalCel(program, bindings, shared)).toBe(350);
  expect(refusal(() => evalCel(program, bindings, shared))).toMatchObject({ code: "cel_cost_exceeded" });
  expect(evalCel(program, bindings, createCelMeter())).toBe(350);
});

test("a source that closes the metered root early is refused, and one expression parses with its comments", () => {
  const escaped = parseCel("true\n) || size(");
  expect(isCelParseError(escaped) ? escaped.message : "parsed").toBe("CEL source must be one expression");
  const program = compiled("chat.messageCount > int(vars.x) // a trailing comment");
  expect(program.rootIdentifiers()).toEqual(["chat", "vars"]);
  expect(evalCel(program, { chat: { messageCount: 3n }, vars: { x: "2" } })).toBe(true);
});

// `cel.bind(v, [v, v], …)` repeated `depth` times over `seed`: one list per level, shared twice, so 2^depth leaves.
function tower(name: string, seed: string, depth: number, body: string): string {
  return `cel.bind(${name}, ${seed}, ${`cel.bind(${name}, [${name}, ${name}], `.repeat(depth)}${body}${")".repeat(depth)})`;
}

// A string of 2^doublings copies of `seed`, doubled through `cel.bind`.
function doubled(name: string, seed: string, doublings: number, body: string): string {
  return `cel.bind(${name}, "${seed}", ${`cel.bind(${name}, ${name} + ${name}, `.repeat(doublings)}${body}${")".repeat(doublings)})`;
}

// A refusal lands on the one charge that crossed the limit, which is at most one value's deep size: far below a
// second limit, where a walk of the 2^n paths the cases build would land.
function expectRefusedAtTheLimit(meter: CelMeter): void {
  expect(meter.spent).toBeGreaterThan(meter.limit);
  expect(meter.spent).toBeLessThan(2 * meter.limit);
}

test.for([24, 25, 26, 27])("two lists shared %i levels deep are refused before equality walks every path", (depth) => {
  const meter = createCelMeter();
  const source = tower("x", "[1]", depth, tower("y", "[1]", depth, "x == y"));
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: "cel_cost_exceeded" });
  expectRefusedAtTheLimit(meter);
  expect(evalCel(compiled(tower("x", "[1]", 4, tower("y", "[1]", 4, "x == y"))), {})).toBe(true);
});

test("maps parsed from JSON are charged their deep size each time a comparison reads them", () => {
  const nested = (depth: number, body: string): string =>
    `cel.bind(j, "1", ${`cel.bind(j, '{"a":' + j + ',"b":' + j + '}', `.repeat(depth)}${body}${")".repeat(depth)})`;
  const compare = (depth: number, doublings: number): string =>
    nested(depth, `cel.bind(m, bytes(j).json(), cel.bind(n, bytes(j).json(), ${doubled("s", "a", doublings, 's.split("").all(c, m == n)')}))`);
  const meter = createCelMeter();
  expect(refusal(() => evalCel(compiled(compare(14, 13)), {}, meter))).toMatchObject({ code: "cel_cost_exceeded" });
  expectRefusedAtTheLimit(meter);
  expect(evalCel(compiled(compare(3, 3)), {})).toBe(true);
});

test.for([2048, 8192])("duration() refuses a %i-digit string before its backtracking parse runs", (digits) => {
  const meter = createCelMeter();
  const err = refusal(() => evalCel(compiled(doubled("s", "1", Math.log2(digits), "duration(s)")), {}, meter));
  expect(err).toMatchObject({ code: "cel_cost_exceeded", message: "duration() parses at most 64 characters" });
  // Refused for its length while far inside the budget: the parse never ran.
  expect(meter.spent).toBeLessThan(meter.limit / 100);
  expect(evalCel(compiled(`duration("${"0".repeat(62)}1s") == duration("1s") && duration("1h30m") == duration("90m")`), {})).toBe(true);
});

test("a pattern of nested empty repeats is charged for the closure it walks at each position", () => {
  const meter = createCelMeter();
  const source = doubled("s", "a", 11, 's.matches("(?:(?:){0,600}){0,600}x")');
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: "cel_cost_exceeded" });
  expectRefusedAtTheLimit(meter);
  expect(evalCel(compiled('"aax".matches("(?:(?:){0,3}){0,3}x")'), {})).toBe(true);
});

test("a bracket class's width is paid at its parse, not again at every position", () => {
  const spentWith = (classDoublings: number): number => {
    const meter = createCelMeter();
    const source = doubled("c", "b", classDoublings, doubled("s", "a", 14, 's.matches("[" + c + "]*z")'));
    expect(evalCel(compiled(source), {}, meter)).toBe(false);
    return meter.spent;
  };
  const classWidth = 2 ** 16;
  // The wide class adds its parse and the strings that build it, a few units per member, to the narrow class's walk
  // over 16,384 positions; tested member by member at each position, it would add a billion.
  expect(spentWith(16) - spentWith(0)).toBeLessThan(3 * classWidth);
});

test("a comprehension's accumulator is charged once, so a map or filter over a long list is linear", () => {
  const spentOn = (doublings: number, step: string): number => {
    const meter = createCelMeter();
    expect(evalCel(compiled(doubled("s", "a", doublings, `s.split("").${step}.size()`)), {}, meter)).toBe(2 ** doublings);
    return meter.spent;
  };
  for (const step of ["map(x, x)", 'filter(x, x == "a")']) {
    expect(spentOn(13, step)).toBeLessThan(2.1 * spentOn(12, step));
  }
});
