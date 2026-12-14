// The site key has two builders: `pnpm unwired graph-sites` from the checker (`keySites` in
// tooling/src/unwired/questions/site-plan.ts) and a codemod from syntax (`SiteKeys` in tooling/src/codemods/lib/site-key.ts).
// A plan the census writes is only applied as planned when both key every call of one tree alike, so this runs both over
// the same planted tree and compares the call keys whole. A shape codemod's keying run must meet the checker's keys
// too, or `graph-sites --reconcile` finds every key one-sided.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { readCodemodKeys } from "../../../tooling/src/unwired/questions/reconcile.ts";
import type { SitesAsk } from "../../../tooling/src/unwired/questions/site-plan.ts";
import { sitesGraph } from "../../../tooling/src/unwired/questions/site-plan.ts";
import { GRAPH_SOURCE, graphTree } from "../unwired/_planted.ts";

const ROOT = join(import.meta.dirname, "../../..");
const CODEMOD_BIN = join(ROOT, "node_modules/.bin/codemod");
const THREAD_PARAMETER = join(ROOT, "tooling/src/codemods/thread-parameter");
const PLAN = "codemod-thread-parameter.json";
const LOG = `${GRAPH_SOURCE}/log.ts`;
const NO_ASK: Omit<SitesAsk, "root"> = { symbols: [], types: [], files: null, inScope: [], check: null, trial: null, reconcile: null, provenance: null };

// One call in every scope shape the key rule names, two in some, and the shapes the binding proof reaches past a static import.
const TREE = {
  [LOG]: [
    "export function getLog(): number {",
    "  return 1;",
    "}",
    "export const own = (): number => getLog();",
    "export function nested(): number {",
    "  const getLog = (): number => 2;",
    "  return getLog();",
    "}",
  ].join("\n"),
  [`${GRAPH_SOURCE}/use.ts`]: [
    'import { getLog } from "./log.ts";',
    "export const top = getLog();",
    "export function run(): number {",
    "  getLog();",
    "  return getLog();",
    "}",
    "export function* steps(): Generator<number> {",
    "  yield getLog();",
    "}",
    "export class Worker {",
    "  constructor() {",
    "    getLog();",
    "  }",
    "  get level(): number {",
    "    return getLog();",
    "  }",
    "  start(): number {",
    "    const inner = function (): number {",
    "      return getLog();",
    "    };",
    "    return inner();",
    "  }",
    "  field = (): number => getLog();",
    "}",
    "export const api = { handle: (): number => getLog(), method(): number { return getLog(); } };",
    "export const lazy = function* (): Generator<number> {",
    "  yield getLog();",
    "};",
  ].join("\n"),
  [`${GRAPH_SOURCE}/dynamic.ts`]: ['const { getLog } = await import("./log.ts");', "export const later = (): number => getLog();"].join("\n"),
  [`${GRAPH_SOURCE}/local.ts`]: ["function getLog(): string {", '  return "local";', "}", "export const local = getLog();"].join("\n"),
};

// A plan no call can satisfy: every call of getLog is refused, and each refusal names its key.
const REFUSE_EVERY_CALL = [{ callee: "getLog", declaredIn: LOG, from: "./log.ts", argument: 9, binders: ["noBinderHasThisName"], field: "unused" }];

const REFUSED = /\brefused (\S+) getLog:/u;

function codemodCallKeys(root: string): readonly string[] {
  writeFileSync(join(root, PLAN), JSON.stringify(REFUSE_EVERY_CALL));
  const args = [
    "--disable-analytics",
    "workflow",
    "run",
    "-w",
    THREAD_PARAMETER,
    "-t",
    root,
    "--dry-run",
    "--no-interactive",
    "--allow-dirty",
    "--format",
    "jsonl",
  ];
  const run = spawnSync(CODEMOD_BIN, args, { cwd: ROOT, encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .flatMap((line) => {
      const event: unknown = JSON.parse(line);
      const logged = typeof event === "object" && event !== null && "line" in event && typeof event.line === "string" ? event.line : "";
      return REFUSED.exec(logged)?.[1] ?? [];
    });
}

test("a codemod keys every call of a symbol as the census keys it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${LOG}#getLog`] }, () => undefined);
  const census = (report.targets[0]?.sites ?? []).filter(({ kind }) => kind === "call").map(({ key }) => key);
  expect(census.length).toBeGreaterThan(10);
  expect(codemodCallKeys(root).toSorted()).toEqual(census.toSorted());
});

// The ordinal counts per reference kind, so the kind is in the key: the import of getLog and the first call in use.ts's
// module scope are both ordinal 0, and only the kind tells them apart; the second module-level call sits in `lazy`, a generator expression, which names nothing.
test("two reference kinds at one name in one scope get distinct keys", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${LOG}#getLog`] }, () => undefined);
  const sites = report.targets[0]?.sites ?? [];
  const use = `${GRAPH_SOURCE}/use.ts`;
  expect(sites.filter(({ path, key }) => path === use && key.startsWith(`${use}#module#`)).map(({ key, kind }) => `${kind} ${key}`)).toEqual([
    `import ${use}#module#import#0`,
    `call ${use}#module#call#0`,
    `call ${use}#module#call#1`,
  ]);
  expect(new Set(sites.map(({ key }) => key)).size).toBe(sites.length);
});

const DROP_PROVEN_CAST_ID = join(ROOT, "tooling/src/codemods/drop-proven-cast-id");
const IDS = `${GRAPH_SOURCE}/ids.ts`;
const CAST_USE = `${GRAPH_SOURCE}/cast-use.ts`;
const CAST_TREE = {
  [IDS]: "export function castId<T>(value: string): T {\n  return value as T;\n}\n",
  [CAST_USE]: [
    'import { castId } from "./ids.ts";',
    'type Id = string & { readonly brand: "id" };',
    'const row = "x";',
    "export const first = castId<Id>(row);",
    "export function load(raw: string): Id {",
    "  return castId<Id>(raw);",
    "}",
  ].join("\n"),
};

// drop-proven-cast-id's keying run over the lint's two findings, as the `--format jsonl` stream a reconcile reads.
function castIdKeyingRun(root: string): string {
  writeFileSync(join(root, "positions.json"), JSON.stringify([`${CAST_USE}:4`, `${CAST_USE}:6`]));
  const args = ["--disable-analytics", "workflow", "run", "-w", DROP_PROVEN_CAST_ID, "-t", root, "--param", "positions=positions.json"];
  const run = spawnSync(CODEMOD_BIN, [...args, "--dry-run", "--no-interactive", "--allow-dirty", "--format", "jsonl"], { cwd: ROOT, encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
  return run.stdout;
}

test("a shape codemod's keyed calls land on the checker's side of a reconcile", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(CAST_TREE));
  const keys = readCodemodKeys(castIdKeyingRun(root));
  expect(keys).toEqual([`${CAST_USE}#module#call#0`, `${CAST_USE}#load#call#0`]);
  const report = await sitesGraph(root, { ...NO_ASK, root, symbols: [`${IDS}#castId`], reconcile: { keys, explained: new Map() } }, () => undefined);
  expect(report.reconcile?.both).toEqual(expect.arrayContaining([...keys]));
  expect(report.reconcile?.codemodOnly).toEqual([]);
});

const RENAME_IDENTIFIER = join(ROOT, "tooling/src/codemods/rename-identifier");
const RENAMED = "readLog";

// rename-identifier finds no site itself: it renames the sites a graph-sites report plans, keyed on its side. Every
// planned site reached and renamed shows as the same plan over the renamed tree, the declaration's own scope renamed.
test("rename-identifier renames exactly the sites the census plans", { timeout: 180_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const ask = { ...NO_ASK, root, symbols: [`${LOG}#getLog`] };
  const before = await sitesGraph(root, ask, () => undefined);
  writeFileSync(join(root, "codemod-rename-sites.json"), JSON.stringify(before));
  writeFileSync(join(root, "codemod-rename.json"), JSON.stringify({ sites: "codemod-rename-sites.json", to: RENAMED }));
  const args = ["--disable-analytics", "workflow", "run", "-w", RENAME_IDENTIFIER, "-t", root, "--no-interactive", "--allow-dirty"];
  const run = spawnSync(CODEMOD_BIN, args, { cwd: ROOT, encoding: "utf8" });
  expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
  const after = await sitesGraph(root, { ...ask, symbols: [`${LOG}#${RENAMED}`] }, () => undefined);
  const keys = (report: typeof before): readonly string[] => (report.targets[0]?.sites ?? []).map(({ key }) => key).toSorted();
  expect(keys(before).length).toBeGreaterThan(10);
  expect(keys(after)).toEqual(
    keys(before)
      .map((key) => key.replaceAll("#getLog#", `#${RENAMED}#`))
      .toSorted(),
  );
});
