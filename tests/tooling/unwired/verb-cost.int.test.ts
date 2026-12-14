// Each graph verb's own compiler requests over the lens tree with its product package copied eight times: a verb settles
// its asks in a round per recursion depth across every finding, member or error, so its requests do not grow with the
// copies the way the work it judges does. A walker that asks once per node, a `batch([one])` or a `symbolsAt` inside a
// loop over errors or candidates, multiplies them and fails its bound. Lower a bound when a verb gets cheaper; never
// raise one to pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import { sitesGraph } from "../../../tooling/src/unwired/graph/scan.ts";
import type { GraphSessionReport } from "../../../tooling/src/unwired/index.ts";
import { censusGraph, FRESH_BUILD, MEMBER_BUCKETS, queryGraph, trialGraph } from "../../../tooling/src/unwired/index.ts";
import { scaledLensTree } from "./_lens-cost.ts";

const COPIES = 8;
const TIMEOUT = { timeout: 300_000 };
const quiet = (): undefined => undefined;

const VERBS = ["trial", "census", "query", "sites"] as const;
type Verb = (typeof VERBS)[number];

// The requests each verb's own work sends over the scaled tree, after its build.
const BOUNDS: Readonly<Record<Verb, number>> = {
  trial: 21,
  census: 1,
  query: 0,
  sites: 19,
};

const ASK = "packages/a/src/ask.ts";
const PRODUCT = "packages/a/src/product.ts";

const RUNS: Readonly<Record<Verb, (root: string, profile: string) => Promise<{ readonly session: GraphSessionReport }>>> = {
  trial: async (root, dir) =>
    await trialGraph(
      root,
      { buckets: ["dead", ...MEMBER_BUCKETS.filter((bucket) => bucket !== "member-validated" && bucket !== "member-read-only")], limit: null },
      quiet,
      {
        ...FRESH_BUILD,
        profile: { kinds: ["wall"], dir },
      },
    ),
  census: async (root, dir) => await censusGraph(root, { sample: null }, quiet, { ...FRESH_BUILD, profile: { kinds: ["wall"], dir } }),
  query: async (root, dir) =>
    await queryGraph(root, { query: "why", names: ["Service.idle", "Ask.file"] }, quiet, { ...FRESH_BUILD, profile: { kinds: ["wall"], dir } }),
  sites: async (root, dir) =>
    await sitesGraph(
      root,
      { root, symbols: [`${PRODUCT}#greet`], types: [`${ASK}#Ask`], files: null, inScope: [], check: null, trial: null, reconcile: null, provenance: null },
      quiet,
      { profile: { kinds: ["wall"], dir } },
    ),
};

test.for(VERBS)("%s's own compiler requests do not grow with the tree", TIMEOUT, async (verb, { plantedTree, scratch }) => {
  const root = await plantedTree(scaledLensTree(COPIES));
  // the trial's literal pass searches the tracked tree
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const { session } = await RUNS[verb](root, join(scratch, "profile"));
  expect(session.verbStats.requests, `${verb}: ${JSON.stringify(session.verbStats)}`).toBeLessThanOrEqual(BOUNDS[verb]);
});
