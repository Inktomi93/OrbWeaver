// The structural Markdown reader: headings, tables under a heading, literal block lines and link targets are
// read from the parsed tree, so a reshaped doc (a fence the line shape would misjudge, a setext heading, a
// column moved) still reads right. Each case plants the shape a line-based reader gets wrong beside the
// shape it gets right.

import { expect, test } from "@orb/testkit/tooling";
import { literalBlockLines, markdownHeadings, markdownLinks, sectionTables } from "../../../../tooling/src/floor/prose/markdown-structure.ts";

const FOUR_TICKS = "````";
const ascending = (left: number, right: number): number => left - right;
const THREE_TICKS = "```";

test("a heading inside a code block, at any fence length, is not a heading; a setext heading is one", () => {
  const source = ["# Title", "", `${FOUR_TICKS}md`, THREE_TICKS, "## Fake", THREE_TICKS, FOUR_TICKS, "", "Second", "------", "", "## Real", ""].join("\n");
  expect(markdownHeadings(source)).toEqual([
    { depth: 1, text: "Title", startLine: 0, endLine: 0 },
    { depth: 2, text: "Second", startLine: 8, endLine: 9 },
    { depth: 2, text: "Real", startLine: 11, endLine: 11 },
  ]);
});

test("a heading keeps its inline code and drops its closing marks", () => {
  expect(markdownHeadings("## `infra/db` layer ##\n").map((heading) => heading.text)).toEqual(["`infra/db` layer"]);
});

test("a table is read by its header names, so a moved column changes the cell index and not the cell read", () => {
  const original = ["## Flags", "", "| Flag | Grammar | Verdict |", "| - | - | - |", "| `--out` | `V,L` | KEEP |", ""].join("\n");
  const reordered = ["## Flags", "", "| Verdict | Flag | Grammar |", "| - | - | - |", "| KEEP | `--out` | `V,L` |", ""].join("\n");
  const flagCell = (source: string): string | undefined => {
    const [table] = sectionTables(source, { depth: 2, text: "Flags" });
    const at = table?.header.indexOf("Flag") ?? -1;
    return table?.rows[0]?.[at];
  };
  expect(flagCell(original)).toBe("`--out`");
  expect(flagCell(reordered)).toBe("`--out`");
  expect(sectionTables(original, { depth: 2, text: "Flags" })[0]?.header).toEqual(["Flag", "Grammar", "Verdict"]);
  expect(sectionTables(reordered, { depth: 2, text: "Flags" })[0]?.header).toEqual(["Verdict", "Flag", "Grammar"]);
});

test("a section's tables end at the next heading of any depth, and a reworded heading finds none", () => {
  const source = [
    "## Inventory",
    "",
    "| A |",
    "| - |",
    "| one |",
    "",
    "### Detail",
    "",
    "| B |",
    "| - |",
    "| two |",
    "",
    "## Other",
    "",
    "| C |",
    "| - |",
    "| three |",
    "",
  ].join("\n");
  expect(sectionTables(source, { depth: 2, text: "Inventory" }).map((table) => table.header)).toEqual([["A"]]);
  expect(sectionTables(source, { depth: 3, text: "Detail" }).map((table) => table.header)).toEqual([["B"]]);
  expect(sectionTables(source, { depth: 2, text: "Other" }).map((table) => table.header)).toEqual([["C"]]);
  expect(sectionTables(source.replace("## Inventory", "## Inventories"), { depth: 2, text: "Inventory" })).toEqual([]);
});

test("a four-backtick block holds a three-backtick line, an unclosed fence runs to the end, and an inline triple-backtick span opens none", () => {
  const nested = ["a", FOUR_TICKS, THREE_TICKS, "b", FOUR_TICKS, "c"].join("\n");
  expect([...literalBlockLines(nested)].toSorted(ascending)).toEqual([1, 2, 3, 4]);
  const unclosed = ["a", `${THREE_TICKS}ts`, "b", "c"].join("\n");
  expect([...literalBlockLines(unclosed)].toSorted(ascending)).toEqual([1, 2, 3]);
  expect([...literalBlockLines(`${THREE_TICKS}foo${THREE_TICKS} is inline.\n\nplain`)]).toEqual([]);
});

test("frontmatter is literal, and an unclosed block owns the rest of the file", () => {
  expect([...literalBlockLines("---\nkind: law\n---\n\nbody\n")].toSorted(ascending)).toEqual([0, 1, 2]);
  expect([...literalBlockLines("---\nnot closed\n")].toSorted(ascending)).toEqual([0, 1, 2]);
});

test("a link target is read from a link, an image or a definition, and never from a code span or block", () => {
  const source = ["[a](one.md) and ![b](two.png) and `[c](three.md)`", "", "[ref]: four.md", "", THREE_TICKS, "[d](five.md)", THREE_TICKS, ""].join("\n");
  expect(markdownLinks(source)).toEqual([
    { line: 0, url: "one.md" },
    { line: 0, url: "two.png" },
    { line: 2, url: "four.md" },
  ]);
});
