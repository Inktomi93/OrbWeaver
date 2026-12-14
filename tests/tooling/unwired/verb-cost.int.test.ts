// Each graph verb's own compiler requests over the lens tree with its product package copied eight times: a verb settles
// its asks in a round per recursion depth across every finding, member or error, so its requests do not grow with the
// copies the way the work it judges does. A walker that asks once per node, a `batch([one])` or a `symbolsAt` inside a
// loop over errors or candidates, multiplies them and fails its bound. Lower a bound when a verb gets cheaper; never
// raise one to pass.

import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import type { Node } from "@typescript/native/ast";
import { isCallExpression, isPropertyAccessExpression } from "@typescript/native/ast";
import type { GraphSessionReport } from "../../../tooling/src/unwired/index.ts";
import {
  answer,
  censusGraph,
  FRESH_BUILD,
  MEMBER_BUCKETS,
  openGraphWorld,
  providerReach,
  queryGraph,
  sendChase,
  sitesGraph,
  trialGraph,
} from "../../../tooling/src/unwired/index.ts";
import { scaledLensTree } from "./_lens-cost.ts";
import { graphTree } from "./_planted.ts";

const COPIES = 8;
const TIMEOUT = { timeout: 300_000 };
const quiet = (): undefined => undefined;

const VERBS = ["trial", "census", "query", "sites"] as const;
type Verb = (typeof VERBS)[number];

// The requests each verb's own work sends over the scaled tree, after its build.
const BOUNDS: Readonly<Record<Verb, number>> = {
  trial: 19,
  census: 1,
  query: 0,
  sites: 19,
};

const ASK = "packages/a/src/ask.ts";
const PRODUCT = "packages/a/src/product.ts";

const RUNS: Readonly<Record<Verb, (root: string, profile: string) => Promise<{ readonly session: GraphSessionReport; readonly rows: number }>>> = {
  trial: async (root, dir) => {
    const report = await trialGraph(
      root,
      { buckets: ["dead", ...MEMBER_BUCKETS.filter((bucket) => bucket !== "member-validated" && bucket !== "member-read-only")], limit: null },
      quiet,
      {
        ...FRESH_BUILD,
        profile: { kinds: ["wall"], dir },
      },
    );
    return { session: report.session, rows: report.trials.length };
  },
  census: async (root, dir) => {
    const report = await censusGraph(root, { sample: null }, quiet, { ...FRESH_BUILD, profile: { kinds: ["wall"], dir } });
    return { session: report.session, rows: report.members.asked };
  },
  query: async (root, dir) => {
    const report = await queryGraph(root, { query: "why", names: ["Service.idle", "Ask.file"] }, quiet, { ...FRESH_BUILD, profile: { kinds: ["wall"], dir } });
    return { session: report.session, rows: report.answers.reduce((sum, queryAnswer) => sum + queryAnswer.starts.length, 0) };
  },
  sites: async (root, dir) => {
    const report = await sitesGraph(
      root,
      { root, symbols: [`${PRODUCT}#greet`], types: [`${ASK}#Ask`], files: null, inScope: [], check: null, trial: null, reconcile: null, provenance: null },
      quiet,
      { profile: { kinds: ["wall"], dir } },
    );
    return { session: report.session, rows: report.targets.flatMap(({ sites }) => sites).length };
  },
};

test.for(VERBS)("%s's own compiler requests do not grow with the tree", TIMEOUT, async (verb, { plantedTree, scratch }) => {
  const root = await plantedTree(scaledLensTree(COPIES));
  // the trial's literal pass searches the tracked tree
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const { session, rows } = await RUNS[verb](root, join(scratch, "profile"));
  expect(rows, `${verb} answered no rows`).toBeGreaterThan(0);
  expect(session.verbStats.requests, `${verb}: ${JSON.stringify(session.verbStats)}`).toBeLessThanOrEqual(BOUNDS[verb]);
});

// A provider backend port every copy fills by key and takes as a parameter: a send chase into `log.info` asks for the
// member's key-writes and the interface's fills, whose references grow with the copies. Each reference's follow-up asks
// share one round, so the chase's rounds stay flat; a loop that asks per reference adds rounds with every copy.
const BACKENDS = "packages/inference/src/backends";
const PORT = [
  "export interface Log { readonly info: (message: string, fields?: unknown) => void }",
  "export interface Call { readonly prompt: string }",
  'export const ask = (log: Log, call: Call): string => { log.info("asking", call); return call.prompt; };',
].join("\n");
const filler = (at: number): string =>
  [
    'import type { Log } from "./port.ts";',
    'import { ask } from "./port.ts";',
    `const sink${String(at)} = (message: string, fields?: unknown): void => { void message; void fields; };`,
    `export const log${String(at)}: Log = { info: sink${String(at)} };`,
    `export const asked${String(at)} = ask(log${String(at)}, { prompt: "p" });`,
  ].join("\n");
const providerTree = (copies: number): Record<string, string> =>
  graphTree({
    [`${BACKENDS}/port.ts`]: PORT,
    ...Object.fromEntries(Array.from({ length: copies }, (_, at) => [`${BACKENDS}/fill${String(at)}.ts`, filler(at)])),
  });

// The rounds one send chase of `call`, handed to `log.info`, and the provider reach of the backends cost the world.
function chaseRounds(root: string): number {
  using world = openGraphWorld(root);
  const port = world.source(`${BACKENDS}/port.ts`);
  let sent: Node | undefined;
  const visit = (node: Node): void => {
    if (isCallExpression(node) && isPropertyAccessExpression(node.expression) && node.expression.name.text === "info") {
      sent = node.arguments[1];
    }
    node.forEachChild(visit);
  };
  port?.forEachChild(visit);
  if (sent === undefined) {
    throw new Error("the planted port sends no value to log.info");
  }
  const before = world.stats.rounds;
  const value = sent;
  world.batch([
    sendChase(world, value, {
      doors: {
        sendOf: () => answer(false),
      },
      count: () => undefined,
    }),
  ]);
  providerReach(world, new Set(world.files.map((source) => world.fileOfSource(source))));
  return world.stats.rounds - before;
}

test("a send chase through a port's fills asks in rounds that do not grow with the fills", TIMEOUT, async ({ plantedTree }) => {
  const one = chaseRounds(await plantedTree(providerTree(1)));
  const many = chaseRounds(await plantedTree(providerTree(COPIES)));
  expect(one).toBeGreaterThan(0);
  expect({ one, many }).toEqual({ one, many: one });
});
