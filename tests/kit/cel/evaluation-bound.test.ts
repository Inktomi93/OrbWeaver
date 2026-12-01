// A CEL evaluation spends a cost meter: a program whose work grows past the limit is refused with a typed
// `CelEvalError`, and `matches` answers in steps linear in its subject. The bound is a deterministic work count, not a
// wall-clock budget, because a timing verdict qualifies only on a named hardware class (D308); each case reads the
// meter the evaluation spent. Each slow case below held the thread for seconds without the charge it pins: a node's
// cost, a value's deep size, the matcher's closure and class tests, the duration cap.
//
// The last two cases GENERATE their programs and patterns (Spine-Testing §11): the hand-picked cases above cover the
// input classes four security passes found one at a time, and the properties state the two invariants over the space
// instead. A failing generated case prints its seed and counterexample; pin the counterexample as that property's
// `examples` entry rather than changing the preset's seed.
// @subject packages/kit/src/cel/index.ts
// @subject packages/kit/src/cel/linear-match.ts

import type { CelBindings, CelMeter, CelProgram } from "@orb/kit/cel";
import { CEL_EVAL_ERROR_CODES, CelEvalError, createCelMeter, evalCel, isCelParseError, parseCel } from "@orb/kit/cel";
import { expect, test } from "@orb/testkit/node";
import { celPrograms, safePatternAndSubject } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";

// The list the nested comprehensions walk: 200 elements, as a chat binding or a split string can hold.
const LIST = Array.from({ length: 200 }, (_, index) => index);
const TRIPLE_NESTED = "l.map(a, l.map(b, l.map(c, a+b+c))).size()";
const DOUBLE_NESTED = "l.map(a, l.map(b, a+b)).size()";
// Two deep over 350 elements spends more than half of one meter, so a second run on the same meter is past it.
const WIDE_LIST = Array.from({ length: 350 }, (_, index) => index);
// The furthest past the limit one charge may land: a node, or the size of the value it produced.
const REFUSAL_OVERSHOOT = 1000;
const [EVAL_FAILED, COST_EXCEEDED] = CEL_EVAL_ERROR_CODES;

// A meter whose clock never advances, so the 250 ms deadline cannot refuse before the cost limit does on a loaded box:
// every case that reads a cost refusal or a meter reading runs on one. The deadline has its own cases below.
function frozenMeter(): CelMeter {
  return createCelMeter(steppingClock(0));
}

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
  const meter = frozenMeter();
  expect(evalCel(compiled('"aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!".matches("^(a+)+$")'), {}, meter)).toBe(false);
  // A backtracking engine takes about 2^29 steps here; the linear walk is metered, and fewer than n^2.
  expect(meter.spent).toBeGreaterThan(0);
  expect(meter.spent).toBeLessThan(29 * 29);

  const spentOn = (subject: string): number => {
    const sized = frozenMeter();
    expect(evalCel(compiled('s.matches("^(x+x+)+y$")'), { s: subject }, sized)).toBe(false);
    return sized.spent;
  };
  // Doubling the subject at most doubles the walk, plus the program's fixed compile.
  expect(spentOn(`${"x".repeat(5000)}!`)).toBeLessThan(2.1 * spentOn(`${"x".repeat(2500)}!`));
  expect(evalCel(compiled('"aaaa".matches("^(a+)+$")'), {}, frozenMeter())).toBe(true);
});

test("a comprehension nested three deep over a 200-element list is refused at the cost limit", () => {
  const meter = frozenMeter();
  const err = refusal(() => evalCel(compiled(TRIPLE_NESTED), { l: LIST }, meter));
  expect(err).toBeInstanceOf(CelEvalError);
  expect(err).toMatchObject({ code: COST_EXCEEDED });
  // The work stopped at the limit rather than running the 8,000,000 inner steps.
  expect(meter.spent - meter.limit).toBeLessThan(REFUSAL_OVERSHOOT);
  // The same shape two deep finishes inside the limit.
  expect(evalCel(compiled(DOUBLE_NESTED), { l: LIST }, frozenMeter())).toBe(200);
});

test("a value doubled through cel.bind is refused for the size it reaches, not for a host string limit", () => {
  const doublings = 40;
  const source = `cel.bind(s, "xxxxxxxx", ${"cel.bind(s, s+s, ".repeat(doublings)}s.size()${")".repeat(doublings)})`;
  expect(refusal(() => evalCel(compiled(source), {}, frozenMeter()))).toMatchObject({ code: COST_EXCEEDED });
  const short = `cel.bind(s, "xxxxxxxx", ${"cel.bind(s, s+s, ".repeat(4)}s.size()${")".repeat(4)})`;
  expect(evalCel(compiled(short), {}, frozenMeter())).toBe(128);
});

test("a refused step is not answered by the operand CEL lets absorb an error", () => {
  const err = refusal(() => evalCel(compiled(`${TRIPLE_NESTED} > 0 || true`), { l: LIST }, frozenMeter()));
  expect(err).toMatchObject({ code: COST_EXCEEDED });
  expect(evalCel(compiled(`${DOUBLE_NESTED} > 0 || true`), { l: LIST }, frozenMeter())).toBe(true);
});

test("evaluations that share one meter share one budget", () => {
  const program = compiled(DOUBLE_NESTED);
  const bindings: CelBindings = { l: WIDE_LIST };
  const shared = frozenMeter();
  expect(evalCel(program, bindings, shared)).toBe(350);
  expect(refusal(() => evalCel(program, bindings, shared))).toMatchObject({ code: COST_EXCEEDED });
  expect(evalCel(program, bindings, frozenMeter())).toBe(350);
});

test("a source that closes the metered root early is refused, and one expression parses with its comments", () => {
  const escaped = parseCel("true\n) || size(");
  expect(isCelParseError(escaped) ? escaped.message : "parsed").toBe("CEL source must be one expression");
  const program = compiled("chat.messageCount > int(vars.x) // a trailing comment");
  expect(program.rootIdentifiers()).toEqual(["chat", "vars"]);
  expect(evalCel(program, { chat: { messageCount: 3n }, vars: { x: "2" } }, frozenMeter())).toBe(true);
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
  const meter = frozenMeter();
  const source = tower("x", "[1]", depth, tower("y", "[1]", depth, "x == y"));
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  expectRefusedAtTheLimit(meter);
  expect(evalCel(compiled(tower("x", "[1]", 4, tower("y", "[1]", 4, "x == y"))), {}, frozenMeter())).toBe(true);
});

test("maps parsed from JSON are charged their deep size each time a comparison reads them", () => {
  const nested = (depth: number, body: string): string =>
    `cel.bind(j, "1", ${`cel.bind(j, '{"a":' + j + ',"b":' + j + '}', `.repeat(depth)}${body}${")".repeat(depth)})`;
  const compare = (depth: number, doublings: number): string =>
    nested(depth, `cel.bind(m, bytes(j).json(), cel.bind(n, bytes(j).json(), ${doubled("s", "a", doublings, 's.split("").all(c, m == n)')}))`);
  const meter = frozenMeter();
  expect(refusal(() => evalCel(compiled(compare(14, 13)), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  expectRefusedAtTheLimit(meter);
  expect(evalCel(compiled(compare(3, 3)), {}, frozenMeter())).toBe(true);
});

test.for([2048, 8192])("duration() refuses a %i-digit string before its backtracking parse runs", (digits) => {
  const meter = frozenMeter();
  const err = refusal(() => evalCel(compiled(doubled("s", "1", Math.log2(digits), "duration(s)")), {}, meter));
  expect(err).toMatchObject({ code: COST_EXCEEDED, message: "duration() parses at most 64 characters" });
  // Refused for its length while far inside the budget: the parse never ran.
  expect(meter.spent).toBeLessThan(meter.limit / 100);
  expect(evalCel(compiled(`duration("${"0".repeat(62)}1s") == duration("1s") && duration("1h30m") == duration("90m")`), {}, frozenMeter())).toBe(true);
});

test("a pattern of nested empty repeats is charged for the closure it walks at each position", () => {
  const meter = frozenMeter();
  const source = doubled("s", "a", 11, 's.matches("(?:(?:){0,600}){0,600}x")');
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  expectRefusedAtTheLimit(meter);
  expect(evalCel(compiled('"aax".matches("(?:(?:){0,3}){0,3}x")'), {}, frozenMeter())).toBe(true);
});

test("a bracket class's width is paid at its parse, not again at every position", () => {
  const spentWith = (classDoublings: number): number => {
    const meter = frozenMeter();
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
    const meter = frozenMeter();
    expect(evalCel(compiled(doubled("s", "a", doublings, `s.split("").${step}.size()`)), {}, meter)).toBe(2 ** doublings);
    return meter.spent;
  };
  for (const step of ["map(x, x)", 'filter(x, x == "a")']) {
    expect(spentOn(13, step)).toBeLessThan(2.1 * spentOn(12, step));
  }
});

test.for([13, 17])("a time-zone conversion in a loop over 2^%i elements is charged for the formatter each call builds", (doublings) => {
  const meter = frozenMeter();
  const source = doubled("s", "a", doublings, 's.split("").all(x, timestamp(0).getHours("America/New_York") >= 0)');
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  expectRefusedAtTheLimit(meter);
  // 1970-01-01T00:00Z is 19:00 the evening before in New York.
  expect(evalCel(compiled(doubled("s", "a", 5, 's.split("").all(x, timestamp(0).getHours("America/New_York") == 19)')), {}, frozenMeter())).toBe(true);
});

// An automation event as a predicate reads it: a reply's text under `event.message.content`.
function replyEvent(content: string): CelBindings {
  return { event: { type: "message.created", message: { id: "m", role: "assistant", content } } };
}

const keywords = (count: number): string => Array.from({ length: count }, (_, index) => `"kw${String(index)}"`).join(", ");

test.for<readonly [count: number, length: number]>([
  [30, 100_000],
  [70, 40_000],
])("a %i-keyword contains over a %i-character reply answers, charged once per keyword for the reply alone", ([count, length]) => {
  const program = compiled(`[${keywords(count)}].exists(w, event.message.content.contains(w))`);
  const meter = frozenMeter();
  expect(evalCel(program, replyEvent("x".repeat(length)), meter)).toBe(false);
  expect(meter.spent).toBeLessThan(meter.limit / 2);
  expect(evalCel(program, replyEvent(`${"x".repeat(length)} kw${String(count - 1)}`), frozenMeter())).toBe(true);
  // The select chain costs no more than reading the reply from a variable: the event and the message it passes
  // through are not charged at each hop.
  const once = frozenMeter();
  evalCel(compiled(`cel.bind(t, event.message.content, [${keywords(count)}].exists(w, t.contains(w)))`), replyEvent("x".repeat(length)), once);
  expect(meter.spent).toBeLessThanOrEqual(once.spent);
});

test("a backward search compares its whole needle at every position, so it is charged that before it runs", () => {
  const search = (subjectDoublings: number, needleDoublings: number): string =>
    doubled("s", "a", subjectDoublings, doubled("p", "a", needleDoublings, doubled("l", "x", 3, 'l.split("").all(c, s.lastIndexOf(p + "b") < 0)')));
  const meter = frozenMeter();
  expect(refusal(() => evalCel(compiled(search(15, 9)), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  expect(meter.spent).toBeGreaterThan(meter.limit);
  expect(evalCel(compiled(search(8, 2)), {}, frozenMeter())).toBe(true);
});

test("a lib error raised before the meter is spent does not mask the refusal that follows", () => {
  // `exists` holds the first step's conversion error; the refusal that later ends the loop is what the caller reads.
  const meter = frozenMeter();
  const source = doubled("s", "a", 18, 's.split("").exists(x, int("x") > 0)');
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  expect(meter.spent).toBeGreaterThan(meter.limit);
  expect(refusal(() => evalCel(compiled(doubled("s", "a", 4, 's.split("").exists(x, int("x") > 0)')), {}, frozenMeter()))).toMatchObject({
    code: EVAL_FAILED,
  });
});

test("an error that exists absorbs at every step is charged for building it, so a 131,072-step loop is refused", () => {
  const meter = frozenMeter();
  const source = doubled("s", "aaaaaaaa", 14, 's.split("").exists(x, int("z") > 0)');
  expect(refusal(() => evalCel(compiled(source), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
  // The refusal leaves the loop at once rather than being absorbed by every remaining step.
  expect(meter.spent - meter.limit).toBeLessThan(REFUSAL_OVERSHOOT);
});

test.for(["s.size() > 0", "size(s) > 0", 's.lowerAscii() != ""', 's.upperAscii() != ""'])(
  "%s over a two-byte string is charged for its walk of the receiver",
  (step) => {
    const loop = (doublings: number): string => doubled("s", "Σ", 17, doubled("l", "x", doublings, `l.split("").all(c, ${step})`));
    const meter = frozenMeter();
    expect(refusal(() => evalCel(compiled(loop(7)), {}, meter))).toMatchObject({ code: COST_EXCEEDED });
    expect(meter.spent - meter.limit).toBeLessThan(REFUSAL_OVERSHOOT * 16);
    expect(evalCel(compiled(loop(3)), {}, frozenMeter())).toBe(true);
  },
);

// 2^partsDoublings one-character strings joined by a separator of 2^separatorDoublings characters.
function joined(partsDoublings: number, separatorDoublings: number): string {
  return doubled("l", "x", partsDoublings, doubled("p", "-", separatorDoublings, 'l.split("").join(p).startsWith("x")'));
}

test("a join is refused for its output before it allocates, and one that fits answers", () => {
  // 2^14 parts and a 2^11-character separator: 2^25 characters out, about half the budget, and it answers.
  const fits = frozenMeter();
  expect(evalCel(compiled(joined(14, 11)), {}, fits)).toBe(true);
  expect(fits.spent).toBeLessThan(fits.limit);
  // 2^27 characters out: past the budget.
  expect(refusal(() => evalCel(compiled(joined(14, 13)), {}, frozenMeter()))).toMatchObject({ code: COST_EXCEEDED });
  // 2^30 characters out is past what the host can build: the join itself would throw its own error, so the refusal
  // proves the call never ran.
  expect(refusal(() => evalCel(compiled(joined(14, 16)), {}, frozenMeter()))).toMatchObject({ code: COST_EXCEEDED });
  expect(evalCel(compiled('["a", "b", "c"].join() + ["a", "b"].join("-")'), {}, frozenMeter())).toBe("abca-b");
});

// A clock that moves `step` milliseconds each time it is read.
function steppingClock(step: number): () => number {
  let now = 0;
  return (): number => {
    now += step;
    return now;
  };
}

test("the deadline refuses an evaluation the cost limit would let finish", () => {
  const source = doubled("s", "a", 14, 's.split("").map(x, x).size()');
  // A clock that jumps 50 ms per read stands in for an operation the pricing undercharges.
  const slow = createCelMeter(steppingClock(50));
  const err = refusal(() => evalCel(compiled(source), {}, slow));
  expect(err).toMatchObject({ code: COST_EXCEEDED, message: expect.stringMatching(/time limit/) });
  expect(slow.spent).toBeLessThan(slow.limit / 10);
  expect(evalCel(compiled(source), {}, createCelMeter(steppingClock(0)))).toBe(2 ** 14);
});

test("evaluations that share one meter share its deadline", () => {
  const shared = createCelMeter(steppingClock(100));
  expect(evalCel(compiled("1 + 1"), {}, shared)).toBe(2);
  expect(refusal(() => evalCel(compiled("1 + 1"), {}, shared))).toMatchObject({ code: COST_EXCEEDED, message: expect.stringMatching(/time limit/) });
  expect(shared.elapsedMs).toBeGreaterThan(shared.deadlineMs);
  expect(evalCel(compiled("1 + 1"), {}, createCelMeter(steppingClock(100)))).toBe(2);
});

// ── Generated programs ──────────────────────────────────────────────────────────────────────────────────
// The invariant, over any generated program and activation: the meter's state and the outcome agree. A value or a
// plain evaluation failure leaves an UNSPENT meter; a cost refusal leaves a SPENT one — so no operand CEL lets
// absorb an error can turn a refused step into an answer. That is the bound; a type error is a legitimate
// outcome, so this case does not assert "does not throw".

test("a generated program either answers inside the meter's limit or is refused by the spent meter", () => {
  const seen = { completed: 0, refused: 0 };
  fc.assert(
    fc.property(celPrograms, ({ source, bindings }) => {
      const program = parseCel(source);
      if (isCelParseError(program)) {
        throw new Error(`the generator wrote an unparseable program (${program.message}): ${source}`);
      }
      const meter = frozenMeter();
      let failure: CelEvalError | undefined;
      try {
        evalCel(program, bindings, meter);
      } catch (err) {
        if (!(err instanceof CelEvalError)) {
          throw new Error(`a generated program escaped as ${String(err)}: ${source}`, { cause: err });
        }
        failure = err;
      }
      const refusedByMeter = failure?.code === COST_EXCEEDED;
      seen.refused += refusedByMeter ? 1 : 0;
      seen.completed += refusedByMeter ? 0 : 1;
      // The meter's state and the outcome agree: only a cost refusal leaves the meter past its limit, and every
      // other outcome — a value or a plain evaluation failure — leaves it inside.
      expect(meter.spent > meter.limit).toBe(refusedByMeter);
    }),
  );
  // Non-vacuity: the search reaches both sides of the boundary. A generator that only wrote small programs would
  // prove the easy half alone.
  expect(seen.refused).toBeGreaterThan(0);
  expect(seen.completed).toBeGreaterThan(0);
});

// The same `matches` a program reaches, compiled once: the answer must be the native engine's, and the walk over a
// doubled subject may add only the same per-position work again plus the fixed parse and compile. A matcher that
// re-scanned earlier positions, or tested every class member at every position, would spend the square and fail.
const MATCHES = compiled("s.matches(p)");

function spentMatching(subject: string, pattern: string): number {
  const meter = frozenMeter();
  evalCel(MATCHES, { s: subject, p: pattern }, meter);
  return meter.spent;
}

test("a generated pattern answers as the native engine does, and its spend stays linear in the subject", () => {
  fc.assert(
    fc.property(safePatternAndSubject, ({ pattern, subject }) => {
      expect(evalCel(MATCHES, { s: subject, p: pattern }, frozenMeter())).toBe(new RegExp(pattern).test(subject));
      const fixed = spentMatching("", pattern);
      expect(spentMatching(subject + subject, pattern)).toBeLessThanOrEqual(2 * spentMatching(subject, pattern) + 2 * fixed);
    }),
  );
});
