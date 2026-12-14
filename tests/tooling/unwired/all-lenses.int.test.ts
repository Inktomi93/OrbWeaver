// `pnpm unwired all` (tooling/src/unwired/graph/scan.ts allGraph): one build with every lens's sites kept gives each
// lens the rows its own verb gives, and each lens reports a row to compare. What a build keeps must change no row: a
// schema file's own read of its column, which the columns lens's declaring home drops and every other lens counts, and
// a shipped build script's read, which the analysis credits as the product's whatever sites the build kept (D357).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { z } from "zod";
import { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, runBrandFlow } from "../../../tooling/src/brand-flow/index.ts";
import { EXIT } from "../../../tooling/src/floor/cli/exit-contract.ts";
import type { LensName } from "../../../tooling/src/unwired/index.ts";
import { allGraph, codesGraph, cssGraph, domGraph, LENSES, runUnwired, scanGraph, trialGraph } from "../../../tooling/src/unwired/index.ts";
import { coverKey, LEDGER_FILE } from "../../../tooling/src/unwired/ledger.ts";
import { NativeWorld } from "../../../tooling/src/unwired/native.ts";
import { LENS_TREE } from "./_lens-cost.ts";
import { cover, graphTree, LIB, labelsIn, lensReport, plantedKnip, WORLD } from "./_planted.ts";

// Each lens's report, its session record aside: the session names how the build ran, which differs by design.
const rows = (report: object): unknown => JSON.parse(JSON.stringify({ ...report, session: undefined }));

test("each lens gives the same rows over the one shared build as it gives asked alone", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LENS_TREE);
  const log = (): undefined => undefined;
  const ask = { root, ledger: [], log };
  const all = await allGraph(ask, LENSES);
  const alone: { readonly [L in LensName]: () => Promise<object> } = {
    scan: () => lensReport("scan", root),
    fields: () => lensReport("fields", root),
    graph: () => scanGraph(root, log),
    params: () => lensReport("params", root),
    unions: () => lensReport("unions", root),
    shapes: () => lensReport("shapes", root),
    procedures: () => lensReport("procedures", root),
    columns: () => lensReport("columns", root),
    codes: () => codesGraph(root, { root, ledger: [] }, log),
    css: () => cssGraph(root, log),
    dom: () => domGraph(root, log),
    "optional-pairs": () => lensReport("optional-pairs", root),
    "brand-flow": () => lensReport("brand-flow", root),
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

// The verb runs exactly the asked lenses on one build and writes each report where that lens's report lives; the scan
// verbs it replaced, and the bare invocation that ran the member scan, are refused.
test("`all --lenses` runs exactly the asked lenses and writes each one's report", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LENS_TREE);
  const written = (out: string): unknown => rows(z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(join(root, out), "utf8"))));
  expect(await runUnwired(["all", "--lenses=columns,params", `--root=${root}`])).toBe(0);
  expect(written("reports/unwired/columns.json")).toMatchObject({ unwired: [expect.objectContaining({ member: "slug" })] });
  expect(existsSync(join(root, "reports/unwired/params.json"))).toBe(true);
  // the control: a lens not asked writes nothing
  expect(existsSync(join(root, "reports/unwired/fields.json"))).toBe(false);
  await expect(async () => await runUnwired(["all", "--lenses=nope", `--root=${root}`])).rejects.toThrow("--lenses=nope");
  // --out-dir moves every report the asked lenses write, sidecars with them, and leaves the default home alone
  const outDir = join(root, "elsewhere");
  expect(await runUnwired(["all", "--lenses=shapes", `--root=${root}`, `--out-dir=${outDir}`])).toBe(0);
  expect([existsSync(join(outDir, "shapes.json")), existsSync(join(outDir, "contracts-function-moves.json"))]).toEqual([true, true]);
  expect(existsSync(join(root, "reports/unwired/shapes.json"))).toBe(false);
  for (const verb of ["scan", "fields", "params", "unions", "shapes", "procedures", "columns"]) {
    await expect(async () => await runUnwired([verb, `--root=${root}`]), verb).rejects.toThrow(`${verb}: unknown argument`);
  }
  await expect(async () => await runUnwired([`--root=${root}`])).rejects.toThrow("unknown argument");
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

// Lenses that read the merged program alone run in a session that builds no graph: its build costs the world only the
// open and the walk, where a graph lens's build asks the compiler for every reference.
test("`all` builds no graph when no asked lens reads one", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(LENS_TREE);
  const ask = { root, ledger: [], log: (): undefined => undefined };
  const alone = await allGraph(ask, ["shapes", "unions"]);
  const built = await allGraph(ask, ["shapes", "unions", "columns"]);
  expect(alone.session.buildStats.batches).toBeLessThan(built.session.buildStats.batches);
  // the control: the world-only session still ran both lenses
  expect(Object.keys(alone.reports).toSorted()).toEqual(["shapes", "unions"]);
});

// A cover over a home the planted product file does not declare: stale, and only a parse of that file can say so.
const GONE_HOME = coverKey("packages/a/src/product.ts", "NoSuchHome", null);

// Run `run` with every `NativeWorld.readTexts` parse and every stdout line counted; both are restored after.
async function countedRun(run: () => Promise<number>): Promise<{ readonly exit: number; readonly parses: number; readonly stdout: string }> {
  const parse = NativeWorld.readTexts;
  const write = process.stdout.write.bind(process.stdout);
  let parses = 0;
  let stdout = "";
  Reflect.set(NativeWorld, "readTexts", (...args: Parameters<typeof parse>) => {
    parses += 1;
    return parse.apply(NativeWorld, args);
  });
  Reflect.set(process.stdout, "write", (chunk: string | Uint8Array): boolean => {
    stdout += String(chunk);
    return true;
  });
  try {
    return { exit: await run(), parses, stdout };
  } finally {
    Reflect.set(NativeWorld, "readTexts", parse);
    Reflect.set(process.stdout, "write", write);
  }
}

// Under `all`, the stale covers are found once from the one ledger read, and every lens that reports them prints them
// as it does run alone: one line per lens, and the run fails on them.
test("`all` finds the stale covers once and each scan lens still names them", { timeout: 300_000 }, async ({ plantedTree, scratch }) => {
  const root = await plantedTree({ ...LENS_TREE, [LEDGER_FILE]: `${JSON.stringify(cover(GONE_HOME, "D266: a planted reason"))}\n` });
  const lenses = ["columns", "params", "scan"];
  const run = await countedRun(async () => await runUnwired(["all", `--lenses=${lenses.join(",")}`, `--root=${root}`, `--out-dir=${scratch}`]));
  expect(run.exit).toBe(EXIT.violations);
  expect(run.stdout.split("\n").filter((line) => line === `stale-deliberate\thome-gone\t${GONE_HOME}`)).toHaveLength(lenses.length);
  expect(run.parses).toBe(1);
});
