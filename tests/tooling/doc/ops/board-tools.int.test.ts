// The orchestrator's everyday board questions answered by the verbs themselves: id ranges, brief and sectioned
// show, path, one-line mint and land output, git refs as evidence, the mint's dry run and duplicate warning,
// next, stats from git history and the drift summary. Each runs `runDocCommand` on a planted repository and reads
// what it printed.

import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { boardStats, checkItems, landStaged, newItems, newPlan, readBatch, removeDocs, setItems, setStatus } from "../../../../tooling/src/doc/index.ts";
import { configureFixtureGitIdentity, execFixtureGit } from "../../../../tooling/src/floor/git/git-fixture.ts";
import { runDoc } from "../_capture.ts";
import { scoresForRank, WRITTEN_CONTENT, written } from "../_written-item.ts";

const TODAY = "2026-09-23";
const MINT = { kind: "work", priority: null, area: null, plan: null, lane: null } as const;
const TEXT_FLAGS = ["--what", WRITTEN_CONTENT.what, "--why", WRITTEN_CONTENT.why, "--done", WRITTEN_CONTENT.done];
const RANK_C = ["--challenge", "C", "--scores", scoresForRank("C")];

function git(root: string, ...args: readonly string[]): string {
  return execFixtureGit(root, args).trim();
}

/** Commit everything, on `date` (the author date `stats` reads) when one is given. */
function commitAll(root: string, message: string, date?: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-qm", message, ...(date === undefined ? [] : ["--date", `${date}T12:00:00`]));
  return git(root, "rev-parse", "HEAD");
}

async function repo(plantedTree: (files: Readonly<Record<string, string>>) => Promise<string>, files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = await plantedTree({ "README.md": "# planted\n", ...files });
  git(root, "init", "-q", "-b", "main");
  configureFixtureGitIdentity(root);
  commitAll(root, "chore: base");
  return root;
}

/** The item ids a listing's lines open with (`  0003 …` or `0003 …`). */
function lineIds(lines: readonly string[]): readonly number[] {
  return lines.flatMap((line) => {
    const id = /^ {0,2}(\d{4}) /u.exec(line)?.[1];
    return id === undefined ? [] : [Number(id)];
  });
}

test("--ids keeps the named ids on overview, search and show, as a range and a list together", async ({ plantedTree }) => {
  const root = await plantedTree({});
  for (const title of ["Alpha", "Bravo", "Charlie", "Delta"]) {
    newItems([written({ ...MINT, title })], root, TODAY);
  }
  expect(lineIds(runDoc(root, ["search", "--ids", "2-3"]).out)).toEqual([2, 3]);
  expect(lineIds(runDoc(root, ["overview", "--ids", "1,4"]).out)).toEqual([1, 4]);
  expect(lineIds(runDoc(root, ["show", "--ids", "3-4", "--brief"]).out)).toEqual([3, 4]);
  expect(lineIds(runDoc(root, ["search"]).out)).toEqual([1, 2, 3, 4]);
});

test("show --brief prints one line per item with every field; --sections prints only the sections it names", async ({ plantedTree }) => {
  const root = await plantedTree({});
  newPlan({ slug: "alpha", title: "Alpha", rank: 1 }, root, TODAY);
  newItems([written({ ...MINT, title: "Split the ledger", priority: "P1", area: "docs", plan: "alpha", lane: "wt/x", challenge: "B" })], root, TODAY);
  newItems([written({ ...MINT, title: "Bare item" })], root, TODAY);
  const brief = runDoc(root, ["show", "1", "2", "99", "--brief"]);
  expect(brief.out).toEqual(["0001 doing P1 B area=docs lane=wt/x plan=alpha | Split the ledger", "0002 open triage C area=- lane=- plan=- | Bare item"]);
  expect(brief.code).toBe(1);
  expect(brief.err.join("\n")).toContain("99: no such item");
  const sections = runDoc(root, ["show", "1", "--sections", "done,what"]);
  const text = sections.out.join("\n");
  expect(sections.code).toBe(0);
  expect(text).toContain("==> docs/work/0001-split-the-ledger.md <==");
  expect(text).toContain(`## What\n\n${WRITTEN_CONTENT.what}\n\n## Done when\n\n${WRITTEN_CONTENT.done}`);
  expect(text).not.toContain("## Why");
  expect(text).not.toContain(WRITTEN_CONTENT.why);
});

test("path prints each item's file path, one per line, and refuses an unknown id while the others still print", async ({ plantedTree }) => {
  const root = await plantedTree({});
  newItems([written({ ...MINT, title: "Alpha" })], root, TODAY);
  newItems([written({ ...MINT, title: "Bravo" })], root, TODAY);
  const printed = runDoc(root, ["path", "2", "1", "7"]);
  expect(printed.out).toEqual(["docs/work/0002-bravo.md", "docs/work/0001-alpha.md"]);
  expect(printed.code).toBe(1);
  expect(printed.err.join("\n")).toContain("7: no such item");
  expect(runDoc(root, ["path", "--ids", "1-2"]).out).toEqual(["docs/work/0001-alpha.md", "docs/work/0002-bravo.md"]);
});

test("item and land print the ids on one summary line, --json an object, and neither dumps drift after the write", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  const minted = runDoc(root, ["item", "Alpha work", "--kind", "work", ...RANK_C, ...TEXT_FLAGS]);
  expect(minted).toMatchObject({ code: 0, out: ["doc item — minted 1"], err: [] });
  // A doing item whose lane has no branch is drift the landing must not print.
  newItems([written({ ...MINT, title: "Stale lane", lane: "no-such-branch" })], root, TODAY);
  const asJson = runDoc(root, ["item", "Third piece", "--kind", "work", ...RANK_C, "--json", ...TEXT_FLAGS]);
  expect(JSON.parse(asJson.out[0] ?? "")).toMatchObject({ verb: "item", ids: [3], committed: null, refusals: [], warnings: [] });
  commitAll(root, "feat(x): work");
  expect(runDoc(root, ["drift"]).out.join("\n")).toContain("2 is doing under lane no-such-branch");
  const landed = runDoc(root, ["land", "1", "--evidence", "HEAD"]);
  expect(landed).toMatchObject({ code: 0, out: ["doc land — landed 1"], err: [] });
  const again = runDoc(root, ["land", "1", "3", "--evidence", "HEAD", "--json"]);
  expect(JSON.parse(again.out[0] ?? "")).toMatchObject({ verb: "land", ids: [3], refusals: [] });
  expect(JSON.parse(again.out[0] ?? "")).toMatchObject({ skipped: [expect.stringContaining("1: already landed at")] });
});

test("a staged land prints the landed ids, then the record and Closes: line the commit message takes", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ ...MINT, title: "Alpha work" })], root, TODAY);
  commitAll(root, "chore(work): items");
  const staged = runDoc(root, ["land", "1", "--stage"]);
  expect(staged.code).toBe(0);
  expect(staged.out[0]).toBe("doc land --stage — landed 1");
  expect(staged.out.join("\n")).toContain("0001 Alpha work");
  expect(staged.out.at(-1)).toMatch(/\nCloses: 1$/u);
  expect(nonEmpty(staged.out).some((line) => line.startsWith("drift:"))).toBe(false);
});

test("--evidence takes any git ref and records its short sha; a ref that names no commit refuses and writes nothing", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  for (const title of ["Alpha", "Bravo", "Charlie"]) {
    newItems([written({ ...MINT, title })], root, TODAY);
  }
  const head = commitAll(root, "feat(x): work");
  const landedBranch = runDoc(root, ["land", "1", "--evidence", "main"]);
  expect(landedBranch.code).toBe(0);
  expect(git(root, "log", "-1", "--format=%B")).toContain(`0001 Alpha\n  evidence: ${head.slice(0, 12)}\n`);
  for (const ref of ["no-such-ref", "-x", "HEAD~99"]) {
    const refused = runDoc(root, ["land", "2", "--evidence", ref]);
    expect(refused.code, ref).toBe(1);
    expect(refused.out, ref).toEqual([]);
    expect(refused.err.join("\n"), ref).toContain(`${ref}: names no commit`);
    expect(existsSync(join(root, "docs/work/0002-bravo.md")), ref).toBe(true);
  }
  expect(runDoc(root, ["land", "3", "--evidence", head]).code).toBe(0);
});

test("item --check judges every text rule the mint applies, hints each fix, and writes nothing; backticks clear the path", async ({ plantedTree }) => {
  const bad = {
    title: "Tidy belt.ts",
    kind: "work",
    challenge: "C",
    scores: [1, 0, 1, 1, 0],
    what: "Remove belt.ts since 2026-09-01.",
    why: WRITTEN_CONTENT.why,
    done: WRITTEN_CONTENT.done,
  };
  const quoted = { ...bad, title: "Tidy `belt.ts`", what: "Remove `belt.ts` from the tree." };
  const root = await plantedTree({ "bad.json": JSON.stringify([bad]), "quoted.json": JSON.stringify([quoted]) });
  const refused = runDoc(root, ["item", "--from", "bad.json", "--check"]);
  const refusals = refused.err.join("\n");
  expect(refused.code).toBe(1);
  expect(refusals).toContain("NOTHING WRITTEN");
  expect(refusals).toContain('"belt.ts" is a path or identifier: quote it in backticks, since code spans are exempt');
  expect(refusals).toContain("fix: drop the date (git holds history)");
  expect(existsSync(join(root, "docs/work"))).toBe(false);
  // The dry run reports what the mint reports, with a hint on each text-rule line.
  const mint = newItems(readBatch("bad.json", root), root, TODAY).refusals;
  const checked = checkItems(readBatch("bad.json", root), root, TODAY).refusals;
  expect(mint.length).toBeGreaterThan(0);
  expect(checked.map((line) => line.split(" — fix:")[0])).toEqual(mint);
  expect(nonEmpty(checked).every((line) => line.includes(" — fix: "))).toBe(true);
  const clean = runDoc(root, ["item", "--from", "quoted.json", "--check"]);
  expect(clean).toMatchObject({ code: 0, out: ["doc item --check — no refusal; nothing written"] });
  expect(existsSync(join(root, "docs/work"))).toBe(false);
  expect(runDoc(root, ["item", "--from", "quoted.json"]).out).toEqual(["doc item — minted 1"]);
});

test("a new title that shares most words with a live item warns and still mints; --no-dup-check and an unrelated title stay quiet", async ({ plantedTree }) => {
  const root = await plantedTree({});
  newItems([written({ ...MINT, title: "Split the ledger into one file per decision" })], root, TODAY);
  const similar = runDoc(root, ["item", "Split ledger files per decisions", "--kind", "work", ...RANK_C, ...TEXT_FLAGS]);
  expect(similar.code).toBe(0);
  expect(similar.out).toEqual(["doc item — minted 2"]);
  expect(similar.err).toHaveLength(1);
  expect(similar.err[0]).toContain('warning: "Split ledger files per decisions" resembles item 0001 "Split the ledger into one file per decision"');
  const skipped = runDoc(root, ["item", "Split ledger files per decisions again", "--kind", "work", ...RANK_C, "--no-dup-check", ...TEXT_FLAGS]);
  expect(skipped).toMatchObject({ code: 0, err: [] });
  const unrelated = runDoc(root, ["item", "Retry the provider handshake", "--kind", "work", ...RANK_C, ...TEXT_FLAGS]);
  expect(unrelated).toMatchObject({ code: 0, err: [] });
  const asJson = runDoc(root, ["item", "Split ledger files per decisions", "--kind", "work", ...RANK_C, "--json", "--check", ...TEXT_FLAGS]);
  expect(JSON.parse(asJson.out[0] ?? "")).toMatchObject({ warnings: [expect.any(String)] });
});

test("next lists open ranked items in plan order, then priority, then id; parked plans, doing, blocked and unranked items wait", async ({ plantedTree }) => {
  const root = await plantedTree({});
  newPlan({ slug: "alpha", title: "Alpha", rank: 2 }, root, TODAY);
  newPlan({ slug: "beta", title: "Beta", rank: 1 }, root, TODAY);
  newPlan({ slug: "held", title: "Held", rank: 3 }, root, TODAY);
  const mint = (title: string, rest: Partial<Parameters<typeof written>[0]>): void => {
    newItems([written({ ...MINT, title, ...rest })], root, TODAY);
  };
  mint("One", { priority: "P2", plan: "alpha" });
  mint("Two", { priority: "P1", plan: "alpha" });
  mint("Three", { priority: "P1", plan: "beta" });
  mint("Four", { priority: "P0" });
  mint("Five", { priority: "P0", plan: "held" });
  mint("Six", { priority: "P1", plan: "alpha" });
  mint("Seven", { lane: "wt/x", plan: "beta" });
  mint("Eight", { blocked: "owner", plan: "beta" });
  mint("Nine", { priority: "P1", plan: "alpha", area: "docs" });
  expect(setItems([6], { challenge: null }, root, TODAY).refusals).toEqual([]);
  expect(setStatus({ status: "parked", paths: ["docs/plans/held/design.md"], by: null, blocked: "owner" }, root, TODAY).refusals).toEqual([]);
  const all = runDoc(root, ["next"]);
  expect(lineIds(all.out)).toEqual([3, 2, 9, 1, 4]);
  expect(all.out.at(-1)).toBe("doc next — 5 item(s); 1 more wait in parked plans");
  expect(all.out[0]).toBe("  0003 [P1] Three {beta} (C)");
  expect(lineIds(runDoc(root, ["next", "--limit", "2"]).out)).toEqual([3, 2]);
  expect(lineIds(runDoc(root, ["next", "--plan", "alpha"]).out)).toEqual([2, 9, 1]);
  expect(lineIds(runDoc(root, ["next", "--area", "docs"]).out)).toEqual([9]);
  expect(runDoc(root, ["next", "--plan", "held"]).out).toEqual(["doc next — 0 item(s); 1 more wait in parked plans"]);
});

test("stats reads item age and landings from git history: the first add is the age, only a landing commit counts as a landing, on its own day", async ({
  plantedTree,
}) => {
  const root = await repo(plantedTree);
  newItems([written({ ...MINT, title: "Alpha", priority: "P1" })], root, TODAY);
  newItems([written({ ...MINT, title: "Bravo", priority: "P1" })], root, TODAY);
  commitAll(root, "chore(work): two items", "2026-09-01");
  newItems([written({ ...MINT, title: "Charlie", priority: "P2" })], root, TODAY);
  newItems(
    ["Delta", "Echo", "Foxtrot"].map((title) => written({ ...MINT, title, priority: "P3" })),
    root,
    TODAY,
  );
  commitAll(root, "chore(work): a third and three more", "2026-09-10");
  expect(setItems([2], { title: "Bravo renamed" }, root, TODAY).refusals).toEqual([]);
  commitAll(root, "chore(work): retitle", "2026-09-11");
  expect(landStaged([1], root, TODAY).refusals).toEqual([]);
  commitAll(root, "chore(work): land 1", "2026-09-12");
  // Three more files leave the tree on the day after: a fold and a `doc remove` delete without landing, and a staged
  // landing under a plain subject lands by its `Closes:` trailer.
  git(root, "rm", "-q", "docs/work/0004-delta.md");
  commitAll(root, "chore(work): fold duplicates", "2026-09-13");
  expect(removeDocs(["5"], root).refusals).toEqual([]);
  commitAll(root, "chore(work): remove a mistake", "2026-09-13");
  expect(landStaged([6], root, TODAY).refusals).toEqual([]);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "feat(x): ship foxtrot\n\nCloses: 6", "--date", "2026-09-13T12:00:00");
  const stats = boardStats(5, root, "2026-09-14");
  expect(stats.live).toBe(2);
  expect(stats.landings).toEqual({
    days: 5,
    total: 2,
    perDay: [
      { date: "2026-09-10", count: 0 },
      { date: "2026-09-11", count: 0 },
      { date: "2026-09-12", count: 1 },
      { date: "2026-09-13", count: 1 },
      { date: "2026-09-14", count: 0 },
    ],
  });
  expect(stats.oldestOpen[0]?.items).toEqual([expect.objectContaining({ id: 2, added: "2026-09-01", days: 13 })]);
  // The two live items are 13 and 4 days old: the median of an even count rounds the mean of the middle pair.
  expect(stats.age).toEqual({ oldest: expect.objectContaining({ id: 2, days: 13 }), medianDays: 9 });
  const printed = runDoc(root, ["stats", "--days", "5", "--json"]);
  expect(JSON.parse(printed.out[0] ?? "")).toMatchObject({ live: 2, unranked: 0, landings: { days: 5 } });
  expect(runDoc(root, ["stats"]).out).toContain("live items 2");
});

test("stats counts a landing a merge brings in, on the merge's day, and not a merge that only deletes", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems(
    ["Alpha", "Bravo", "Charlie"].map((title) => written({ ...MINT, title, priority: "P2" })),
    root,
    TODAY,
  );
  commitAll(root, "chore(work): three items", "2026-09-01");
  /** A lane commit that deletes an item under a plain subject, merged into main on `day` with `mergeMessage`. */
  function mergeLane(branch: string, removeFile: () => void, mergeMessage: string, day: string): void {
    git(root, "switch", "-q", "-c", branch);
    removeFile();
    commitAll(root, `feat(x): ${branch}`, "2026-09-04");
    git(root, "switch", "-q", "main");
    writeFileSync(join(root, `${branch}.txt`), "main moves on\n");
    commitAll(root, `chore: main moves past ${branch}`, "2026-09-05");
    git(root, "merge", "-q", "--no-ff", "--no-commit", branch);
    git(root, "commit", "-qm", mergeMessage, "--date", `${day}T12:00:00`);
  }
  mergeLane("lane-land", () => expect(landStaged([1], root, TODAY).refusals).toEqual([]), "chore(merge): merge the landing lane\n\nCloses: 1", "2026-09-07");
  mergeLane("lane-fold", () => git(root, "rm", "-q", "docs/work/0002-bravo.md"), "chore(merge): merge the fold lane", "2026-09-08");
  const stats = boardStats(3, root, "2026-09-09");
  expect(stats.landings).toEqual({
    days: 3,
    total: 1,
    perDay: [
      { date: "2026-09-07", count: 1 },
      { date: "2026-09-08", count: 0 },
      { date: "2026-09-09", count: 0 },
    ],
  });
});

test("drift --summary counts each kind, --summary --full adds the lines behind them, and drift alone prints the lines", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ ...MINT, title: "Stale lane", lane: "no-such-branch" })], root, TODAY);
  const lines = runDoc(root, ["drift"]).out;
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("1 is doing under lane no-such-branch");
  const summary = runDoc(root, ["drift", "--summary"]).out;
  expect(summary).toContain("stale-doing 1");
  expect(summary).toContain("unlanded 0");
  expect(summary.at(-1)).toBe("drift — 1 line(s)");
  expect(summary).not.toContain(lines[0]);
  expect(runDoc(root, ["drift", "--summary", "--full"]).out).toEqual([...summary, ...lines]);
});
