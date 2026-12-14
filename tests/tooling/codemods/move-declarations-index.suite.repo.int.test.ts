// `move-declarations` run over a git work tree: a source the move leaves empty leaves the index with the tree, so a
// check that walks `git ls-files` after the run never reads a path that is gone.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";

const ROOT = join(import.meta.dirname, "../../..");
const CODEMOD_BIN = join(ROOT, "node_modules/.bin/codemod");
const WORKFLOW = join(ROOT, "tooling/src/codemods/move-declarations");
// a case whose one source file empties: every declaration in it moves
const CASE_INPUT = join(WORKFLOW, "tests-crossfile/header-travels/input");
const EMPTIED = "packages/a/src/engine.ts";
const DESTINATION = "packages/a/src/other.ts";

test("a source the move empties is deleted from the index, not only the tree", { timeout: 60_000 }, () => {
  const repo = mkdtempSync(join(tmpdir(), "move-declarations-index-"));
  try {
    cpSync(CASE_INPUT, repo, { recursive: true });
    for (const args of [
      ["init", "-q"],
      ["config", "user.email", "probe@example.com"],
      ["config", "user.name", "probe"],
      ["add", "-A"],
      ["commit", "-qm", "base"],
    ]) {
      execFixtureGit(repo, args);
    }
    const run = spawnSync(CODEMOD_BIN, ["--disable-analytics", "workflow", "run", "-w", WORKFLOW, "-t", repo, "--no-interactive", "--allow-dirty"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
    // the control: the move ran, so the source is gone from the tree and its declarations reached the destination
    expect(existsSync(join(repo, EMPTIED))).toBe(false);
    expect(existsSync(join(repo, DESTINATION))).toBe(true);
    const listed = execFixtureGit(repo, ["ls-files", "-z"]).split("\0");
    expect(listed).not.toContain(EMPTIED);
    expect(execFixtureGit(repo, ["status", "--porcelain", "--", EMPTIED])).toBe(`D  ${EMPTIED}\n`);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
