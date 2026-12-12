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
  sources: ["src/tokens/**"],
  command: ["node", "copy.mjs", "src/tokens/base.txt", "gen/tokens.txt"],
  freshness: "planted",
};
// Reads the tokens row's output, so it runs after a tokens regeneration even when nothing of its own is staged.
const SURFACE: GeneratedFileRow = {
  name: "surface",
  mechanism: "regenerate",
  outputs: ["gen/surface.txt"],
  sources: ["gen/tokens.txt", "src/surface/**"],
  command: ["node", "copy.mjs", "gen/tokens.txt", "gen/surface.txt"],
  freshness: "planted",
};
const NETWORK: GeneratedFileRow = {
  name: "network",
  mechanism: "co-staged",
  outputs: ["gen/network.txt"],
  sources: ["src/network.txt"],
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

test("a staged source regenerates and stages its outputs and the rows that read them, in table order", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  // A stale unstaged copy of the tokens output: the tokens row rewrites it, so the surface row may read it.
  plantFile(repo, "gen/tokens.txt", "STALE\n");

  const result = syncStagedGenerated(repo, {}, [TOKENS, SURFACE]);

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

test("a commit that stages no source runs no generator, and a hand-edited output is regenerated", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "notes.txt", "more notes\n");
  execFixtureGit(repo, ["add", "notes.txt"]);
  expect(syncStagedGenerated(repo, {}, [TOKENS, SURFACE])).toEqual({ regenerated: [], drift: [], refusals: [] });
  expect(ran(repo, "gen/tokens.txt")).toBe(false);

  // The control: an output edited by hand is staged, so its row runs and puts the generated text back.
  plantFile(repo, "gen/tokens.txt", "HAND EDIT\n");
  execFixtureGit(repo, ["add", "gen/tokens.txt"]);
  expect(syncStagedGenerated(repo, {}, [TOKENS]).regenerated).toEqual([{ row: "tokens", files: ["gen/tokens.txt"] }]);
  expect(stagedText(repo, "gen/tokens.txt")).toBe("RED\n");
});

test("a source change the commit does not carry refuses the row before its generator reads it", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  plantFile(repo, "src/tokens/extra.txt", "untracked\n");
  plantFile(repo, "src/tokens/base.txt", "green\n");

  const { regenerated, refusals } = syncStagedGenerated(repo, {}, [TOKENS]);

  expect(regenerated).toEqual([]);
  expect(refusals).toHaveLength(1);
  expect(refusals[0]).toContain("src/tokens/base.txt, src/tokens/extra.txt");
  expect(refusals[0]).toContain("git add");
  expect(ran(repo, "gen/tokens.txt")).toBe(false);
  expect(stagedText(repo, "gen/tokens.txt")).toBe("RED\n");
});

test("a generator that fails refuses the commit with its command and its output", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/tokens/base.txt", "blue\n");
  execFixtureGit(repo, ["add", "src/tokens/base.txt"]);
  const broken: GeneratedFileRow = { ...TOKENS, command: ["node", "copy.mjs", "src/tokens/missing.txt", "gen/tokens.txt"] };

  const { regenerated, refusals } = syncStagedGenerated(repo, {}, [broken]);

  expect(regenerated).toEqual([]);
  expect(refusals).toHaveLength(1);
  expect(refusals[0]).toContain("`node copy.mjs src/tokens/missing.txt gen/tokens.txt` failed (exit 1)");
  expect(refusals[0]).toContain("ENOENT");
});

test("a co-staged row refuses a staged source without its output and admits one with it", ({ scratch }) => {
  const repo = plantRepo(scratch);
  plantFile(repo, "src/network.txt", "v2\n");
  execFixtureGit(repo, ["add", "src/network.txt"]);

  const refused = syncStagedGenerated(repo, {}, [NETWORK]).refusals;
  expect(refused).toHaveLength(1);
  expect(refused[0]).toContain("src/network.txt is staged without gen/network.txt. Run `node fetch.mjs`");

  plantFile(repo, "gen/network.txt", "V2\n");
  execFixtureGit(repo, ["add", "gen/network.txt"]);
  expect(syncStagedGenerated(repo, {}, [NETWORK])).toEqual({ regenerated: [], drift: [], refusals: [] });
});

test("an index line the regeneration rewrites for a doc the commit does not stage is reported as drift", ({ scratch }) => {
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
    sources: ["docs/items/*.md"],
    command: ["node", "index.mjs"],
    freshness: "planted",
    reportsDrift: true,
  };
  // 0002 changed on the branch without its index line; 0001 is the commit's own change.
  plantFile(repo, "docs/items/0002-b.md", "B renamed\n");
  execFixtureGit(repo, ["commit", "-qam", "drift"]);
  plantFile(repo, "docs/items/0001-a.md", "A renamed\n");
  execFixtureGit(repo, ["add", "docs/items/0001-a.md"]);

  const result = syncStagedGenerated(repo, {}, [index]);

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

test("the hook's first decision reads the index: a staged or deleted source or output before a commit, a held output after", ({ scratch }) => {
  const repo = plantRepo(scratch);
  const rows = [TOKENS, SURFACE];
  plantFile(repo, "notes.txt", "more notes\n");
  execFixtureGit(repo, ["add", "notes.txt"]);
  expect(rowsApply("pre-commit", repo, {}, rows)).toBe(false);
  expect(rowsApply("post-commit", repo, {}, rows)).toBe(false);

  execFixtureGit(repo, ["rm", "-q", "src/tokens/base.txt"]);
  expect(rowsApply("pre-commit", repo, {}, rows)).toBe(true);
  expect(rowsApply("post-commit", repo, {}, rows)).toBe(false);

  plantFile(repo, "gen/surface.txt", "HAND EDIT\n");
  execFixtureGit(repo, ["add", "gen/surface.txt"]);
  expect(rowsApply("post-commit", repo, {}, rows)).toBe(true);
});
