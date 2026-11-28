// The `pnpm unwired` verb parser through the real CLI. The scans build the graph, which reads its roots from the tree's
// knip config, so each runs over an empty planted graph tree in a second and still writes its report where its verb
// writes it.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import type { TestOptions } from "vitest";
import { z } from "zod";
import { DELIBERATE, DELIBERATE_MODULE, deliberateLabel } from "../../../tooling/src/unwired/deliberate.ts";
import { JUDGED_MODULE } from "../../../tooling/src/unwired/judged.ts";
import { JUDGED_FIELDS } from "../../../tooling/src/unwired/judged-fields.ts";
import { graphTree } from "./_planted.ts";

const MEMBER_REPORT = "reports/unwired/unwired.json";
// Each case spawns the CLI, which loads the tool's module graph: 1 to 3.5 s on a quiet box and past 5 s under load.
const SPAWNS_CLI: TestOptions = { tags: ["slow"] };

test.for([
  { spelling: "the bare verb", argv: [] },
  { spelling: "scan", argv: ["scan"] },
])("unwired $spelling runs the member scan and writes its report", SPAWNS_CLI, async ({ argv }, { runCli, plantedTree }) => {
  const root = await plantedTree(graphTree({}));
  const run = await runCli("unwired", [...argv, `--root=${root}`]);
  await expect(run).toExitWith(0);
  expect(existsSync(join(root, MEMBER_REPORT))).toBe(true);
});

// `.gitignore` covers only the checkout's own `reports/`, so a scan rooted in a package must not leave a stray there.
test("a scan rooted inside a checkout files its report under the checkout's reports", SPAWNS_CLI, async ({ runCli, plantedTree }) => {
  const tree = Object.entries(graphTree({})).map(([file, text]) => [`packages/inference/${file}`, text] as const);
  const checkout = await plantedTree({ ".git/HEAD": "ref: refs/heads/main\n", "packages/inference/package.json": "{}", ...Object.fromEntries(tree) });
  const pkg = join(checkout, "packages/inference");
  const run = await runCli("unwired", ["scan", `--root=${pkg}`]);
  await expect(run).toExitWith(0);
  expect(existsSync(join(checkout, MEMBER_REPORT))).toBe(true);
  expect(existsSync(join(pkg, "reports"))).toBe(false);
});

// Each list a scan's report writes reaches the summary line as its name and count, so no bucket, judged or stale
// entries included, hides from a rerun's one line.
function expectEveryBucket(run: { readonly stderr: string }, out: string): void {
  const report = z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(out, "utf8")));
  const buckets = Object.entries(report).flatMap(([name, value]) => (Array.isArray(value) && name !== "limits" ? [`${name}=${String(value.length)}`] : []));
  expect(buckets.map((bucket) => bucket.slice(0, bucket.indexOf("=")))).toEqual(expect.arrayContaining(["unwired", "judged", "staleJudged", "deliberate"]));
  const summary = run.stderr.split("\n").find((line) => line.startsWith("scanned=")) ?? "";
  expect(buckets.filter((bucket) => !summary.split(" ").includes(bucket))).toEqual([]);
}

// A judged entry whose row the tree no longer reports is stale: the verb names it, and fails in a root that holds the
// judged list's own module. The planted tree reports none of the fields list's rows, so every entry is stale there; a
// root without the module prints the same rows with the clean exit.
const [JUDGED_ROW = { key: "", item: 0 }] = JUDGED_FIELDS;
const STALE_JUDGED_ROW = `stale-judged\trow-gone\t${JUDGED_ROW.key}\t${String(JUDGED_ROW.item)}\n`;
const JUDGED_TREE = { [JUDGED_MODULE]: "export {};\n" };

test("unwired fields fails on a judged entry whose row is gone in the list's tree, and names it", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const out = join(scratch, "report.json");
  const run = await runCli("unwired", ["fields", `--root=${await plantedTree(graphTree(JUDGED_TREE))}`, `--out=${out}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(STALE_JUDGED_ROW);
  expectEveryBucket(run, out);
});

test("unwired fields names a gone judged row in another root and exits clean", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const run = await runCli("unwired", ["fields", `--root=${await plantedTree(graphTree({}))}`, `--out=${join(scratch, "report.json")}`]);
  await expect(run).toExitWith(EXIT.clean);
  expect(run.stdout).toContain(STALE_JUDGED_ROW);
});

// A `--files` build walks only the files under its prefix, so a row whose readers sit outside it reports as part of a
// dead home or not at all: a scoped run cannot call a judged row gone. It still names an entry under its prefix whose
// item has closed, which the planted tree's empty docs/work makes of every entry.
const CLOSED_JUDGED_ROW = `stale-judged\titem-closed\t${JUDGED_ROW.key}\t${String(JUDGED_ROW.item)}\n`;

test("unwired graph calls a judged row gone only on a whole-tree build, and names a closed item's row under its --files prefix", {
  timeout: 300_000,
}, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ ...JUDGED_TREE, "packages/a/src/kept.ts": "export const kept = 1;\n" }));
  const outside = "packages/a/";
  expect(JUDGED_FIELDS.filter(({ key }) => key.startsWith(outside))).toEqual([]);
  const graph = (...flags: string[]): ReturnType<typeof runCli> =>
    runCli("unwired", ["graph", `--root=${root}`, `--out=${join(scratch, "graph.json")}`, ...flags]);
  const elsewhere = await graph(`--files=${outside}`);
  await expect(elsewhere).toExitWith(EXIT.clean);
  expect(elsewhere.stdout).not.toContain("stale-judged\t");
  const scoped = await graph("--files=packages/");
  await expect(scoped).toExitWith(EXIT.violations);
  expect(scoped.stdout).not.toContain("stale-judged\trow-gone\t");
  expect(scoped.stdout).toContain(CLOSED_JUDGED_ROW);
  const whole = await graph();
  await expect(whole).toExitWith(EXIT.violations);
  expect(whole.stdout).toContain(STALE_JUDGED_ROW);
});

// `--files` takes a comma list of prefixes and walks their union, so a contracts member and its server reader walk in
// one scoped build: `--why` follows the member to the server read, which a contracts-only build never walks.
const CONTRACTS_NOTE = "packages/contracts/src/note.ts";
const SERVER_READ = "packages/server/src/read.ts";
const CROSS_PACKAGE = {
  [CONTRACTS_NOTE]: 'export interface Note { readonly text: string }\nexport const note: Note = { text: "n" };',
  [SERVER_READ]: 'import { note } from "../../contracts/src/note.ts";\nexport const text = (): string => note.text;',
};

test("a two-prefix --files build walks both prefixes, so a contracts member's why names its server reader", {
  timeout: 300_000,
}, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree(CROSS_PACKAGE));
  const graph = (files: string): ReturnType<typeof runCli> =>
    runCli("unwired", ["graph", `--root=${root}`, `--out=${join(scratch, "graph.json")}`, `--files=${files}`, "--why=Note.text"]);
  const why = (stderr: string): readonly string[] => stderr.split("\n").filter((line) => line.startsWith("why Note.text\t"));
  const both = await graph("packages/contracts/,packages/server/");
  expect(why(both.stderr).filter((line) => line.includes(`\t${SERVER_READ}:2\t`))).toHaveLength(1);
  expect(both.stdout).not.toContain(`member-write-only\t${CONTRACTS_NOTE}:Note.text`);
  const contracts = await graph("packages/contracts/");
  expect(why(contracts.stderr).filter((line) => line.includes(SERVER_READ))).toEqual([]);
  expect(contracts.stdout).toContain(`member-write-only\t${CONTRACTS_NOTE}:Note.text`);
});

// The deliberate list names files of the tree that holds it, so a scan fails on a stale row only in a root that holds the
// list's own module; every other planted case in this file shows the same rows printed with the clean exit. A scoped
// build judges only the rows under its prefixes.
const [DELIBERATE_ROW] = DELIBERATE.map(deliberateLabel);
const LIST_TREE = { [DELIBERATE_MODULE]: "export {};\n" };

test("a scan over the tree that holds the deliberate list fails on a stale row and names it", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree(LIST_TREE));
  const run = await runCli("unwired", ["scan", `--root=${root}`, `--out=${join(scratch, "report.json")}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(`stale-deliberate\tfile-gone\t${String(DELIBERATE_ROW)}\n`);
});

test("a scoped graph build over the list's tree fails only on a stale row under its prefixes", { timeout: 300_000 }, async ({
  runCli,
  scratch,
  plantedTree,
}) => {
  const root = await plantedTree(graphTree({ ...LIST_TREE, "packages/a/src/kept.ts": "export const kept = 1;\n" }));
  const graph = (files: string): ReturnType<typeof runCli> =>
    runCli("unwired", ["graph", `--root=${root}`, `--out=${join(scratch, "graph.json")}`, `--files=${files}`]);
  const elsewhere = await graph("packages/a/");
  await expect(elsewhere).toExitWith(EXIT.clean);
  expect(elsewhere.stdout).not.toContain("stale-deliberate\t");
  const listed = await graph("packages/a/,packages/");
  expect(listed.stdout).toContain(`stale-deliberate\tfile-gone\t${String(DELIBERATE_ROW)}\n`);
});

test("a --files list with an empty prefix is refused", SPAWNS_CLI, async ({ runCli, plantedTree }) => {
  const run = await runCli("unwired", ["graph", `--root=${await plantedTree(graphTree({}))}`, "--files=packages/a/,"]);
  await expect(run).toExitWith(EXIT.misuse);
});

test.for(["scan", "params", "shapes", "procedures", "columns"])(
  "unwired %s prints every bucket its report writes",
  SPAWNS_CLI,
  async (verb, { runCli, scratch, plantedTree }) => {
    const out = join(scratch, "report.json");
    const root = await plantedTree(graphTree({}));
    const run = await runCli("unwired", [verb, `--root=${root}`, `--out=${out}`]);
    await expect(run).toExitWith(0);
    expectEveryBucket(run, out);
  },
);

// The unions scan runs a graph session, which needs a tree the graph can build: a solution config and a knip config.
test("unwired unions prints every bucket its report writes", { timeout: 120_000 }, async ({ runCli, plantedTree, scratch }) => {
  const root = await plantedTree(
    graphTree({ "packages/a/src/mode.ts": 'export const MODES = ["on", "off"] as const;\nexport const on: (typeof MODES)[number] = "on";' }),
  );
  const out = join(scratch, "report.json");
  const run = await runCli("unwired", ["unions", `--root=${root}`, `--out=${out}`]);
  await expect(run).toExitWith(0);
  expectEveryBucket(run, out);
});

// codes runs on the reference graph, whose session reads the tree's knip config, so it runs over a planted graph tree.
test("unwired codes prints every bucket its report writes", { timeout: 120_000 }, async ({ runCli, plantedTree, scratch }) => {
  const root = await plantedTree(graphTree({}));
  const out = join(scratch, "report.json");
  const run = await runCli("unwired", ["codes", `--root=${root}`, `--out=${out}`]);
  await expect(run).toExitWith(0);
  expectEveryBucket(run, out);
});
