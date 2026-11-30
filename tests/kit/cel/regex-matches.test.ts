// CEL's `string.matches` runs the linear matcher with JavaScript's flagless RegExp reading: each stated answer below is
// also the native engine's, which the cases check as an independent oracle. The forms no linear matcher runs
// (backreferences, lookaround, octal escapes, modifier groups, a count above RE2's ceiling) and every JavaScript
// syntax error are refused as a `CelEvalError`, the degrade an invalid pattern always had.
// @subject packages/kit/src/cel/linear-match.ts

import { CelEvalError, evalCel, isCelParseError, parseCel } from "@orb/kit/cel";
import { expect, test } from "@orb/testkit/node";

const MATCHES = parseCel("s.matches(p)");

function matches(subject: string, pattern: string): unknown {
  if (isCelParseError(MATCHES)) {
    throw new Error(MATCHES.message);
  }
  return evalCel(MATCHES, { s: subject, p: pattern });
}

// [pattern, subject, the answer]
const ANSWERS: readonly (readonly [string, string, boolean])[] = [
  ["^abc$", "abc", true],
  ["^abc$", "xabc", false],
  ["abc", "xxabcxx", true],
  ["b$", "ab\n", false],
  ["^$", "", true],
  ["a|b", "b", true],
  ["^(cat|dog)s?$", "dogs", true],
  ["^(cat|dog)s?$", "cow", false],
  ["^a*$", "", true],
  ["^a+$", "", false],
  ["^a{2,3}$", "aaaa", false],
  ["^a{2,3}$", "aaa", true],
  ["^a{2}$", "aa", true],
  ["^a{2,}$", "aaaaa", true],
  ["^a+?b$", "aab", true],
  ["^[a-c]+$", "abcab", true],
  ["^[^a-c]$", "d", true],
  ["^[^a-c]$", "b", false],
  ["^[\\d_-]+$", "1-2_3", true],
  ["^[\\w-z]+$", "a-z", true],
  ["^[a-cb-e]+$", "abcde", true],
  ["^[a-bc-d]+$", "abcd", true],
  ["^[x-za-c]$", "b", true],
  ["^[x-za-c]$", "m", false],
  ["^[\\da-f]+$", "9fa0", true],
  ["^[^\\d]$", "5", false],
  ["^[^\\Wa]+$", "bc_9", true],
  ["^[^\\Wa]+$", "bac", false],
  ["^[aaaa]$", "a", true],
  ["\\bcat\\b", "a cat sat", true],
  ["\\bcat\\b", "concatenate", false],
  ["\\Bcat", "concat", true],
  ["^\\w+\\s\\d$", "abc 5", true],
  ["^\\S+$", "a b", false],
  [".", "\n", false],
  ["^.$", "x", true],
  ["[\\s\\S]", "\n", true],
  ["a{", "a{", true],
  ["x{1,", "x{1,", true],
  ["]}", "]}", true],
  ["\\x41\\u0042", "AB", true],
  ["\\cJ", "\n", true],
  ["[\\b]", "\b", true],
  ["\\q", "q", true],
  ["(?:ab)+$", "ababab", true],
  ["(?<word>ab)c", "abc", true],
  ["\\.", "a.b", true],
  ["\\.", "ab", false],
  ["^(a+)+$", "aaaa", true],
  ["(a*)*b", "aaab", true],
  ["(a|ab)(c|bcd)(d*)", "abcd", true],
  ["^(a|)+$", "aaa", true],
  // Annex B: inside a class `\c` takes a digit or `_` as a control letter, and without one it is a backslash and `c`.
  ["^[\\c1]$", "\x11", true],
  ["^[\\c1]$", "1", false],
  ["^[\\c1]$", "c", false],
  ["^[\\c1]$", "\\", false],
  ["^[\\c_]$", "\x1f", true],
  ["^[\\c]$", "c", true],
  ["^[\\c]$", "\\", true],
  ["^[\\c*]$", "*", true],
  ["^\\c1$", "\\c1", true],
  // The same group name in different alternatives is one JavaScript allows.
  ["(?<a>x)|(?<a>y)", "y", true],
  ["(?:(?<a>x)|(?<b>y))(?<c>z)", "yz", true],
];

test.for(ANSWERS)("%s against %j answers %s, as the native engine does", ([pattern, subject, expected]) => {
  expect(matches(subject, pattern)).toBe(expected);
  expect(new RegExp(pattern).test(subject)).toBe(expected);
});

// Patterns JavaScript itself rejects.
const SYNTAX_ERRORS: readonly string[] = [
  "(a",
  "a)",
  "*a",
  "a**",
  "[b-a]",
  "\\",
  "[a",
  "^*",
  "a{2,1}",
  "(?x)",
  "(?<a>x)(?<a>y)",
  "(?:(?<a>x)|(?<a>y))(?<a>z)",
  "(?<a>x)(?:(?<b>y)|(?<a>z))",
];

test.for(SYNTAX_ERRORS)("%s is refused as JavaScript refuses it", (pattern) => {
  expect(() => matches("a", pattern)).toThrow(CelEvalError);
  expect(() => matches("a", pattern)).toThrow(/Invalid regular expression/);
  expect(() => new RegExp(pattern)).toThrow(SyntaxError);
});

// Patterns JavaScript runs by backtracking, which the linear matcher refuses.
const UNSUPPORTED: readonly string[] = ["(a)\\1", "(?<n>a)\\k<n>", "(?=a)", "(?!a)b", "(?<=a)b", "(?<!a)b", "(?i:a)", "a{1001}", "\\01"];

test.for(UNSUPPORTED)("%s is refused, though JavaScript would run it", (pattern) => {
  expect(() => matches("a", pattern)).toThrow(/Invalid regular expression/);
  expect(new RegExp(pattern)).toBeInstanceOf(RegExp);
});

test("a count at RE2's ceiling still runs", () => {
  expect(matches("a".repeat(1000), "^a{1000}$")).toBe(true);
});

test("groups nested past the cap are refused by name, where JavaScript runs them", () => {
  const nested = (depth: number): string => `${"(".repeat(depth)}a${")".repeat(depth)}`;
  expect(matches("a", nested(100))).toBe(true);
  expect(() => matches("a", nested(2000))).toThrow(/nested deeper than/);
  expect(new RegExp(nested(2000)).test("a")).toBe(true);
  expect(() => matches("a", `${"(?:".repeat(2000)}a${")".repeat(2000)}`)).toThrow(/nested deeper than/);
});
