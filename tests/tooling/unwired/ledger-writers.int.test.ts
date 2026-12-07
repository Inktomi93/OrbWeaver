// The ledger's two writers, a whole-tree run and `pnpm unwired judge`, write each line in one key order: a run stamps its
// sightings from git and a judge reads them back through the schema, and neither order may leak into the line, or each
// writer rewrites every line the other wrote.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit, FIXTURE_GIT_IDENTITY } from "@orb/tooling/floor/git/git-fixture";
import { LEDGER_FILE, recordRun, seenAt, writeLedger } from "../../../tooling/src/unwired/ledger.ts";
import { runJudge } from "../../../tooling/src/unwired/ledger-verbs.ts";

const JUDGED = "packages/a/src/row.ts:Row.judged";
const KEPT = "packages/a/src/row.ts:Row.kept";
const quiet = (): undefined => undefined;

test("a judge after a whole-tree run rewrites only the line it judges", { timeout: 60_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({ [LEDGER_FILE]: "", "README.md": "# Planted\n" });
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
    ["add", "-A"],
    ["commit", "-qm", "planted"],
  ]) {
    execFixtureGit(root, args);
  }
  const seen = seenAt(root);
  expect(seen).not.toBeNull();
  if (seen === null) {
    return;
  }
  const rows = [JUDGED, KEPT].map((key) => ({ key, kind: "member-write-only" }));
  writeLedger(root, recordRun([], { scan: "members", complete: true, rows, seen }).entries);
  const ran = readFileSync(join(root, LEDGER_FILE), "utf8").split("\n");
  expect(runJudge([JUDGED, "--verdict=delete", "--why=planted", `--root=${root}`], quiet)).toBe(0);
  const judged = readFileSync(join(root, LEDGER_FILE), "utf8").split("\n");
  expect(judged.filter((line, at) => line !== ran[at]).map((line) => JSON.parse(line))).toEqual([expect.objectContaining({ key: JUDGED, verdict: "delete" })]);
});
