// The git-facing item verbs on a planted repository with a real `main`: land proves its evidence is on
// main, deletes the item and commits the record; land --merged reads the merged commits' trailers; and
// drift reads the tree's facts.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { drift, driftFacts, editItem, landItems, landMerged, newItems, newPlan, overview, setStatus } from "../../../../tooling/src/doc/index.ts";
import { configureFixtureGitIdentity, execFixtureGit, runFixtureGit } from "../../../../tooling/src/floor/git/git-fixture.ts";
import { scaledBudget } from "../../_load-budget.ts";
import { bareItemSource, templatePrompt, written } from "../_written-item.ts";

const TODAY = "2026-09-23";

function git(root: string, ...args: readonly string[]): string {
  return execFixtureGit(root, args).trim();
}

function commitAll(root: string, message: string): string {
  git(root, "add", "-A");
  git(root, "commit", "-qm", message);
  return git(root, "rev-parse", "HEAD");
}

async function repo(plantedTree: (files: Readonly<Record<string, string>>) => Promise<string>): Promise<string> {
  const root = await plantedTree({ "README.md": "# planted\n" });
  git(root, "init", "-q", "-b", "main");
  configureFixtureGitIdentity(root);
  commitAll(root, "chore: base");
  return root;
}

test("land refuses evidence that is not on main, then deletes the item, releases what waited on it, and commits the record", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems(
    [
      written({
        title: "A",
        kind: "work",
        priority: null,
        area: null,
        plan: null,
        lane: "cb-x",
        content: { what: "Split the ledger.\n\nCloses: 9 is prose here." },
      }),
    ],
    root,
    TODAY,
  );
  newItems([written({ title: "B", kind: "work", priority: null, area: null, plan: null, lane: null, blocked: "on 1" })], root, TODAY);
  newPlan({ slug: "p", title: "P", rank: 1 }, root, TODAY);
  newItems([written({ title: "C", kind: "work", priority: null, area: null, plan: "p", lane: null })], root, TODAY);
  expect(setStatus({ status: "parked", paths: ["docs/plans/p/design.md"], by: null, blocked: "on 1" }, root, TODAY).refusals).toEqual([]);
  const head = commitAll(root, "feat(x): a");
  const bogus = landItems([1], "0123456789abcdef0123456789abcdef01234567", root, TODAY);
  expect(bogus.written).toEqual([]);
  expect(bogus.refusals[0]).toContain("not a commit reachable from main");
  // A doc-supplied value is judged by SHAPE before git sees it: `--help` is a git flag, not a commit,
  // and `HEAD` is a ref the doc has no business naming as evidence.
  for (const flag of ["--help", "HEAD", "--output=/tmp/x"]) {
    const refused = landItems([1], flag, root, TODAY);
    expect(refused.written).toEqual([]);
    expect(refused.refusals[0]).toContain("not a commit reachable from main");
  }
  const landed = landItems([1], head, root, TODAY);
  expect(landed.refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  expect(readFileSync(join(root, "docs/work/0002-b.md"), "utf8")).toContain("status: open\n");
  expect(readFileSync(join(root, "docs/work/0002-b.md"), "utf8")).not.toContain("blocked:");
  expect(readFileSync(join(root, "docs/plans/p/design.md"), "utf8")).toContain("status: active\n");
  expect(overview(root)).toEqual(["open (2)", "  0002 [triage] B", "  0003 [triage] C {p}", "doing (0)", "blocked (0)", "done (0)"]);
  expect(git(root, "log", "-1", "--format=%B")).toBe(
    `chore(work): land 1\n\n0001 A\n  evidence: ${head}\n  Split the ledger.\n\n  Closes: 9 is prose here.\n\nCo-Authored-By: pnpm doc <doc-tool@orbweaver.invalid>`,
  );
  expect(git(root, "status", "--porcelain")).toBe("");
});

test("land refuses an item a doc still refers to, and an id that neither exists nor ever landed, writing nothing", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  newItems(
    [written({ title: "B", kind: "work", priority: null, area: null, plan: null, lane: null, content: { what: "After [A](0001-a.md)." } })],
    root,
    TODAY,
  );
  const head = commitAll(root, "chore(work): items");
  expect(landItems([1], head, root, TODAY).refusals).toEqual(["docs/work/0002-b.md: refers to docs/work/0001-a.md — remove the reference first"]);
  expect(landItems([2, 7], head, root, TODAY).refusals).toEqual(["7: no such item under docs/work/, and git shows no landing for it — check the id"]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(true);
  expect(existsSync(join(root, "docs/work/0002-b.md"))).toBe(true);
  expect(git(root, "rev-parse", "HEAD")).toBe(head);
});

test("land --merged lands the Closes ids of the merged commits with the merge commit as evidence, commits only the item files, and is idempotent", async ({
  plantedTree,
}) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  newItems([written({ title: "B", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane work\n");
  commitAll(root, "feat(x): first\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  // A sibling's pathspec-staged file on the shared main checkout must NOT ride the hook's commit (F2). A
  // fast-forward is the merge shape git allows over a dirty index (a real merge refuses it), so it is the
  // shape that exposes the sweep.
  writeFileSync(join(root, "sibling-staged.txt"), "someone else's work\n");
  git(root, "add", "sibling-staged.txt");
  git(root, "merge", "-q", "--ff-only", "lane");
  const merge = git(root, "rev-parse", "HEAD");
  const outcome = landMerged(root, TODAY);
  expect(outcome.refusals).toEqual([]);
  expect(outcome.written).toContain("docs/work/0001-a.md");
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  expect(git(root, "log", "-1", "--format=%b")).toContain(`0001 A\n  evidence: ${merge}\n`);
  expect(readFileSync(join(root, "docs/work/0002-b.md"), "utf8")).toContain("status: open\n");
  expect(git(root, "log", "-1", "--format=%s")).toBe("chore(work): land 1");
  expect(
    git(root, "show", "--name-only", "--format=", "HEAD")
      .split("\n")
      .filter((line) => line !== ""),
  ).toEqual(["docs/plans/README.md", "docs/work/0001-a.md", "docs/work/README.md"].filter((path) => outcome.written.includes(path)).toSorted());
  expect(git(root, "status", "--porcelain")).toBe("A  sibling-staged.txt");
  // Idempotent (F10): the same trailer landing again writes nothing and mints no second commit.
  const landed = git(root, "rev-parse", "HEAD");
  const again = landItems([1], landed, root, "2026-09-30");
  expect(again).toEqual({ written: [], created: [], refusals: [], skipped: [`1: already landed at ${landed.slice(0, 12)}`] });
  expect(git(root, "rev-parse", "HEAD")).toBe(landed);
  // Off main, or with no trailer, the door is silent.
  git(root, "checkout", "-q", "lane");
  expect(landMerged(root, TODAY)).toEqual({ written: [], created: [], refusals: [], skipped: [] });
});

test("land --merged lands a Closes trailer through a merge commit `git merge` commits itself (--no-ff)", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane work\n");
  commitAll(root, "feat(x): first\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "Merge lane", "lane");
  const merge = git(root, "rev-parse", "HEAD");
  const outcome = landMerged(root, TODAY);
  expect(outcome.refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  expect(git(root, "log", "-1", "--format=%b")).toContain(`0001 A\n  evidence: ${merge}\n`);
});

test("land --merged --head-merge lands a Closes trailer through a merge finished by a separate `git commit` (--no-ff --no-commit, the post-commit door)", async ({
  plantedTree,
}) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane work\n");
  commitAll(root, "feat(x): first\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "--no-commit", "lane");
  const merge = commitAll(root, "Merge lane (manual commit)");
  const outcome = landMerged(root, TODAY, true);
  expect(outcome.refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  expect(git(root, "log", "-1", "--format=%b")).toContain(`0001 A\n  evidence: ${merge}\n`);
});

test("land --merged --head-merge lands a Closes trailer through a conflicted merge resolved by hand (the post-commit door)", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "README.md"), "# lane\n");
  commitAll(root, "feat(x): first\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  writeFileSync(join(root, "README.md"), "# main\n");
  commitAll(root, "chore: main readme");
  // The two branches touch the same line, so `git merge` stops with a conflict rather than committing —
  // exactly the shape a plain `execFixtureGit` (throws on any nonzero exit) cannot express.
  const conflicted = runFixtureGit(root, ["merge", "-q", "lane"]);
  expect(conflicted.status).not.toBe(0);
  writeFileSync(join(root, "README.md"), "# resolved\n");
  git(root, "add", "-A");
  const merge = commitAll(root, "Merge lane (conflict resolved)");
  const outcome = landMerged(root, TODAY, true);
  expect(outcome.refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  expect(git(root, "log", "-1", "--format=%b")).toContain(`0001 A\n  evidence: ${merge}\n`);
});

test("land --merged --head-merge reads a merge commit's own second parent, not a stale ORIG_HEAD, for a merge finished by a separate `git commit`", async ({
  plantedTree,
}) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane work\n");
  commitAll(root, "feat(x): first\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "--no-commit", "lane");
  commitAll(root, "Merge lane (manual commit)");
  // Simulate ORIG_HEAD going stale by the time the hook that made this commit gets around to reading it —
  // point it at HEAD itself, so a range keyed off `ORIG_HEAD` would be empty and land nothing.
  git(root, "update-ref", "ORIG_HEAD", "HEAD");
  const outcome = landMerged(root, TODAY, true);
  expect(outcome.refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
});

test("land --merged (no --head-merge) lands every id on a fast-forward onto a branch whose TIP is itself a merge commit", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  newItems([written({ title: "B", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "feat");
  writeFileSync(join(root, "b1.txt"), "b1\n");
  commitAll(root, "feat(x): b1\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-qb", "side", "main");
  writeFileSync(join(root, "s1.txt"), "s1\n");
  commitAll(root, "feat(x): s1\n\nCloses: 2\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "feat");
  // feat's own tip is a merge commit (side folded in), so HEAD's SHAPE alone cannot tell the fast-forward
  // below apart from a `--no-commit`/conflict merge — only which hook fired can (F2 regression).
  git(root, "merge", "-q", "--no-ff", "-m", "feat: fold in side", "side");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--ff-only", "feat");
  const outcome = landMerged(root, TODAY);
  expect(outcome.refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  expect(existsSync(join(root, "docs/work/0002-b.md"))).toBe(false);
});

test("land --merged is all-or-nothing: an unknown id in a Closes trailer refuses the whole batch and writes nothing (F5)", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane work\n");
  commitAll(root, "feat(x): first\n\nCloses: 1, 99\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "Merge lane", "lane");
  const before = git(root, "rev-parse", "HEAD");
  const outcome = landMerged(root, TODAY);
  expect(outcome.written).toEqual([]);
  expect(outcome.refusals).toEqual([
    `99: a merged commit closes it but no such item exists under docs/work/ — fix the trailer's id, then pnpm doc land 1 --evidence ${before}`,
  ]);
  expect(readFileSync(join(root, "docs/work/0001-a.md"), "utf8")).toContain("status: open\n");
  expect(git(root, "rev-parse", "HEAD")).toBe(before);
});

test("drift reads the repository: a stale doing item and an unlanded Closes trailer fire; a live lane branch keeps quiet", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: "wt/cb-live-docs" })], root, TODAY);
  newItems([written({ title: "B", kind: "work", priority: null, area: null, plan: null, lane: "cb-live" })], root, TODAY);
  newItems([written({ title: "C", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "branch", "wt/cb-live-docs");
  git(root, "checkout", "-q", "wt/cb-live-docs");
  writeFileSync(join(root, "lane.txt"), "lane work\n");
  commitAll(root, "feat(x): unmerged\n\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  writeFileSync(join(root, "main.txt"), "main work\n");
  const closer = commitAll(root, "fix(x): closes c\n\nCloses: 3\nCo-Authored-By: t <t@example.invalid>");
  const facts = driftFacts(root);
  expect(facts.unmergedBranches).toEqual(["wt/cb-live-docs"]);
  expect(drift(root)).toEqual([
    "2 is doing under lane cb-live with no live worktree and no unmerged branch — pnpm doc set 2 open",
    `main commit ${closer} closes 3 but the item is still on the tree (landing is manual: no hook lands a merge) — pnpm doc land 3 --evidence ${closer}`,
  ]);
});

function unlanded(sha: string): string {
  return `main commit ${sha} closes 1 but the item is still on the tree (landing is manual: no hook lands a merge) — pnpm doc land 1 --evidence ${sha}`;
}

test("drift skips a Closes trailer whose id named a different item at the closing commit (a renumbering)", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "Gallery", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  // At the closer, 1 is a different item (another slug) than the one on the tree today.
  writeFileSync(join(root, "gallery.txt"), "gallery\n");
  commitAll(root, "fix(x): closes the gallery\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "mv", "docs/work/0001-gallery.md", "docs/work/0001-plugin-frame-assets.md");
  commitAll(root, "chore(work): renumber");
  expect(drift(root)).toEqual([]);
  // The same slug at the parent is the genuine unlanded close, and it still fires.
  git(root, "commit", "--allow-empty", "-qm", "fix(x): closes the assets\n\nCloses: 1");
  expect(drift(root)).toEqual([unlanded(git(root, "rev-parse", "HEAD"))]);
});

test("drift keeps a close whose own tree holds the current item file", async ({ plantedTree }) => {
  const item = { title: "A", kind: "work", priority: null, area: null, plan: null, lane: null } as const;
  const closes = "fix(x): closes a\n\nCloses: 1";

  // Filed and closed in one commit.
  const same = await repo(plantedTree);
  newItems([written(item)], same, TODAY);
  const sameCloser = commitAll(same, closes);
  expect(drift(same)).toEqual([unlanded(sameCloser)]);

  // A root commit: it has no parent to read.
  const rootCommit = await plantedTree({ "README.md": "# planted\n" });
  git(rootCommit, "init", "-q", "-b", "main");
  configureFixtureGitIdentity(rootCommit);
  newItems([written(item)], rootCommit, TODAY);
  const rootCloser = commitAll(rootCommit, closes);
  expect(drift(rootCommit)).toEqual([unlanded(rootCloser)]);

  // A merge whose item came from the second parent.
  const merged = await repo(plantedTree);
  git(merged, "checkout", "-qb", "lane");
  newItems([written(item)], merged, TODAY);
  commitAll(merged, "chore(work): file on lane");
  git(merged, "checkout", "-q", "main");
  writeFileSync(join(merged, "main.txt"), "main\n");
  commitAll(merged, "feat(x): main moves");
  git(merged, "-c", "core.hooksPath=/dev/null", "merge", "-q", "--no-ff", "lane", "-m", closes);
  expect(drift(merged)).toEqual([unlanded(git(merged, "rev-parse", "HEAD"))]);
});

// A trailer is bound to the item file in the closing commit's own tree. The tree is the only identity the
// repository records (`NNNN-slug.md`), so a trailer whose tree holds no file for the id names nothing.
const STALE_ITEM = { title: "A", kind: "work", priority: null, area: null, plan: null, lane: null } as const;

function staleTrailerRepo(root: string): string {
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane\n");
  const closer = commitAll(root, "fix(x): closes something else\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  newItems([written(STALE_ITEM)], root, TODAY);
  commitAll(root, "chore(work): file a later item that reuses the id");
  git(root, "-c", "core.hooksPath=/dev/null", "merge", "-q", "--no-ff", "lane", "-m", "Merge lane");
  return closer;
}

test("drift does not bind a trailer whose commit holds no file for the id to a later item with that id", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  staleTrailerRepo(root);
  expect(drift(root)).toEqual([]);
});

test("land --merged refuses a trailer whose commit holds no file for the id, writes nothing, and a manual land still works", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  const closer = staleTrailerRepo(root);
  const before = git(root, "rev-parse", "HEAD");
  const outcome = landMerged(root, TODAY);
  expect(outcome.written).toEqual([]);
  expect(outcome.refusals).toHaveLength(1);
  expect(outcome.refusals[0]).toContain(`1: commit ${closer.slice(0, 12)}`);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(true);
  expect(git(root, "rev-parse", "HEAD")).toBe(before);
  expect(landItems([1], before, root, TODAY).refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
});

test("land --merged refuses a trailer whose commit held the id under a different slug than today's file", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ ...STALE_ITEM, title: "Gallery" })], root, TODAY);
  commitAll(root, "chore(work): items");
  git(root, "checkout", "-qb", "lane");
  writeFileSync(join(root, "lane.txt"), "lane\n");
  commitAll(root, "fix(x): closes the gallery\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  git(root, "checkout", "-q", "main");
  git(root, "mv", "docs/work/0001-gallery.md", "docs/work/0001-plugin-frame-assets.md");
  commitAll(root, "chore(work): renumber");
  git(root, "-c", "core.hooksPath=/dev/null", "merge", "-q", "--no-ff", "lane", "-m", "Merge lane");
  const outcome = landMerged(root, TODAY);
  expect(outcome.written).toEqual([]);
  expect(outcome.refusals).toHaveLength(1);
  expect(existsSync(join(root, "docs/work/0001-plugin-frame-assets.md"))).toBe(true);
});

// The two deep-history drift cases pay for 205 filler commits, one git process each. MEASURED alone: 20.4 s and
// 31.7 s at per-core load 0.4 to 0.6, and 17.6 s and 23.2 s beside three whole typechecks. Each base is twice its worst
// reading.
test("drift reports a Closes trailer buried deeper than a fixed recent-commit window would reach", { timeout: scaledBudget(41_000) }, async ({
  plantedTree,
}) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  writeFileSync(join(root, "main.txt"), "main work\n");
  const closer = commitAll(root, "fix(x): closes a\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  // A merge train longer than any fixed recent-commit window a scan-by-count could pick — the closer must
  // still surface. 205 filler commits is comfortably past a 200-commit window.
  for (let i = 0; i < 205; i += 1) {
    git(root, "commit", "--allow-empty", "-qm", `chore(x): filler ${String(i)}`);
  }
  expect(drift(root)).toEqual([
    `main commit ${closer} closes 1 but the item is still on the tree (landing is manual: no hook lands a merge) — pnpm doc land 1 --evidence ${closer}`,
  ]);
});

test("drift stays silent on a Closes trailer whose item already landed (deleted), even deep in a long history", { timeout: scaledBudget(64_000) }, async ({
  plantedTree,
}) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  commitAll(root, "chore(work): items");
  writeFileSync(join(root, "main.txt"), "main work\n");
  const closer = commitAll(root, "fix(x): closes a\n\nCloses: 1\nCo-Authored-By: t <t@example.invalid>");
  expect(landItems([1], closer, root, TODAY).refusals).toEqual([]);
  expect(existsSync(join(root, "docs/work/0001-a.md"))).toBe(false);
  for (let i = 0; i < 205; i += 1) {
    git(root, "commit", "--allow-empty", "-qm", `chore(x): filler ${String(i)}`);
  }
  expect(drift(root)).toEqual([]);
});

test("drift resolves wake conditions against the tree, never a shell: a present path and a gone path each wake", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  newItems([written({ title: "B", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  newItems([written({ title: "C", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  newItems([written({ title: "D", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  const { setItems } = await import("../../../../tooling/src/doc/index.ts");
  setItems([1], { state: "blocked", blocked: "wake path README.md" }, root, TODAY);
  setItems([2], { state: "blocked", blocked: "wake path never-there" }, root, TODAY);
  setItems([3], { state: "blocked", blocked: "wake gone never-there" }, root, TODAY);
  setItems([4], { state: "blocked", blocked: "wake gone README.md" }, root, TODAY);
  commitAll(root, "chore(work): blocked");
  expect(drift(root)).toEqual([
    "1 has a met wake condition (wake path README.md) — pnpm doc set 1 open",
    "3 has a met wake condition (wake gone never-there) — pnpm doc set 3 open",
  ]);
});

test("overview narrows to the named states and area; with no filter it is the full board", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  newItems([written({ title: "A", kind: "work", priority: "P1", area: "ui", plan: null, lane: null })], root, TODAY);
  newItems([written({ title: "B", kind: "work", priority: null, area: "server", plan: null, lane: "cb-b" })], root, TODAY);
  newItems([written({ title: "C", kind: "bug", priority: null, area: "ui", plan: null, lane: null, blocked: "on 1" })], root, TODAY);
  newItems([written({ title: "D", kind: "bug", priority: null, area: "ui", plan: null, lane: "cb-d" })], root, TODAY);
  const headers = (lines: readonly string[]): readonly string[] => lines.filter((line) => !line.startsWith("  "));
  const ids = (lines: readonly string[]): readonly (string | undefined)[] =>
    lines.filter((line) => line.startsWith("  ")).map((line) => line.trim().split(" ")[0]);
  const full = overview(root);
  const unfiltered = { ids: [], states: [], area: null, plan: null, challenges: [], lane: null, priority: null, kind: null, text: null } as const;
  expect(overview(root, unfiltered)).toEqual(full);
  expect(full.filter((line) => line.startsWith("  "))).toHaveLength(4);
  const open = overview(root, { ...unfiltered, states: ["open"] });
  expect(headers(open)).toEqual(["open (1)"]);
  expect(ids(open)).toEqual(["0001"]);
  const active = overview(root, { ...unfiltered, states: ["blocked", "doing"], area: "ui" });
  expect(headers(active)).toEqual(["doing (1)", "blocked (1)"]);
  expect(ids(active)).toEqual(["0004", "0003"]);
  const server = overview(root, { ...unfiltered, area: "server" });
  expect(headers(server)).toHaveLength(4);
  expect(ids(server)).toEqual(["0002"]);
});

test("drift lists each item still holding template text, and skips one that only quotes a prompt in longer prose", async ({ plantedTree }) => {
  const root = await repo(plantedTree);
  mkdirSync(join(root, "docs/work"), { recursive: true });
  writeFileSync(join(root, "docs/work/0001-bare.md"), bareItemSource("Bare"));
  writeFileSync(join(root, "docs/work/0002-partial.md"), bareItemSource("Partial"));
  newItems(
    [
      written({
        title: "Quoting",
        kind: "work",
        priority: null,
        area: null,
        plan: null,
        lane: null,
        content: { what: `Swap "${templatePrompt("What")}" for text.` },
      }),
    ],
    root,
    TODAY,
  );
  newItems([written({ title: "Written", kind: "work", priority: null, area: null, plan: null, lane: null })], root, TODAY);
  expect(editItem(2, { what: "Real.", why: "Real." }, root, TODAY).refusals).toEqual([]);
  commitAll(root, "chore(work): items");
  expect(drift(root)).toEqual([
    "1 holds template text in --what, --why, --done — pnpm doc edit 1 --what <text> --why <text> --done <text>",
    "2 holds template text in --done — pnpm doc edit 2 --done <text>",
  ]);
});
