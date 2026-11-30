// @subject packages/server/src/domain/buddy/substrate/soul.ts
// A soul line past its cap ends at its last whole sentence, else its last whole word, else the bare cut, and a sentence
// or word that ends exactly at the cap counts as fitting.
import { expect, test } from "@orb/testkit/node";
import { soulLine } from "#server/domain/buddy/substrate/soul.ts";

test("a line past its cap ends at its last whole sentence, else its last whole word, else the bare cut", () => {
  const cases = [
    // Within the cap, a line stays whole, even one exactly at the cap.
    { line: "ab cd", max: 5, kept: "ab cd" },
    // A sentence that ends exactly at the cap fits.
    { line: "Ab. Cd. Ef", max: 7, kept: "Ab. Cd." },
    // A sentence end one past the cap does not, so the cut falls back to the last word.
    { line: "Ab cdef.", max: 7, kept: "Ab" },
    // A word that ends exactly at the cap fits.
    { line: "ab cd ef", max: 5, kept: "ab cd" },
    // No space inside the cap leaves only the bare cut.
    { line: "abcdefgh", max: 5, kept: "abcde" },
  ];
  expect(cases.map(({ line, max }) => soulLine(line, max))).toStrictEqual(cases.map(({ kept }) => kept));
});
