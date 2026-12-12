// The docs check on planted trees: the structural rules, the writing rules and
// the reference check compose into one list; the writing rules also read the instruction files; the
// clean tree passes; the real repository is clean.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { configureFixtureGitIdentity, execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { docFileCount, docLayerProblems, newAdr, newItems, newPlan, readBatch } from "../../../../tooling/src/doc/index.ts";
import { scaledBudget } from "../../_load-budget.ts";
import { WRITTEN_CONTENT, written } from "../_written-item.ts";

const TODAY = "2026-09-23";
const MISSION = "---\nkind: law\nstatus: active\nupdated: 2026-07-03\n---\n\n# Mission\n\nWhy this shape.\n";

test("a freshly minted tree is clean, and the count is the governed docs read", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  newAdr({ slug: "one", title: "One" }, root, TODAY);
  newPlan({ slug: "p", title: "P", rank: 1 }, root, TODAY);
  newItems([written({ title: "T", kind: "work", priority: "P1", area: "docs", plan: "p", lane: null })], root, TODAY);
  expect(docLayerProblems(root)).toEqual([]);
  // The ADR, the plan, the item, the mission doc, the four indexes and the plan's tasks file.
  expect(docFileCount(root)).toBe(9);
});

test("a batch of complete items, blocked ones included, round-trips through the check clean", async ({ plantedTree }) => {
  const root = await plantedTree({
    "docs/Mission.md": MISSION,
    "items.json": JSON.stringify([
      { title: "Build it", kind: "work", challenge: "C", scores: [1, 0, 1, 1, 0], priority: "P1", area: "docs", ...WRITTEN_CONTENT },
      { title: "After it", kind: "work", challenge: "C", scores: [1, 0, 1, 1, 0], blocked: "on 1", ...WRITTEN_CONTENT },
      { title: "Owner call", kind: "decision", challenge: "C", scores: [1, 0, 1, 1, 0], blocked: "owner", ...WRITTEN_CONTENT },
      { title: "In flight", kind: "tooling", challenge: "C", scores: [1, 0, 1, 1, 0], lane: "cb-x", ...WRITTEN_CONTENT },
    ]),
  });
  expect(newItems(readBatch("items.json", root), root, TODAY).refusals).toEqual([]);
  expect(docLayerProblems(root)).toEqual([]);
});

test("a writing-rule finding, a dead path and a structural finding all reach the one list", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION, "docs/notes.md": "# stray\n" });
  execFixtureGit(root, ["init", "-q"]);
  newAdr({ slug: "one", title: "One" }, root, TODAY);
  writeFileSync(
    join(root, "docs/adr/0001-one.md"),
    "---\nkind: adr\nstatus: active\nupdated: 2026-09-23\n---\n\n# One\n\nRuled on 2026-09-01; see `tooling/src/gone.ts` and [x](../../missing.md).\n\n## Context\n\n## Decision\n\n## Consequences\n",
  );
  expect(docLayerProblems(root)).toEqual([
    "docs/notes.md: not a docs home — put a decision under docs/adr/, a program under docs/plans/, an item under docs/work/, law under docs/law/",
    "docs/adr/0001-one.md: missing required section ## Alternatives rejected",
    'docs/adr/0001-one.md:9: a date ("2026-09-01")',
    "docs/adr/0001-one.md:9: link target does not exist: ../../missing.md",
    "docs/adr/0001-one.md:9: path does not exist: tooling/src/gone.ts",
  ]);
});

test("a document's failed Git query propagates as a tool error, not a missing-path finding", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": `${MISSION}\nSee \`tooling/src/missing.ts\`.\n` });
  expect(() => docLayerProblems(root)).toThrow(/Git ignore classification failed/u);
});

test("a relative code-span path resolves against its own file: a missing target reds with file and line, a live one passes", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION, "docs/law/live.md": "---\nkind: law\nstatus: active\nupdated: 2026-09-23\n---\n\n# Live\n" });
  newAdr({ slug: "one", title: "One" }, root, TODAY);
  writeFileSync(
    join(root, "docs/adr/0001-one.md"),
    "---\nkind: adr\nstatus: active\nupdated: 2026-09-23\n---\n\n# One\n\nSee `../law/live.md`.\nSee `../law/x.md:4`.\n\n## Context\n\n## Decision\n\n## Alternatives rejected\n\n## Consequences\n",
  );
  expect(docLayerProblems(root)).toEqual(["docs/adr/0001-one.md:10: path does not exist: ../law/x.md"]);
});

test("the walk sees a nested item folder and a non-markdown file under a governed tree (F12)", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION, "docs/adr/notes.txt": "stray\n" });
  newItems([written({ title: "T", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  mkdirSync(join(root, "docs/work/sub"));
  renameSync(join(root, "docs/work/0001-t.md"), join(root, "docs/work/sub/0001-t.md"));
  const problems = docLayerProblems(root);
  expect(problems).toContain("docs/adr/notes.txt: only markdown lives under a governed tree — move or delete it");
  expect(problems).toContain("docs/work/sub/0001-t.md: docs/work/ is flat — an item is docs/work/NNNN-<slug>.md");
});

test("an id a landed item carried reds a later item that takes it, while a retitle inside one commit stays one item", async ({ plantedTree }) => {
  const root = await plantedTree({ "docs/Mission.md": MISSION });
  const commit = (message: string): void => {
    execFixtureGit(root, ["add", "-A"]);
    execFixtureGit(root, ["commit", "--quiet", "-m", message]);
  };
  const reuseFindings = (path: string): readonly string[] => docLayerProblems(root).filter((line) => line.startsWith(`${path}: `));
  execFixtureGit(root, ["init", "--quiet"]);
  configureFixtureGitIdentity(root);
  const [first] = newItems([written({ title: "First", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY).written;
  expect(first).toBe("docs/work/0001-first.md");
  commit("mint");
  execFixtureGit(root, ["mv", "docs/work/0001-first.md", "docs/work/0001-retitled.md"]);
  commit("retitle");
  expect(reuseFindings("docs/work/0001-retitled.md")).toEqual([]);

  const source = readFileSync(join(root, "docs/work/0001-retitled.md"), "utf8");
  execFixtureGit(root, ["rm", "--quiet", "docs/work/0001-retitled.md"]);
  commit("land");
  writeFileSync(join(root, "docs/work/0001-other.md"), source);
  commit("reuse");
  expect(reuseFindings("docs/work/0001-other.md")).toEqual([
    "docs/work/0001-other.md: its id was also held by docs/work/0001-first.md, docs/work/0001-retitled.md — renumber this one with git mv and pnpm doc index",
  ]);
});

const PLANTED_RULE = [
  "---",
  "paths:",
  '  - "packages/**"',
  "---",
  "",
  "# Planted",
  "",
  "Ruled on 2026-10-21.",
  "It holds 12 rules.",
  "Fixed in #1234.",
  "The guard was believed sound.",
  "A load-bearing step.",
  "The bare reports/side-eye/2026-10-26-x.md path is prose.",
  "Cite `reports/side-eye/2026-10-26-x.md` and [the report](reports/side-eye/2026-10-26-x.md).",
  "D333 rules it on TypeScript 7.1.0-beta at port 5173.",
  "Run `git log --since=2026-10-21` and `grep 12 rules #12`.",
  "```text",
  "2026-10-21: 12 rules, #12, used to",
  "```",
  "<!-- owner-voice -->",
  "I used to say receipt on 2026-10-21.",
  "<!-- /owner-voice -->",
  "",
].join("\n");

test("the text rules read AGENTS.md and the .claude rules, skills and agents, but no worktree under .claude", async ({ plantedTree }) => {
  const root = await plantedTree({
    "docs/Mission.md": MISSION,
    "AGENTS.md": "# Agents\n\nLanded 2026-10-21.\n",
    ".claude/rules/planted.md": PLANTED_RULE,
    ".claude/skills/s/reference/r.md": "# R\n\nIt holds 3 files.\n",
    ".claude/agents/a.md": "# A\n\nThe old flag is retired.\n",
    ".claude/worktrees/wt/AGENTS.md": "# Copy\n\nLanded 2026-10-21.\n",
    ".claude/worktrees/wt/.claude/rules/planted.md": PLANTED_RULE,
  });
  // The planted docs tree has no generated indexes; its structural findings are other cases' subject.
  expect(docLayerProblems(root).filter((line) => !line.startsWith("docs/"))).toEqual([
    'AGENTS.md:3: a date ("2026-10-21")',
    '.claude/agents/a.md:3: "retired" ("retired")',
    '.claude/rules/planted.md:8: a date ("2026-10-21")',
    '.claude/rules/planted.md:9: an inventory count ("12 rules")',
    '.claude/rules/planted.md:10: an issue or PR number ("#1234")',
    '.claude/rules/planted.md:11: "was believed" ("was believed")',
    '.claude/rules/planted.md:12: banned word "load-bearing" ("load-bearing")',
    '.claude/rules/planted.md:13: a date ("2026-10-26")',
    '.claude/skills/s/reference/r.md:3: an inventory count ("3 files")',
  ]);
});

// One structural parse of every governed doc is the cost, so the deadline scales with box load.
test("the real repository's governed docs are clean", { timeout: scaledBudget(60_000) }, ({ repoRoot }) => {
  expect(docFileCount(repoRoot)).toBeGreaterThan(0);
  expect(docLayerProblems(repoRoot)).toEqual([]);
});

test("the always-on line cap reds an over-long AGENTS.md and a paths-less rule", async ({ plantedTree }) => {
  const body = Array.from({ length: 198 }, (_, i): string => `Line ${String(i + 1)}.`).join("\n");
  const root = await plantedTree({
    "docs/Mission.md": MISSION,
    // Two header lines plus 198 body lines: 200 total, one over the exclusive cap.
    "AGENTS.md": `# Agents\n\n${body}\n`,
    ".claude/rules/no-paths.md": `# Rule\n\n${body}\n`,
    ".claude/rules/has-paths.md": "---\npaths:\n  - x\n---\n\n# Short rule\n",
  });
  expect(docLayerProblems(root).filter((line) => /^(AGENTS\.md|\.claude\/rules)/u.test(line))).toEqual([
    "AGENTS.md: 200 lines exceeds the under-200 always-on cap — split it",
    ".claude/rules/no-paths.md: 200 lines exceeds the under-200 always-on cap — split it",
  ]);
});
