// `pnpm unwired deliberate-stale` over the repository's own deliberate list: a stale row fails the verb by name, a
// partial run that cannot judge an entry says so with its own exit code, and the list as it stands passes.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import { runGit } from "@orb/tooling/floor/git/git";
import type { TestOptions } from "vitest";
import type { DeliberateRun } from "../../../tooling/src/unwired/deliberate.ts";
import { DELIBERATE, deliberateLabel } from "../../../tooling/src/unwired/deliberate.ts";

const ROOT = join(import.meta.dirname, "../../..");
// Each case spawns the CLI, which loads the tool's module graph and parses the listed files in a compiler process.
const SPAWNS_CLI: TestOptions = { tags: ["slow"] };
const LABELS = DELIBERATE.map(deliberateLabel);
const [IDLE = ""] = LABELS;

// A consumer report as a scan of the repository at its HEAD writes it, applying `applied`.
function report(scratch: string, name: string, applied: readonly string[]): string {
  const head = runGit(ROOT, ["rev-parse", "HEAD"]).stdout.trim();
  const path = join(scratch, name);
  writeFileSync(path, JSON.stringify({ deliberateRun: { root: ROOT, head, applied } satisfies DeliberateRun }));
  return path;
}

test("an entry the tree no longer declares fails the verb and is named", SPAWNS_CLI, async ({ runCli, plantedTree }) => {
  const root = await plantedTree({ "README.md": "# A tree that declares none of the listed homes\n" });
  const run = await runCli("unwired", ["deliberate-stale", `--root=${root}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(`stale-deliberate\tfile-gone\t${IDLE}\n`);
});

test("the list passes when every report qualifies and applies every entry", SPAWNS_CLI, async ({ runCli, scratch }) => {
  const run = await runCli("unwired", ["deliberate-stale", `--root=${ROOT}`, `--reports=${report(scratch, "all.json", LABELS)}`]);
  await expect(run).toExitWith(EXIT.clean);
  expect(run.stdout).toBe("");
});

test("an entry no qualifying report applied fails the verb once every report qualifies", SPAWNS_CLI, async ({ runCli, scratch }) => {
  const run = await runCli("unwired", ["deliberate-stale", `--root=${ROOT}`, `--reports=${report(scratch, "most.json", LABELS.slice(1))}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toBe(`stale-deliberate\texcuses-nothing\t${IDLE}\n`);
});

test("a partial run leaves an unapplied entry unjudged, names the skipped report, and is no verdict", SPAWNS_CLI, async ({ runCli, scratch }) => {
  const missing = join(scratch, "absent.json");
  const run = await runCli("unwired", ["deliberate-stale", `--root=${ROOT}`, `--reports=${report(scratch, "most.json", LABELS.slice(1))},${missing}`]);
  await expect(run).toExitWith(EXIT.toolError);
  expect(run.stdout).toBe(`unjudged\t${IDLE}\nskipped\tno-run\t${missing}\n`);
});
