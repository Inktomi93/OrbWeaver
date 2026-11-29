// The `pnpm unwired` verb parser through the real CLI. The scans build the graph, which reads its roots from the tree's
// knip config, so each runs over an empty planted graph tree in a second and still writes its report where its verb
// writes it.
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import { execFixtureGit, FIXTURE_GIT_IDENTITY } from "@orb/tooling/floor/git/git-fixture";
import type { TestOptions } from "vitest";
import { z } from "zod";
import type { Ledger } from "../../../tooling/src/unwired/ledger.ts";
import { coverKey, LEDGER_FILE, readLedger } from "../../../tooling/src/unwired/ledger.ts";
import { cover, graphTree, itemRow, JUDGED_WORK, OPEN_ITEM } from "./_planted.ts";

const MEMBER_REPORT = "reports/unwired/unwired.json";
// Where a run keeps its report by commit: the XDG state home, pointed at scratch so a case never writes the real one.
const STATE_HOME = "XDG_STATE_HOME";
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

// The ledger file a planted tree holds, one entry per line as the tool writes it.
const ledgerFile = (entries: Ledger): Record<string, string> => ({ [LEDGER_FILE]: entries.map((entry) => `${JSON.stringify(entry)}\n`).join("") });

// A member written and never read: the member scan reports it, so a verdict on its key has a row to sit on.
const NOTE = "packages/a/src/note.ts";
const NOTE_KEY = `${NOTE}:Note.text`;
const NOTE_SOURCE = 'export interface Note { readonly text: string }\nexport const note: Note = { text: "n" };\n';
// An item the planted tree's docs/work does not hold, so it reads as closed.
const CLOSED_ITEM = 4199;
const CLOSED_ROW = `stale-judged\titem-closed\t${NOTE_KEY}\t${String(CLOSED_ITEM)}\n`;

test("unwired fields fails on a verdict whose item closed while its row still reports, and names it", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const out = join(scratch, "report.json");
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...ledgerFile([itemRow("members", NOTE_KEY, CLOSED_ITEM)]) }));
  const run = await runCli("unwired", ["fields", `--root=${root}`, `--out=${out}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(CLOSED_ROW);
  expectEveryBucket(run, out);
  // the control: with the item open the verdict holds and the run is clean
  const open = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  const held = await runCli("unwired", ["fields", `--root=${open}`, `--out=${out}`]);
  await expect(held).toExitWith(EXIT.clean);
  expect(held.stdout).not.toContain("stale-judged\t");
});

// A `--files` build walks only the files under its prefix, so it names a closed item's verdict only under its prefix.
test("unwired graph names a closed item's verdict only under its --files prefix", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(
    graphTree({ [NOTE]: NOTE_SOURCE, "packages/b/src/kept.ts": "export const kept = 1;\n", ...ledgerFile([itemRow("members", NOTE_KEY, CLOSED_ITEM)]) }),
  );
  const graph = (...flags: string[]): ReturnType<typeof runCli> =>
    runCli("unwired", ["graph", `--root=${root}`, `--out=${join(scratch, "graph.json")}`, ...flags]);
  const elsewhere = await graph("--files=packages/b/");
  await expect(elsewhere).toExitWith(EXIT.clean);
  expect(elsewhere.stdout).not.toContain("stale-judged\t");
  const scoped = await graph("--files=packages/a/");
  await expect(scoped).toExitWith(EXIT.violations);
  expect(scoped.stdout).toContain(CLOSED_ROW);
});

// A whole-tree run of a committed tree keeps its report under the state directory by commit and records every row in
// the tree's ledger; a renamed file's reviewed row carries its verdict to its new key, and `review` and `diff` read the
// result back.
test("a whole-tree run records the ledger, a moved row keeps its verdict, and review and diff report it", { timeout: 300_000 }, async ({
  runCli,
  scratch,
  plantedTree,
}) => {
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  const env = { [STATE_HOME]: join(scratch, "state") };
  const commit = (message: string): string => {
    execFixtureGit(root, ["add", "-A"]);
    execFixtureGit(root, ["commit", "-qm", message]);
    return execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  };
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
  ]) {
    execFixtureGit(root, args);
  }
  const first = commit("first");
  const graph = (): ReturnType<typeof runCli> => runCli("unwired", ["graph", `--root=${root}`, `--out=${join(scratch, "graph.json")}`], { env });
  const before = await graph();
  await expect(before).toExitWith(EXIT.clean);
  expect(existsSync(join(scratch, "state/orbweaver/unwired", first, "graph.json"))).toBe(true);
  const seen = readLedger(root).find((entry) => entry.key === NOTE_KEY);
  expect(seen).toMatchObject({ verdict: "item", item: OPEN_ITEM, lastSeen: { commit: first }, gone: null });
  mkdirSync(join(root, "packages/a/src/notes"));
  renameSync(join(root, NOTE), join(root, "packages/a/src/notes/note.ts"));
  const moved = "packages/a/src/notes/note.ts:Note.text";
  const second = commit("move");
  const after = await graph();
  await expect(after).toExitWith(EXIT.clean);
  expect(after.stdout).toContain(`moved\tmembers\t${NOTE_KEY}\t${moved}\n`);
  const ledger = new Map(readLedger(root).map((entry) => [entry.key, entry]));
  expect(ledger.get(moved)).toMatchObject({ verdict: "item", item: OPEN_ITEM, lastSeen: { commit: second }, gone: null });
  expect(ledger.get(NOTE_KEY)).toMatchObject({ verdict: "item", gone: { commit: second, movedTo: moved } });
  const reviewed = await runCli("unwired", ["review", "members", `--root=${root}`]);
  await expect(reviewed).toExitWith(EXIT.clean);
  expect(reviewed.stderr).toMatch(/^members: unreviewed=\d+ item=1 /mu);
  expect(reviewed.stderr).toContain(" gone=1\n");
  const diff = await runCli("unwired", ["diff", first, second, "graph", `--root=${root}`], { env });
  await expect(diff).toExitWith(EXIT.clean);
  expect(diff.stdout).toContain(`moved\tgraph\tmembers\t${NOTE_KEY}\t${moved}\n`);
  expect(diff.stderr).toMatch(/^graph [0-9a-f]{12}\.\.[0-9a-f]{12}: added=\d+ cleared=\d+ moved=[1-9]/mu);
  // the control: an uncommitted root resolves no commit, so the ledger stays as it was and nothing is kept
  const loose = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  await runCli("unwired", ["graph", `--root=${loose}`, `--out=${join(scratch, "loose.json")}`], { env });
  expect(readLedger(loose)).toEqual([itemRow("members", NOTE_KEY, OPEN_ITEM)]);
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

// A cover names files of the tree whose ledger holds it, so a scan fails on a stale cover; a scoped build judges only the
// covers under its prefixes.
const GONE_COVER = coverKey("packages/z/src/gone.ts", "Gone", null);
const COVER_TREE = ledgerFile([cover(GONE_COVER, "D266: a planted reason")]);

test("a scan over a tree whose ledger holds a stale cover fails and names it", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree(COVER_TREE));
  const run = await runCli("unwired", ["scan", `--root=${root}`, `--out=${join(scratch, "report.json")}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(`stale-deliberate\tfile-gone\t${GONE_COVER}\n`);
});

test("a scoped graph build fails only on a stale cover under its prefixes", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ ...COVER_TREE, "packages/a/src/kept.ts": "export const kept = 1;\n" }));
  const graph = (files: string): ReturnType<typeof runCli> =>
    runCli("unwired", ["graph", `--root=${root}`, `--out=${join(scratch, "graph.json")}`, `--files=${files}`]);
  const elsewhere = await graph("packages/a/");
  await expect(elsewhere).toExitWith(EXIT.clean);
  expect(elsewhere.stdout).not.toContain("stale-deliberate\t");
  const listed = await graph("packages/a/,packages/");
  expect(listed.stdout).toContain(`stale-deliberate\tfile-gone\t${GONE_COVER}\n`);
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
