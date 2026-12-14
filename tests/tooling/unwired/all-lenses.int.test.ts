// `pnpm unwired all` (tooling/src/unwired/graph/scan.ts allGraph): one build with every lens's sites kept gives each
// lens the rows its own verb gives, and each lens reports a row to compare. What a build keeps must change no row: a
// schema file's own read of its column, which the columns lens's declaring home drops and every other lens counts, and
// a shipped build script's read, which the analysis credits as the product's whatever sites the build kept (D357).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { z } from "zod";
import { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, runBrandFlow } from "../../../tooling/src/brand-flow/index.ts";
import type { LensName } from "../../../tooling/src/unwired/index.ts";
import {
  allGraph,
  codesGraph,
  columnsGraph,
  cssGraph,
  domGraph,
  fieldsGraph,
  LENSES,
  memberScanGraph,
  optionalPairsGraph,
  paramsGraph,
  proceduresGraph,
  runUnwired,
  scanGraph,
  shapesGraph,
  trialGraph,
  unionsGraph,
} from "../../../tooling/src/unwired/index.ts";
import { LENS_TREE } from "./_lens-cost.ts";
import { graphTree, LIB, labelsIn, plantedKnip, WORLD } from "./_planted.ts";

// Each lens's report, its session record aside: the session names how the build ran, which differs by design.
const rows = (report: object): unknown => JSON.parse(JSON.stringify({ ...report, session: undefined }));

test("each lens gives the same rows over the one shared build as its own verb gives", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LENS_TREE);
  const log = (): undefined => undefined;
  const ask = { root, ledger: [], log };
  const all = await allGraph(ask, LENSES);
  const alone: { readonly [L in LensName]: () => Promise<object> } = {
    scan: () => memberScanGraph(root, { ledger: [] }, log),
    fields: () => fieldsGraph(root, { ledger: [] }, log),
    graph: () => scanGraph(root, log),
    params: () => paramsGraph({ root, ledger: [] }, log),
    unions: () => unionsGraph(root, { ledger: [] }, log),
    shapes: () => shapesGraph({ root, ledger: [] }, log),
    procedures: () => proceduresGraph({ root, ledger: [] }, log),
    columns: () => columnsGraph({ root, ledger: [] }, log),
    codes: () => codesGraph(root, { root, ledger: [] }, log),
    css: () => cssGraph(root, log),
    dom: () => domGraph(root, log),
    "optional-pairs": () => optionalPairsGraph(root, log),
    "brand-flow": async () => (await allGraph(ask, ["brand-flow"])).reports["brand-flow"] ?? {},
  };
  for (const name of LENSES) {
    const shared = all.reports[name];
    expect(shared, name).toBeDefined();
    expect(rows(shared ?? {}), name).toEqual(rows(await alone[name]()));
  }
  // the controls: each graph lens has a planted row to compare
  expect(all.reports.columns?.unwired.map(({ member, kind }) => `${member} ${kind}`)).toEqual(["slug never-read"]);
  expect(all.reports.params?.unwired.length).toBeGreaterThan(0);
  expect(all.reports.scan?.unwired.map(({ home, member }) => `${home}.${member}`)).toEqual(["Service.idle"]);
  expect(all.reports.procedures?.unwired.map(({ member }) => member)).toEqual(["idle"]);
  expect(all.reports.codes?.unwired.map(({ kind, member }) => `${kind} ${member}`).toSorted()).toEqual(["unhandled op_found", "unthrown op_idle"]);
  expect(all.reports["brand-flow"]?.widens.map(({ slot }) => slot.name)).toEqual(["plain(chatId)"]);
  expect(all.reports["optional-pairs"]?.optionalAlternatives.length).toBeGreaterThan(0);
  expect(Object.keys(all.lensTimes).toSorted()).toEqual([...LENSES].toSorted());
});

// The verb writes each asked lens's report where its own verb writes it, with the same rows.
test("`all --lenses` writes each asked lens's report as its own verb writes it", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LENS_TREE);
  const written = (out: string): unknown => rows(z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(join(root, out), "utf8"))));
  expect(await runUnwired(["all", "--lenses=columns,params", `--root=${root}`])).toBe(0);
  const shared = { columns: written("reports/unwired/columns.json"), params: written("reports/unwired/params.json") };
  expect(await runUnwired(["columns", `--root=${root}`])).toBe(0);
  expect(await runUnwired(["params", `--root=${root}`])).toBe(0);
  expect(shared).toEqual({ columns: written("reports/unwired/columns.json"), params: written("reports/unwired/params.json") });
  await expect(async () => await runUnwired(["all", "--lenses=nope", `--root=${root}`])).rejects.toThrow("--lenses=nope");
});

// The brand-flow reports `all` writes from its shared build are the ones `pnpm brand-flow` writes from its own, file for
// file; one brand lens without the other writes no half report.
test("`all` writes the brand-flow reports as `pnpm brand-flow` writes them", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LENS_TREE);
  const files = ["brand-flow.json", "optional-summary.json", "brand-flow.md"];
  const written = (): readonly string[] => files.map((file) => readFileSync(join(root, BRAND_FLOW_OUT, file), "utf8"));
  expect(await runUnwired(["all", `--lenses=columns,${BRAND_FLOW_LENSES.join(",")}`, `--root=${root}`])).toBe(0);
  const shared = written();
  expect(await runBrandFlow([`--root=${root}`])).toBe(0);
  expect(shared).toEqual(written());
  // the control: the report carries the planted widen and an optional pair
  expect(shared[0]).toContain('"plain(chatId)"');
  expect(z.object({ pairs: z.number() }).parse(JSON.parse(shared[1] ?? "")).pairs).toBeGreaterThan(0);
  await expect(async () => await runUnwired(["all", "--lenses=brand-flow", `--root=${root}`])).rejects.toThrow("--lenses=brand-flow");
});

// A shipped build script outside the product's sources reads `Built.label`; the product reads neither member. The read
// is the product's (D357) in a build that keeps member sites and in the trial's build, which keeps none.
const BUILT = "packages/a/src/built.ts";
const BUILD_TREE = graphTree({
  [WORLD]: plantedTsconfig({ lib: LIB, include: ["../*/src", "*.ts"] }),
  "knip.ts": plantedKnip({
    workspaces: { "packages/a": { entry: ["src/**/*.ts!", "build.ts!"], project: ["src/**/*.ts!", "*.ts"], ignoreIssues: { "src/**/*.ts": ["exports"] } } },
  }),
  [BUILT]: 'export interface Built { readonly label: string; readonly spare: string }\nexport const built: Built = { label: "l", spare: "s" };',
  "packages/a/build.ts": 'import { built } from "./src/built.ts";\nexport const banner = built.label;',
});

test("a shipped build script's read is credited whatever sites the build keeps", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(BUILD_TREE);
  const log = (): undefined => undefined;
  // the control: the unread twin reports in both builds
  expect(labelsIn(await scanGraph(root, log), "member-write-only", BUILT)).toEqual(["Built.spare"]);
  const trial = await trialGraph(root, { buckets: ["member-write-only"], limit: null }, log);
  expect(trial.trials.map(({ label }) => label)).toEqual([`${BUILT}:Built.spare`]);
});
