// `pnpm unwired all --profile` with the brand lenses through the spawned CLI over a planted tree: the brand-flow and optional-pairs lenses run
// on one reference graph session, so the run prints one session's profile lines, with one build and the merged
// program's compiler among the peaks. A multi-kind profile adds the compiler's profiles and Node's heap by allocating
// function, a bare `--profile` stays wall-only, and a kind outside the tuple is refused before any world opens.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "../../../tooling/src/floor/cli/exit-contract.ts";
import { MERGED_CONFIG } from "../../../tooling/src/unwired/engine/worlds.ts";
import { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, PROFILES } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "../unwired/_planted.ts";

const TREE = graphTree({
  "packages/a/src/ids.ts": "export type Branded<B extends string> = string & { readonly brand: B };\nexport const id = (raw: string): string => raw;",
});
const RUN = { timeout: 180_000 };
const BRAND_LENSES = `--lenses=${BRAND_FLOW_LENSES.join(",")}`;
// Where an `all` run given --out-dir writes its profiles, inside that directory.
const PROFILE_DIR = "graph.profile";

const escaped = (text: string): string => text.replaceAll(/[.()]/gu, "\\$&");
const linesOf = (stderr: string, prefix: string): string[] => stderr.split("\n").filter((line) => line.startsWith(prefix));

// The memory line of a run whose one compiler is the merged program's, opened with the build: no world opened apart.
const ONE_COMPILER = new RegExp(`compiler-peaks ${escaped(MERGED_CONFIG)}\\(pid \\d+, open\\)=[1-9]\\d*MB combined sampled=\\d+MB bound=[1-9]\\d*MB$`, "u");

// The file a `profile <kind> <path>: …` line names.
const pathsOf = (found: readonly string[], word: number): string[] => found.map((line) => line.split(" ")[word]?.replace(/:$/u, "") ?? "");

test("a multi-kind profile measures one session: one build, the merged compiler's peak and its profiles", RUN, async ({ plantedTree, runCli, scratch }) => {
  const root = await plantedTree(TREE);
  const out = join(scratch, "out");
  const result = await runCli("unwired", ["all", BRAND_LENSES, `--root=${root}`, `--out-dir=${out}`, `--profile=${PROFILES.join(",")}`], {
    timeoutMs: RUN.timeout,
  });
  await expect(result).toExitWith(EXIT.clean);
  const phases = linesOf(result.stderr, "profile phases ");
  // one session: one build's walk, and the lenses' analysis after it
  expect(phases).toHaveLength(1);
  expect(phases[0]).toMatch(/ open=\d+ms walk=[1-9]\d*ms .* analyse=\d+ms /u);
  expect(linesOf(result.stderr, "profile memory ")).toEqual([expect.stringMatching(ONE_COMPILER)]);
  const files = [
    ...pathsOf([...linesOf(result.stderr, "profile cpu /"), ...linesOf(result.stderr, "profile heap /")], 2),
    ...pathsOf(linesOf(result.stderr, "profile node heap "), 3),
  ];
  // a cpu and a heap profile of the compiler, and one Node heap profile
  expect(files).toHaveLength(3);
  for (const path of files) {
    expect(path.startsWith(join(out, PROFILE_DIR))).toBe(true);
    expect(existsSync(path)).toBe(true);
  }
  expect(existsSync(join(out, "brand-flow.json"))).toBe(true);
});

// `all` runs the brand lenses beside the graph lenses on its one build: one session's phases, one compiler.
test("`unwired all` with the brand lenses profiles one build", RUN, async ({ plantedTree, runCli }) => {
  const root = await plantedTree(TREE);
  const result = await runCli("unwired", ["all", "--lenses=columns,params,brand-flow,optional-pairs", `--root=${root}`, "--profile"], {
    timeoutMs: RUN.timeout,
  });
  await expect(result).toExitWith(EXIT.clean);
  expect(linesOf(result.stderr, "profile phases ")).toEqual([expect.stringMatching(/ walk=[1-9]\d*ms /u)]);
  expect(linesOf(result.stderr, "profile memory ")).toEqual([expect.stringMatching(ONE_COMPILER)]);
  expect(existsSync(join(root, BRAND_FLOW_OUT, "brand-flow.json"))).toBe(true);
});

test("a bare profile measures wall time alone, and a kind outside the tuple is refused", RUN, async ({ plantedTree, runCli, scratch }) => {
  const root = await plantedTree(TREE);
  const base = ["all", BRAND_LENSES, `--root=${root}`, `--out-dir=${join(scratch, "out")}`];
  const wall = await runCli("unwired", [...base, "--profile"], { timeoutMs: RUN.timeout });
  await expect(wall).toExitWith(EXIT.clean);
  expect(linesOf(wall.stderr, "profile memory ")).toHaveLength(1);
  expect(linesOf(wall.stderr, "profile heap ")).toEqual([]);
  expect(linesOf(wall.stderr, "profile node heap ")).toEqual([]);
  const refused = await runCli("unwired", [...base, "--profile=wall,leak"]);
  await expect(refused).toExitWith(EXIT.misuse);
  expect(refused.stderr).toContain("--profile=leak");
  expect(nonEmpty(refused.stderr.split("\n")).filter((line) => line.startsWith("profile "))).toEqual([]);
});
