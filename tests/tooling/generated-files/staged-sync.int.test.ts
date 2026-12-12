// The commit hook's pass over a planted repository: a staged source regenerates and stages its row's outputs in table
// order, a source change the commit does not carry or a failed generator refuses with the next step, a co-staged row
// refuses a source without its outputs, a rewritten index line no staged doc names is reported as drift, and the
// post-commit pass resets an output a pathspec commit left stale in the real index.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, plantFile, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { restageCommittedOutputs, rowsApply, syncStagedGenerated } from "../../../tooling/src/generated-files/index.ts";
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
  command: ["node", "fetch.mjs"],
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

test("a co-staged row refuses a staged source without its output and admits one with it", async ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/network.txt", "v2\n");
  execFixtureGit(repo, ["add", "src/network.txt"]);

  const { refusals: refused } = await syncStagedGenerated(repo, {}, [NETWORK]);
  expect(refused).toHaveLength(1);
  expect(refused[0]).toContain("src/network.txt is staged without gen/network.txt. Run `node fetch.mjs`");

  plantFile(repo, "gen/network.txt", "V2\n");
  execFixtureGit(repo, ["add", "gen/network.txt"]);
  expect(await syncStagedGenerated(repo, {}, [NETWORK])).toEqual({ regenerated: [], drift: [], refusals: [] });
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
