// A source that does not parse is explained in words an author can act on, in terms of what they typed. The reason never
// names a token of the wrapper the parser reads the source inside, and never quotes the library's own summary.
// @subject packages/kit/src/cel/index.ts

import { isCelParseError, PARSE_REASON_QUOTE_OPEN, PARSE_REASON_STRAY_CLOSE, PARSE_REASON_UNFINISHED, parseCel, parseReasonUnexpected } from "@orb/kit/cel";
import { expect, test } from "@orb/testkit/node";

function reasonFor(source: string): string {
  const parsed = parseCel(source);
  if (!isCelParseError(parsed)) {
    throw new Error(`Expected "${source}" not to parse`);
  }
  return parsed.message;
}

test("a source that stops early says so, instead of naming the wrapper's closing parenthesis", () => {
  const reason = reasonFor("1 +");
  expect(reason).toBe(PARSE_REASON_UNFINISHED);
  expect(reason).not.toMatch(/RPAREN/);
});

test("a stray closing parenthesis is named as what the author typed", () => {
  expect(reasonFor("1)")).toBe(PARSE_REASON_STRAY_CLOSE);
});

test("a token in the middle of the source is quoted as written", () => {
  expect(reasonFor("1 + * 2")).toBe(parseReasonUnexpected("*"));
});

test("a quote that never closes is said in words", () => {
  expect(reasonFor("'abc")).toBe(PARSE_REASON_QUOTE_OPEN);
});

test("every other failure still reads as plain words, never as a library token name", () => {
  for (const source of ["a b", "foo(", "x.", "[1,", "1 ? 2", "$", "`"]) {
    expect(reasonFor(source), source).not.toMatch(/\b[A-Z]{3,}\b|Unexpected token/);
  }
});
