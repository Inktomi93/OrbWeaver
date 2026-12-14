// The `pnpm unwired` verb parser through the real CLI. The scans build the graph, which reads its roots from the tree's
// knip config, so each runs over an empty planted graph tree in a second and still writes its report where its lens
// writes it.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import { EXIT } from "@orb/tooling/floor/cli/exit-contract";
import { execFixtureGit, FIXTURE_GIT_IDENTITY } from "@orb/tooling/floor/git/git-fixture";
import type { TestOptions } from "vitest";
import { z } from "zod";
import type { Ledger } from "../../../tooling/src/unwired/index.ts";
import { LEDGER_FILE, readLedger } from "../../../tooling/src/unwired/index.ts";
import { cover, graphTree, itemRow, JUDGED_WORK, OPEN_ITEM } from "./_planted.ts";

const MEMBER_REPORT = "reports/unwired/unwired.json";
// The file a scan lens writes its report to: the member scan's is `unwired.json`, every other lens's carries its name.
const reportOf = (lens: string): string => (lens === "scan" ? basename(MEMBER_REPORT) : `${lens}.json`);
// Where a run keeps its report by commit: the XDG state home, pointed at scratch so a case never writes the real one.
const STATE_HOME = "XDG_STATE_HOME";
// Each case spawns the CLI, which loads the tool's module graph: 1 to 3.5 s on a quiet box and past 5 s under load.
const SPAWNS_CLI: TestOptions = { tags: ["slow"] };

test(
  "unwired all --lenses=scan runs the member scan and writes its report; the bare verb and the scan verb are gone",
  SPAWNS_CLI,
  async ({ runCli, plantedTree }) => {
    const root = await plantedTree(graphTree({}));
    for (const gone of [[], ["scan"]]) {
      await expect(await runCli("unwired", [...gone, `--root=${root}`])).toExitWith(EXIT.misuse);
    }
    expect(existsSync(join(root, MEMBER_REPORT))).toBe(false);
    await expect(await runCli("unwired", ["all", "--lenses=scan", `--root=${root}`])).toExitWith(0);
    expect(existsSync(join(root, MEMBER_REPORT))).toBe(true);
  },
);

// `.gitignore` covers only the checkout's own `reports/`, so a scan rooted in a package must not leave a stray there.
test("a scan rooted inside a checkout files its report under the checkout's reports", SPAWNS_CLI, async ({ runCli, plantedTree }) => {
  const tree = Object.entries(graphTree({})).map(([file, text]) => [`packages/inference/${file}`, text] as const);
  const checkout = await plantedTree({ ".git/HEAD": "ref: refs/heads/main\n", "packages/inference/package.json": "{}", ...Object.fromEntries(tree) });
  const pkg = join(checkout, "packages/inference");
  const run = await runCli("unwired", ["all", "--lenses=scan", `--root=${pkg}`]);
  await expect(run).toExitWith(0);
  expect(existsSync(join(checkout, MEMBER_REPORT))).toBe(true);
  expect(existsSync(join(pkg, "reports"))).toBe(false);
});

// Each list a scan's report writes reaches the summary line as its name and count, so no bucket, judged or stale
// entries included, hides from a rerun's one line.
function expectEveryBucket(run: { readonly stderr: string }, out: string): void {
  const report = z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(out, "utf8")));
  const buckets = Object.entries(report).flatMap(([name, value]) => (Array.isArray(value) && name !== "limits" ? [`${name}=${String(value.length)}`] : []));
  expect(buckets.map((bucket) => bucket.slice(0, bucket.indexOf("=")))).toEqual(expect.arrayContaining(["unwired", "judged", "rejudge", "deliberate"]));
  const summary = run.stderr.split("\n").find((line) => line.startsWith("scanned=")) ?? "";
  expect(nonEmpty(buckets).filter((bucket) => !summary.split(" ").includes(bucket))).toEqual([]);
}

// The ledger file a planted tree holds, one entry per line as the tool writes it.
const ledgerFile = (entries: Ledger): Record<string, string> => ({ [LEDGER_FILE]: entries.map((entry) => `${JSON.stringify(entry)}\n`).join("") });

// A member written and never read: the member scan reports it, so a verdict on its key has a row to sit on.
const NOTE = "packages/a/src/note.ts";
const NOTE_KEY = `${NOTE}:Note.text`;
const NOTE_SOURCE = 'export interface Note { readonly text: string }\nexport const note: Note = { text: "n" };\n';
// An item the planted tree's docs/work does not hold, so it reads as closed.
const CLOSED_ITEM = 4199;
const REJUDGE_ROW = `rejudge\t${NOTE_KEY}\t${String(CLOSED_ITEM)}\n`;

// A verdict whose item closed while its row still reports asks for a new judgement: the run names it and stays clean,
// since the row keeps its verdict until a person rejudges it.
test(
  "unwired fields names a verdict whose item closed while its row still reports as rejudge, and stays clean",
  SPAWNS_CLI,
  async ({ runCli, scratch, plantedTree }) => {
    const out = join(scratch, reportOf("fields"));
    const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...ledgerFile([itemRow("members", NOTE_KEY, CLOSED_ITEM)]) }));
    const run = await runCli("unwired", ["all", "--lenses=fields", `--root=${root}`, `--out-dir=${scratch}`]);
    await expect(run).toExitWith(EXIT.clean);
    expect(run.stdout).toContain(REJUDGE_ROW);
    expectEveryBucket(run, out);
    // the control: with the item open the verdict holds and nothing asks for a rejudge
    const open = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
    const held = await runCli("unwired", ["all", "--lenses=fields", `--root=${open}`, `--out-dir=${scratch}`]);
    await expect(held).toExitWith(EXIT.clean);
    expect(held.stdout).not.toContain("rejudge\t");
  },
);

// A `--files` run reports only the rows under its prefix, so it names a rejudge only under its prefix.
test("unwired all --lenses=graph names a rejudge only under its --files prefix", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(
    graphTree({ [NOTE]: NOTE_SOURCE, "packages/b/src/kept.ts": "export const kept = 1;\n", ...ledgerFile([itemRow("members", NOTE_KEY, CLOSED_ITEM)]) }),
  );
  const graph = (...flags: string[]): ReturnType<typeof runCli> =>
    runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`, ...flags]);
  const elsewhere = await graph("--files=packages/b/");
  await expect(elsewhere).toExitWith(EXIT.clean);
  expect(elsewhere.stdout).not.toContain("rejudge\t");
  const scoped = await graph("--files=packages/a/");
  await expect(scoped).toExitWith(EXIT.clean);
  expect(scoped.stdout).toContain(REJUDGE_ROW);
});

// A sighting for an entry a run has seen.
const SIGHTING = { date: "2026-01-01", commit: "a".repeat(40) };

// The ledger is written only through `judge`: it changes the rows it names, prints one line per change, refuses an
// unknown key by name and a batch with a bad line before it writes anything.
test(
  "unwired judge writes the verdict through the ledger, and refuses an unknown key and a bad batch line without writing",
  SPAWNS_CLI,
  async ({ runCli, scratch, plantedTree }) => {
    const spare = `${NOTE}:Note.spare`;
    const root = await plantedTree(
      ledgerFile([
        itemRow("members", NOTE_KEY, OPEN_ITEM),
        { scan: "members", key: spare, verdict: "unreviewed", kind: "member-untouched", reasoning: "", firstSeen: SIGHTING, lastSeen: SIGHTING, gone: null },
      ]),
    );
    const before = readFileSync(join(root, LEDGER_FILE), "utf8");
    const unknown = await runCli("unwired", ["judge", `${NOTE}:Gone.row`, "--verdict=delete", "--why=nothing reads it", `--root=${root}`]);
    await expect(unknown).toExitWith(EXIT.misuse);
    expect(unknown.stderr).toContain(`${NOTE}:Gone.row: no ledger row has this key or key prefix`);
    const batch = join(scratch, "batch.tsv");
    writeFileSync(batch, `${spare}\twire\t\tshow it\n${NOTE}:Gone.row\twire\t\tgone\n`);
    const bad = await runCli("unwired", ["judge", `--from=${batch}`, `--root=${root}`]);
    await expect(bad).toExitWith(EXIT.misuse);
    expect(bad.stderr).toContain(`line 2: ${NOTE}:Gone.row: no ledger row has this key`);
    expect(readFileSync(join(root, LEDGER_FILE), "utf8")).toBe(before);
    const judged = await runCli("unwired", ["judge", spare, "--verdict=delete", "--why=nothing reads it", `--root=${root}`]);
    await expect(judged).toExitWith(EXIT.clean);
    expect(judged.stdout).toBe(`judged\tmembers\t${spare}\tunreviewed -> delete\n`);
    expect(readLedger(root).find(({ key }) => key === spare)).toMatchObject({ verdict: "delete", reasoning: "nothing reads it" });
    // the review lists the row under its new verdict, filtered by verdict and file, and as JSON
    const listed = await runCli("unwired", ["review", "--verdict=delete", `--file=${NOTE}`, "--json", `--root=${root}`]);
    await expect(listed).toExitWith(EXIT.clean);
    expect(z.array(z.object({ key: z.string(), verdict: z.string() })).parse(JSON.parse(listed.stdout))).toEqual([
      expect.objectContaining({ key: spare, verdict: "delete" }),
    ]);
  },
);

// The review shows a verdict whose item closed as rejudge, and a gone row only when asked.
test(
  "unwired review shows a closed item's verdict as rejudge, a never-seen entry as unmatched and a gone row only under --gone",
  SPAWNS_CLI,
  async ({ runCli, plantedTree }) => {
    const gone = `${NOTE}:Note.old`;
    const never = `${NOTE}:Note.never`;
    const root = await plantedTree(
      ledgerFile([
        { ...itemRow("members", NOTE_KEY, CLOSED_ITEM), firstSeen: SIGHTING, lastSeen: SIGHTING },
        itemRow("members", never, CLOSED_ITEM),
        {
          scan: "members",
          key: gone,
          verdict: "unreviewed",
          kind: "member-untouched",
          reasoning: "",
          firstSeen: null,
          lastSeen: null,
          gone: { date: "2026-01-02", commit: "b".repeat(40), movedTo: null, runs: 1 },
        },
      ]),
    );
    const shown = await runCli("unwired", ["review", `--root=${root}`]);
    await expect(shown).toExitWith(EXIT.clean);
    expect(shown.stdout).toContain(`rejudge\tmembers\t${NOTE_KEY}\titem ${String(CLOSED_ITEM)}\t`);
    // an entry no run has seen is unmatched, whatever its item, so a person points it at a live key
    expect(shown.stdout).toContain(`unmatched\tmembers\t${never}\titem ${String(CLOSED_ITEM)}\t`);
    expect(shown.stdout).not.toContain(gone);
    const withGone = await runCli("unwired", ["review", "--gone", `--root=${root}`]);
    expect(withGone.stdout).toContain(`gone\tmembers\t${gone}\tunreviewed\t`);
    expect(withGone.stdout).not.toContain(NOTE_KEY);
  },
);

// A whole-tree run counts the judged verdicts before and after it records, and writes the ledger only when none went
// without a reason it lists. A judged key no run can report and no twin takes stays judged, so the run writes; a run
// that dropped it would refuse, exit non-zero and leave the file as it was.
test("a whole-tree run keeps every judged verdict it read, and says how many before and after", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const unmapped = "unmapped:Gone.row";
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", unmapped, OPEN_ITEM)]) }));
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
    ["add", "-A"],
    ["commit", "-qm", "planted"],
  ]) {
    execFixtureGit(root, args);
  }
  const run = await runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`], { env: { [STATE_HOME]: join(scratch, "state") } });
  await expect(run).toExitWith(EXIT.clean);
  expect(run.stderr).toContain("ledger judged before=1 after=1");
  expect(run.stdout).toContain(`kept-unmapped\tmembers\t${unmapped}\n`);
  expect(run.stdout).not.toContain("lost\t");
  expect(readLedger(root).find(({ key }) => key === unmapped)).toMatchObject({ verdict: "item", item: OPEN_ITEM });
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
  const dump = join(scratch, "moved.dump.json");
  const graph = (...more: readonly string[]): ReturnType<typeof runCli> =>
    runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`, ...more], { env });
  const before = await graph();
  await expect(before).toExitWith(EXIT.clean);
  expect(existsSync(join(scratch, "state/orbweaver/unwired", first, "graph.json"))).toBe(true);
  const seen = readLedger(root).find((entry) => entry.key === NOTE_KEY);
  expect(seen).toMatchObject({ verdict: "item", item: OPEN_ITEM, lastSeen: { commit: first }, gone: null });
  mkdirSync(join(root, "packages/a/src/notes"));
  renameSync(join(root, NOTE), join(root, "packages/a/src/notes/note.ts"));
  const moved = "packages/a/src/notes/note.ts:Note.text";
  const second = commit("move");
  const after = await graph(`--dump=${dump}`);
  await expect(after).toExitWith(EXIT.clean);
  expect(after.stdout).toContain(`moved\tmembers\t${NOTE_KEY}\t${moved}\n`);
  const ledger = new Map(readLedger(root).map((entry) => [entry.key, entry]));
  expect(ledger.get(moved)).toMatchObject({ verdict: "item", item: OPEN_ITEM, lastSeen: { commit: second }, gone: null });
  expect(ledger.get(NOTE_KEY)).toMatchObject({ verdict: "item", gone: { commit: second, movedTo: moved } });
  const reviewed = await runCli("unwired", ["review", "--scan=members", `--root=${root}`]);
  await expect(reviewed).toExitWith(EXIT.clean);
  expect(reviewed.stderr).toMatch(/^members: gone=1 unmatched=0 rejudge=0 unreviewed=\d+ item=1 /mu);
  const diff = await runCli("unwired", ["diff", first, second, "graph", `--root=${root}`], { env });
  await expect(diff).toExitWith(EXIT.clean);
  expect(diff.stdout).toContain(`moved\tgraph\tmembers\t${NOTE_KEY}\t${moved}\n`);
  expect(diff.stderr).toMatch(/^graph [0-9a-f]{12}\.\.[0-9a-f]{12}: added=\d+ cleared=\d+ moved=[1-9]/mu);
  // a scoped, a dumped and an ablated run of a later commit see only part of the tree or a changed reading of it, so
  // each leaves the ledger byte for byte; a whole run of that commit would stamp every row's sighting
  execFixtureGit(root, ["commit", "-q", "--allow-empty", "-m", "third"]);
  const recorded = readFileSync(join(root, LEDGER_FILE), "utf8");
  const third = execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  const scopedRun = z.object({ run: z.object({ whole: z.boolean(), filteredTo: z.array(z.string()).nullable() }) });
  const keptScoped = (): unknown => scopedRun.parse(JSON.parse(readFileSync(join(scratch, "state/orbweaver/unwired", third, "graph.scoped.json"), "utf8"))).run;
  for (const [partial, filteredTo] of [
    ["--files=packages/a/src/notes", ["packages/a/src/notes"]],
    [`--from=${dump}`, null],
    ["--ablate=escape", null],
  ] as const) {
    await expect(await graph(partial)).toExitWith(EXIT.clean);
    expect(readFileSync(join(root, LEDGER_FILE), "utf8")).toBe(recorded);
    // each is kept apart from the commit's run; a --files run as a view of a whole build filtered to its prefixes
    expect(keptScoped()).toEqual({ whole: false, filteredTo });
  }
  // the control: an uncommitted root resolves no commit, so the ledger stays as it was and nothing is kept
  const loose = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  const looseRun = await runCli("unwired", ["all", "--lenses=graph", `--root=${loose}`, `--out-dir=${join(scratch, "loose")}`], { env });
  await expect(looseRun).toExitWith(EXIT.clean);
  expect(readLedger(loose)).toEqual([itemRow("members", NOTE_KEY, OPEN_ITEM)]);
});

// A stored run names the checkout it came from. A run on a dirty tree is kept under its commit and the hash of its
// changes, never as the commit's own run, and leaves the ledger byte for byte; `diff` refuses a dirty run kept under
// a commit as that commit's run.
test("a dirty-tree run is kept apart from its commit's run, stamps no ledger, and diff refuses one filed as the commit's", {
  timeout: 300_000,
}, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  const state = join(scratch, "state");
  const env = { [STATE_HOME]: state };
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
  ]) {
    execFixtureGit(root, args);
  }
  execFixtureGit(root, ["add", "-A"]);
  execFixtureGit(root, ["commit", "-qm", "first"]);
  const commit = execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  const graph = (): ReturnType<typeof runCli> => runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`], { env });
  const keptRun = z.object({ run: z.object({ commit: z.string(), checkout: z.string(), dirty: z.string().nullable() }) });
  const kept = (dir: string): z.infer<typeof keptRun>["run"] =>
    keptRun.parse(JSON.parse(readFileSync(join(state, "orbweaver/unwired", dir, "graph.json"), "utf8"))).run;
  // the control: a clean run is the commit's own, names its checkout, and stamps the ledger
  await expect(await graph()).toExitWith(EXIT.clean);
  expect(kept(commit)).toEqual({ commit, checkout: root, dirty: null });
  const stamped = readFileSync(join(root, LEDGER_FILE), "utf8");
  expect(readLedger(root).find((entry) => entry.key === NOTE_KEY)).toMatchObject({ lastSeen: { commit } });
  // an uncommitted edit adds a row a stamp would record: the run goes under commit+hash, and the ledger stays as the
  // clean run left it. A dangling symlink and a nested repository sit untracked beside it, and the hash reads neither.
  writeFileSync(join(root, NOTE), `${NOTE_SOURCE}export interface Extra { readonly spare: string }\nexport const extra: Extra = { spare: "s" };\n`);
  symlinkSync("missing-target", join(root, "dangling"));
  mkdirSync(join(root, "nested"));
  execFixtureGit(join(root, "nested"), ["init", "-q"]);
  await expect(await graph()).toExitWith(EXIT.clean);
  const [dirtyDir = "", ...others] = readdirSync(join(state, "orbweaver/unwired")).filter((dir) => dir.startsWith(`${commit}+`));
  expect(others).toEqual([]);
  expect(kept(dirtyDir)).toEqual({ commit, checkout: root, dirty: dirtyDir.slice(commit.length + 1) });
  expect(kept(commit).dirty).toBeNull();
  expect(readFileSync(join(root, LEDGER_FILE), "utf8")).toBe(stamped);
  // a dirty run filed under the commit itself is refused by name
  const filed = join(state, "orbweaver/unwired", commit, "graph.json");
  writeFileSync(filed, readFileSync(join(state, "orbweaver/unwired", dirtyDir, "graph.json")));
  const refused = await runCli("unwired", ["diff", commit, commit, "graph", `--root=${root}`], { env });
  await expect(refused).toExitWith(EXIT.misuse);
  expect(refused.stderr).toContain(`${filed}: not a clean run of ${commit}`);
});

// A commit that lands while a run reads the tree: the run is kept under the commit it started at, marked as moved so
// `diff` never reads it as that commit's run, and the ledger is not stamped with the old tree's rows.
const NODE_OPTIONS = "NODE_OPTIONS";
// The hook commits a removal the first time a stderr line matches the pattern `line`.
const MOVE_MID_RUN = (root: string, line: string): string =>
  [
    'import { execFileSync } from "node:child_process";',
    "const write = process.stderr.write.bind(process.stderr);",
    "let moved = false;",
    "process.stderr.write = (chunk, ...rest) => {",
    `  if (!moved && new RegExp(${JSON.stringify(line)}, "u").test(String(chunk))) {`,
    "    moved = true;",
    `    const git = (...args) => execFileSync("git", ["-C", ${JSON.stringify(root)}, "-c", "user.name=planted", "-c", "user.email=planted@example.invalid", ...args]);`,
    `    git("rm", "-q", ${JSON.stringify(NOTE)});`,
    '    git("commit", "-qm", "removed mid-run");',
    "  }",
    "  return write(chunk, ...rest);",
    "};",
  ].join("\n");

test("a run the tree moves under is kept under its starting commit as moved, stamps no ledger, and diff refuses it", {
  timeout: 300_000,
}, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  const state = join(scratch, "state");
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
  ]) {
    execFixtureGit(root, args);
  }
  execFixtureGit(root, ["add", "-A"]);
  execFixtureGit(root, ["commit", "-qm", "first"]);
  const started = execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  const before = readFileSync(join(root, LEDGER_FILE), "utf8");
  const hooks = await plantedTree({ "move-mid-run.mjs": MOVE_MID_RUN(root, "^files=") });
  const moving = await runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`], {
    env: { [STATE_HOME]: state, [NODE_OPTIONS]: `--import=${pathToFileURL(join(hooks, "move-mid-run.mjs")).href}` },
  });
  await expect(moving).toExitWith(EXIT.clean);
  const landed = execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  // the control: the hook committed during the run
  expect(landed).not.toBe(started);
  expect(readdirSync(join(state, "orbweaver/unwired"))).toEqual([started]);
  const keptRun = z.object({ run: z.object({ commit: z.string(), dirty: z.string().nullable(), moved: z.boolean() }) });
  expect(keptRun.parse(JSON.parse(readFileSync(join(state, "orbweaver/unwired", started, "graph.json"), "utf8"))).run).toEqual({
    commit: started,
    dirty: null,
    moved: true,
  });
  expect(readFileSync(join(root, LEDGER_FILE), "utf8")).toBe(before);
  const refused = await runCli("unwired", ["diff", started, started, "graph", `--root=${root}`], { env: { [STATE_HOME]: state } });
  await expect(refused).toExitWith(EXIT.misuse);
  expect(refused.stderr).toContain("not a clean run of");
});

// Under `all`, a tree that moves after the one build, while a lens still reads the ledger and the tree, is caught by
// the check made as each run is stored: the run is kept as moved, never as its commit's own.
test("an all run the tree moves under after its build is kept as moved", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...JUDGED_WORK, ...ledgerFile([itemRow("members", NOTE_KEY, OPEN_ITEM)]) }));
  const state = join(scratch, "state");
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
  ]) {
    execFixtureGit(root, args);
  }
  execFixtureGit(root, ["add", "-A"]);
  execFixtureGit(root, ["commit", "-qm", "first"]);
  const started = execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
  // the graph lens logs where it wrote its report after the build and before its run is stored
  const hooks = await plantedTree({ "move-mid-run.mjs": MOVE_MID_RUN(root, " written to .*graph\\.json") });
  const moving = await runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${join(scratch, "out")}`], {
    env: { [STATE_HOME]: state, [NODE_OPTIONS]: `--import=${pathToFileURL(join(hooks, "move-mid-run.mjs")).href}` },
  });
  await expect(moving).toExitWith(EXIT.clean);
  // the control: the hook committed during the run
  expect(execFixtureGit(root, ["rev-parse", "HEAD"]).trim()).not.toBe(started);
  const keptRun = z.object({ run: z.object({ commit: z.string(), moved: z.boolean() }) });
  expect(keptRun.parse(JSON.parse(readFileSync(join(state, "orbweaver/unwired", started, "graph.json"), "utf8"))).run).toEqual({
    commit: started,
    moved: true,
  });
});

// `--files` filters a whole-tree build's rows to its prefixes: a contracts member whose only reader sits in the server
// is read in a contracts-scoped run exactly as in the whole run, and `--why` follows it to that reader.
const CONTRACTS_NOTE = "packages/contracts/src/note.ts";
const SERVER_READ = "packages/server/src/read.ts";
const CROSS_PACKAGE = {
  [CONTRACTS_NOTE]: 'export interface Note { readonly text: string }\nexport const note: Note = { text: "n" };',
  [SERVER_READ]: 'import { note } from "../../contracts/src/note.ts";\nexport const text = (): string => note.text;',
};

test("a --files run gives a row outside-read the whole run's verdict, and reports only rows under its prefixes", {
  timeout: 300_000,
}, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      ...CROSS_PACKAGE,
      "packages/server/src/spare.ts": 'export interface Spare { readonly unread: string }\nexport const spare: Spare = { unread: "u" };',
    }),
  );
  const graph = (...flags: readonly string[]): ReturnType<typeof runCli> =>
    runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`, "--why=Note.text", ...flags]);
  const why = (stderr: string): readonly string[] => stderr.split("\n").filter((line) => line.startsWith("why Note.text\t"));
  const whole = await graph();
  await expect(whole).toExitWith(EXIT.clean);
  expect(whole.stdout).toContain("member-write-only\tpackages/server/src/spare.ts:Spare.unread");
  const contracts = await graph("--files=packages/contracts/");
  await expect(contracts).toExitWith(EXIT.clean);
  // the only reader sits outside the scope, and the scoped verdict is the whole run's: read, so not reported
  expect(contracts.stdout).not.toContain(`${CONTRACTS_NOTE}:Note.text`);
  expect(whole.stdout).not.toContain(`${CONTRACTS_NOTE}:Note.text`);
  expect(nonEmpty(why(contracts.stderr)).filter((line) => line.includes(`\t${SERVER_READ}:2\t`))).toHaveLength(1);
  // the control: a row the whole run reports outside the scope is filtered out of the scoped run
  expect(contracts.stdout).not.toContain("packages/server/src/spare.ts:Spare.unread");
});

// An unreviewed entry whose row a cover excuses: the cover decides the row, and the row still reports, so a whole run
// stamps the entry seen and never marks it gone. The control: the same entry with no cover over its row is seen too.
test("a whole-tree run keeps an entry seen while a cover excuses its row", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const seenBefore = { date: "2026-01-01", commit: "a".repeat(40) };
  const unreviewed = {
    ...itemRow("members", NOTE_KEY, OPEN_ITEM),
    verdict: "unreviewed" as const,
    item: undefined,
    firstSeen: seenBefore,
    lastSeen: seenBefore,
  };
  const stamped = async (entries: Ledger): Promise<unknown> => {
    const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...ledgerFile(entries) }));
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
      ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
      ["add", "-A"],
      ["commit", "-qm", "first"],
    ]) {
      execFixtureGit(root, args);
    }
    const commit = execFixtureGit(root, ["rev-parse", "HEAD"]).trim();
    const run = await runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`], { env: { [STATE_HOME]: join(scratch, "state") } });
    await expect(run).toExitWith(EXIT.clean);
    const entry = readLedger(root).find(({ key }) => key === NOTE_KEY);
    return {
      commit: entry !== undefined && "lastSeen" in entry ? entry.lastSeen?.commit === commit : null,
      gone: entry !== undefined && "gone" in entry ? entry.gone : "no entry",
    };
  };
  expect(await stamped([cover(`${NOTE}:Note.*`, "D266: a planted reason"), unreviewed])).toEqual({ commit: true, gone: null });
  expect(await stamped([unreviewed])).toEqual({ commit: true, gone: null });
});

// The graph, the member scan and the fields lens all record the members family; each records a row's kind as its graph
// bucket, so an entry's kind keeps one meaning whichever verb ran last. `Note.text` is written and never read.
test("a whole-tree fields run records a member row's kind as its graph bucket", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ [NOTE]: NOTE_SOURCE, ...ledgerFile([]) }));
  for (const args of [
    ["init", "-q", "-b", "main"],
    ["config", "user.email", FIXTURE_GIT_IDENTITY.email],
    ["config", "user.name", FIXTURE_GIT_IDENTITY.name],
    ["add", "-A"],
    ["commit", "-qm", "first"],
  ]) {
    execFixtureGit(root, args);
  }
  const run = await runCli("unwired", ["all", "--lenses=fields", `--root=${root}`, `--out-dir=${scratch}`], { env: { [STATE_HOME]: join(scratch, "state") } });
  await expect(run).toExitWith(EXIT.clean);
  expect(readLedger(root).find(({ key }) => key === NOTE_KEY)).toMatchObject({ scan: "members", kind: "member-write-only" });
});

// A cover names files of the tree whose ledger holds it, so a scan fails on a stale cover; a `--files` run reports only
// the covers under its prefixes.
const GONE_COVER = "packages/z/src/gone.ts:Gone.*";
const COVER_TREE = ledgerFile([cover(GONE_COVER, "D266: a planted reason")]);

test("a scan over a tree whose ledger holds a stale cover fails and names it", SPAWNS_CLI, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree(COVER_TREE));
  const run = await runCli("unwired", ["all", "--lenses=scan", `--root=${root}`, `--out-dir=${scratch}`]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(`stale-deliberate\tfile-gone\t${GONE_COVER}\n`);
});

test("a --files graph lens run fails only on a stale cover under its prefixes", { timeout: 300_000 }, async ({ runCli, scratch, plantedTree }) => {
  const root = await plantedTree(graphTree({ ...COVER_TREE, "packages/a/src/kept.ts": "export const kept = 1;\n" }));
  const graph = (files: string): ReturnType<typeof runCli> =>
    runCli("unwired", ["all", "--lenses=graph", `--root=${root}`, `--out-dir=${scratch}`, `--files=${files}`]);
  const elsewhere = await graph("packages/a/");
  await expect(elsewhere).toExitWith(EXIT.clean);
  expect(elsewhere.stdout).not.toContain("stale-deliberate\t");
  const listed = await graph("packages/a/,packages/");
  await expect(listed).toExitWith(EXIT.violations);
  expect(listed.stdout).toContain(`stale-deliberate\tfile-gone\t${GONE_COVER}\n`);
});

test("a --files list with an empty prefix is refused", SPAWNS_CLI, async ({ runCli, plantedTree }) => {
  const run = await runCli("unwired", ["all", "--lenses=graph", `--root=${await plantedTree(graphTree({}))}`, "--files=packages/a/,"]);
  await expect(run).toExitWith(EXIT.misuse);
});

test.for(["scan", "params", "shapes", "procedures", "columns"])(
  "unwired all --lenses=%s prints every bucket its report writes",
  SPAWNS_CLI,
  async (lens, { runCli, scratch, plantedTree }) => {
    const root = await plantedTree(graphTree({}));
    const run = await runCli("unwired", ["all", `--lenses=${lens}`, `--root=${root}`, `--out-dir=${scratch}`]);
    const out = join(scratch, reportOf(lens));
    await expect(run).toExitWith(0);
    expectEveryBucket(run, out);
  },
);

// The unions scan runs a graph session, which needs a tree the graph can build: a solution config and a knip config.
test("unwired all --lenses=unions prints every bucket its report writes", { timeout: 120_000 }, async ({ runCli, plantedTree, scratch }) => {
  const root = await plantedTree(
    graphTree({ "packages/a/src/mode.ts": 'export const MODES = ["on", "off"] as const;\nexport const on: (typeof MODES)[number] = "on";' }),
  );
  const out = join(scratch, reportOf("unions"));
  const run = await runCli("unwired", ["all", "--lenses=unions", `--root=${root}`, `--out-dir=${scratch}`]);
  await expect(run).toExitWith(0);
  expectEveryBucket(run, out);
});

// codes runs on the reference graph, whose session reads the tree's knip config, so it runs over a planted graph tree.
test("unwired all --lenses=codes prints every bucket its report writes", { timeout: 120_000 }, async ({ runCli, plantedTree, scratch }) => {
  const root = await plantedTree(graphTree({}));
  const out = join(scratch, reportOf("codes"));
  const run = await runCli("unwired", ["all", "--lenses=codes", `--root=${root}`, `--out-dir=${scratch}`]);
  await expect(run).toExitWith(0);
  expectEveryBucket(run, out);
});
