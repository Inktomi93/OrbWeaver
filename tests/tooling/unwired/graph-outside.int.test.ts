// A unit only code outside the product reaches is split by who reaches it: the testkit, tooling, or a test file itself;
// a unit nothing reaches whose definition does work on load is an unused effect, apart from a dead one. Snap drives the real
// app, so what it reaches is product-used (D357).
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { OUTSIDE_NOTES } from "../../../tooling/src/unwired/engine/analyse.ts";
import type { Bucket, GraphScan } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, LIB, labelsIn, plantedKnip } from "./_planted.ts";

const MAIN = `${GRAPH_SOURCE}/main.ts`;
const UNITS = `${GRAPH_SOURCE}/units.ts`;
const KIT = "tests/support/kit.ts";
const TOOL = "tooling/src/tool.ts";
const DIRECT = "tests/a/units.test.ts";
const SNAP = "tooling/src/snap/drive.ts";
const labels = (scan: GraphScan, bucket: Bucket): readonly string[] => scan.analysis[bucket].map(({ label }) => label);

// A knip config that adds the tree's own tests and tooling to the population, beside the package's entry.
const KNIP = plantedKnip({
  workspaces: { "packages/a": { entry: ["src/main.ts!"], project: ["src/**/*.ts!"] }, ".": { project: ["tests/**/*.ts", "tooling/**/*.ts"] } },
});

test("a unit the testkit, tooling or a test file alone reaches is split by its reacher; a dead call is an unused effect", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": KNIP,
    [MAIN]: 'import { used } from "./units.ts";\nused();',
    [UNITS]: [
      "export const used = (): number => 1;",
      "export const kitOnly = (): number => 2;",
      "export const toolOnly = (): number => 3;",
      "export const testOnly = (): number => 4;",
      "export const snapOnly = (): number => 7;",
      "const start = (): number => 5;",
      "export const started = start();",
      "export const plain = 6;",
      "const maybe = (): number | undefined => 8;",
      // a non-null assertion still runs its call on load
      "export const asserted = maybe()!;",
    ].join("\n"),
    [KIT]: 'import { kitOnly } from "../../packages/a/src/units.ts";\nkitOnly();',
    [TOOL]: 'import { toolOnly } from "../../packages/a/src/units.ts";\ntoolOnly();',
    [SNAP]: 'import { snapOnly } from "../../../packages/a/src/units.ts";\nsnapOnly();',
    [DIRECT]: 'import { testOnly } from "../../packages/a/src/units.ts";\ntestOnly();',
  });
  expect({
    kit: labels(scan, "testkit-only"),
    tool: labels(scan, "tooling-only"),
    direct: labels(scan, "test-direct-only"),
    effect: labels(scan, "unused-effect"),
    dead: labels(scan, "dead"),
  }).toEqual({
    kit: [`${UNITS}:kitOnly`],
    tool: [`${UNITS}:toolOnly`],
    direct: [`${UNITS}:testOnly`],
    effect: [`${UNITS}:started`, `${UNITS}:asserted`],
    // `start` and `maybe` run when the effects that call them load.
    dead: [`${UNITS}:plain`],
  });
});

// A declaration whose evaluation registers on load keeps the registration only while its module loads, so deleting it
// compiles clean and drops the effect: a call anywhere its definition evaluates, a tagged template, a class decorator
// or a static block is an unused effect. What that evaluation calls runs on load too, so it is live. A call inside a
// function, a method or an instance field initializer is deferred until something runs it: that declaration, and a
// helper only such a body calls, stay dead.
const REGISTRY = `${GRAPH_SOURCE}/registry.ts`;

test("a declaration whose definition registers on load is an unused effect; one that defers the call is dead", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    "knip.ts": plantedKnip({ workspaces: { "packages/a": { entry: ["src/main.ts!"], project: ["src/**/*.ts!"] } } }),
    [MAIN]: 'import "./registry.ts";',
    [REGISTRY]: [
      "const seen: string[] = [];",
      "const register = (name: string): string => { seen.push(name); return name; };",
      'const tag = (parts: TemplateStringsArray): string => register(parts.join(""));',
      'const mark = <T>(value: T, _context: ClassDecoratorContext): T => { register("marked"); return value; };',
      "const onlyLater = (): number => 9;",
      'export const table = { a: register("a") };',
      'export const listed = [register("b")];',
      "export const tagged = tag`c`;",
      'export const either = register("d") ?? "e";',
      "@mark",
      "export class Marked {}",
      "export class Static {",
      '  static { register("s"); }',
      "  readonly later = onlyLater();",
      "}",
      'export const deferred = { run: (): string => register("f") };',
      'export const timed = { now: register("t"), later: (): number => onlyLater() };',
      "export class Lazy {",
      '  readonly made = register("g");',
      '  make(): string { return register("h"); }',
      "}",
    ].join("\n"),
  });
  expect({ effect: labels(scan, "unused-effect"), dead: labels(scan, "dead") }).toEqual({
    effect: [
      `${REGISTRY}:table`,
      `${REGISTRY}:listed`,
      `${REGISTRY}:tagged`,
      `${REGISTRY}:either`,
      `${REGISTRY}:Marked`,
      `${REGISTRY}:Static`,
      `${REGISTRY}:timed`,
    ],
    dead: [`${REGISTRY}:onlyLater`, `${REGISTRY}:deferred`, `${REGISTRY}:Lazy`],
  });
});

// A member the product never reads, writes or reaches is untouched though a test reads it: a testkit read is no edge the
// product runs. The member the product reads off the same value is one control; the member a concise arrow's literal
// names through `keyof Report` is the other, as deleting it fails the compile.
const REPORT = `${GRAPH_SOURCE}/report.ts`;

test("a member only the testkit reads is untouched; a test's read is no product edge into it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": KNIP,
    [MAIN]: 'import { sweep } from "./report.ts";\nconsole.log(sweep().held);',
    [REPORT]: [
      "export interface Report { readonly restored: number; readonly held: number; readonly failed: number }",
      "type Disposition = keyof Report;",
      'const one = (): Disposition => "restored";',
      "export function sweep(): Report {",
      "  const report = { restored: 0, held: 0, failed: 0 } satisfies Record<Disposition, number>;",
      "  console.log(report[one()]);",
      "  return report;",
      "}",
    ].join("\n"),
    [KIT]: 'import { sweep } from "../../packages/a/src/report.ts";\nexport const seen = sweep().failed;',
  });
  expect(labelsIn(scan, "member-untouched", REPORT)).toEqual(["Report.failed"]);
});

// A testkit fake that fills a product interface is reached by the product's dispatch, but its file is no script whose
// output ships (D357): a read there stays a test's read. `Hit.blockKeys`, written by the product and read only beside
// the fake, is write-only and its row names that reader; `Hit.text`, which the product reads, is the control.
const HIT = `${GRAPH_SOURCE}/hit.ts`;

test("a member the product writes and only a testkit file beside a product fake reads is write-only, its reader named", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": KNIP,
    [MAIN]: 'import { hit, use } from "./hit.ts";\nconsole.log(hit().text, use);',
    [HIT]: [
      "export interface Port { read(): number }",
      "export interface Hit { readonly blockKeys: readonly number[]; readonly text: string }",
      'export const hit = (): Hit => ({ blockKeys: [1], text: "t" });',
      "export const use = (port: Port): number => port.read();",
    ].join("\n"),
    [KIT]: [
      'import { hit, type Port } from "../../packages/a/src/hit.ts";',
      "export const fake: Port = {",
      "  read() {",
      "    return 1;",
      "  },",
      "};",
      "export const keys = hit().blockKeys;",
    ].join("\n"),
  });
  const rows = scan.analysis["member-write-only"]
    .filter(({ label }) => label.startsWith(`${HIT}:`))
    .map(({ label, note }) => [label.slice(HIT.length + 1), note]);
  expect(rows).toEqual([["Hit.blockKeys", expect.stringContaining(`${OUTSIDE_NOTES.read}, first at ${KIT}:7`)]]);
});

// The product's dispatch into a testkit fake reaches the fake, but never makes the testkit module the product's: a unit
// only that module calls stays testkit-only. The unit the product itself calls is the control.
test("a product dispatch into a testkit fake leaves the fake's module out of product reach", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": KNIP,
    [MAIN]: 'import { use, used } from "./units.ts";\nconsole.log(use, used());',
    [UNITS]: [
      "export interface Port { read(): number }",
      "export const use = (port: Port): number => port.read();",
      "export const used = (): number => 1;",
      "export const kitOnly = (): number => 2;",
    ].join("\n"),
    [KIT]: [
      'import { kitOnly, type Port } from "../../packages/a/src/units.ts";',
      "export const fake: Port = {",
      "  read() {",
      "    return 1;",
      "  },",
      "};",
      "kitOnly();",
    ].join("\n"),
  });
  expect({ kit: labels(scan, "testkit-only"), dead: labels(scan, "dead") }).toEqual({ kit: [`${UNITS}:kitOnly`], dead: [] });
});

// A testkit module's top-level initializer runs when a test loads the module, so the unit it calls is the testkit's
// even when nothing reads the binding. A product file's unread effect reports, and the unit it calls runs with it.
test("a unit a testkit top-level initializer calls is testkit-only; a product effect's callee runs with it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": KNIP,
    [MAIN]: 'import { used } from "./units.ts";\nused();',
    [UNITS]: [
      "export const used = (): number => 1;",
      "export const unit = (): number => 2;",
      "const start = (): number => 3;",
      "export const started = start();",
    ].join("\n"),
    [KIT]: 'import { unit } from "../../packages/a/src/units.ts";\nexport const x = unit();',
  });
  expect({ kit: labels(scan, "testkit-only"), dead: labels(scan, "dead"), effect: labels(scan, "unused-effect") }).toEqual({
    kit: [`${UNITS}:unit`],
    dead: [],
    effect: [`${UNITS}:started`],
  });
});

// The testkit's own tests are consumer roots, yet a unit only they reach exists to keep those tests alive: it reports
// apart, naming the self-test. A unit a product test also reaches through the same helper is testkit-only, and one a
// testkit kernel entry runs stays consumer-only.
const SELF_TEST = "tests/support/iso/helper.int.test.ts";
const SELF_KNIP = plantedKnip({
  workspaces: {
    "packages/a": { entry: ["src/main.ts!"], project: ["src/**/*.ts!"] },
    "tests/support": { entry: ["iso/kernel.ts", "iso/**/*.int.test.ts"], ignore: ["**"] },
    ".": { project: ["tests/**/*.ts", "tooling/**/*.ts"] },
  },
});

test("a unit only a testkit self-test reaches reports testkit-self-only, naming the self-test", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": SELF_KNIP,
    [MAIN]: 'import { used } from "./units.ts";\nused();',
    [UNITS]: [
      "export const used = (): number => 1;",
      "export const selfOnly = (): number => 2;",
      "export const sharedOnly = (): number => 3;",
      "export const kernelOnly = (): number => 4;",
    ].join("\n"),
    "tests/support/iso/helper.ts": 'import { selfOnly } from "../../../packages/a/src/units.ts";\nexport const helper = (): number => selfOnly();',
    [SELF_TEST]: 'import { helper } from "./helper.ts";\nhelper();',
    "tests/support/iso/shared.ts": 'import { sharedOnly } from "../../../packages/a/src/units.ts";\nexport const shared = (): number => sharedOnly();',
    "tests/support/iso/shared.int.test.ts": 'import { shared } from "./shared.ts";\nshared();',
    "tests/a/shared.test.ts": 'import { shared } from "../support/iso/shared.ts";\nshared();',
    "tests/support/iso/kernel.ts": 'import { kernelOnly } from "../../../packages/a/src/units.ts";\nkernelOnly();',
  });
  expect({
    self: scan.analysis["testkit-self-only"].map(({ label, note }) => [label, note]),
    kit: labels(scan, "testkit-only"),
    consumer: labels(scan, "consumer-only"),
  }).toEqual({
    self: [[`${UNITS}:selfOnly`, `reached only from testkit self-tests: ${SELF_TEST}`]],
    kit: [`${UNITS}:sharedOnly`],
    consumer: [`${UNITS}:kernelOnly`],
  });
});

// A leading underscore pins a top-level binding unread on purpose (noUnusedLocals' convention), so what it reaches is
// kept. Only a product file's pin is a ruling: a pin in a test keeps nothing.
test("a product pin keeps what it reaches; a test's pin keeps nothing", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
    "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tests", "tooling"] }),
    "knip.ts": KNIP,
    [MAIN]: 'import { used } from "./units.ts";\nused();',
    [UNITS]: [
      "export const used = (): number => 1;",
      "export const pinned = (): number => 2;",
      "export const testPinned = (): number => 3;",
      "const _pin = pinned();",
      "const unpinned = used();",
    ].join("\n"),
    [DIRECT]: 'import { testPinned } from "../../packages/a/src/units.ts";\nconst _testPin = testPinned();',
  });
  // the test's pin is an unused binding like any other, so the unit only its initializer calls is dead
  expect({ kept: labels(scan, "kept-by-ruling"), dead: labels(scan, "dead"), effect: labels(scan, "unused-effect") }).toEqual({
    kept: [`${UNITS}:pinned`, `${UNITS}:_pin`],
    dead: [`${UNITS}:testPinned`],
    effect: [`${UNITS}:unpinned`],
  });
});
