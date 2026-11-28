// `item --check` gives every writing-rule finding a fix. A word or date in prose gets the rule's own fix; the same
// hit inside a path or an identifier gets "quote it in backticks", because code spans are exempt from the rules.

import { expect, test } from "@orb/testkit/tooling";
import { withFixHint } from "../../../../tooling/src/doc/index.ts";
import { proseFindings } from "../../../../tooling/src/floor/prose/prose-rules.ts";

const PATH = "docs/work/0001-x.md";
const SOURCE = [
  "# Title",
  "",
  "Tighten the belt.",
  "Open belt.ts for the plan.",
  "It landed on 2026-09-01.",
  "Read docs/plans/2026-09-01-x/design.md first.",
  "The suite holds 12 tests.",
  "This was believed in; the lane used to run it.",
].join("\n");

/** The one finding on a 1-based source line, hinted. */
function hinted(line: number): string {
  const finding = proseFindings(PATH, SOURCE, new Set()).find((candidate) => candidate.startsWith(`${PATH}:${String(line)}:`));
  if (finding === undefined) {
    throw new Error(`no finding on line ${String(line)}`);
  }
  return withFixHint(finding, SOURCE);
}

test("a banned word in prose gets the rule's fix and no backtick advice", () => {
  const line = hinted(3);
  expect(line).toContain('banned word "belt"');
  expect(line).toContain("fix: write evidence, case, review, guard, step, control or boundary instead");
  expect(line).not.toContain("backticks");
});

test("a rule hit inside a path or identifier says to quote it in backticks, then the rule's own fix", () => {
  expect(hinted(4)).toContain('"belt.ts" is a path or identifier: quote it in backticks, since code spans are exempt. Otherwise write evidence');
  expect(hinted(6)).toContain('"docs/plans/2026-09-01-x/design.md" is a path or identifier: quote it in backticks');
});

test("a standalone date, count and history phrase each get their own fix", () => {
  expect(hinted(5)).toContain("fix: drop the date (git holds history)");
  expect(hinted(7)).toContain("fix: name the file that owns the value instead of counting");
  expect(hinted(8)).toContain("fix: state the rule in the present tense, with no history");
});

test("a finding with no text rule behind it comes back as it was", () => {
  const structural = `${PATH}: missing required section ## Why`;
  expect(withFixHint(structural, SOURCE)).toBe(structural);
});
