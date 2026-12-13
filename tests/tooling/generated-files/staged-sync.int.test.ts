// The commit hook's pass over a planted repository: a staged source regenerates and stages its row's outputs in table
// order, a source change the commit does not carry or a failed generator refuses with the next step, a co-staged row
// admits a source whose rerun leaves its outputs byte-identical and refuses one whose rerun fails or changes them, a
// rewritten index line no staged doc names is reported as drift, and the post-commit pass resets an output a pathspec
// commit left stale in the real index. A real merge proves the merge stop.
import { chmodSync, existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { expect, plantFile, test } from "@orb/testkit/tooling";
import { execFixtureGit, runFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { hookRefusals, restageCommittedOutputs, rowsApply, syncStagedGenerated } from "../../../tooling/src/generated-files/index.ts";
import type { GeneratedFileRow } from "../../../tooling/src/generated-files/table.ts";

// Each generator copies its source upper-cased and leaves a marker that it ran.
const COPY_UPPER = `import { readFileSync, writeFileSync } from "node:fs";
const [from, to] = process.argv.slice(2);
writeFileSync(to, readFileSync(from, "utf8").toUpperCase());
writeFileSync(to + ".ran", "");
`;

const TOKENS: GeneratedFileRow = {
  name: "tokens",
  mechanism: "regenerate",
  outputs: ["gen/tokens.txt"],
  imports: [],
  reads: ["src/tokens/**"],
  command: ["node", "copy.mjs", "src/tokens/base.txt", "gen/tokens.txt"],
  freshness: "planted",
};
// Reads the tokens row's output, so it runs after a tokens regeneration even when nothing of its own is staged.
const SURFACE: GeneratedFileRow = {
  name: "surface",
  mechanism: "regenerate",
  outputs: ["gen/surface.txt"],
  imports: [],
  reads: ["gen/tokens.txt", "src/surface/**"],
  command: ["node", "copy.mjs", "gen/tokens.txt", "gen/surface.txt"],
  freshness: "planted",
};
const NETWORK: GeneratedFileRow = {
  name: "network",
  mechanism: "co-staged",
  outputs: ["gen/network.txt"],
  imports: [],
  reads: ["src/network.txt"],
  command: ["node", "copy.mjs", "src/network.txt", "gen/network.txt"],
  freshness: null,
};

function plantRepo(scratch: string): string {
  const repo = join(scratch, "repo");
  plantFile(repo, "copy.mjs", COPY_UPPER);
  plantFile(repo, ".gitignore", "*.ran\n");
  plantFile(repo, "src/tokens/base.txt", "red\n");
  plantFile(repo, "gen/tokens.txt", "RED\n");
  plantFile(repo, "gen/surface.txt", "RED\n");
  plantFile(repo, "src/network.txt", "v1\n");
  plantFile(repo, "gen/network.txt", "V1\n");
  plantFile(repo, "notes.txt", "notes\n");
  execFixtureGit(repo, ["init", "-q"]);
  execFixtureGit(repo, ["config", "user.email", "probe@example.com"]);
  execFixtureGit(repo, ["config", "user.name", "probe"]);
  execFixtureGit(repo, ["add", "--all"]);
  execFixtureGit(repo, ["commit", "-qm", "base"]);
  return repo;
}

const stagedText = (repo: string, path: string): string => execFixtureGit(repo, ["show", `:${path}`]);
const ran = (repo: string, output: string): boolean => existsSync(join(repo, `${output}.ran`));

test("a staged source regenerates and stages its outputs and the rows that read them, in table order", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  // A stale unstaged copy of the tokens output: the tokens row rewrites it, so the surface row may read it.
  plantFile(repo, "gen/tokens.txt", "STALE\n");

  const result = await syncStagedGenerated(repo, {}, [TOKENS, SURFACE]);

  expect(result).toEqual({
    regenerated: [
      { row: "tokens", files: ["gen/tokens.txt"] },
      { row: "surface", files: ["gen/surface.txt"] },
    ],
    drift: [],
    refusals: [],
  });
  expect(stagedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
  expect(stagedText(repo, "gen/surface.txt")).toBe("BLUE\n");
});

test("a commit that stages no source runs no generator, and a hand-edited output is regenerated", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "notes.txt", "more notes\n");
  execFixtureGit(repo, ["add", "notes.txt"]);
  expect(await syncStagedGenerated(repo, {}, [TOKENS, SURFACE])).toEqual({ regenerated: [], drift: [], refusals: [] });
  expect(ran(repo, "gen/tokens.txt")).toBe(false);

  // The control: an output edited by hand is staged, so its row runs and puts the generated text back.
  plantFile(repo, "gen/tokens.txt", "HAND EDIT\n");
  execFixtureGit(repo, ["add", "gen/tokens.txt"]);
  expect((await syncStagedGenerated(repo, {}, [TOKENS])).regenerated).toEqual([{ row: "tokens", files: ["gen/tokens.txt"] }]);
  expect(stagedText(repo, "gen/tokens.txt")).toBe("RED\n");
});

test("a source change the commit does not carry refuses the row before its generator reads it", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  plantFile(repo, "src/tokens/extra.txt", "untracked\n");
  plantFile(repo, "src/tokens/base.txt", "green\n");

  const { regenerated, refusals } = await syncStagedGenerated(repo, {}, [TOKENS]);

  expect(regenerated).toEqual([]);
  expect(refusals).toHaveLength(1);
  expect(refusals[0]).toContain("src/tokens/base.txt, src/tokens/extra.txt");
  expect(refusals[0]).toContain("git add");
  expect(ran(repo, "gen/tokens.txt")).toBe(false);
  expect(stagedText(repo, "gen/tokens.txt")).toBe("RED\n");
});

test("an unsaved change to the row's own output, which its sources cover, does not refuse the row", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  // A row whose read globs hold its own output, as the doc indexes' docs/{adr,law,work}/*.md hold their README files.
  const covering: GeneratedFileRow = { ...TOKENS, reads: ["src/tokens/**", "gen/*.txt"] };
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  plantFile(repo, "gen/tokens.txt", "STALE\n");

  expect(await syncStagedGenerated(repo, {}, [covering])).toEqual({
    regenerated: [{ row: "tokens", files: ["gen/tokens.txt"] }],
    drift: [],
    refusals: [],
  });
  expect(stagedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
});

test("mid-merge, an unsaved source change refuses with steps a merge allows; outside a merge, with git add", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantStaleMerge(repo);
  plantFile(repo, "src/tokens/wip.txt", "untracked\n");
  execFixtureGit(repo, ["merge", "--no-ff", "--no-commit", "side"]);

  const { refusals: merging } = await syncStagedGenerated(repo, {}, [TOKENS]);
  expect(merging).toHaveLength(1);
  expect(merging[0]).toContain("src/tokens/wip.txt");
  expect(merging[0]).toContain("git merge --abort");
  expect(merging[0]).not.toContain("git add");

  // The control: the same unsaved file after the merge is abandoned refuses with the commit's steps.
  execFixtureGit(repo, ["merge", "--abort"]);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  const { refusals: committing } = await syncStagedGenerated(repo, {}, [TOKENS]);
  expect(committing).toHaveLength(1);
  expect(committing[0]).toContain("git add");
  expect(committing[0]).not.toContain("git merge --abort");
});

test("a generator that fails refuses the commit with its command and its output", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  const broken: GeneratedFileRow = { ...TOKENS, command: ["node", "copy.mjs", "src/tokens/missing.txt", "gen/tokens.txt"] };

  const { regenerated, refusals } = await syncStagedGenerated(repo, {}, [broken]);

  expect(regenerated).toEqual([]);
  expect(refusals).toHaveLength(1);
  expect(refusals[0]).toContain("`node copy.mjs src/tokens/missing.txt gen/tokens.txt` failed (exit 1)");
  expect(refusals[0]).toContain("ENOENT");
});

test("a co-staged row admits a staged source whose rerun leaves its output byte-identical, and refuses one whose rerun changes it", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  // "v1" and "V1" upper-case to the same output, so the source change moves nothing.
  plantFile(repo, "src/network.txt", "V1\n");
  execFixtureGit(repo, ["add", "src/network.txt"]);
  expect(await syncStagedGenerated(repo, {}, [NETWORK])).toEqual({ regenerated: [], drift: [], refusals: [] });
  expect(ran(repo, "gen/network.txt")).toBe(true);

  plantFile(repo, "src/network.txt", "v2\n");
  execFixtureGit(repo, ["add", "src/network.txt"]);
  const { refusals } = await syncStagedGenerated(repo, {}, [NETWORK]);
  expect(refusals).toEqual(["network: src/network.txt is staged without gen/network.txt, and rerunning it changed gen/network.txt. Stage gen/network.txt."]);
  expect(readFileSync(join(repo, "gen/network.txt"), "utf8")).toBe("V2\n");

  // The control: staged with its changed output, the row is current and its generator is not asked again.
  rmSync(join(repo, "gen/network.txt.ran"));
  execFixtureGit(repo, ["add", "gen/network.txt"]);
  expect(await syncStagedGenerated(repo, {}, [NETWORK])).toEqual({ regenerated: [], drift: [], refusals: [] });
  expect(ran(repo, "gen/network.txt")).toBe(false);
});

test("a co-staged row whose rerun fails refuses with the command to run, and one with an unsaved source change never reruns", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/network.txt", "V1\n");
  execFixtureGit(repo, ["add", "src/network.txt"]);
  const offline: GeneratedFileRow = { ...NETWORK, command: ["node", "absent.mjs"] };

  const { refusals: failed } = await syncStagedGenerated(repo, {}, [offline]);
  expect(failed).toHaveLength(1);
  expect(failed[0]).toContain("src/network.txt is staged without gen/network.txt, and rerunning it here failed (exit 1)");
  expect(failed[0]).toContain("Run `node absent.mjs` (it needs the network), then stage gen/network.txt.");

  plantFile(repo, "src/network.txt", "V1 edited\n");
  const { refusals: unsaved } = await syncStagedGenerated(repo, {}, [NETWORK]);
  expect(unsaved).toHaveLength(1);
  expect(unsaved[0]).toContain("its generator would read changes this commit does not carry in src/network.txt");
  expect(ran(repo, "gen/network.txt")).toBe(false);
});

test("an index line the regeneration rewrites for a doc the commit does not stage is reported as drift", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  const indexScript = `import { readdirSync, readFileSync, writeFileSync } from "node:fs";
const lines = readdirSync("docs/items").sort().map((name) => "- [" + readFileSync("docs/items/" + name, "utf8").trim() + "](items/" + name + ")");
writeFileSync("docs/README.md", lines.join("\\n") + "\\n");
`;
  plantFile(repo, "index.mjs", indexScript);
  plantFile(repo, "docs/items/0001-a.md", "A\n");
  plantFile(repo, "docs/items/0002-b.md", "B\n");
  plantFile(repo, "docs/README.md", "- [A](items/0001-a.md)\n- [B](items/0002-b.md)\n");
  execFixtureGit(repo, ["add", "--all"]);
  execFixtureGit(repo, ["commit", "-qm", "docs"]);
  const index: GeneratedFileRow = {
    name: "index",
    mechanism: "regenerate",
    outputs: ["docs/README.md"],
    imports: [],
    reads: ["docs/items/*.md"],
    command: ["node", "index.mjs"],
    freshness: "planted",
    reportsDrift: true,
  };
  // 0002 changed on the branch without its index line; 0001 is the commit's own change.
  plantFile(repo, "docs/items/0002-b.md", "B renamed\n");
  execFixtureGit(repo, ["commit", "-qam", "drift"]);
  plantFile(repo, "docs/items/0001-a.md", "A renamed\n");
  execFixtureGit(repo, ["add", "docs/items/0001-a.md"]);

  const result = await syncStagedGenerated(repo, {}, [index]);

  expect(result.refusals).toEqual([]);
  expect(result.drift).toEqual(["docs/README.md: -- [B](items/0002-b.md)", "docs/README.md: +- [B renamed](items/0002-b.md)"]);
  expect(stagedText(repo, "docs/README.md")).toBe("- [A renamed](items/0001-a.md)\n- [B renamed](items/0002-b.md)\n");
});

test("after a pathspec commit, an output the real index holds stale is reset; one still being edited is kept", ({ scratch }) => {
  const repo = plantRepo(scratch);
  // The state a pathspec commit leaves: HEAD and the working copy hold the regenerated text, the index the old one.
  plantFile(repo, "gen/tokens.txt", "BLUE\n");
  plantFile(repo, "gen/surface.txt", "BLUE\n");
  execFixtureGit(repo, ["commit", "-qam", "regenerated"]);
  plantFile(repo, "gen/tokens.txt", "RED\n");
  plantFile(repo, "gen/surface.txt", "RED\n");
  execFixtureGit(repo, ["add", "gen/tokens.txt", "gen/surface.txt"]);
  plantFile(repo, "gen/tokens.txt", "BLUE\n");
  plantFile(repo, "gen/surface.txt", "EDITING\n");

  expect(restageCommittedOutputs(repo, {}, [TOKENS, SURFACE])).toEqual(["gen/tokens.txt"]);
  expect(stagedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
  expect(stagedText(repo, "gen/surface.txt")).toBe("RED\n");
  expect(readFileSync(join(repo, "gen/surface.txt"), "utf8")).toBe("EDITING\n");
});

test("the hook's first decision reads the index: a staged or deleted source or output before a commit or merge, a held output after", ({ scratch }) => {
  const repo = plantRepo(scratch);
  const rows = [TOKENS, SURFACE];
  plantFile(repo, "notes.txt", "more notes\n");
  execFixtureGit(repo, ["add", "notes.txt"]);
  expect(rowsApply("pre-commit", repo, {}, rows)).toBe(false);
  expect(rowsApply("post-commit", repo, {}, rows)).toBe(false);

  execFixtureGit(repo, ["rm", "-q", "src/tokens/base.txt"]);
  expect(rowsApply("pre-commit", repo, {}, rows)).toBe(true);
  expect(rowsApply("pre-merge-commit", repo, {}, rows)).toBe(true);
  expect(rowsApply("post-commit", repo, {}, rows)).toBe(false);

  plantFile(repo, "gen/surface.txt", "HAND EDIT\n");
  execFixtureGit(repo, ["add", "gen/surface.txt"]);
  expect(rowsApply("post-commit", repo, {}, rows)).toBe(true);
});

test("a row whose cheaper proof holds skips its command; one whose proof fails runs it", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  const seen: (readonly string[])[] = [];
  const proven: GeneratedFileRow = {
    ...TOKENS,
    provenCurrent: async ({ touched }) => {
      seen.push(touched);
      return await Promise.resolve(true);
    },
  };

  expect(await syncStagedGenerated(repo, {}, [proven])).toEqual({ regenerated: [], drift: [], refusals: [] });
  expect(seen).toEqual([["src/tokens/base.txt"]]);
  expect(ran(repo, "gen/tokens.txt")).toBe(false);

  const refuted: GeneratedFileRow = { ...TOKENS, provenCurrent: async () => await Promise.resolve(false) };
  expect((await syncStagedGenerated(repo, {}, [refuted])).regenerated).toEqual([{ row: "tokens", files: ["gen/tokens.txt"] }]);
  expect(stagedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
});

const INDEX_MODULE = pathToFileURL(join(import.meta.dirname, "../../../tooling/src/generated-files/index.ts")).href;
const EXECUTABLE = 0o755;

// A pre-merge-commit hook that runs the staged pass over the given rows and exits on hookRefusals, or ignores them.
function installMergeHook(repo: string, rows: readonly GeneratedFileRow[], stops: boolean): string {
  const hooks = join(repo, "hooks");
  plantFile(
    hooks,
    "pre-merge-commit",
    `#!${process.execPath}
import(${JSON.stringify(INDEX_MODULE)}).then(async ({ hookRefusals, syncStagedGenerated }) => {
  const indexFile = process.env.GIT_INDEX_FILE;
  const result = await syncStagedGenerated(process.cwd(), indexFile === undefined ? {} : { indexFile }, ${JSON.stringify(rows)});
  process.exitCode = ${String(stops)} && hookRefusals("pre-merge-commit", result).length > 0 ? 1 : 0;
});
`,
  );
  chmodSync(join(hooks, "pre-merge-commit"), EXECUTABLE);
  return hooks;
}

// A side branch that changes a tokens source without its output, and a main line that moved, so the merge commits.
function plantStaleMerge(repo: string): void {
  execFixtureGit(repo, ["switch", "-q", "-c", "side"]);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["commit", "-qam", "side"]);
  execFixtureGit(repo, ["switch", "-q", "-"]);
  plantFile(repo, "notes.txt", "main notes\n");
  execFixtureGit(repo, ["commit", "-qam", "main"]);
}

const committedText = (repo: string, path: string): string => execFixtureGit(repo, ["show", `HEAD:${path}`]);

test("a merge the hook restages a file for stops, and the git commit that finishes it carries the file", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantStaleMerge(repo);
  const hooks = installMergeHook(repo, [TOKENS], true);

  const merge = runFixtureGit(repo, ["-c", `core.hooksPath=${hooks}`, "merge", "--no-ff", "--no-edit", "side"]);

  expect(merge.status, merge.stdout + merge.stderr).toBe(1);
  expect(merge.stderr).toContain("Not committing merge");
  expect(stagedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
  execFixtureGit(repo, ["commit", "-q", "--no-edit"]);
  expect(execFixtureGit(repo, ["show", "-s", "--format=%P", "HEAD"]).trim().split(" ")).toHaveLength(2);
  expect(committedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
});

test("a merge whose hook restages without stopping commits the stale output: git wrote the tree before the hook", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantStaleMerge(repo);
  const hooks = installMergeHook(repo, [TOKENS], false);

  execFixtureGit(repo, ["-c", `core.hooksPath=${hooks}`, "merge", "--no-ff", "--no-edit", "side"]);

  expect(committedText(repo, "src/tokens/base.txt")).toBe("blue\n");
  expect(committedText(repo, "gen/tokens.txt")).toBe("RED\n");
  expect(stagedText(repo, "gen/tokens.txt")).toBe("BLUE\n");
});

// A side branch that changes the network source, and a main line that moved, so the merge commits.
function plantNetworkMerge(repo: string, source: string): void {
  execFixtureGit(repo, ["switch", "-q", "-c", "side"]);
  plantFile(repo, "src/network.txt", source);
  execFixtureGit(repo, ["commit", "-qam", "side"]);
  execFixtureGit(repo, ["switch", "-q", "-"]);
  plantFile(repo, "notes.txt", "main notes\n");
  execFixtureGit(repo, ["commit", "-qam", "main"]);
}

test("a merge that inherits a network source commits when its rerun changes nothing, and stops when the output would change", ({ scratch }) => {
  const unchanged = plantRepo(join(scratch, "unchanged"));
  plantNetworkMerge(unchanged, "V1\n");
  const hooks = installMergeHook(unchanged, [NETWORK], true);
  const merged = runFixtureGit(unchanged, ["-c", `core.hooksPath=${hooks}`, "merge", "--no-ff", "--no-edit", "side"]);
  expect(merged.status, merged.stdout + merged.stderr).toBe(0);
  expect(execFixtureGit(unchanged, ["show", "-s", "--format=%P", "HEAD"]).trim().split(" ")).toHaveLength(2);
  expect(committedText(unchanged, "src/network.txt")).toBe("V1\n");

  const stale = plantRepo(join(scratch, "stale"));
  plantNetworkMerge(stale, "v2\n");
  const stopped = runFixtureGit(stale, ["-c", `core.hooksPath=${installMergeHook(stale, [NETWORK], true)}`, "merge", "--no-ff", "--no-edit", "side"]);
  expect(stopped.status, stopped.stdout + stopped.stderr).toBe(1);
  expect(stopped.stderr).toContain("Not committing merge");
  expect(committedText(stale, "gen/network.txt")).toBe("V1\n");
});

test("a merge hook that restaged nothing adds no refusal; a commit hook never stops on a restage", () => {
  const restaged = { regenerated: [{ row: "tokens", files: ["gen/tokens.txt"] }], drift: [], refusals: [] };
  expect(hookRefusals("pre-merge-commit", { regenerated: [], drift: [], refusals: [] })).toEqual([]);
  expect(hookRefusals("pre-commit", restaged)).toEqual([]);
  expect(hookRefusals("pre-merge-commit", restaged)).toEqual([
    "the merge is stopped with gen/tokens.txt regenerated and staged, since the merge commit's tree was written before this hook. Run `git commit` to finish the merge with them.",
  ]);
});
