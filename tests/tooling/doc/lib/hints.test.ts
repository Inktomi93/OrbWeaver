// `item --check` gives every writing-rule finding the hint of the rule that raised it. A hit in prose gets the
// rule's hint; the same hit inside a path or an identifier gets the quote-it advice first, because code spans are
// exempt from the rules. The rule comes from the checker, so the cases run the real checkers and assert the mapping.

import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { RULE_HINTS, withFixHint } from "../../../../tooling/src/doc/index.ts";
import type { ReferenceRuleId } from "../../../../tooling/src/floor/prose/prose-references.ts";
import { referenceProblems } from "../../../../tooling/src/floor/prose/prose-references.ts";
import type { ProseRuleId } from "../../../../tooling/src/floor/prose/prose-rules.ts";
import { proseFindings, proseRuleOf } from "../../../../tooling/src/floor/prose/prose-rules.ts";

const PATH = "docs/work/0001-x.md";

/** One source line per rule, then the same hits inside a path and an identifier. */
const PROSE_CASES: readonly { readonly line: string; readonly rule: ProseRuleId; readonly quoted: string | null }[] = [
  { line: "Tighten the belt.", rule: "banned-word", quoted: null },
  { line: "Open belt.ts for the plan.", rule: "banned-word", quoted: "belt.ts" },
  { line: "It landed on 2026-09-01.", rule: "date", quoted: null },
  { line: "Read docs/plans/2026-09-01-x/design.md first.", rule: "date", quoted: "docs/plans/2026-09-01-x/design.md" },
  { line: "Fixed in #1234.", rule: "issue-number", quoted: null },
  { line: "The suite holds 12 tests.", rule: "inventory-count", quoted: null },
  { line: "The lane used to run it.", rule: "used-to", quoted: null },
  { line: "That gate is retired.", rule: "retired", quoted: null },
  { line: "This was believed in.", rule: "was-believed", quoted: null },
];

test.each(PROSE_CASES)("a $rule finding on `$line` maps to its rule's hint, with the quote advice only for a path or identifier", ({ line, rule, quoted }) => {
  const source = `# Title\n\n${line}\n`;
  const finding = proseFindings(PATH, source, new Set()).find((candidate) => candidate.startsWith(`${PATH}:3:`));
  expect(finding, "the real checker reports the line").toBeDefined();
  expect(proseRuleOf((finding ?? "").slice(`${PATH}:3: `.length))).toBe(rule);
  const hinted = withFixHint(finding ?? "", source);
  expect(hinted.startsWith(`${finding}`)).toBe(true);
  expect(hinted.endsWith(RULE_HINTS[rule])).toBe(true);
  const plain = `${finding} — fix: ${RULE_HINTS[rule]}`;
  expect(hinted === plain).toBe(quoted === null);
  for (const token of quoted === null ? [] : [`"${quoted}"`]) {
    expect(hinted).toContain(token);
  }
});

test("a dead link target and a dead path each map to the hint of their reference rule", ({ scratch }) => {
  execFixtureGit(scratch, ["init", "-q"]);
  const source = ["# Title", "", "See [the plan](missing/design.md).", "Open `docs/nope/gone.md` for it."].join("\n");
  const cases: readonly { readonly line: number; readonly rule: ReferenceRuleId }[] = [
    { line: 3, rule: "link-target-missing" },
    { line: 4, rule: "path-missing" },
  ];
  const problems = referenceProblems(scratch, PATH, source);
  for (const { line, rule } of cases) {
    const finding = problems.find((candidate) => candidate.startsWith(`${PATH}:${String(line)}:`));
    expect(finding, `the real checker reports line ${String(line)}`).toBeDefined();
    expect(withFixHint(finding ?? "", source)).toBe(`${finding} — fix: ${RULE_HINTS[rule]}`);
  }
});

test("a finding with no text rule behind it comes back as it was", () => {
  const structural = `${PATH}: missing required section ## Why`;
  expect(withFixHint(structural, "# Title\n")).toBe(structural);
});
