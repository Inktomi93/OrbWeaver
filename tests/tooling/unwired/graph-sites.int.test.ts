// `pnpm unwired graph-sites` (tooling/src/unwired/questions/site-plan.ts header): every site of a symbol or a type over the
// merged program, keyed `<path>#<enclosing names>#<reference kind>#<ordinal>` by the codemod side's scope rule, the ordinal
// counted per reference kind. A site a text census misses (an alias, a barrel, a value typed with no annotation, a literal its
// context types) is planned; a same-named local and a string the target type does not ask for are not.
import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { configureFixtureGitIdentity, execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import type { TestOptions } from "vitest";
import { EXIT } from "../../../tooling/src/floor/cli/exit-contract.ts";
import { spawnedChild } from "../../../tooling/src/floor/process/proc.ts";
import type { FileType, HitKind } from "../../../tooling/src/unwired/engine/literal-hits.ts";
import { readAppliedTree, readDryRun } from "../../../tooling/src/unwired/questions/edit-trial.ts";
import { readCodemodKeys } from "../../../tooling/src/unwired/questions/reconcile.ts";
import type { PlannedSite, SitesAsk, SitesReport } from "../../../tooling/src/unwired/questions/site-plan.ts";
import { coupledSitesGraph, sitesGraph } from "../../../tooling/src/unwired/questions/site-plan.ts";
import { GRAPH_SOURCE, graphTree, LIB } from "./_planted.ts";

const TIMEOUT = { timeout: 120_000 };
// The CLI case spawns the tool, which loads its module graph before the run.
const SPAWNS_CLI: TestOptions = { tags: ["slow"], timeout: 120_000 };
const LOG = `${GRAPH_SOURCE}/log.ts`;
const USE = `${GRAPH_SOURCE}/use.ts`;
const BARREL = `${GRAPH_SOURCE}/index.ts`;
const VIA_BARREL = `${GRAPH_SOURCE}/via-barrel.ts`;
const RENAMED = `${GRAPH_SOURCE}/renamed.ts`;
const LOCAL = `${GRAPH_SOURCE}/local.ts`;
const ROLE = `${GRAPH_SOURCE}/role.ts`;
const ROLE_USE = `${GRAPH_SOURCE}/role-use.ts`;
const OTHER = `${GRAPH_SOURCE}/other.ts`;

const NO_ASK: Omit<SitesAsk, "root"> = { symbols: [], types: [], files: null, inScope: [], check: null, trial: null, reconcile: null, provenance: null };

async function plan(
  plantedTree: (tree: Record<string, string>) => Promise<string>,
  files: Readonly<Record<string, string>>,
  ask: Partial<SitesAsk>,
  { git = false, coupled = false }: { readonly git?: boolean; readonly coupled?: boolean } = {},
): Promise<SitesReport> {
  const root = await plantedTree(graphTree(files));
  if (git) {
    execFixtureGit(root, ["init", "-q"]);
    execFixtureGit(root, ["add", "-A"]);
  }
  const asked = { ...NO_ASK, root, ...ask };
  return await (coupled ? coupledSitesGraph(root, asked, () => undefined) : sitesGraph(root, asked, () => undefined));
}

const SYMBOL_TREE = {
  [LOG]: ["export interface Logger { readonly name: string }", "export function getLog(base: Logger): Logger {", "  return base;", "}"].join("\n"),
  [BARREL]: 'export { getLog } from "./log.ts";',
  [USE]: [
    'import { getLog, type Logger } from "./log.ts";',
    "declare const base: Logger;",
    "const wrap = (make: (base: Logger) => Logger): Logger => make(base);",
    "export const top = getLog(base);",
    "export function run(): void {",
    "  getLog(base);",
    "  getLog(base);",
    "}",
    "export class Worker {",
    "  start(): void {",
    "    getLog(base);",
    "  }",
    "  field = (): Logger => getLog(base);",
    "}",
    "export const send = (): Logger => getLog(base);",
    "export const api = { handle: (): Logger => getLog(base) };",
    "export const handed = wrap(getLog);",
    "export type Made = ReturnType<typeof getLog>;",
  ].join("\n"),
  [VIA_BARREL]: [
    'import { getLog } from "./index.ts";',
    'import type { Logger } from "./log.ts";',
    "export const viaBarrel = (base: Logger): Logger => getLog(base);",
  ].join("\n"),
  [RENAMED]: [
    'import { getLog as log } from "./log.ts";',
    'import type { Logger } from "./log.ts";',
    "export const renamed = (base: Logger): Logger => log(base);",
  ].join("\n"),
  // A same-named function of its own: a text census counts its call, the plan does not.
  [LOCAL]: ["export function getLog(): string {", '  return "local";', "}", "export const local = getLog();"].join("\n"),
};

const keysOf = (sites: readonly PlannedSite[], path: string): readonly string[] =>
  sites.filter((site) => site.path === path).map(({ key, kind }) => `${key} ${kind}`);

test("a symbol's sites are keyed by enclosing names, counted per kind, across a barrel and an alias", TIMEOUT, async ({ plantedTree }) => {
  const report = await plan(plantedTree, SYMBOL_TREE, { symbols: [`${LOG}#getLog`] });
  const [target] = report.targets;
  const sites = target?.sites ?? [];
  expect(keysOf(sites, USE)).toEqual([
    `${USE}#module#import#0 import`,
    `${USE}#module#call#0 call`,
    `${USE}#run#call#0 call`,
    `${USE}#run#call#1 call`,
    `${USE}#Worker.start#call#0 call`,
    // A class field names nothing on the codemod side, so its arrow's call keys under the class alone.
    `${USE}#Worker#call#0 call`,
    `${USE}#send#call#0 call`,
    `${USE}#handle#call#0 call`,
    `${USE}#module#value#0 value`,
    `${USE}#module#type#0 type`,
  ]);
  expect(keysOf(sites, VIA_BARREL)).toEqual([`${VIA_BARREL}#module#import#0 import`, `${VIA_BARREL}#viaBarrel#call#0 call`]);
  expect(keysOf(sites, BARREL)).toEqual([`${BARREL}#module#export#0 export`]);
  expect(keysOf(sites, LOCAL)).toEqual([]);
  expect(sites.find(({ path, kind }) => path === USE && kind === "value")?.hides).toEqual(["hand-off"]);
  const renamed = sites.filter(({ path }) => path === RENAMED);
  expect(renamed.map(({ key, kind, hides }) => `${key} ${kind} ${hides.join(",")}`)).toEqual([
    `${RENAMED}#module#import#0 import alias`,
    `${RENAMED}#module#import#1 import alias`,
    `${RENAMED}#renamed#call#0 call alias`,
  ]);
  expect(target?.rowKey).toBe(`${LOG}:getLog`);
  expect(sites.find(({ path, kind }) => path === LOG && kind === "declaration")?.rowKey).toBe(`${LOG}:getLog`);
});

test("a module-level call beside its import specifier keys as the scope's first call", TIMEOUT, async ({ plantedTree }) => {
  const report = await plan(
    plantedTree,
    {
      [LOG]: "export function getLog(): number {\n  return 1;\n}",
      [USE]: 'import { getLog } from "./log.ts";\nexport const first = getLog();',
    },
    { symbols: [`${LOG}#getLog`] },
  );
  expect(keysOf(report.targets[0]?.sites ?? [], USE)).toEqual([`${USE}#module#import#0 import`, `${USE}#module#call#0 call`]);
});

const TYPE_TREE = {
  [ROLE]: ['export type Role = "host" | "member";', "export declare function pick(): Role;", "export declare function only(role: Role): void;"].join("\n"),
  [ROLE_USE]: [
    'import { only, pick, type Role } from "./role.ts";',
    "export function judge(given: Role | undefined): void {",
    "  const picked = pick();",
    "  const copy = picked;",
    '  only("host");',
    '  const plain: string = "host";',
    "  void [given, copy, plain];",
    "}",
  ].join("\n"),
};

test("a type's sites include values typed with no annotation and literals their context types", TIMEOUT, async ({ plantedTree }) => {
  const report = await plan(plantedTree, TYPE_TREE, { types: [`${ROLE}#Role`], files: [ROLE_USE] });
  const sites = report.targets[0]?.sites ?? [];
  const rows = sites.map(({ key, kind, match, line }) => `${String(line)} ${key} ${kind} ${match ?? ""}`);
  expect(rows).toEqual([
    `1 ${ROLE_USE}#module#import#0 import `,
    `2 ${ROLE_USE}#judge#declaration#0 declaration within`,
    `2 ${ROLE_USE}#judge#type#0 type `,
    `3 ${ROLE_USE}#judge#declaration#1 declaration exact`,
    `3 ${ROLE_USE}#judge#value#0 value exact`,
    `4 ${ROLE_USE}#judge#declaration#2 declaration exact`,
    `4 ${ROLE_USE}#judge#value#1 value exact`,
    `5 ${ROLE_USE}#judge#literal#0 literal exact`,
    `7 ${ROLE_USE}#judge#value#2 value within`,
    `7 ${ROLE_USE}#judge#value#3 value exact`,
  ]);
  expect(report.targets[0]?.scanned).toBe(1);
});

test("a check confirms planned keys, refutes others and names the planned sites it left out", TIMEOUT, async ({ plantedTree }) => {
  const touched = [`${USE}#module#import#0`, `${USE}#nowhere#call#0`];
  const report = await plan(
    plantedTree,
    {
      [LOG]: "export function getLog(): number {\n  return 1;\n}",
      [USE]: 'import { getLog } from "./log.ts";\nexport function run(ctx: number): number {\n  return getLog() + ctx;\n}',
    },
    { symbols: [`${LOG}#getLog`], files: [USE], check: touched, inScope: ["ctx", "deps"] },
  );
  expect(report.check).toEqual({ confirmed: [`${USE}#module#import#0`], refuted: [`${USE}#nowhere#call#0`], unresolved: [`${USE}#run#call#0`] });
  expect(report.targets[0]?.sites.map(({ key, inScope }) => `${key} ${(inScope ?? []).join(",")}`)).toEqual([
    `${USE}#module#import#0 `,
    `${USE}#run#call#0 ctx`,
  ]);
  expect(report.targets[0]?.unplaced).toEqual({ "outside-scope": 1, "outside-program": 0, "unresolved-node": 0 });
});

test("a use of a local the target was destructured into is planned one step past find-references", TIMEOUT, async ({ plantedTree }) => {
  const report = await plan(
    plantedTree,
    {
      [LOG]: "export function getLog(base: number): number {\n  return base;\n}",
      [USE]: 'export async function boot(): Promise<number> {\n  const { getLog } = await import("./log.ts");\n  return getLog(1);\n}',
    },
    { symbols: [`${LOG}#getLog`] },
  );
  const [target] = report.targets;
  expect(target?.sites.filter(({ path }) => path === USE).map(({ key, kind, hides }) => `${key} ${kind} ${hides.join(",")}`)).toEqual([
    `${USE}#boot#declaration#0 declaration destructure`,
    `${USE}#boot#call#0 call rebound`,
  ]);
  expect(target?.control).toBe("declaration-found");
});

test("a local bound from a local bound from the target is followed to its last use", TIMEOUT, async ({ plantedTree }) => {
  const report = await plan(
    plantedTree,
    {
      [LOG]: "export function getLog(base: number): number {\n  return base;\n}",
      [USE]: [
        "export async function boot(): Promise<number> {",
        '  const { getLog } = await import("./log.ts");',
        "  const second = getLog;",
        "  const third = second;",
        "  return second(1) + third(2);",
        "}",
      ].join("\n"),
    },
    { symbols: [`${LOG}#getLog`] },
  );
  expect(
    report.targets[0]?.sites.filter(({ path, kind }) => path === USE && kind === "call").map(({ line, hides }) => `${String(line)} ${hides.join(",")}`),
  ).toEqual(["5 rebound", "5 rebound"]);
});

const ROW = `${GRAPH_SOURCE}/row.ts`;
const ROW_USE = `${GRAPH_SOURCE}/row-use.ts`;

test(
  "a member read through a constant key or a quoted key is planned with the constant's string, and a same-spelled string elsewhere is not",
  TIMEOUT,
  async ({ plantedTree }) => {
    const report = await plan(
      plantedTree,
      {
        [ROW]: [
          "export interface Row {",
          "  readonly role: string;",
          "  readonly name: string;",
          "}",
          'export const ROLE_KEY = "role";',
          "export const field = <K extends keyof Row>(row: Row, key: K): Row[K] => row[key];",
          "export const note = (row: Row, word: string): string => word;",
        ].join("\n"),
        [ROW_USE]: [
          'import { field, note, ROLE_KEY, type Row } from "./row.ts";',
          "export function read(row: Row): string {",
          "  const byConstant = row[ROLE_KEY];",
          '  const quoted = row["role"];',
          '  const present = "role" in row;',
          '  const label = "role";',
          "  return byConstant + quoted + String(present) + label;",
          "}",
          'export type OnlyRole = Pick<Row, "role">;',
          'export const viaField = (row: Row): string => field(row, "role");',
          'export const noted = (row: Row): string => note(row, "role");',
        ].join("\n"),
      },
      { symbols: [`${ROW}#Row.role`] },
      { git: true },
    );
    const [target] = report.targets;
    expect(target?.sites.map(({ path, line, kind, hides }) => `${path === ROW ? "row" : "use"}:${String(line)} ${kind} ${hides.join(",")}`)).toEqual([
      "use:3 value computed-key",
      "use:4 literal computed-key,string-key",
      "use:5 literal string-key",
      "use:9 literal string-key",
      "use:10 literal hand-off,string-key",
      "row:2 declaration ",
      "row:5 literal string-key",
    ]);
    expect(target?.stringKeys).toBe("searched");
    // A string no key reads and a string a plain `string` parameter takes stay text.
    expect(target?.textOnly?.typescript).toEqual([`${ROW_USE}:6`, `${ROW_USE}:11`]);
  },
);

test("the text method lists a line outside the program that spells the target, and reads no binary file", TIMEOUT, async ({ plantedTree }) => {
  const script = "packages/a/scripts/boot.ts";
  // A tracked database that holds the name: git grep reports a binary match with no line, which is no text site.
  const binary = "tests/data/app.db";
  const report = await plan(
    plantedTree,
    {
      [LOG]: "export function getLog(base: number): number {\n  return base;\n}\n",
      [USE]: 'import { getLog } from "./log.ts";\nexport const top = getLog(1);\n',
      [script]: 'import { getLog } from "../src/log.ts";\n\ngetLog(2);\n',
      [binary]: "SQLite format 3\u0000getLog\u0000",
    },
    { symbols: [`${LOG}#getLog`] },
    { git: true },
  );
  expect(report.targets[0]?.textOnly?.typescript).toEqual([`${script}:1`, `${script}:3`]);
});

const BASE = `${GRAPH_SOURCE}/base.ts`;

test("the coupled closure lists the members a target is tied to by an override, a check and a flow, both ways", TIMEOUT, async ({ plantedTree }) => {
  const report = await plan(
    plantedTree,
    {
      [BASE]: [
        "export interface Base {",
        "  readonly role: string;",
        "}",
        "export interface Row extends Base {",
        "  readonly role: string;",
        "}",
        'export const seed = { role: "host" } satisfies Base;',
        "export interface Copy {",
        "  readonly role: string;",
        "}",
        // A whole value handed into a slot of another type: each member it fills flows.
        "export const copy = (row: Row): Copy => row;",
      ].join("\n"),
    },
    { symbols: [`${BASE}#Base.role`] },
    { coupled: true },
  );
  expect(report.targets[0]?.coupled?.map(({ rowKey, relation, via }) => `${rowKey} ${relation} ${via}`)).toEqual([
    `${BASE}:Row.role override ${BASE}:Base.role`,
    `${BASE}:seed.role check ${BASE}:Base.role`,
    `${BASE}:Copy.role flow ${BASE}:Row.role`,
  ]);
  expect(report.coupledLeftOut?.map(({ relation }) => relation)).toContain("run");
});

// A codemod dry run's stream, as `pnpm codemod workflow run --format jsonl` writes it: one `run_diff` event per file.
const dryRun = (edits: readonly { readonly path: string; readonly diff: readonly string[] }[]): string =>
  edits
    .map(({ path, diff }) => JSON.stringify({ event: "run_diff", path, diff: [`--- [before] ${path}`, `+++ [after]  ${path}`, ...diff, ""].join("\n") }))
    .join("\n");

const TRIAL_TREE = {
  [LOG]: "export function getLog(base: number): number {\n  return base;\n}\n",
  [USE]: 'import { getLog } from "./log.ts";\nexport function run(): number {\n  return getLog(1);\n}',
  [OTHER]: "export const other = 1;\n",
};

test("a dry run that breaks a caller is attributed to the edited file and keyed to the caller's planned site", TIMEOUT, async ({ plantedTree }) => {
  const trial = readDryRun(
    dryRun([
      {
        path: "log.ts",
        diff: [
          "@@ -1,3 +1,3 @@",
          "-export function getLog(base: number): number {",
          "+export function getLog(base: number, extra: string): number {",
          "   return base;",
          " }",
        ],
      },
      // A clean edit in the same pack: the bisect must own the caller's error to the edit that breaks it.
      { path: "other.ts", diff: ["@@ -1 +1 @@", "-export const other = 1;", "+export const other = 2;"] },
    ]),
    GRAPH_SOURCE,
  );
  const report = await plan(plantedTree, TRIAL_TREE, { symbols: [`${LOG}#getLog`], trial });
  expect(report.trial?.control).toBe("caught");
  expect(report.trial?.errors.map(({ at, code, kind, cause, site }) => `${at} TS${String(code)} ${kind} ${cause} ${site ?? ""}`)).toEqual([
    `${USE}:3 TS2554 read ${LOG} ${USE}#run#call#0`,
  ]);
});

test("an error beside a planned site, in its statement, is keyed to that site", TIMEOUT, async ({ plantedTree }) => {
  const trial = readDryRun(
    dryRun([{ path: "log.ts", diff: ["@@ -1 +1 @@", "-export function getLog(base: number): number {", "+export function getLog(base: number): string {"] }]),
    GRAPH_SOURCE,
  );
  const tree = {
    ...TRIAL_TREE,
    [USE]: 'import { getLog } from "./log.ts";\nexport function run(): number {\n  const made: number = getLog(1);\n  return made;\n}\n',
  };
  const report = await plan(plantedTree, tree, { symbols: [`${LOG}#getLog`], trial });
  expect(report.trial?.errors.map(({ at, code, site }) => `${at} TS${String(code)} ${site ?? ""}`)).toEqual([
    // The edited body's own return no longer fits, and sits on no planned site.
    `${LOG}:2 TS2322 `,
    `${USE}:3 TS2322 ${USE}#run#call#0`,
  ]);
});

test("a clean dry run adds no error, and a diff that does not fit its file is refused", TIMEOUT, async ({ plantedTree }) => {
  const trial = readDryRun(
    dryRun([
      { path: "use.ts", diff: ["@@ -3 +3 @@", "-  return getLog(1);", "+  return getLog(2);"] },
      { path: "log.ts", diff: ["@@ -1 +1 @@", "-export function getLog(base: string): number {", "+export function getLog(base: number): number {"] },
    ]),
    GRAPH_SOURCE,
  );
  const report = await plan(plantedTree, TRIAL_TREE, { trial });
  expect(report.trial).toMatchObject({ edited: [USE], refused: [{ file: LOG, why: "diff-mismatch" }], errors: [], syntax: [], control: "caught" });
});

// A move's dry run creates the destination and repoints the caller at it: the trial loads the new file beside the
// edits, so a moved body that lost an import shows as its error, and a whole move adds none.
const MOVED = `${GRAPH_SOURCE}/moved.ts`;
const movedDryRun = (body: readonly string[]): string =>
  dryRun([
    { path: "log.ts", diff: ["@@ -1,3 +0,0 @@", "-export function getLog(base: number): number {", "-  return base;", "-}"] },
    { path: "use.ts", diff: ["@@ -1 +1 @@", '-import { getLog } from "./log.ts";', '+import { getLog } from "./moved.ts";'] },
    { path: "moved.ts", diff: [`@@ -0,0 +1,${String(body.length)} @@`, ...body.map((line) => `+${line}`)] },
  ]);

test("a dry run that creates a file loads it, and an error in the new file is owned by it", TIMEOUT, async ({ plantedTree }) => {
  const clean = await plan(plantedTree, TRIAL_TREE, {
    symbols: [`${LOG}#getLog`],
    trial: readDryRun(movedDryRun(["export function getLog(base: number): number {", "  return base;", "}"]), GRAPH_SOURCE),
  });
  expect(clean.trial).toMatchObject({ edited: [LOG, USE, MOVED], refused: [], errors: [], syntax: [], control: "caught" });
  const broken = await plan(plantedTree, TRIAL_TREE, {
    symbols: [`${LOG}#getLog`],
    trial: readDryRun(movedDryRun(["export function getLog(base: number): number {", "  return missing(base);", "}"]), GRAPH_SOURCE),
  });
  expect(broken.trial?.errors.map(({ at, code, cause }) => `${at} TS${String(code)} ${cause}`)).toEqual([`${MOVED}:2 TS2304 ${MOVED}`]);
});

// A codemod run for real into a scratch checkout: the trial reads the checkout's changes from git, so a created file far
// past the length a dry run's diff is cut at is judged whole, down to its last line.
test("a trial over a checkout the codemod ran on judges a long created file whole", TIMEOUT, async ({ plantedTree }) => {
  const checkout = await plantedTree(graphTree(TRIAL_TREE));
  execFixtureGit(checkout, ["init", "-q"]);
  configureFixtureGitIdentity(checkout);
  execFixtureGit(checkout, ["add", "-A"]);
  execFixtureGit(checkout, ["commit", "-q", "-m", "chore: the tree before the move"]);
  const filler = Array.from({ length: 1200 }, (_, at) => `export const filler${String(at)} = ${String(at)};`);
  const moved = ["export function getLog(base: number): number {", "  return base;", "}", ...filler, "export const last: number = missing;"];
  writeFileSync(join(checkout, MOVED), `${moved.join("\n")}\n`);
  writeFileSync(join(checkout, USE), TRIAL_TREE[USE].replace("./log.ts", "./moved.ts"));
  rmSync(join(checkout, LOG));
  const report = await plan(plantedTree, TRIAL_TREE, { symbols: [`${LOG}#getLog`], trial: readAppliedTree(checkout) });
  expect(report.trial).toMatchObject({ edited: [LOG, USE, MOVED], refused: [], syntax: [], control: "caught" });
  expect(report.trial?.errors.map(({ at, code }) => `${at} TS${String(code)}`)).toEqual([`${MOVED}:${String(moved.length)} TS2304`]);
});

// Every compiler a trial starts and disposes has been reaped once the run resolves: an unreaped one stays a defunct
// child of the tool for the rest of the run.
test("a trial run leaves no compiler process unreaped", TIMEOUT, async ({ plantedTree }) => {
  const children: ChildProcess[] = [];
  const take = (message: unknown): void => {
    const child = spawnedChild(message);
    if (child !== undefined) {
      children.push(child);
    }
  };
  subscribe("child_process", take);
  try {
    await plan(plantedTree, TRIAL_TREE, {
      symbols: [`${LOG}#getLog`],
      trial: readDryRun(movedDryRun(["export function getLog(base: number): number {", "  return base;", "}"]), GRAPH_SOURCE),
    });
  } finally {
    unsubscribe("child_process", take);
  }
  expect(children.length).toBeGreaterThan(0);
  expect(children.filter((child) => child.exitCode === null && child.signalCode === null).map(({ pid }) => pid)).toEqual([]);
});

// The plugin author worlds are one program each, and every target's literal search reads the same ones: a run opens
// them once, however many targets it plans.
const AUTHOR_TREE = {
  ...SYMBOL_TREE,
  "packages/showcase-plugins/bundles/main/main.ts": "export const authored = 1;\n",
  "packages/showcase-plugins/tsconfig.author-main.json": plantedTsconfig({ lib: LIB, include: ["bundles/*/main.ts"] }),
};

async function childrenOf(run: () => Promise<unknown>): Promise<number> {
  let spawned = 0;
  const take = (message: unknown): void => {
    spawned += spawnedChild(message) === undefined ? 0 : 1;
  };
  subscribe("child_process", take);
  try {
    await run();
  } finally {
    unsubscribe("child_process", take);
  }
  return spawned;
}

test("a run opens the plugin author worlds once, however many targets it plans", TIMEOUT, async ({ plantedTree }) => {
  const one = await childrenOf(() => plan(plantedTree, AUTHOR_TREE, { symbols: [`${LOG}#getLog`] }, { git: true }));
  const three = await childrenOf(() => plan(plantedTree, AUTHOR_TREE, { symbols: [`${LOG}#getLog`, `${USE}#top`], types: [`${LOG}#Logger`] }, { git: true }));
  expect(one).toBeGreaterThan(0);
  expect(three).toBe(one);
});

// The codemod CLI cuts a long diff short and keeps its hunk header, so a cut diff applies cleanly to an empty file and
// would trial a fragment of the new text.
test("a dry run diff cut short of its hunk header's counts is refused, never trialled as a fragment", TIMEOUT, async ({ plantedTree }) => {
  const whole = ["export function getLog(base: number): number {", "  return base;", "}"];
  const cut = dryRun([
    { path: "log.ts", diff: ["@@ -1,3 +0,0 @@", "-export function getLog(base: number): number {", "-  return base;", "-}"] },
    { path: "moved.ts", diff: [`@@ -0,0 +1,${String(whole.length)} @@`, ...whole.slice(0, 2).map((line) => `+${line}`), "", "... (diff truncated)"] },
  ]);
  const report = await plan(plantedTree, TRIAL_TREE, { trial: readDryRun(cut, GRAPH_SOURCE) });
  expect(report.trial).toMatchObject({ edited: [LOG], refused: [{ file: MOVED, why: "diff-truncated" }], syntax: [] });
});

// Each place a name can sit that no site holds, by the literal search's own classifier: the kind and the file type a
// text-only hit carries, one row per kind.
const TEXT_ROWS = [
  { file: USE, line: "// getLog is the door", kind: "comment", type: "parsed" },
  { file: USE, line: 'export const label = "getLog";', kind: "string", type: "parsed" },
  { file: USE, line: "export const shown = `getLog`;", kind: "template", type: "parsed" },
  { file: USE, line: "/** Wraps getLog. */", kind: "jsdoc", type: "parsed" },
  { file: USE, line: "export const wraps = 1;", kind: null, type: "parsed" },
  { file: "docs/notes.md", line: "# getLog", kind: "doc", type: "doc" },
  { file: "packages/a/config.json", line: '{ "getLog": 1 }', kind: "config-key", type: "config" },
  { file: "packages/a/config.yml", line: "name: getLog", kind: "config-value", type: "config" },
  { file: "packages/a/src/look.css", line: ".getLog { color: red; }", kind: "other", type: "other" },
  { file: "packages/a/index.html", line: '<div id="getLog"></div>', kind: "other", type: "other" },
] as const satisfies readonly { readonly file: string; readonly line: string; readonly kind: HitKind | null; readonly type: FileType }[];

test("each text-only hit carries its kind and file type, and every file type outside TypeScript is kept by extension", TIMEOUT, async ({ plantedTree }) => {
  const files: Record<string, string[]> = { [LOG]: ["export function getLog(base: number): number {", "  return base;", "}"] };
  files[USE] = ['import { getLog } from "./log.ts";', "export const top = getLog(1);", "export function wrapped(): number {", "  return 1;", "}"];
  for (const { file, line } of TEXT_ROWS) {
    files[file] = [...(files[file] ?? []), line];
  }
  const report = await plan(
    plantedTree,
    Object.fromEntries(Object.entries(files).map(([file, lines]) => [file, `${lines.join("\n")}\n`])),
    { symbols: [`${LOG}#getLog`] },
    { git: true },
  );
  const text = report.targets[0]?.textOnly;
  const lineOf = (file: string, line: string): string => `${file}:${String((files[file] ?? []).indexOf(line) + 1)}`;
  expect(text?.hits.map(({ at, kind, fileType }) => `${at} ${kind} ${fileType}`)).toEqual(
    expect.arrayContaining(TEXT_ROWS.flatMap(({ file, line, kind, type }) => (kind === null ? [] : [`${lineOf(file, line)} ${kind} ${type}`]))),
  );
  expect(Object.keys(text?.byExtension ?? {}).toSorted()).toEqual([".css", ".html", ".json", ".md", ".yml"]);
  expect(text?.kinds).toMatchObject({ string: 1, template: 1, comment: 1, jsdoc: 1, doc: 1, "config-key": 1, "config-value": 1, other: 2 });
  // The receipt names what the search read: every tracked file, the ones a hit sits in, and its grep.
  expect(text?.receipt).toMatchObject({ searched: Object.keys(graphTree(files as never)).length, matched: 7, ignored: 0 });
  expect(text?.receipt.args.slice(0, 2)).toEqual(["-n", "-I"]);
});

// A codemod's keyed dry run, as its keying mode reports: each file's transform output under the run's step outputs.
const keyedRun = (sites: readonly string[]): string =>
  JSON.stringify({ event: "run_finished", steps: [{ result: { outputs: [{ keyed: sites.map((site) => ({ site, reason: "planted" })), unkeyed: [] }] } }] });

const RECONCILE_TREE = {
  [LOG]: "export function getLog(base: number): number {\n  return base;\n}\n",
  [BARREL]: 'export { getLog } from "./log.ts";\n',
  [USE]: 'import { getLog } from "./log.ts";\nexport function run(): number {\n  return getLog(1);\n}\n',
  [LOCAL]: 'export function getLog(): string {\n  return "local";\n}\nexport const local = getLog();\n',
};

test("a reconcile buckets keys on both sides, checker-only keys with their hiding shape, and codemod-only lookalikes", TIMEOUT, async ({ plantedTree }) => {
  // The codemod keyed the caller, the declaration by its row key and the same-named local's call; it never saw the barrel.
  const keys = readCodemodKeys(keyedRun([`${USE}#run#call#0`, `${LOG}:getLog`, `${LOCAL}#module#call#0`]));
  const report = await plan(
    plantedTree,
    RECONCILE_TREE,
    { symbols: [`${LOG}#getLog`], reconcile: { keys, explained: new Map([[`${BARREL}#module#export#0`, "a barrel the rename leaves to the export"]]) } },
    { git: true },
  );
  const reconcile = report.reconcile;
  expect(reconcile?.codemodKeys).toBe(3);
  expect(reconcile?.both).toEqual([`${LOG}#getLog#declaration#0`, `${USE}#run#call#0`]);
  expect(reconcile?.checkerOnly.map(({ key, kind, explained }) => `${key} ${kind} ${explained ?? "unexplained"}`)).toEqual([
    `${BARREL}#module#export#0 export a barrel the rename leaves to the export`,
    `${USE}#module#import#0 import unexplained`,
  ]);
  expect(reconcile?.codemodOnly).toEqual([{ key: `${LOCAL}#module#call#0`, explained: null }]);
  expect(reconcile?.unexplained).toBe(2);
});

test("a reconcile with an unexplained one-sided key fails the run", SPAWNS_CLI, async ({ plantedTree, runCli }) => {
  const root = await plantedTree(graphTree(RECONCILE_TREE));
  writeFileSync(join(root, "dry.jsonl"), keyedRun([`${USE}#run#call#0`, `${LOCAL}#module#call#0`]));
  const run = await runCli("unwired", ["graph-sites", `${LOG}#getLog`, "--reconcile=dry.jsonl", `--root=${root}`, "--out=sites.json"]);
  await expect(run).toExitWith(EXIT.violations);
  expect(run.stdout).toContain(`reconcile\tcodemod-only\t${LOCAL}#module#call#0\tunexplained`);
});

// A planted history: a caller written in one commit, a second caller added with its own trailer, then a format sweep
// over the first caller's line.
async function history(plantedTree: (tree: Record<string, string>) => Promise<string>): Promise<string> {
  const root = await plantedTree(graphTree({ [LOG]: RECONCILE_TREE[LOG], [USE]: RECONCILE_TREE[USE] }));
  const commit = (message: string): void => {
    execFixtureGit(root, ["add", "-A"]);
    execFixtureGit(root, ["commit", "-q", "-m", message]);
  };
  execFixtureGit(root, ["init", "-q"]);
  configureFixtureGitIdentity(root);
  commit("feat: the first caller\n\nCloses: 4101");
  writeFileSync(
    join(root, USE),
    'import { getLog } from "./log.ts";\nexport function run(): number {\n  return getLog(1);\n}\n// getLog again\nexport const again = getLog(2);\n',
  );
  commit("feat: a second caller\n\nRefs: 4102");
  writeFileSync(
    join(root, USE),
    'import { getLog } from "./log.ts";\nexport function run(): number {\n  return getLog( 1 );\n}\n// getLog again\nexport const again = getLog(2);\n',
  );
  commit("style: biome format pass");
  return root;
}

const PROVENANCE = { context: 1, ignoreSweeps: true, wide: 50 } as const;

test("provenance names the commit that wrote each line, its trailers, and walks past a format sweep", TIMEOUT, async ({ plantedTree }) => {
  const root = await history(plantedTree);
  const report = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${LOG}#getLog`], provenance: PROVENANCE }, () => undefined);
  const sites = report.targets[0]?.sites ?? [];
  const origin = (line: number): string => {
    const found = sites.find(({ path, line: at }) => path === USE && at === line)?.provenance?.origin;
    return `${found?.subject ?? "none"} closes=${(found?.closes ?? []).join(",")} refs=${(found?.refs ?? []).join(",")}`;
  };
  expect(origin(3)).toBe("feat: the first caller closes=4101 refs=");
  expect(origin(6)).toBe("feat: a second caller closes= refs=4102");
  expect(sites.find(({ path, line }) => path === USE && line === 3)?.provenance).toMatchObject({
    scope: "run",
    context: ["export function run(): number {", "  return getLog( 1 );", "}"],
  });
  const comment = report.targets[0]?.textOnly?.hits.find(({ kind }) => kind === "comment");
  expect(comment?.provenance?.origin?.subject).toBe("feat: a second caller");
  expect(report.blame?.sweeps.map(({ subject, why }) => `${subject} ${why}`)).toEqual(["style: biome format pass format"]);
  // Told not to walk past sweeps, blame names the sweep.
  const bare = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${LOG}#getLog`], provenance: { ...PROVENANCE, ignoreSweeps: false } }, () => undefined);
  expect(bare.targets[0]?.sites.find(({ path, line }) => path === USE && line === 3)?.provenance?.origin?.subject).toBe("style: biome format pass");
});

const originAt = (report: SitesReport, path: string, line: number): string =>
  report.targets[0]?.sites.find((site) => site.path === path && site.line === line)?.provenance?.origin?.subject ?? "no origin";

test("an untracked caller carries no origin, the run completes, and the blame line counts the file it skipped", TIMEOUT, async ({ plantedTree }) => {
  const root = await history(plantedTree);
  const fresh = `${GRAPH_SOURCE}/fresh.ts`;
  writeFileSync(join(root, fresh), 'import { getLog } from "./log.ts";\nexport const fresh = getLog(3);\n');
  const report = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${LOG}#getLog`], provenance: PROVENANCE }, () => undefined);
  expect([originAt(report, fresh, 2), originAt(report, USE, 3)]).toEqual(["no origin", "feat: the first caller"]);
  expect(report.blame?.untracked).toBe(1);
});

test("a tracked line changed since the last commit carries no origin, beside its committed neighbours", TIMEOUT, async ({ plantedTree }) => {
  const root = await history(plantedTree);
  writeFileSync(
    join(root, USE),
    'import { getLog } from "./log.ts";\nexport function run(): number {\n  return getLog( 1 );\n}\n// getLog again\nexport const again = getLog(4);\n',
  );
  const report = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${LOG}#getLog`], provenance: PROVENANCE }, () => undefined);
  expect([originAt(report, USE, 6), originAt(report, USE, 3)]).toEqual(["no origin", "feat: the first caller"]);
  expect(report.blame?.untracked).toBe(0);
});
