// Property-test inputs for `@orb/kit` shapes, reached through `@orb/testkit/node/arbitraries`. A suite
// imports the arbitrary; it never hand-rolls a generator, so the input space is stated once here.
//
// The CEL program arbitrary builds SOURCE TEXT from a type-directed grammar: literals, in-scope variables and
// operations composed so an expression's type matches its position. Ill-typed programs are still legal input
// (the evaluation refuses them with `cel_eval_failed`), but a grammar that mostly type-checks keeps the search
// on the cost meter rather than on the type checker. The recursion is depth-bounded, so the source stays far
// under the 2 KiB parse cap.
//
// The list binding is the boundary probe: mostly a handful of elements, sometimes hundreds, which is what
// turns a nested comprehension past the meter's limit.
import type { CelBindings } from "@orb/kit/cel";
import fc from "fast-check";

/** One generated CEL program and the activation it evaluates against. */
export interface CelProgramInput {
  readonly source: string;
  readonly bindings: CelBindings;
}

// A no-whitespace word: a CEL string literal's content, and the only form an at-depth prompt round-trips
// through (its reader trims).
const WORD_CHARS = Array.from("abcdefghijklmnopqrstuvwxyzABC0123456789_-");

const DEPTH = 3;
const SMALL_LIST_MAX = 6;
const WIDE_LIST_MAX = 400;
const LINE_MAX = 40;

function chars(alphabet: readonly string[]): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...alphabet), { maxLength: LINE_MAX }).map((parts) => parts.join(""));
}

const sourceWord = chars(WORD_CHARS);

/** What is in scope at a point in the generated program, by type. */
interface Scope {
  readonly ints: readonly string[];
}

function constantOf<T>(values: readonly T[], fallback: T): fc.Arbitrary<T> {
  return values.length === 0 ? fc.constant(fallback) : fc.constantFrom(...values);
}

// A JS-linear-safe pattern a CEL program may embed: no backslash (which would need a CEL escape) and no
// nested quantifier, so the matcher's own native oracle can also run it without backtracking.
function patternSource(): fc.Arbitrary<string> {
  const atom = fc.constantFrom("a", "b", "x", ".", "[ab]", "[^a]", "[a-c]", "(?:ab)", "(a|b)");
  const quantifier = fc.constantFrom("", "*", "+", "?", "{1,3}");
  return fc
    .tuple(fc.constantFrom("", "^"), fc.array(fc.tuple(atom, quantifier), { maxLength: 3 }), fc.constantFrom("", "$"))
    .map(([head, parts, tail]) => `${head}${parts.map(([piece, repeat]) => `${piece}${repeat}`).join("")}${tail}`);
}

function stringAt(depth: number): fc.Arbitrary<string> {
  const leaves = [sourceWord.map((text) => JSON.stringify(text)), fc.constantFrom("s", "s.upperAscii()", "s.lowerAscii()")];
  if (depth <= 0) {
    return fc.oneof(...leaves);
  }
  return fc.oneof(
    ...leaves,
    fc.tuple(stringAt(depth - 1), stringAt(depth - 1)).map(([left, right]) => `${left} + ${right}`),
    stringAt(depth - 1).map((text) => `${text}.trim()`),
  );
}

function listAt(scope: Scope, depth: number): fc.Arbitrary<string> {
  const leaves = [fc.array(fc.integer({ min: -9, max: 9 }), { maxLength: 3 }).map((items) => `[${items.map(String).join(", ")}]`), fc.constant("l")];
  if (depth <= 0) {
    return fc.oneof(...leaves);
  }
  const inner: Scope = { ints: [...scope.ints, "x"] };
  return fc.oneof(
    ...leaves,
    fc.tuple(listAt(scope, depth - 1), intAt(inner, depth - 1)).map(([list, body]) => `${list}.map(x, ${body})`),
    fc.tuple(listAt(scope, depth - 1), boolAt(inner, depth - 1)).map(([list, body]) => `${list}.filter(x, ${body})`),
  );
}

function intAt(scope: Scope, depth: number): fc.Arbitrary<string> {
  const leaves = [
    fc.integer({ min: -9, max: 9 }).map(String),
    constantOf(scope.ints, "0"),
    listAt(scope, depth - 1).map((list) => `size(${list})`),
    stringAt(depth - 1).map((text) => `size(${text})`),
  ];
  if (depth <= 0) {
    return fc.oneof(...leaves);
  }
  const inner: Scope = { ints: [...scope.ints, "x"] };
  return fc.oneof(
    ...leaves,
    fc.tuple(intAt(scope, depth - 1), intAt(scope, depth - 1)).map(([left, right]) => `${left} + ${right}`),
    fc.tuple(intAt(scope, depth - 1), intAt(scope, depth - 1)).map(([left, right]) => `${left} - ${right}`),
    fc.tuple(listAt(scope, depth - 1), intAt(inner, depth - 1)).map(([list, body]) => `${list}.map(x, ${body}).size()`),
    fc.tuple(listAt(scope, depth - 1), boolAt(inner, depth - 1)).map(([list, body]) => `${list}.filter(x, ${body}).size()`),
    fc.tuple(intAt(scope, depth - 1), intAt(scope, depth - 1)).map(([left, right]) => `cel.bind(n, ${left}, n + ${right})`),
  );
}

function boolAt(scope: Scope, depth: number): fc.Arbitrary<string> {
  const leaves = [
    fc.boolean().map(String),
    fc.tuple(intAt(scope, depth - 1), intAt(scope, depth - 1)).map(([left, right]) => `${left} < ${right}`),
    fc.tuple(stringAt(depth - 1), stringAt(depth - 1)).map(([left, right]) => `${left} == ${right}`),
    fc.tuple(stringAt(depth - 1), stringAt(depth - 1)).map(([left, right]) => `${left}.contains(${right})`),
    fc.tuple(stringAt(depth - 1), patternSource()).map(([text, pattern]) => `${text}.matches(${JSON.stringify(pattern)})`),
  ];
  if (depth <= 0) {
    return fc.oneof(...leaves);
  }
  const inner: Scope = { ints: [...scope.ints, "x"] };
  return fc.oneof(
    ...leaves,
    fc.tuple(boolAt(scope, depth - 1), boolAt(scope, depth - 1)).map(([left, right]) => `${left} && ${right}`),
    fc.tuple(boolAt(scope, depth - 1), boolAt(scope, depth - 1)).map(([left, right]) => `${left} || ${right}`),
    boolAt(scope, depth - 1).map((value) => `!(${value})`),
    fc.tuple(listAt(scope, depth - 1), boolAt(inner, depth - 1)).map(([list, body]) => `${list}.exists(x, ${body})`),
    fc.tuple(listAt(scope, depth - 1), boolAt(inner, depth - 1)).map(([list, body]) => `${list}.all(x, ${body})`),
  );
}

const listBinding = fc.oneof(
  { arbitrary: fc.array(fc.integer({ min: -50, max: 50 }), { maxLength: SMALL_LIST_MAX }), weight: 9 },
  { arbitrary: fc.array(fc.integer({ min: -50, max: 50 }), { maxLength: WIDE_LIST_MAX }), weight: 3 },
);
const stringBinding = fc.string({ unit: fc.constantFrom("a", "b", "x", "Σ", "\n", " "), maxLength: LINE_MAX });

// The boundary probe: a comprehension nested three deep over a wide list. At the 120-element floor the inner work is
// 1,728,000 steps — past the meter's 1,000,000-unit limit — so the evaluation is refused. The first spelling puts
// the bomb inside a comprehension element after a true-on-zero guard: the lib hands an element's failure to the
// loop as a value and runs on, so the zero element still answers `true`; only `evalCel`'s post-evaluation check
// turns that answer back into the refusal. The other two spell the plain bomb and a two-deep twin that finishes.
const BOMB_MIN = 120;
const BOMB_MAX = 160;
const BOMB_PROGRAMS = [
  "l.exists(x, x == 0 || l.map(a, l.map(b, l.map(c, x + a + b + c))).size() > 0)",
  "l.map(a, l.map(b, l.map(c, a + b + c))).size()",
  "l.map(a, l.map(b, a + b)).size() > 0 || true",
] as const;
const boundaryProbe: fc.Arbitrary<CelProgramInput> = fc
  .tuple(fc.constantFrom(...BOMB_PROGRAMS), fc.array(fc.integer({ min: -50, max: 50 }), { minLength: BOMB_MIN - 2, maxLength: BOMB_MAX - 2 }))
  // `1` then `0`: the absorbing program's first element throws out of the bomb and the second answers true.
  .map(([source, rest]) => ({ source, bindings: { l: [1, 0, ...rest] } }));

/** A generated CEL program with its activation: `s` a string and `l` a list of ints. One branch in ten is the
 *  cost boundary itself (weights 9 and 1), so a sample reaches both a refusal and an ordinary answer. */
export const celPrograms: fc.Arbitrary<CelProgramInput> = fc.oneof(
  {
    arbitrary: fc.tuple(boolAt({ ints: [] }, DEPTH), listBinding, stringBinding).map(([source, list, text]) => ({ source, bindings: { l: list, s: text } })),
    weight: 9,
  },
  { arbitrary: boundaryProbe, weight: 1 },
);

/** A pattern and a one-character subject repeated a while: the doubling check runs the same pattern over
 *  `n` and `2n` positions, so the two subjects must differ only in length. */
export const safePatternAndSubject: fc.Arbitrary<{ readonly pattern: string; readonly subject: string }> = fc
  .tuple(patternSource(), fc.constantFrom("a", "b", "x", "1", "_", " "), fc.integer({ min: 0, max: 32 }))
  .map(([pattern, unit, size]) => ({ pattern, subject: unit.repeat(size) }));
