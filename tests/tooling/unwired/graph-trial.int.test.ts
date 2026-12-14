// graph-trial deletes each finding of the named buckets in a throwaway snapshot: the delete removes the whole member,
// property or declaration, an error the removal adds in a file that imports it names its reader, only the declaring
// file and its importers are checked, and TypeScript's unused-code diagnostics are diffed against the graph.

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { SHOWCASE_PLUGIN_SLUGS } from "@orb/showcase-plugins";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { execFixtureGit } from "@orb/tooling/floor/git/git-fixture";
import type { TestOptions } from "vitest";
import { z } from "zod";
import { EXIT } from "../../../tooling/src/floor/cli/exit-contract.ts";
import type { TrialReport, SortVerdict as Verdict } from "../../../tooling/src/unwired/index.ts";
import {
  BLIND_SHAPES,
  BUCKETS,
  PROFILES,
  SNAP_SOURCE,
  TRIAL_BUCKETS,
  TRIAL_NO_VERDICT,
  TRIAL_VERDICTS,
  trialGraph,
  SORT_VERDICTS as VERDICTS,
  WATCH,
} from "../../../tooling/src/unwired/index.ts";
import { DEAD_CHANNEL_MESSAGES, GRAPH_SOURCE, graphScan, graphTree, JSX_NAMESPACE, LIB as LIBS, STORE_PACKAGE, STORES, WORLD, ZOD_MODULE } from "./_planted.ts";

const [COMPILE_CLEAN, COMPILE_CLEAN_LITERAL, NAMED_ONLY, REFUTED_REFERENCES, REFUTED, REFUTED_TEST_ONLY, UNRESOLVED, BLIND] = TRIAL_VERDICTS;
const [OPTIONAL_SLOT, REDECLARED_MEMBER] = BLIND_SHAPES;
// The code points TypeScript's line table breaks a line at beside LF; git and editors do not.
const CARRIAGE_RETURN = 0x0d;
const LINE_SEPARATOR = 0x20_28;
const PARAGRAPH_SEPARATOR = 0x20_29;
const [DEAD, , , , , , , TYPE_ONLY, , MEMBER_WRITE_ONLY, MEMBER_SENT_ONLY, MEMBER_UNTOUCHED] = TRIAL_BUCKETS;
const [, KEPT_BY_RULING] = BUCKETS;
const [DEAD_VERDICT, , ASK_VERDICT] = VERDICTS;

// Each case spawns the CLI, which loads the tool's module graph: past the 5 s default under load.
const SPAWNS_CLI: TestOptions = { tags: ["slow"] };
const LIB = `${GRAPH_SOURCE}/lib.ts`;
const MAIN = `${GRAPH_SOURCE}/main.ts`;
const MID = `${GRAPH_SOURCE}/mid.ts`;
const SHAPE = `${GRAPH_SOURCE}/shape.ts`;
const OTHER = `${GRAPH_SOURCE}/other.ts`;
const DOOR = `${GRAPH_SOURCE}/door.ts`;
const RELAY = `${GRAPH_SOURCE}/relay.ts`;
const KEYS = `${GRAPH_SOURCE}/keys.ts`;
const AUGMENT = `${GRAPH_SOURCE}/augment.ts`;
const FIXTURE = `${GRAPH_SOURCE}/shape.json`;
const SCRIPT = "scripts/names.ts";

const progress = (lines: readonly string[]): string => lines.findLast((line) => line.startsWith("trial groups ")) ?? "";

const outcomes = (report: TrialReport): readonly (readonly string[])[] =>
  report.trials.map(({ label, verdict, removed }) => [label, verdict, ...removed.map(({ file, text }) => `${file}: ${text.trim()}`)]);

test("a delete removes a whole interface member, class member or literal method with its comma", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [MAIN]: [
          'import { Box, read, table } from "./lib.ts";',
          "const use = (value: unknown): unknown => value;",
          "use(new Box().kept);",
          'use(read({ kept: "k", last: 1 }));',
          "use(table.first());",
        ].join("\n"),
        [LIB]: [
          "export interface Shape { readonly kept: string; readonly gone?: string; readonly last: number }",
          "export const read = (shape: Shape): string => shape.kept + String(shape.last);",
          "export class Box {",
          "  kept = 1;",
          "  written = 3;",
          "}",
          "export const table = { first(): number { return 1; }, middle(): number { return 2; }, last(): number { return 3; } };",
          // An error the base already has, after both literal cuts: it matches only if the cuts' shifts are counted once.
          'export const broken: number = "x";',
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const lines: string[] = [];
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, MEMBER_WRITE_ONLY], limit: null }, (line) => lines.push(line));
  expect(outcomes(report)).toEqual([
    [`${LIB}:Shape.gone`, COMPILE_CLEAN, `${LIB}: readonly gone?: string;`],
    [`${LIB}:table.middle`, COMPILE_CLEAN, `${LIB}: middle(): number { return 2; },`],
    [`${LIB}:table.last`, COMPILE_CLEAN, `${LIB}: , last(): number { return 3; }`],
    [`${LIB}:Box.written`, COMPILE_CLEAN, `${LIB}: written = 3;`],
  ]);
  // One file, one snapshot: a clean compile confirms the whole group, and the two literal neighbours share the comma
  // between them.
  expect(progress(lines)).toMatch(/ snapshots 1 /u);
  expect(report.trials.map(({ compiles }) => compiles)).toEqual([1, 1, 1, 1]);
});

test("a delete removes a dead exported function's whole statement", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [MAIN]: ['import { run } from "./lib.ts";', "run();"].join("\n"),
        [LIB]: ["export function run(): number { return 1; }", "/** Nothing calls this. */", "export function orphan(): number { return 2; }"].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined);
  expect(outcomes(report)).toEqual([[`${LIB}:orphan`, COMPILE_CLEAN, `${LIB}: /** Nothing calls this. */\nexport function orphan(): number { return 2; }`]]);
});

// The delete edits every export site that names the candidate, so neither a local export list nor a re-export in
// another file is left naming a declaration that no longer exists.
test.for([
  {
    site: "a local export list",
    files: {
      [MAIN]: ['import { run } from "./lib.ts";', "run();"].join("\n"),
      [LIB]: ["function run(): number { return 1; }", "function orphan(): number { return 2; }", "export { run, orphan };"].join("\n"),
    },
    removed: [`${LIB}: function orphan(): number { return 2; }`, `${LIB}: , orphan`],
  },
  {
    site: "a re-export in another file",
    files: {
      [MAIN]: ['import { run } from "./door.ts";', "run();"].join("\n"),
      [DOOR]: 'export { orphan, run } from "./lib.ts";',
      [LIB]: ["export function run(): number { return 1; }", "export function orphan(): number { return 2; }"].join("\n"),
    },
    removed: [`${LIB}: export function orphan(): number { return 2; }`, `${DOOR}: orphan,`],
  },
])("a dead function named by $site is compile-clean with that site removed too", { timeout: 120_000 }, async ({ files, removed }, { plantedTree }) => {
  const root = await plantedTree(graphTree(files, { entries: [MAIN] }));
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined);
  expect(outcomes(report).filter(([label]) => label === `${LIB}:orphan`)).toEqual([[`${LIB}:orphan`, COMPILE_CLEAN, ...removed]]);
});

test("an import its own file never uses is a binding the delete removes: named-only, not refuted", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [MAIN]: ['import { orphan, run } from "./lib.ts";', "run();"].join("\n"),
        [LIB]: ["export function run(): number { return 1; }", "export function orphan(): number { return 2; }"].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`)])).toEqual([
    [`${LIB}:orphan`, NAMED_ONLY, [`${MAIN}:1 binding`]],
  ]);
});

// A for-of binding is a declaration no delete can remove alone: cutting its name leaves a loop that does not parse.
test("a delete that leaves its file unparsable is unresolved, with the edit it tried", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree({ [MAIN]: ["for (const spare of [1]) {", "}"].join("\n") }, { entries: [MAIN] }));
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined);
  expect(
    report.trials.map(({ label, verdict, removed, note }) => [
      label,
      verdict,
      removed.map(({ text }) => text.trim()),
      note?.startsWith("the delete edit does not parse"),
    ]),
  ).toEqual([[`${MAIN}:spare`, UNRESOLVED, ["spare"], true]]);
});

const READER_TREE = (lib: string): Record<string, string> => ({
  [MAIN]: ['import type { Shape } from "./shape.ts";', "const use = (value: number): number => value;", "const shape: Shape = { a: 1 };", "use(shape.a);"].join(
    "\n",
  ),
  [SHAPE]: ['import { DEFAULTS } from "./lib.ts";', "", "export type Shape = typeof DEFAULTS;"].join("\n"),
  [LIB]: lib,
  [OTHER]: "export const alone = 1;",
});

// Find-references names the type read on line 3; the import on line 1 only binds the name.
test("a product read find-references names refutes the finding with no snapshot", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(READER_TREE(["export const DEFAULTS = { a: 1 };", "export const SPARE = 2;"].join("\n")), { entries: [MAIN] }));
  const lines: string[] = [];
  const report = await trialGraph(root, { buckets: [TYPE_ONLY], limit: null }, (line) => lines.push(line));
  expect(report.trials.map(({ label, verdict, references, checked, errors, compiles }) => ({ label, verdict, references, checked, errors, compiles }))).toEqual(
    [{ label: `${LIB}:DEFAULTS`, verdict: REFUTED_REFERENCES, references: [`${SHAPE}:3`], checked: [], errors: [], compiles: 0 }],
  );
  // A refutation by references snapshots nothing, so the trial prints no progress line at all.
  expect(nonEmpty(lines).filter((line) => !line.startsWith(WATCH))).toEqual([]);
});

// One file's candidates share a snapshot. A conditional type's check reads `b` where neither find-references nor the base
// symbol at the error's site names it, so the group halves until `b` stands alone.
test("a group with an unowned error bisects to the one member it reads, counting each member's compiles", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [LIB]: "export interface Shape { readonly kept: string; readonly a: string; readonly b: string; readonly c: string }",
        [MAIN]: [
          'import type { Shape } from "./lib.ts";',
          'type Needs<T> = "b" extends keyof T ? true : false;',
          "const shape: Needs<Shape> = true;",
          "const use = (value: unknown): unknown => value;",
          "use(shape);",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const lines: string[] = [];
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, (line) => lines.push(line));
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(LIB))
      .map(({ label, verdict, errors, compiles }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`), compiles]),
  ).toEqual([
    [`${LIB}:Shape.kept`, COMPILE_CLEAN, [], 2],
    [`${LIB}:Shape.a`, COMPILE_CLEAN, [], 2],
    [`${LIB}:Shape.b`, REFUTED, [`${MAIN}:3 read`], 3],
    [`${LIB}:Shape.c`, COMPILE_CLEAN, [], 3],
  ]);
  // The whole group, its clean half kept+a, the half b+c, then b and c alone.
  expect(progress(lines)).toMatch(/ snapshots 5 /u);
});

// A home-type value two imports from the declaring file, through an alias the middle file infers.
const RELAYED_SHAPE = {
  [LIB]: "export interface Shape { readonly kept: string; readonly b: string }",
  [DOOR]: ['import type { Shape } from "./lib.ts";', "export declare const made: Shape;", "export const keptOf = (shape: Shape): string => shape.kept;"].join(
    "\n",
  ),
  [MID]: ['import { keptOf, made } from "./door.ts";', "export const relayed = made;", "export const kept = keptOf(made);"].join("\n"),
};

// A delete breaks a site that names neither the member nor its file: a constraint on the home type through a
// re-export, a constraint on a home-type value, an assignment two re-exports away, and a constraint, a satisfies check,
// a typeof and a structural assignment on an alias another file infers. Every such site sits in a file the import graph
// says an edit of the declaring file reaches, and an augmenting file reaches the module it augments.
test.for([
  {
    site: "a constraint on the home type through a re-export",
    files: {
      [LIB]: "export interface Shape { readonly kept: string; readonly b: string }",
      [DOOR]: 'export type { Shape } from "./lib.ts";',
      [MAIN]: [
        'import type { Shape } from "./door.ts";',
        'type Needs<T> = "b" extends keyof T ? true : false;',
        "const shape: Needs<Shape> = true;",
        "const use = (value: unknown): unknown => value;",
        "use(shape);",
      ].join("\n"),
    },
    errors: [`${MAIN}:3 read`],
  },
  {
    site: "a constraint on a home-type value from a file that names the home type",
    files: {
      [LIB]: "export interface Shape { readonly kept: string; readonly b: string }",
      [DOOR]: [
        'import type { Shape } from "./lib.ts";',
        "export declare const made: Shape;",
        "export const keptOf = (shape: Shape): string => shape.kept;",
      ].join("\n"),
      [MAIN]: [
        'import { keptOf, made } from "./door.ts";',
        'type Needs<T> = "b" extends keyof T ? true : false;',
        "const view: Needs<typeof made> = true;",
        "const use = (value: unknown): unknown => value;",
        "use(view ? keptOf(made) : undefined);",
      ].join("\n"),
    },
    errors: [`${MAIN}:3 read`],
  },
  {
    site: "an assignment two re-exports away from every file that names the home type",
    files: {
      [LIB]: "export interface Shape { readonly kept: string; b: string }",
      [DOOR]: [
        'import type { Shape } from "./lib.ts";',
        "export declare const made: Shape;",
        "export const keptOf = (shape: Shape): string => shape.kept;",
      ].join("\n"),
      [RELAY]: 'export { keptOf, made } from "./door.ts";',
      [MAIN]: ['import { keptOf, made } from "./relay.ts";', 'made.b = "x";', "keptOf(made);"].join("\n"),
    },
    // The assignment only stores into the member, so the file is reached and the error is a write.
    verdict: NAMED_ONLY,
    errors: [`${MAIN}:2 write`],
  },
  {
    site: "a constraint on an inferred alias two imports from every file that names the home type",
    files: {
      [LIB]: "export interface Shape { readonly kept: string; readonly b: string }",
      [DOOR]: [
        'import type { Shape } from "./lib.ts";',
        "export declare const made: Shape;",
        "export const keptOf = (shape: Shape): string => shape.kept;",
      ].join("\n"),
      [MID]: ['import { keptOf, made } from "./door.ts";', "export type Made = typeof made;", "export const kept = keptOf(made);"].join("\n"),
      [MAIN]: [
        'import { kept, type Made } from "./mid.ts";',
        'type Needs<T> = "b" extends keyof T ? true : false;',
        "const view: Needs<Made> = true;",
        "const use = (value: unknown): unknown => value;",
        "use(view ? kept : undefined);",
      ].join("\n"),
    },
    errors: [`${MAIN}:3 read`],
  },
  {
    site: "a satisfies check on an inferred alias of a home-type value",
    files: {
      ...RELAYED_SHAPE,
      [MAIN]: [
        'import { relayed } from "./mid.ts";',
        'type Needs<T> = "b" extends keyof T ? true : false;',
        "const checked = true satisfies Needs<typeof relayed>;",
        "const use = (value: unknown): unknown => value;",
        "use(checked);",
      ].join("\n"),
    },
    errors: [`${MAIN}:3 read`],
  },
  {
    site: "a constraint on the typeof of an inferred alias",
    files: {
      ...RELAYED_SHAPE,
      [MAIN]: [
        'import { relayed } from "./mid.ts";',
        'type Needs<T> = "b" extends keyof T ? true : false;',
        "const held: Needs<typeof relayed> = true;",
        "const use = (value: unknown): unknown => value;",
        "use(held);",
      ].join("\n"),
    },
    errors: [`${MAIN}:3 read`],
  },
  {
    // A value assignment is a flow the graph follows, so its member is no finding; a type-level assignability check
    // (a non-distributive `extends`) is one the graph does not.
    site: "a structural assignability check on an inferred alias's type",
    files: {
      ...RELAYED_SHAPE,
      [MAIN]: [
        'import { relayed } from "./mid.ts";',
        "type Fits = [typeof relayed] extends [{ readonly b: string }] ? true : false;",
        "const fits: Fits = true;",
        "const use = (value: unknown): unknown => value;",
        "use(fits);",
      ].join("\n"),
    },
    errors: [`${MAIN}:3 read`],
  },
  {
    // Inside an augmentation the augmented module's names are in scope with no import, so the augmenting file reads
    // the home type without importing the file that declares it.
    site: "a read inside an augmentation of the declaring module",
    files: {
      [LIB]: ["export interface Shape { readonly kept: string; readonly b: string }", "export const keptOf = (shape: Shape): string => shape.kept;"].join("\n"),
      [AUGMENT]: ["export {};", 'declare module "./lib.ts" {', '  interface Shape { readonly echo?: Shape["b"] }', "}"].join("\n"),
      [MAIN]: [
        'import { keptOf } from "./lib.ts";',
        'import "./augment.ts";',
        "const use = (value: unknown): unknown => value;",
        'use(keptOf({ kept: "k", b: "v" }));',
      ].join("\n"),
    },
    // The main file writes `b` in a literal, so that write is an error too; the augmentation's `Shape["b"]` is a key
    // use, which reads no data, so the two leave the member named-only.
    verdict: NAMED_ONLY,
    errors: [`${AUGMENT}:3 key`, `${MAIN}:4 write`],
  },
])("a delete that breaks $site is judged there", { timeout: 120_000 }, async ({ files, verdict: judged = REFUTED, errors: expected }, { plantedTree }) => {
  const root = await plantedTree(graphTree(files, { entries: [MAIN] }));
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label === `${LIB}:Shape.b`)
      .map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`)]),
  ).toEqual([[`${LIB}:Shape.b`, judged, expected]]);
  // The checked set holds the breaking file even though it names neither the member nor the file that declares it.
  const [breaking] = expected[0]?.split(":") ?? [];
  expect(report.trials.find(({ label }) => label === `${LIB}:Shape.b`)?.checked).toContain(breaking);
});

// A clean compile says only that the compiler needs no site of the name. A member a product string reads as a key
// (an `in` operand off its owner, cast to `object` so the graph sees no read) is compile-clean-literal with the hit, the string that only builds a constant listed after it. A JSON key in a file under a package's src that no
// product module loads, and a string in a script, only annotate, a product read of another type's member of the same name is no hit, and neither
// is a comment or the candidate's own sites (its declaration, a re-export the delete removes): those stay compile-clean.
test("a compile-clean candidate whose name a product string spells is compile-clean-literal, an unloaded JSON key only annotates", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [LIB]: [
          "export interface Shape {",
          "  readonly kept: string;",
          "  readonly zqSecret: string;",
          "  readonly zqFixture: string;",
          "  readonly zqQuiet: string;",
          "  readonly zqScripted: string;",
          "  readonly zqShared: string;",
          "}",
          "export declare const made: Shape;",
          "export function zqOrphan(): number { return 2; }",
        ].join("\n"),
        [DOOR]: 'export { zqOrphan } from "./lib.ts";',
        [KEYS]: ['export const KEY = "zqSecret";', 'export const has = (o: import("./lib.ts").Shape): boolean => "zqSecret" in (o as object);'].join("\n"),
        [OTHER]: ["export interface Other { readonly zqShared: string }", "export declare const other: Other;"].join("\n"),
        [MAIN]: [
          'import { KEY } from "./keys.ts";',
          'import { made } from "./lib.ts";',
          'import { other } from "./other.ts";',
          "const use = (value: unknown): unknown => value;",
          "use(made.kept);",
          "use(other.zqShared);",
          "// zqQuiet is only mentioned here.",
          "use((made as unknown as Readonly<Record<string, unknown>>)[KEY]);",
        ].join("\n"),
        [FIXTURE]: '{ "kept": "k", "zqFixture": "f" }\n',
        [SCRIPT]: 'export const scripted = "zqScripted";\n',
      },
      { entries: [MAIN] },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, DEAD], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.includes(":Shape.zq") || label.endsWith(":zqOrphan"))
      .map(({ label, verdict, literal }) => [label, verdict, literal.map(({ at, kind, scope }) => `${at} ${kind} ${scope}`)]),
  ).toEqual([
    [`${LIB}:Shape.zqSecret`, COMPILE_CLEAN_LITERAL, [`${KEYS}:2 string product`, `${KEYS}:1 string product`]],
    [`${LIB}:Shape.zqFixture`, COMPILE_CLEAN, [`${FIXTURE}:1 config-key product`]],
    [`${LIB}:Shape.zqQuiet`, COMPILE_CLEAN, []],
    [`${LIB}:Shape.zqScripted`, COMPILE_CLEAN, [`${SCRIPT}:1 string tooling`]],
    [`${LIB}:Shape.zqShared`, COMPILE_CLEAN, []],
    [`${LIB}:zqOrphan`, COMPILE_CLEAN, []],
  ]);
  expect(report.literalFiles).toBeGreaterThan(0);
});

// A computed member is searched by the name its key resolves to, never by its bracket text: the same `in` operand reads
// the plain member and the computed one off their owner cast to `object`, so both are compile-clean-literal.
test("a computed member a product string spells through its key's value is compile-clean-literal like a plain one", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree(
      {
        [KEYS]: [
          'export const LIT = "zqLit";',
          'export const has = (o: import("./lib.ts").Shape): boolean => "zqPlain" in (o as object) || "zqLit" in (o as object);',
        ].join("\n"),
        [LIB]: [
          'import { LIT } from "./keys.ts";',
          "export interface Shape { readonly kept: string; readonly zqPlain?: string; readonly [LIT]?: string }",
          "export const keptOf = (shape: Shape): string => shape.kept;",
        ].join("\n"),
        [MAIN]: ['import { keptOf } from "./lib.ts";', 'keptOf({ kept: "k" });'].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(`${LIB}:Shape.`))
      .map(({ label, verdict, literal }) => [label, verdict, literal.map(({ at, kind, scope }) => `${at} ${kind} ${scope}`)]),
  ).toEqual([
    [`${LIB}:Shape.zqPlain`, COMPILE_CLEAN_LITERAL, [`${KEYS}:2 string product`]],
    [`${LIB}:Shape.[LIT]`, COMPILE_CLEAN_LITERAL, [`${KEYS}:2 string product`, `${KEYS}:1 string product`]],
  ]);
});

// A quoted key that is not one word is searched by its own text, and snap drives the real app (D357), so a string read
// off the owner in product source or under snap is compile-clean-literal; the same read in a script only annotates.
const SNAP_KEYS = `${SNAP_SOURCE}zq-keys.ts`;

test("a quoted key read off its owner by its own text, and a read under snap, are compile-clean-literal; a script read only annotates", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [WORLD]: plantedTsconfig({ lib: LIBS, include: ["../*/src", `../../${SNAP_SOURCE}`] }),
        [LIB]: [
          'export interface Shape { readonly kept: string; readonly "zq-dash"?: string; readonly zqSnapped?: string; readonly zqScripted?: string }',
          "export const keptOf = (shape: Shape): string => shape.kept;",
        ].join("\n"),
        [KEYS]: 'export const has = (o: import("./lib.ts").Shape): boolean => "zq-dash" in (o as object);',
        [SNAP_KEYS]: 'export const snapped = (o: import("../../../packages/a/src/lib.ts").Shape): boolean => "zqSnapped" in (o as object);',
        [SCRIPT]: 'export const scripted = (o: import("../packages/a/src/lib.ts").Shape): boolean => "zqScripted" in (o as object);',
        [MAIN]: ['import { keptOf } from "./lib.ts";', 'keptOf({ kept: "k" });'].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(`${LIB}:Shape.`) && label !== `${LIB}:Shape.kept`)
      .map(({ label, verdict, note, literal }) => [label, verdict, note, literal.map(({ at, kind, scope }) => `${at} ${kind} ${scope}`)]),
  ).toEqual([
    [`${LIB}:Shape.zq-dash`, COMPILE_CLEAN_LITERAL, null, [`${KEYS}:1 string product`]],
    [`${LIB}:Shape.zqSnapped`, COMPILE_CLEAN_LITERAL, null, [`${SNAP_KEYS}:1 string tooling`]],
    [`${LIB}:Shape.zqScripted`, COMPILE_CLEAN, null, [`${SCRIPT}:1 string tooling`]],
  ]);
});

// A member named like a keyword (`get`, `new`, `default`, `of`, `as`) hits that keyword in code, where the tree
// has no node and the word names nothing: such a hit is a keyword, never a read to resolve, and the members stay
// compile-clean.
test("a member named like a keyword is compile-clean past its keyword hits", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [LIB]: [
          "export interface Shape { readonly kept: string; readonly get: string; readonly new: string; readonly default: string; readonly of: string; readonly as: string }",
          "export declare const made: Shape;",
          "export class Box { get size(): number { return 1; } }",
          "export const box = new Box();",
          "export default box;",
        ].join("\n"),
        [MAIN]: [
          'import box, { made } from "./lib.ts";',
          "const use = (value: unknown): unknown => value;",
          "use(made.kept);",
          "use(box.size);",
          "for (const item of [1]) { use(item as number); }",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(report.trials.filter(({ label }) => label.startsWith(`${LIB}:Shape.`)).map(({ label, verdict, literal }) => [label, verdict, literal.length])).toEqual(
    ["get", "new", "default", "of", "as"].map((member) => [`${LIB}:Shape.${member}`, COMPILE_CLEAN, 0]),
  );
});

// A common word hits code that names something else. A product read holds a row only off a value typed by the
// member's own owner, a cast stripped, an intersection's or a union's arm included: an unresolved property read, an
// element access's quoted key, an `in` operand, a destructuring element, shorthand or renamed. The
// same reads off an untyped value or an `object`, a read of another type's member through a cast, and an import of another
// declaration of the word stay listed and keep the row compile-clean.
test("a literal read holds a row only off a value its own owner types, quoted or not", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [LIB]: [
          "export interface Shape {",
          "  readonly kept: string;",
          "  readonly zqKeyed: string;",
          "  readonly zqCast: string;",
          "  readonly zqLoose: string;",
          "  readonly zqForeign: string;",
          "  readonly zqImported: string;",
          "  readonly zqQuoted: string;",
          "  readonly zqInLoose: string;",
          "  readonly zqQuotedOwn: string;",
          "  readonly zqInOwn: string;",
          "  readonly zqBoth: string;",
          "  readonly zqUnion: string;",
          "  readonly zqDestr: string;",
          "  readonly zqAlias: string;",
          "  readonly zqDestrLoose: string;",
          "}",
          "export declare const made: Shape;",
        ].join("\n"),
        [OTHER]: ["export const zqImported = 1;", "export interface Other { readonly zqForeign: string }", "export declare const other: Other;"].join("\n"),
        [MAIN]: [
          'import { made } from "./lib.ts";',
          'import { other, zqImported } from "./other.ts";',
          "const use = (value: unknown): unknown => value;",
          'const loose = JSON.parse("{}");',
          "use(made.kept);",
          "use(zqImported);",
          "use(loose.zqLoose);",
          "use((made as any).zqCast);",
          "use((other as any).zqForeign);",
          'use((o: object): boolean => "zqKeyed" in o);',
          'use(loose["zqQuoted"]);',
          'use("zqInLoose" in loose);',
          'use((made as any)["zqQuotedOwn"]);',
          'use("zqInOwn" in (made as object));',
          'declare const both: import("./lib.ts").Shape & { readonly extra: number };',
          'use("zqBoth" in (both as object));',
          'declare const either: import("./lib.ts").Shape | import("./other.ts").Other;',
          'use("zqUnion" in (either as object));',
          "const { zqDestr } = made as any;",
          "const { zqAlias: aliased } = made as any;",
          "const { zqDestrLoose } = loose;",
          "use([zqDestr, aliased, zqDestrLoose]);",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.includes(":Shape.zq"))
      .map(({ label, verdict, literal }) => [label, verdict, literal.map(({ at, kind }) => `${at} ${kind}`)]),
  ).toEqual([
    [`${LIB}:Shape.zqKeyed`, COMPILE_CLEAN, [`${MAIN}:10 string`]],
    [`${LIB}:Shape.zqCast`, COMPILE_CLEAN_LITERAL, [`${MAIN}:8 read`]],
    [`${LIB}:Shape.zqLoose`, COMPILE_CLEAN, [`${MAIN}:7 read`]],
    [`${LIB}:Shape.zqForeign`, COMPILE_CLEAN, [`${MAIN}:9 read`, `${OTHER}:2 declaration`]],
    [`${LIB}:Shape.zqImported`, COMPILE_CLEAN, [`${MAIN}:2 import-export`, `${OTHER}:1 declaration`]],
    [`${LIB}:Shape.zqQuoted`, COMPILE_CLEAN, [`${MAIN}:11 read`]],
    [`${LIB}:Shape.zqInLoose`, COMPILE_CLEAN, [`${MAIN}:12 string`]],
    [`${LIB}:Shape.zqQuotedOwn`, COMPILE_CLEAN_LITERAL, [`${MAIN}:13 read`]],
    [`${LIB}:Shape.zqInOwn`, COMPILE_CLEAN_LITERAL, [`${MAIN}:14 string`]],
    [`${LIB}:Shape.zqBoth`, COMPILE_CLEAN_LITERAL, [`${MAIN}:16 string`]],
    [`${LIB}:Shape.zqUnion`, COMPILE_CLEAN_LITERAL, [`${MAIN}:18 string`]],
    [`${LIB}:Shape.zqDestr`, COMPILE_CLEAN_LITERAL, [`${MAIN}:19 read`]],
    [`${LIB}:Shape.zqAlias`, COMPILE_CLEAN_LITERAL, [`${MAIN}:20 read`]],
    [`${LIB}:Shape.zqDestrLoose`, COMPILE_CLEAN, [`${MAIN}:21 read`]],
  ]);
});

const VIEW = `${GRAPH_SOURCE}/view.tsx`;

// A string is a key use only as an `in` operand, an element access's argument or a property name, and only when the
// whole string is the member's name. A quoted key off the owner that merely contains the word, a whole key off a
// `Record`, and a string in a value position (a returned value, a literal call argument, a JSX attribute value) only
// annotate, even where the checker types the slot as a literal union that holds the name. A whole quoted key off the
// owner in parentheses, through an `any` cast, is the control that still holds. Through a cast to a string-indexed
// type the graph traces the value back to the owner and reads the member, so that row is never reported.
test("a string holds a row only as a whole key, never as a value or a key that contains the word", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        "packages/a/src/jsx.d.ts": JSX_NAMESPACE,
        [LIB]: [
          "export interface Shape {",
          "  readonly kept: string;",
          "  readonly zqWhole: string;",
          "  readonly zqRecord: string;",
          "  readonly zqSub: string;",
          "  readonly zqReturned: string;",
          "  readonly zqLit: string;",
          "  readonly zqVoice: string;",
          "  readonly zqParen: string;",
          "  readonly zqParenIn: string;",
          "}",
          "export declare const made: Shape;",
        ].join("\n"),
        [MAIN]: [
          'import { made } from "./lib.ts";',
          'import { view } from "./view.tsx";',
          "const use = (value: unknown): unknown => value;",
          "const headers: Record<string, string> = {};",
          "declare function literal<const T extends string>(value: T): { readonly value: T };",
          'const kindOf = (flag: boolean): "zqReturned" | "other" => (flag ? "other" : "zqReturned");',
          "use(made.kept);",
          'use((made as Record<string, string>)["zqWhole"]);',
          'use(headers["zqRecord"]);',
          '(made as any)["last-zqSub-id"] = "x";',
          "use(kindOf(true));",
          'use(literal("zqLit"));',
          "use(view);",
          'use((made as any)[("zqParen")]);',
          'use(("zqParenIn") in (made as object));',
        ].join("\n"),
        [VIEW]: [
          'const Text = (props: { readonly voice: "datum" | "zqVoice" }): JSX.Element => props as unknown as JSX.Element;',
          'export const view = (mono: boolean): JSX.Element => <Text voice={mono ? "datum" : "zqVoice"} />;',
        ].join("\n"),
      },
      { entries: [MAIN], jsx: true },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(report.trials.filter(({ label }) => label.includes(":Shape.zq")).map(({ label, verdict }) => [label, verdict])).toEqual([
    [`${LIB}:Shape.zqRecord`, COMPILE_CLEAN],
    [`${LIB}:Shape.zqSub`, COMPILE_CLEAN],
    [`${LIB}:Shape.zqReturned`, COMPILE_CLEAN],
    [`${LIB}:Shape.zqLit`, COMPILE_CLEAN],
    [`${LIB}:Shape.zqVoice`, COMPILE_CLEAN],
    [`${LIB}:Shape.zqParen`, COMPILE_CLEAN_LITERAL],
    [`${LIB}:Shape.zqParenIn`, COMPILE_CLEAN_LITERAL],
  ]);
});

// A key in data the product loads holds a row only when the type the product reads that data as carries the row's
// member along the key's path. A bundle manifest is read as the manifest type the contracts export names, so its key
// holds that type's members, an array element's included, and only annotates for another type's member of the word. A
// JSON module a product file imports is typed by its own content, and a JSON file only a script imports is no product
// data, so both only annotate.
test("a key in loaded data holds a row only as a member of the type the product reads that data as", { timeout: 120_000 }, async ({ plantedTree }) => {
  const [slug] = SHOWCASE_PLUGIN_SLUGS;
  const manifest = `packages/showcase-plugins/bundles/${slug}/${PLUGIN_MANIFEST_ENTRY}`;
  const contract = "packages/contracts/src/plugin/index.ts";
  const withJson = (include: readonly string[], paths: Readonly<Record<string, readonly string[]>> = {}): string => {
    const config = z
      .looseObject({ compilerOptions: z.record(z.string(), z.unknown()) })
      .parse(JSON.parse(plantedTsconfig({ lib: LIBS, include: [...include], paths: { ...paths } })));
    return JSON.stringify({ ...config, compilerOptions: { ...config.compilerOptions, resolveJsonModule: true } });
  };
  const root = await plantedTree(
    graphTree(
      {
        "tsconfig.world-browser.json": withJson([]),
        [WORLD]: withJson(["../*/src", "../a/scripts"], { "@orb/contracts/plugin": ["../contracts/src/plugin/index.ts"] }),
        [LIB]: [
          "export interface Shape { readonly kept: string; readonly zqImported: string; readonly zqScriptOnly: string; readonly zqManifest: string }",
          "export declare const made: Shape;",
        ].join("\n"),
        [contract]: [
          "export interface Deep { readonly zqDeep: string }",
          "export interface ManifestShape { readonly zqOwned: string; readonly nested?: readonly Deep[] | undefined }",
          "export type PluginManifest = ManifestShape;",
        ].join("\n"),
        [MAIN]: [
          'import type { PluginManifest } from "@orb/contracts/plugin";',
          'import table from "../data/table.json" with { type: "json" };',
          'import { made } from "./lib.ts";',
          "const use = (value: unknown): unknown => value;",
          "declare const loaded: PluginManifest;",
          "use(made.kept);",
          "use(table);",
          "use(loaded.nested?.length);",
        ].join("\n"),
        "packages/a/data/table.json": '{ "zqImported": 1 }\n',
        "packages/a/scripts/load.ts": ['import data from "../data/script.json" with { type: "json" };', "export const loaded = data;"].join("\n"),
        "packages/a/data/script.json": '{ "zqScriptOnly": 1 }\n',
        [manifest]: `${JSON.stringify({ zqManifest: "x", zqOwned: "y", nested: [{ zqDeep: "z" }] }, null, 2)}\n`,
      },
      { entries: [MAIN] },
    ),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.includes(".zq"))
      .map(({ label, verdict, literal }) => [label, verdict, literal.map(({ at, kind }) => `${at} ${kind}`)]),
  ).toEqual([
    [`${LIB}:Shape.zqImported`, COMPILE_CLEAN, ["packages/a/data/table.json:1 config-key"]],
    [`${LIB}:Shape.zqScriptOnly`, COMPILE_CLEAN, ["packages/a/data/script.json:1 config-key"]],
    [`${LIB}:Shape.zqManifest`, COMPILE_CLEAN, [`${manifest}:2 config-key`]],
    [`${contract}:Deep.zqDeep`, COMPILE_CLEAN_LITERAL, [`${manifest}:6 config-key`]],
    [`${contract}:ManifestShape.zqOwned`, COMPILE_CLEAN_LITERAL, [`${manifest}:3 config-key`]],
  ]);
});

// Candidates of many declaring files share a snapshot when no file group edits a file another checks, so a clean
// compile confirms every one of them; an error no candidate owns then halves the shared group, isolating its reader's
// candidate in log2 of the group's size.
const LIBS_SHARED = Array.from({ length: 8 }, (_, at) => ({ lib: `${GRAPH_SOURCE}/lib${String(at)}.ts`, reader: `${GRAPH_SOURCE}/reader${String(at)}.ts` }));
const sharedTree = (constrained: number | null): Readonly<Record<string, string>> =>
  Object.fromEntries(
    LIBS_SHARED.flatMap(({ lib, reader }, at) => [
      [lib, `export interface S${String(at)} { readonly kept: string; readonly gone: string; readonly spare: string }`],
      [
        reader,
        [
          `import type { S${String(at)} } from "./lib${String(at)}.ts";`,
          "type Needs<T> = 'spare' extends keyof T ? true : false;",
          at === constrained ? `const value: Needs<S${String(at)}> = true;` : `const value: S${String(at)} | undefined = undefined;`,
          "const use = (seen: unknown): unknown => seen;",
          at === constrained ? "use(value);" : "use(value?.kept);",
          "use(undefined as Needs<{ readonly spare: string }> | undefined);",
        ].join("\n"),
      ],
    ]),
  );

test.for([
  { reading: "nothing", constrained: null, snapshots: 1 },
  { reading: "one member, through a constraint no candidate owns", constrained: 3, snapshots: 9 },
])("sixteen candidates of eight files share snapshots when $reading reads them", { timeout: 120_000 }, async ({ constrained, snapshots }, { plantedTree }) => {
  const root = await plantedTree(graphTree(sharedTree(constrained), { entries: LIBS_SHARED.map(({ reader }) => reader) }));
  const lines: string[] = [];
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, (line) => lines.push(line));
  const mine = report.trials.filter(({ label }) => /:S\d\.(gone|spare)$/u.test(label));
  expect(mine).toHaveLength(16);
  const bad = constrained === null ? null : `${LIBS_SHARED[constrained]?.lib}:S${String(constrained)}.spare`;
  expect(
    mine
      .filter(({ verdict }) => verdict !== COMPILE_CLEAN)
      .map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`)]),
  ).toEqual(bad === null ? [] : [[bad, REFUTED, [`${LIBS_SHARED[3]?.reader}:3 read`]]]);
  // One shared snapshot of the libraries' twenty-four (each `kept` too, which no reader reads); the halving adds 2 per
  // level down to the one reading member, 2 * log2(16).
  expect(progress(lines)).toMatch(new RegExp(`^trial groups 1/1 candidates 24/24 snapshots ${String(snapshots)} `, "u"));
  // The reader's candidate sits in the whole group and one half per halving: 1 + log2(16) compiles.
  expect(Math.max(...mine.map(({ compiles }) => compiles))).toBe(constrained === null ? 1 : 5);
});

// The checker reports one excess property per literal, so the second member's write shows only once the first is settled.
test("two write-only members of one literal each keep their own write, the masked one from a second snapshot", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        "export interface A { readonly x: string; readonly a: string; readonly b: string }",
        "export const made: A = {",
        '  x: "1",',
        '  a: "1",',
        '  b: "1",',
        "};",
        "export const xOf = (value: A): string => value.x;",
      ].join("\n"),
    }),
  );
  const lines: string[] = [];
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, (line) => lines.push(line));
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`)])).toEqual([
    [`${LIB}:A.a`, NAMED_ONLY, [`${LIB}:4 write`]],
    [`${LIB}:A.b`, NAMED_ONLY, [`${LIB}:5 write`]],
  ]);
  expect(progress(lines)).toMatch(/^trial groups 1\/1 candidates 2\/2 snapshots 2 /u);
});

// Deleting both exports leaves the module empty, and that error sits on the module, which neither owns: the group splits.
test("an error no single candidate owns splits the group, and each half finds its own", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [MAIN]: ['import { one, two } from "./lib.ts";', "const run = (): number => 1;", "run();"].join("\n"),
        [LIB]: ["export const one = 1;", "export const two = 2;"].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const lines: string[] = [];
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, (line) => lines.push(line));
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(LIB))
      .map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, code, kind }) => `${at} TS${String(code)} ${kind}`)]),
  ).toEqual([
    [`${LIB}:one`, NAMED_ONLY, [`${MAIN}:1 TS2305 binding`]],
    [`${LIB}:two`, NAMED_ONLY, [`${MAIN}:1 TS2305 binding`]],
  ]);
  expect(progress(lines)).toMatch(/ snapshots 3 /u);
});

// The second file imports the first, so the two cannot share a snapshot: two groups, the first with one candidate. A
// preloaded module ends the compiler process as the first group's progress line is written, so the second group
// fails on a dead compiler after the first landed.
const NODE_OPTIONS = "NODE_OPTIONS";
const END_COMPILER = [
  'import { readFileSync } from "node:fs";',
  "const write = process.stderr.write.bind(process.stderr);",
  "process.stderr.write = (chunk, ...rest) => {",
  '  if (String(chunk).startsWith("trial groups 1/")) {',
  '    const children = "/proc/" + process.pid + "/task/" + process.pid + "/children";',
  '    for (const pid of readFileSync(children, "utf8").split(" ").filter(Boolean)) {',
  '      process.kill(Number(pid), "SIGKILL");',
  "    }",
  "  }",
  "  return write(chunk, ...rest);",
  "};",
].join("\n");
const FIRST = `${GRAPH_SOURCE}/first.ts`;
const SECOND = `${GRAPH_SOURCE}/second.ts`;
const TWO_GROUPS = {
  [FIRST]: [
    "export interface Ax { readonly x: string; readonly keep: string }",
    'export const ax: Ax = { x: "1", keep: "k" };',
    "export const keepOf = (): string => ax.keep;",
  ].join("\n"),
  [SECOND]: [
    'import { keepOf } from "./first.ts";',
    "export interface By { readonly y1: string; readonly y2: string; readonly keep: string }",
    'export const by: By = { y1: "1", y2: "2", keep: keepOf() };',
    "export const byKeep = (): string => by.keep;",
  ].join("\n"),
  [MAIN]: ['import { byKeep } from "./second.ts";', "byKeep();"].join("\n"),
};
const commitAll = (root: string): void => {
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  execFixtureGit(root, ["-c", "user.name=planted", "-c", "user.email=planted@example.invalid", "commit", "-qm", "planted"]);
};

test("a trial that fails keeps the trials that landed with its failure, and a rerun of the same commit skips them", { timeout: 240_000 }, async ({
  plantedTree,
  runCli,
  scratch,
}) => {
  const root = await plantedTree(graphTree(TWO_GROUPS, { entries: [MAIN] }));
  commitAll(root);
  const out = join(scratch, "trial.json");
  const argv = ["graph-trial", `--bucket=${MEMBER_WRITE_ONLY}`, `--root=${root}`, `--out=${out}`];
  const hooks = await plantedTree({ "end-compiler.mjs": END_COMPILER });
  const crashed = await runCli("unwired", argv, { env: { [NODE_OPTIONS]: `--import=${pathToFileURL(join(hooks, "end-compiler.mjs")).href}` } });
  await expect(crashed).toExitWith(EXIT.toolError);
  // A failed run gives no verdict: its kept trials never met the literal and blind passes, so the file holds them as
  // unsettled, never as `trials` a count could read, and the log says so.
  const partial = z
    .strictObject({ unsettled: z.array(z.object({ label: z.string(), verdict: z.string() })), failure: z.string() })
    .parse(JSON.parse(readFileSync(out, "utf8")));
  expect(partial.unsettled.map(({ label, verdict }) => [label, verdict])).toEqual([[`${FIRST}:Ax.x`, NAMED_ONLY]]);
  expect(crashed.stderr).toContain(`${TRIAL_NO_VERDICT}: the trial failed after 1 kept trials`);
  // the failure keeps the run's own error, the time and the group it was on; the tool prints the run's own error
  expect(DEAD_CHANNEL_MESSAGES.some((message) => partial.failure.startsWith(message))).toBe(true);
  expect(partial.failure).toMatch(/the trial failed at \S+; last progress: trial group 2\/2 starting/u);
  expect(DEAD_CHANNEL_MESSAGES.some((message) => crashed.stderr.includes(`TOOL ERROR (thrown): Error: ${message}`))).toBe(true);
  expect(crashed.stderr).not.toContain("SuppressedError");
  const rerun = await runCli("unwired", argv);
  await expect(rerun).toExitWith(EXIT.clean);
  expect(rerun.stderr).toContain("resumed 1 trials");
  const printed = rerun.stdout
    .split("\n")
    .filter((line) => line.startsWith(`${NAMED_ONLY}\t`))
    .map((line) => line.split("\t").slice(0, 3).join("\t"));
  expect(printed).toEqual([
    `${NAMED_ONLY}\t${MEMBER_WRITE_ONLY}\t${FIRST}:Ax.x`,
    `${NAMED_ONLY}\t${MEMBER_WRITE_ONLY}\t${SECOND}:By.y1`,
    `${NAMED_ONLY}\t${MEMBER_WRITE_ONLY}\t${SECOND}:By.y2`,
  ]);
});

test("a rerun refuses a trial record from another commit, and a tree with uncommitted changes keeps none", { timeout: 240_000 }, async ({
  plantedTree,
  runCli,
  scratch,
}) => {
  const root = await plantedTree(graphTree(TWO_GROUPS, { entries: [MAIN] }));
  commitAll(root);
  const out = join(scratch, "trial.json");
  const argv = ["graph-trial", `--bucket=${MEMBER_WRITE_ONLY}`, `--root=${root}`, `--out=${out}`];
  await expect(await runCli("unwired", argv)).toExitWith(EXIT.clean);
  const ledger = `${out}.trials.jsonl`;
  expect(readFileSync(ledger, "utf8").split("\n").filter(Boolean)).toHaveLength(3);
  execFixtureGit(root, ["-c", "user.name=planted", "-c", "user.email=planted@example.invalid", "commit", "-q", "--allow-empty", "-m", "next"]);
  const refused = await runCli("unwired", argv);
  await expect(refused).toExitWith(EXIT.toolError);
  expect(refused.stderr).toContain("holds trials from commit");
  // a tracked file that differs from HEAD describes no commit: nothing is read from the ledger or written to a new one
  writeFileSync(join(root, FIRST), `${TWO_GROUPS[FIRST]}\n`);
  const fresh = join(scratch, "dirty.json");
  await expect(await runCli("unwired", ["graph-trial", `--bucket=${MEMBER_WRITE_ONLY}`, `--root=${root}`, `--out=${fresh}`])).toExitWith(EXIT.clean);
  expect(existsSync(`${fresh}.trials.jsonl`)).toBe(false);
});

test("--limit trials an even sample of the findings it names", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({ [MAIN]: "export {};", [LIB]: ["const one = 1;", "const two = 2;", "const three = 3;", "const four = 4;"].join("\n") }, { entries: [MAIN] }),
  );
  const report = await trialGraph(root, { buckets: [DEAD], limit: 2 }, () => undefined);
  expect(report.trials.map(({ label }) => label)).toEqual([`${LIB}:one`, `${LIB}:three`]);
});

// The literal search moves zqMarked, a string another file keys a lookup by, from dead to ask; zqNoteText stays dead.
test("--verdict trials only the member rows the judge sorted to the named verdicts", { timeout: 120_000 }, async ({ plantedTree }) => {
  const note = `${GRAPH_SOURCE}/note.ts`;
  const root = await plantedTree(
    graphTree({
      [note]: [
        "export interface Note { readonly zqNoteText: string; readonly zqMarked: string; readonly seen: string }",
        'export const note: Note = { zqNoteText: "n", zqMarked: "m", seen: "s" };',
        "export const seen = (): string => note.seen;",
      ].join("\n"),
      [`${GRAPH_SOURCE}/lookup.ts`]: 'export const KEY = "zqMarked";\n',
    }),
  );
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  execFixtureGit(root, ["-c", "user.name=planted", "-c", "user.email=planted@example.invalid", "commit", "-qm", "planted"]);
  const labels = async (verdicts: readonly Verdict[]): Promise<readonly string[]> => {
    const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], verdicts, limit: null }, () => undefined);
    return report.trials.filter(({ label }) => label.startsWith(note)).map(({ label }) => label);
  };
  expect(await labels([])).toEqual([`${note}:Note.zqNoteText`, `${note}:Note.zqMarked`]);
  expect(await labels([DEAD_VERDICT])).toEqual([`${note}:Note.zqNoteText`]);
  expect(await labels([ASK_VERDICT])).toEqual([`${note}:Note.zqMarked`]);
  expect(await labels([DEAD_VERDICT, ASK_VERDICT])).toEqual([`${note}:Note.zqNoteText`, `${note}:Note.zqMarked`]);
});

test("pnpm unwired graph-trial takes each --bucket, prints every trial with its refuting errors and tallies every bucket and the control", {
  timeout: 120_000,
}, async ({ plantedTree, runCli, scratch }) => {
  const root = await plantedTree(graphTree(READER_TREE(["export const DEFAULTS = { a: 1 };", "export const SPARE = 2;"].join("\n")), { entries: [MAIN] }));
  const run = await runCli("unwired", [
    "graph-trial",
    `--bucket=${TYPE_ONLY}`,
    `--bucket=${DEAD}`,
    "--control",
    `--root=${root}`,
    `--out=${join(scratch, "trial.json")}`,
  ]);
  await expect(run).toExitWith(EXIT.clean);
  expect(run.stdout.split("\n").filter((line) => !line.startsWith("control-") && line !== "")).toEqual([
    `${REFUTED_REFERENCES}\t${TYPE_ONLY}\t${LIB}:DEFAULTS\t${SHAPE}:3`,
    `${COMPILE_CLEAN}\t${DEAD}\t${LIB}:SPARE\t`,
    `${COMPILE_CLEAN}\t${DEAD}\t${OTHER}:alone\t`,
  ]);
  const tallies = run.stderr.split("\n").filter((line) => line.includes(" trials="));
  // one type-only member refuted by references, and two dead declarations (`LIB:SPARE` and `OTHER:alone`) compile clean
  expect(tallies).toEqual([
    `${TYPE_ONLY} trials=1 ${TRIAL_VERDICTS.map((verdict) => `${verdict}=${verdict === REFUTED_REFERENCES ? "1" : "0"}`).join(" ")}`,
    `${DEAD} trials=2 ${TRIAL_VERDICTS.map((verdict) => `${verdict}=${verdict === COMPILE_CLEAN ? "2" : "0"}`).join(" ")}`,
  ]);
  // this tree holds no product declaration TypeScript reports unnecessary, so every control side is zero; the rows
  // themselves are pinned by the control case below
  const control = run.stderr.split("\n").filter((line) => line.startsWith("control "));
  expect(control).toEqual([`control agree=0 ts-only=0 graph-only=0 graph-unjudged=0 written to ${join(scratch, "trial.json")}`]);
});

test.for([
  { refusal: "no bucket", argv: [] },
  { refusal: "a bucket no delete can trial", argv: [`--bucket=${KEPT_BY_RULING}`] },
  { refusal: "an unknown verdict", argv: [`--bucket=${MEMBER_WRITE_ONLY}`, "--verdict=maybe"] },
  { refusal: "a verdict on a bucket whose rows carry none", argv: [`--bucket=${DEAD}`, `--verdict=${DEAD_VERDICT}`] },
])("pnpm unwired graph-trial refuses $refusal before any build", SPAWNS_CLI, async ({ argv }, { runCli, scratch }) => {
  const run = await runCli("unwired", ["graph-trial", ...argv, `--root=${scratch}`]);
  await expect(run).toExitWith(EXIT.misuse);
});

test.for([
  {
    refusal: "an unknown verdict",
    argv: [`--bucket=${MEMBER_WRITE_ONLY}`, "--verdict=maybe"],
    says: `--verdict=maybe: expected one of ${VERDICTS.join(", ")}`,
  },
  { refusal: "a verdict on a bucket whose rows carry none", argv: [`--bucket=${DEAD}`, `--verdict=${DEAD_VERDICT}`], says: `${DEAD} carries no verdict` },
  {
    refusal: "an unknown profile kind in a list",
    argv: [`--bucket=${DEAD}`, "--profile=wall,trace"],
    says: `--profile=trace: expected one of ${PROFILES.join(", ")}`,
  },
  { refusal: "the retired --cpu-profile", argv: [`--bucket=${DEAD}`, "--cpu-profile=out"], says: "--cpu-profile=out: unknown argument" },
])("pnpm unwired graph-trial says why it refuses $refusal", SPAWNS_CLI, async ({ argv, says }, { runCli, scratch }) => {
  const run = await runCli("unwired", ["graph-trial", ...argv, `--root=${scratch}`]);
  await expect(run).toExitWith(EXIT.misuse);
  expect(run.stderr).toContain(says);
});

test("pnpm unwired graph-trial --profile takes several kinds and writes each beside its report", { timeout: 240_000 }, async ({
  plantedTree,
  runCli,
  scratch,
}) => {
  const root = await plantedTree(graphTree(TWO_GROUPS, { entries: [MAIN] }));
  const out = join(scratch, "trial.json");
  const run = await runCli("unwired", ["graph-trial", `--bucket=${MEMBER_WRITE_ONLY}`, `--root=${root}`, `--out=${out}`, "--profile=wall,heap"]);
  await expect(run).toExitWith(EXIT.clean);
  const files = readdirSync(`${out}.profile`);
  const heapPath = /^profile heap (\S+): inuse_space/mu.exec(run.stderr)?.[1] ?? "";
  expect(files.length).toBeGreaterThan(0);
  expect(heapPath.startsWith(`${out}.profile`)).toBe(true);
  expect(files).toContain(heapPath.slice(`${out}.profile`.length + 1));
  expect(existsSync(heapPath)).toBe(true);
  // wall profiling turns on the trial phase request timing the report prints
  expect(run.stderr).toMatch(/^trial phases .*\/[1-9]\d*req\/server /mu);
});

// The base error sits after the cut in the edited file, so it moves by the cut's length and must still match.
test("an error the base program already has is not the removal's", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [MAIN]: ['import { run } from "./lib.ts";', "run();"].join("\n"),
        [LIB]: ["export function orphan(): number { return 2; }", "export function run(): number { return 1; }", 'export const broken: number = "x";'].join(
          "\n",
        ),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined);
  expect(report.trials.filter(({ label }) => label === `${LIB}:orphan`).map(({ verdict, errors }) => [verdict, errors])).toEqual([[COMPILE_CLEAN, []]]);
});

test("a write-only member's own literal write leaves it named-only, not refuted", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        "export interface A { readonly x: string; readonly a: string }",
        'export const made: A = { x: "1", a: "1" };',
        "export const xOf = (value: A): string => value.x;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`)])).toEqual([
    [`${LIB}:A.a`, NAMED_ONLY, [`${LIB}:2 write`]],
  ]);
});

// A port copy nobody reads, in its own file as a port's contract is, is a finding of its own, and the value the port takes fills it: the delete takes the copy
// with the member, so the fill's assignability error is no reader, and the member's literal write leaves it
// named-only. The copy alone deletes clean. `id` is read through the copy and is no finding.
test("a member deletes with the unread port copy its value fills", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [OTHER]: "export interface RpgPosted { readonly id: string; readonly variant: string }",
      [LIB]: [
        'import type { RpgPosted } from "./other.ts";',
        "export interface Posted { readonly id: string; readonly variant: string }",
        'const post = (): Posted => ({ id: "i", variant: "v" });',
        "export const rpgPost = (): RpgPosted => post();",
        "export const idOf = (posted: RpgPosted): string => posted.id;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(outcomes(report)).toEqual([
    [`${OTHER}:RpgPosted.variant`, COMPILE_CLEAN, `${OTHER}: readonly variant: string`],
    [`${LIB}:Posted.variant`, NAMED_ONLY, `${LIB}: readonly variant: string`, `${OTHER}: readonly variant: string`],
  ]);
});

// A union arm that loses its discriminant leaves the literal that writes it matching no arm: the error sits at the
// literal's property, at the declaration it is bound to, or at a literal argument that spells the member, a write each
// way, so each arm's discriminant nothing narrows on stays named-only.
test("an error at a literal's property after its arm's discriminant goes is a write", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        "export type Meta = { readonly ok: true; readonly at: number } | { readonly ok: false; readonly reason: string };",
        "export const good: Meta = { ok: true, at: 1 };",
        'export const bad: Meta = { ok: false, reason: "r" };',
        'export const shown = (meta: Meta): string => ("at" in meta ? String(meta.at) : meta.reason);',
        'export type Event = { readonly phase: "mount"; readonly at: number } | { readonly phase: "flush"; readonly path: string };',
        "const trace = (event: Event): Event => event;",
        'export const flushed = (): Event => trace({ phase: "flush", path: "p" });',
        'export const mounted = (): Event => trace({ phase: "mount", at: 1 });',
        "export const pathOf = (event: Event): string => ('path' in event ? event.path : String(event.at));",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`).toSorted()])).toEqual([
    [`${LIB}:Meta.ok`, NAMED_ONLY, [`${LIB}:2 write`]],
    [`${LIB}:Meta.ok`, NAMED_ONLY, [`${LIB}:3 write`]],
    [`${LIB}:Event.phase`, NAMED_ONLY, [`${LIB}:8 write`]],
    [`${LIB}:Event.phase`, NAMED_ONLY, [`${LIB}:7 write`]],
  ]);
});

// A string names a member as a key, reading no data, only in a type: a `Pick` argument or an indexed access. A string
// value can reach a read: `field(made, "b")` returns the member through `o[k]`, and `pickKeys` reads each key it is
// handed, as packages/kit/src/objects/index.ts does, so the error a delete adds there is a read.
test("a string in a type is a key use, and a string value that reaches a read is a read", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        "export interface Meta { readonly kept: boolean; readonly typed: boolean }",
        "export const meta: Meta = { kept: true, typed: true };",
        'export type Seen = Pick<Meta, "kept">;',
        'export type Typed = Meta["typed"];',
        "export interface Shape { readonly kept: string; readonly b: string; readonly c: string }",
        "export const field = <T, K extends keyof T>(o: T, k: K): T[K] => o[k];",
        "export const pickKeys = <T, K extends keyof T>(source: T, keys: readonly K[]): readonly T[K][] => keys.map((key) => source[key]);",
        'const made: Shape = { kept: "k", b: "v", c: "c" };',
        'export const shown = (): string => field(made, "b");',
        'export const picked = (): readonly string[] => pickKeys(made, ["c"]);',
        "export const keptOf = made.kept;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY, MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`).toSorted()])).toEqual([
    [`${LIB}:Meta.kept`, NAMED_ONLY, [`${LIB}:2 write`, `${LIB}:3 key`]],
    [`${LIB}:Meta.typed`, NAMED_ONLY, [`${LIB}:2 write`, `${LIB}:4 key`]],
    [`${LIB}:Shape.b`, REFUTED, [`${LIB}:8 write`, `${LIB}:9 read`]],
    [`${LIB}:Shape.c`, REFUTED, [`${LIB}:10 read`, `${LIB}:8 write`]],
  ]);
});

// A member copied into a Drizzle column is read only where the column is read back, so neither the copy's reference nor
// the error the delete adds there reads it: with its literal write it stays named-only. `read` is read off the value.
test("a member a Drizzle store copies into a column refutes nothing at the copy", { timeout: 120_000 }, async ({ plantedTree }) => {
  const schema = "packages/db/src/schema/tables.ts";
  const root = await plantedTree(
    graphTree({
      ...STORES,
      [schema]: [`import { sqliteTable, text } from "${STORE_PACKAGE}";`, 'export const links = sqliteTable("links", { fetchedAt: text() });'].join("\n"),
      [LIB]: [
        `import { db } from "${STORE_PACKAGE}";`,
        'import { links } from "../../db/src/schema/tables.ts";',
        "export interface Link { readonly at: number; readonly read: string }",
        "const store = (link: Link): Promise<void> => db.insert(links).values({ fetchedAt: link.at });",
        'export const run = (): Promise<void> => store({ at: 1, read: "r" });',
        "export const readOf = (link: Link): string => link.read;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`).toSorted()])).toEqual([
    [`${LIB}:Link.at`, NAMED_ONLY, [`${LIB}:4 write`, `${LIB}:5 write`]],
  ]);
});

// A row handed whole to a Drizzle insert is copied into its columns, so the error a delete adds where a not-null column
// loses its value is the copy's write, as a literal key's copy is. `key` is read off the row.
test("a member a row handed whole to a Drizzle insert copies refutes nothing at the insert", { timeout: 120_000 }, async ({ plantedTree }) => {
  const schema = "packages/db/src/schema/tables.ts";
  const root = await plantedTree(
    graphTree({
      ...STORES,
      [schema]: [
        `import { integer, sqliteTable, text } from "${STORE_PACKAGE}";`,
        'export const vars = sqliteTable("vars", { key: text(), updatedAt: integer() });',
      ].join("\n"),
      [LIB]: [
        `import { db } from "${STORE_PACKAGE}";`,
        'import { vars } from "../../db/src/schema/tables.ts";',
        "export interface VarWrite { readonly key: string; readonly updatedAt: number }",
        "const store = (row: VarWrite): Promise<void> => db.insert(vars).values(row);",
        'export const run = (): Promise<void> => store({ key: "k", updatedAt: 1 });',
        "export const keyOf = (row: VarWrite): string => row.key;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`).toSorted()])).toEqual([
    [`${LIB}:VarWrite.updatedAt`, NAMED_ONLY, [`${LIB}:4 write`, `${LIB}:5 write`]],
  ]);
});

// A list spread into the array a Drizzle insert takes, as theme-queries.ts `insertThemes` stores `[...rows]`, copies each
// row into its columns too: the graph stores it (write-only, not sent to the library) and the error at the array is the
// copy's write, so the member stays named-only.
test("a member a list spread into a Drizzle insert copies refutes nothing at the insert", { timeout: 120_000 }, async ({ plantedTree }) => {
  const schema = "packages/db/src/schema/tables.ts";
  const root = await plantedTree(
    graphTree({
      ...STORES,
      [schema]: [
        `import { integer, sqliteTable, text } from "${STORE_PACKAGE}";`,
        'export const vars = sqliteTable("vars", { key: text(), updatedAt: integer() });',
      ].join("\n"),
      [LIB]: [
        `import { db } from "${STORE_PACKAGE}";`,
        'import { vars } from "../../db/src/schema/tables.ts";',
        "export interface VarWrite { readonly key: string; readonly updatedAt: number }",
        "const storeAll = (rows: readonly VarWrite[]): Promise<void> => db.insert(vars).values([...rows]);",
        'export const run = (): Promise<void> => storeAll([{ key: "k", updatedAt: 1 }]);',
        "export const keyOf = (row: VarWrite): string => row.key;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY, MEMBER_SENT_ONLY], limit: null }, () => undefined);
  expect(report.trials.map(({ bucket, label, verdict, errors }) => [bucket, label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`).toSorted()])).toEqual(
    [[MEMBER_WRITE_ONLY, `${LIB}:VarWrite.updatedAt`, NAMED_ONLY, [`${LIB}:4 write`, `${LIB}:5 write`]]],
  );
});

// packages/inference/src/plan/cache.ts `prefixPlan`: a binding annotated with a union narrows to the option its literal fits, and a delete
// that breaks that literal widens the binding back to the union, so a later spread of it no longer fits its option. That
// error is the write's cascade, named by the write, and leaves the member named-only.
test("an error at a later use of a binding whose literal the delete broke is that write's cascade", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        'export type Prefix = { readonly format: string | null } & ({ readonly action: "none"; readonly ttl: null; readonly cache: false } | { readonly action: "auto"; readonly ttl: number; readonly cache: false } | { readonly action: "mark"; readonly ttl: number; readonly cache: boolean });',
        "declare const pick: () => string | null;",
        "export function plan(on: boolean): Prefix {",
        '  const none: Prefix = { action: "none", format: pick(), ttl: null, cache: false };',
        "  if (!on) { return none; }",
        '  return { ...none, action: "auto", ttl: 1 };',
        "}",
        "export const actionOf = (p: Prefix): string => p.action + String(p.ttl) + String(p.cache);",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(
    report.trials.map(({ label, verdict, errors }) => [
      label,
      verdict,
      errors.map(({ at, kind, cause }) => `${at} ${kind}${cause === null ? "" : ` of ${cause}`}`).toSorted(),
    ]),
  ).toEqual([[`${LIB}:Prefix.format`, NAMED_ONLY, [`${LIB}:4 write`, `${LIB}:6 cascade of ${LIB}:4`]]]);
});

// A zod twin key is the member's own wire copy: the delete takes both, so a value typed by the schema's output still
// takes the member's holder, and the write the member keeps leaves it named-only. Deleting the member alone is refuted
// by that output, an assignability error and no reader.
test("a member with a zod twin deletes with its twin key, so the schema's own output is no reader", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      ...ZOD_MODULE,
      [LIB]: [
        'import { z } from "zod";',
        "export interface Result { readonly detached: string; readonly read: string }",
        "export const resultSchema = z.object({ detached: z.string(), read: z.string() }) satisfies z.ZodType<Result>;",
        'const make = (): Result => ({ detached: "d", read: "r" });',
        "export const answer = (): z.infer<typeof resultSchema> => make();",
        "export const readOf = (value: Result): string => value.read;",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(outcomes(report)).toEqual([[`${LIB}:Result.detached`, NAMED_ONLY, `${LIB}: readonly detached: string;`, `${LIB}: detached: z.string(),`]]);
});

// A copy the delete takes brings its own zod twin key, as `budgetInjections` fills `AssembleTrace`, whose schema the
// router's output parses: the local member, the unread wire copy it fills and that copy's twin go together, so the
// schema's output is no reader and the local member's write leaves it named-only.
test("a copy the delete takes deletes with its own zod twin key", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      ...ZOD_MODULE,
      [OTHER]: [
        'import { z } from "zod";',
        "export interface Wire { readonly id: string; readonly kept: string }",
        "export const wireSchema = z.object({ id: z.string(), kept: z.string() }) satisfies z.ZodType<Wire>;",
        "export const keptOf = (value: Wire): string => value.kept;",
      ].join("\n"),
      [LIB]: [
        'import type { z } from "zod";',
        'import type { Wire, wireSchema } from "./other.ts";',
        "interface Dropped { readonly id: string; readonly kept: string }",
        'const dropped = (): Dropped => ({ id: "i", kept: "k" });',
        "const toWire = (): Wire => dropped();",
        "export const answer = (): z.infer<typeof wireSchema> => toWire();",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(outcomes(report)).toEqual([
    [`${OTHER}:Wire.id`, COMPILE_CLEAN, `${OTHER}: readonly id: string;`, `${OTHER}: id: z.string(),`],
    [`${LIB}:Dropped.id`, NAMED_ONLY, `${LIB}: readonly id: string;`, `${OTHER}: readonly id: string;`, `${OTHER}: id: z.string(),`],
  ]);
});

// A member that is its holder's only member leaves an empty holder, and with its twin key an empty schema, whose output
// no interface fits: the error where the value is handed to that output is the emptied holder's, no read. A read that
// spells the member still reads it, here in a test.
test("a delete that empties the member's holder errs where the empty shape is handed on, which reads nothing", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree({
      ...WITH_TESTS,
      ...ZOD_MODULE,
      [LIB]: [
        'import { z } from "zod";',
        "export interface Count { readonly reordered: number }",
        "export const countSchema = z.strictObject({ reordered: z.number() }) satisfies z.ZodType<Count>;",
        "export const make = async (): Promise<Count> => ({ reordered: 1 });",
        "export const answer = (): Promise<z.infer<typeof countSchema>> => make();",
      ].join("\n"),
      [TEST_FILE]: ['import type { Count } from "../../packages/a/src/lib.ts";', "export const read = (count: Count): number => count.reordered;"].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(report.trials.map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`).toSorted()])).toEqual([
    [`${LIB}:Count.reordered`, REFUTED_TEST_ONLY, [`${LIB}:5 emptied`, `${TEST_FILE}:2 read`]],
  ]);
});

// A union's member is one key in each arm, and the checked schema's arm keys each pair with every arm's member, so none
// is one member's twin: the delete takes each schema key whose every partner it deletes, and the schema's own output is
// no reader. `Health.reason` is read and keeps its schema key, so it is no finding.
test("a union member deletes with the schema arm keys that pair only with it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      ...ZOD_MODULE,
      [LIB]: [
        'import { z } from "zod";',
        'export type Health = { readonly status: "ok"; readonly at: number } | { readonly status: "bad"; readonly at: number; readonly reason: string };',
        'export const healthSchema = z.discriminatedUnion("status", [',
        '  z.strictObject({ status: z.literal("ok"), at: z.number() }),',
        '  z.strictObject({ status: z.literal("bad"), at: z.number(), reason: z.string() }),',
        "]) satisfies z.ZodType<Health>;",
        'const probe = (ok: boolean): Health => (ok ? { status: "ok", at: 1 } : { status: "bad", at: 2, reason: "r" });',
        "export const answer = (ok: boolean): z.infer<typeof healthSchema> => probe(ok);",
        'export const reasonOf = (ok: boolean): string => { const health = probe(ok); return health.status === "bad" ? health.reason : ""; };',
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  const deleted = [`${LIB}: readonly at: number`, `${LIB}: , at: z.number()`, `${LIB}: readonly at: number;`, `${LIB}: at: z.number(),`];
  expect(outcomes(report).map(([label, verdict, ...removed]) => [label, verdict, removed.toSorted()])).toEqual([
    [`${LIB}:Health.at`, NAMED_ONLY, deleted.toSorted()],
    [`${LIB}:Health.at`, NAMED_ONLY, deleted.toSorted()],
  ]);
});

// The delete's error on the left of `=` or a discarded `+=` stores into the member: a write, as the graph's roles judge it.
test("an error at an assignment or compound-assignment target is a write; the twin a constraint reads stays refuted", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        "interface Stat { kept: number; lastMs: number; hits: number; seenMs: number }",
        "type Needs<T> = [T] extends [{ seenMs: number }] ? true : false;",
        "export const needs: Needs<Stat> = true;",
        "const stats: Stat[] = [];",
        "export const mark = (now: number): number => {",
        "  const stat: Stat = { kept: now, lastMs: 0, hits: 0, seenMs: 0 };",
        "  stats.push(stat);",
        "  stat.lastMs = now;",
        "  stat.hits += 1;",
        "  stat.seenMs = now;",
        "  return stats.length + stat.kept;",
        "};",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY, MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(`${LIB}:Stat.`))
      .map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind }) => `${at} ${kind}`)]),
  ).toEqual([
    [`${LIB}:Stat.lastMs`, NAMED_ONLY, [`${LIB}:6 write`, `${LIB}:8 write`]],
    [`${LIB}:Stat.hits`, NAMED_ONLY, [`${LIB}:9 write`]],
    [`${LIB}:Stat.seenMs`, REFUTED, [`${LIB}:3 read`, `${LIB}:6 write`, `${LIB}:10 write`]],
  ]);
});

// A deleted method's literal loses its contextual type, so its parameter turns implicit-any: that error is the write's own.
test("an error inside the literal member that writes a deleted method is part of that write; the twin a constraint reads stays refuted", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [LIB]: [
        "interface Host { create(): number; readLog(line: string): string; echo(line: string): string }",
        "type Needs<T> = [T] extends [{ echo(line: string): string }] ? true : false;",
        "export const needs: Needs<Host> = true;",
        "const host: Host = {",
        "  create: () => 1,",
        "  readLog(line) {",
        "    return line;",
        "  },",
        "  echo(line) {",
        "    return line;",
        "  },",
        "};",
        "export const made = host.create();",
      ].join("\n"),
    }),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_WRITE_ONLY, MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(`${LIB}:Host.`))
      .map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, code, kind }) => `${at} TS${String(code)} ${kind}`)]),
  ).toEqual([
    [`${LIB}:Host.readLog`, NAMED_ONLY, [`${LIB}:6 TS2353 write`, `${LIB}:6 TS7006 write`]],
    [`${LIB}:Host.echo`, REFUTED, [`${LIB}:3 TS2322 read`, `${LIB}:9 TS2353 write`, `${LIB}:9 TS7006 write`]],
  ]);
});

test("the control lists where TypeScript's unused-code diagnostics and the graph's dead units and private members disagree", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree(
      {
        [MAIN]: ['import { Counter } from "./lib.ts";', "const use = (value: number): number => value;", "use(new Counter().count());"].join("\n"),
        [LIB]: [
          "function unusedHelper(): number { return chained(); }",
          "function chained(): number { return 1; }",
          "export class Counter {",
          "  #spare = 0;",
          "  count(): number {",
          "    const unusedLocal = 2;",
          "    return 1;",
          "  }",
          "}",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [DEAD], limit: null, control: true }, () => undefined);
  expect(report.control.map(({ side, at, name, graph }) => [side, at, name, graph].join(" ")).sort((a, b) => a.localeCompare(b))).toEqual([
    `agree ${LIB}:1 unusedHelper ${DEAD}`,
    `agree ${LIB}:4 #spare ${MEMBER_WRITE_ONLY}`,
    `graph-only ${LIB}:2 chained ${DEAD}`,
    `graph-unjudged ${LIB}:6 unusedLocal VariableDeclaration`,
  ]);
  // tsc's own verdict rides on each trial: it reports the helper nothing calls, not the one that helper calls.
  expect(report.trials.filter(({ label }) => label.startsWith(LIB)).map(({ label, tsUnused }) => [label, tsUnused])).toEqual([
    [`${LIB}:unusedHelper`, true],
    [`${LIB}:chained`, false],
  ]);
  // the control is a whole-product diagnostics pass, run only when asked
  expect((await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined)).control).toEqual([]);
});

// The world reaches the tests folder too, so a test file is a planted importer like any product file.
const WITH_TESTS = { [WORLD]: plantedTsconfig({ lib: LIBS, include: ["../*/src", "../../tests"] }) };
const TEST_FILE = "tests/a/shape.test.ts";
const TYPE_TEST_FILE = "tests/a/shape.test-d.ts";
// A constraint the member must meet: a structural read the graph does not see and the checker does.
const NEEDS = "type Needs<T> = 'tested' | 'used' extends keyof T ? true : false;";

test("a reader only outside the product refutes test-only; a product reader keeps the verdict refuted", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        ...WITH_TESTS,
        [LIB]: "export interface Shape { readonly kept: string; readonly tested: string; readonly used: string }",
        [MAIN]: [
          'import type { Shape } from "./lib.ts";',
          "type Needs<T> = 'used' extends keyof T ? true : false;",
          "const product: Needs<Shape> = true;",
          "const use = (value: unknown): unknown => value;",
          "use(product);",
        ].join("\n"),
        [TEST_FILE]: ['import type { Shape } from "../../packages/a/src/lib.ts";', NEEDS, "export const tested: Needs<Shape> = true;"].join("\n"),
        [TYPE_TEST_FILE]: ['import type { Shape } from "../../packages/a/src/lib.ts";', NEEDS, "export const typeTested: Needs<Shape> = true;"].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.startsWith(`${LIB}:`) && label !== `${LIB}:Shape.kept`)
      .map(({ label, verdict, errors }) => [label, verdict, errors.map(({ at, kind, product }) => `${at} ${kind} ${product ? "product" : "outside"}`)]),
  ).toEqual([
    [`${LIB}:Shape.tested`, REFUTED_TEST_ONLY, [`${TYPE_TEST_FILE}:3 read outside`, `${TEST_FILE}:3 read outside`]],
    [`${LIB}:Shape.used`, REFUTED, [`${MAIN}:3 read product`, `${TYPE_TEST_FILE}:3 read outside`, `${TEST_FILE}:3 read outside`]],
  ]);
});

// Snap drives the product as its user does, so a snap reader is the product's (D357), in the trial and in the control.
const SNAP_READER = `${SNAP_SOURCE}zq-reader.ts`;

test("a reader under snap refutes the finding as a product read, and the control judges snap's unused code", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [WORLD]: plantedTsconfig({ lib: LIBS, include: ["../*/src", `../../${SNAP_SOURCE}`] }),
        [LIB]: "export interface Shape { readonly kept: string; readonly snapped: string }",
        [MAIN]: ['import type { Shape } from "./lib.ts";', "const use = (value: unknown): unknown => value;", "use((shape: Shape) => shape.kept);"].join("\n"),
        [SNAP_READER]: [
          'import type { Shape } from "../../../packages/a/src/lib.ts";',
          "type Needs<T> = 'snapped' extends keyof T ? true : false;",
          "export const snapped: Needs<Shape> = true;",
          "function zqSnapUnused(): number { return 1; }",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, DEAD], limit: null, control: true }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label === `${LIB}:Shape.snapped`)
      .map(({ verdict, errors }) => [verdict, errors.map(({ at, kind, product }) => `${at} ${kind} ${product ? "product" : "outside"}`)]),
  ).toEqual([[REFUTED, [`${SNAP_READER}:3 read product`]]]);
  expect(report.control.filter(({ at }) => at.startsWith(SNAP_SOURCE)).map(({ at, name }) => [at, name])).toEqual([[`${SNAP_READER}:4`, "zqSnapUnused"]]);
});

// noUnusedLocals makes an unused declaration an error: the one the delete leaves unread is the delete's own effect. The
// trial's merged program takes its options from the browser world.
const BROWSER_WORLD = "tsconfig.world-browser.json";
const UNUSED_WORLD = {
  "tsconfig.planted-base.json": plantedTsconfig({ lib: LIBS, include: [] }),
  [BROWSER_WORLD]: JSON.stringify({ extends: "./tsconfig.planted-base.json", compilerOptions: { noUnusedLocals: true } }),
};

test("a declaration the delete leaves unused is not a reader: the candidate stays compile-clean", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        ...UNUSED_WORLD,
        [OTHER]: ["export interface Tag { readonly tag: string }", 'export const tagOf = (): string => "t";'].join("\n"),
        [LIB]: [
          'import type { Tag } from "./other.ts";',
          'import { tagOf } from "./other.ts";',
          "type Local = number;",
          "export interface Shape { readonly kept: string; readonly tagged?: Tag; readonly local?: Local; readonly typed?: ReturnType<typeof tagOf> }",
          "export const keptOf = (shape: Shape): string => shape.kept;",
        ].join("\n"),
        [MAIN]: ['import { keptOf } from "./lib.ts";', 'keptOf({ kept: "k" });'].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(report.trials.filter(({ label }) => label.startsWith(`${LIB}:`)).map(({ label, verdict, errors }) => [label, verdict, errors])).toEqual([
    [`${LIB}:Shape.tagged`, COMPILE_CLEAN, []],
    [`${LIB}:Shape.local`, COMPILE_CLEAN, []],
    [`${LIB}:Shape.typed`, COMPILE_CLEAN, []],
  ]);
});

const HOST = `${GRAPH_SOURCE}/host.ts`;
const READER = `${GRAPH_SOURCE}/reader.ts`;
const REACH_LIB = [
  "export interface Shape { readonly kept: string; readonly gone: string }",
  "export const keptOf = (shape: Shape): string => shape.kept;",
].join("\n");
const REACH_NEEDS = "type Needs<T> = 'gone' extends keyof T ? true : false;";

// The augmenting file imports the candidate's file; the reader imports neither, and reads it through what the
// augmentation declares. A file that neither imports nor spells it is not checked.
test.for([
  {
    through: "a module augmentation, by the augmented module's importers",
    augment: ['import type { Shape } from "./lib.ts";', 'declare module "./host.ts" {', "  interface Host { readonly shape: Shape }", "}"].join("\n"),
    reader: ['import type { Host } from "./host.ts";', REACH_NEEDS, 'export type Read = Needs<Host["shape"]>; export const held: Read = true;'].join("\n"),
    line: 3,
    // The augmented module's own file is reached too.
    checked: [AUGMENT, HOST, LIB, MAIN, READER],
  },
  {
    through: "a global declaration, by the files that spell its name",
    augment: ['import type { Shape } from "./lib.ts";', "declare global {", "  var plantedShape: Shape;", "}"].join("\n"),
    reader: [REACH_NEEDS, "export type Read = Needs<typeof globalThis.plantedShape>; export const held: Read = true;"].join("\n"),
    line: 2,
    checked: [AUGMENT, LIB, MAIN, READER],
  },
])(
  "a reader reached through $through refutes the finding, and only the reached files are checked",
  { timeout: 120_000 },
  async ({ augment, reader, line, checked }, { plantedTree }) => {
    const root = await plantedTree(
      graphTree(
        {
          [LIB]: REACH_LIB,
          [HOST]: "export interface Host { readonly name: string }",
          [AUGMENT]: `${augment}\nexport const augmented = 1;`,
          [READER]: reader,
          [OTHER]: "export const alone = 1;",
          [MAIN]: [
            'import type { Shape } from "./lib.ts";',
            'import { keptOf } from "./lib.ts";',
            'import "./augment.ts";',
            'import type { Read } from "./reader.ts";',
            "const read: Read | undefined = undefined;",
            "const use = (value: unknown): unknown => value;",
            "use(read);",
            "use((shape: Shape) => keptOf(shape));",
          ].join("\n"),
        },
        { entries: [MAIN] },
      ),
    );
    const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
    expect(
      report.trials
        .filter(({ label }) => label === `${LIB}:Shape.gone`)
        .map(({ verdict, checked: files, errors }) => ({ verdict, checked: files, errors: errors.map(({ at, kind }) => `${at} ${kind}`) })),
    ).toEqual([{ verdict: REFUTED, checked, errors: [`${READER}:${String(line)} read`] }]);
    // a reach the import graph names checks only the reached files, so no snapshot counts as reaching everywhere
    expect(report.reach.everywhere).toBe(0);
    expect(report.reach.via).toEqual({});
  },
);

// A script file's declarations are global, so a file whose import closure holds one is read by every file: each
// snapshot that edits it checks the whole program, and the report counts it under the script that reached that far.
// `other.ts` and `main.ts` import nothing a script reads, so their deletes check no file but their own.
test("a script file in a delete's import closure makes its snapshot check every file, counted under that script", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree(
      {
        [LIB]: [REACH_LIB, "export const spare = 2;"].join("\n"),
        [READER]: 'type ScriptShape = import("./lib.ts").Shape;\nconst scriptHeld: ScriptShape | undefined = undefined;',
        [OTHER]: "export const alone = 1;",
        [MAIN]: [
          'import type { Shape } from "./lib.ts";',
          'import { keptOf } from "./lib.ts";',
          "export const read = (shape: Shape): string => keptOf(shape);",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [DEAD], limit: null }, () => undefined);
  const checkedOf = (label: string): readonly string[] | undefined => report.trials.find((trial) => trial.label === label)?.checked;
  expect(checkedOf(`${LIB}:spare`)).toContain(OTHER);
  expect(checkedOf(`${OTHER}:alone`)).not.toContain(LIB);
  // three snapshots: lib's delete and the script's own dead binding reach everywhere through the script; other's and
  // main's share the third, which checks only their own files
  expect(report.reach).toEqual({ snapshots: 3, everywhere: 2, via: { [READER]: 2 } });
});

// A computed member's find-references is the member's own, never the constant its brackets read: the constant is read
// in another file and the member nowhere, so the member stays compile-clean.
test("a computed member whose constant is read elsewhere is compile-clean by its own references", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [KEYS]: 'export const KEY = "zqComputed";',
        [LIB]: [
          'import { KEY } from "./keys.ts";',
          "export interface Shape { readonly kept: string; readonly [KEY]?: string }",
          "export const keptOf = (shape: Shape): string => shape.kept;",
        ].join("\n"),
        [MAIN]: [
          'import { KEY } from "./keys.ts";',
          'import { keptOf } from "./lib.ts";',
          "const use = (value: unknown): unknown => value;",
          "use(KEY);",
          'use(keptOf({ kept: "k" }));',
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  // The constant's reads are not the member's: the delete breaks none of them. The constant's own file imports nothing
  // the delete edits, so it is not checked.
  expect(report.trials.map(({ label, verdict, references, checked, errors }) => ({ label, verdict, references, checked, errors }))).toEqual([
    { label: `${LIB}:Shape.[KEY]`, verdict: COMPILE_CLEAN, references: [], checked: [LIB, MAIN], errors: [] },
  ]);
});

// The member is read only by a test that reaches it through a relay, naming neither its holder nor its file: the
// test imports the declaring file through the relay, so it is checked.
test("a computed member a test reads through a relay is refuted test-only", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        ...WITH_TESTS,
        [KEYS]: 'export const KEY = "zqComputed";',
        [LIB]: [
          'import { KEY } from "./keys.ts";',
          "export interface Shape { readonly kept: string; readonly [KEY]?: string }",
          'export const made = (): Shape => ({ kept: "k" });',
        ].join("\n"),
        [RELAY]: 'export { made } from "./lib.ts";',
        [MAIN]: ['import { made } from "./relay.ts";', "const use = (value: unknown): unknown => value;", "use(made().kept);"].join("\n"),
        [TEST_FILE]: ['import { made } from "../../packages/a/src/relay.ts";', "export const read = made().zqComputed;"].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label === `${LIB}:Shape.[KEY]`)
      .map(({ verdict, checked, errors }) => ({ verdict, checked, errors: errors.map(({ at, kind }) => `${at} ${kind}`) })),
  ).toEqual([{ verdict: REFUTED_TEST_ONLY, checked: [LIB, MAIN, RELAY, TEST_FILE], errors: [`${TEST_FILE}:2 read`] }]);
});

// A constraint through the key constant (`{ readonly [KEY]: string }`) names neither the member nor its holder: its
// file is checked because it imports the declaring file through a relay, and the key constant's own file is not.
test("a computed member a constraint reads only through its key constant is refuted", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [KEYS]: 'export const KEY = "zqComputed";',
        [LIB]: [
          'import { KEY } from "./keys.ts";',
          "export interface Shape { readonly kept: string; readonly [KEY]: string }",
          'export const made = (): Shape => ({ kept: "k", [KEY]: "v" });',
        ].join("\n"),
        [RELAY]: 'export { made } from "./lib.ts";',
        [MAIN]: [
          'import { KEY } from "./keys.ts";',
          'import { made } from "./relay.ts";',
          "type Needs<T> = typeof KEY extends keyof T ? true : false;",
          "const needs: Needs<ReturnType<typeof made>> = true;",
          "const use = (value: unknown): unknown => value;",
          "use(made().kept);",
          "use(needs);",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label === `${LIB}:Shape.[KEY]`)
      .map(({ verdict, checked, errors }) => ({ verdict, checked, errors: errors.map(({ at, kind }) => `${at} ${kind}`) })),
  ).toEqual([{ verdict: REFUTED, checked: [LIB, MAIN, RELAY], errors: [`${LIB}:3 write`, `${MAIN}:4 read`] }]);
});

// A key that is no name, a string literal in brackets, has no symbol a reader names: a constraint that never names the
// holder is checked as an importer of the declaring file through a relay.
test("a literal-keyed computed member a constraint reads through a relay is refuted", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        [LIB]: [
          'export interface Shape { readonly kept: string; readonly ["zqDash"]: string }',
          'export const made = (): Shape => ({ kept: "k", zqDash: "d" });',
        ].join("\n"),
        [RELAY]: 'export { made } from "./lib.ts";',
        [MAIN]: [
          'import { made } from "./relay.ts";',
          "type Needs<T> = 'zqDash' extends keyof T ? true : false;",
          "const needs: Needs<ReturnType<typeof made>> = true;",
          "const use = (value: unknown): unknown => value;",
          "use(made().kept);",
          "use(needs);",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label === `${LIB}:Shape.zqDash`)
      .map(({ verdict, checked, errors }) => ({ verdict, checked, errors: errors.map(({ at, kind }) => `${at} ${kind}`) })),
  ).toEqual([{ verdict: REFUTED, checked: [LIB, MAIN, RELAY], errors: [`${LIB}:2 write`, `${MAIN}:3 read`] }]);
});

// A key a library declares has no tree file naming its symbol: the reader is checked as an importer of the declaring
// file through a relay, as for a well-known symbol.
test("a computed member keyed by a library constant a constraint reads through a relay is refuted", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree(
      {
        "node_modules/zqkeys/package.json": JSON.stringify({ name: "zqkeys", types: "index.d.ts" }),
        "node_modules/zqkeys/index.d.ts": 'export declare const LIB_KEY: "zqLib";',
        [LIB]: [
          'import { LIB_KEY } from "zqkeys";',
          "export interface Shape { readonly kept: string; readonly [LIB_KEY]: string }",
          'export const made = (): Shape => ({ kept: "k", [LIB_KEY]: "v" });',
        ].join("\n"),
        [RELAY]: 'export { made } from "./lib.ts";',
        [MAIN]: [
          'import { made } from "./relay.ts";',
          "type Needs<T> = 'zqLib' extends keyof T ? true : false;",
          "const needs: Needs<ReturnType<typeof made>> = true;",
          "const use = (value: unknown): unknown => value;",
          "use(made().kept);",
          "use(needs);",
        ].join("\n"),
      },
      { entries: [MAIN] },
    ),
  );
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label === `${LIB}:Shape.[LIB_KEY]`)
      .map(({ verdict, checked, errors }) => ({ verdict, checked, errors: errors.map(({ at, kind }) => `${at} ${kind}`) })),
  ).toEqual([{ verdict: REFUTED, checked: [LIB, MAIN, RELAY], errors: [`${LIB}:3 write`, `${MAIN}:3 read`] }]);
});

// The delete compiles clean where a read sits on another type's own declaration of the member's name, so the trial
// cannot say whether a value of the holder reaches that read: the member is blind, with the declaration named.
test("a member another related type declares and a product reads is blind, by the way the types relate; an unrelated twin stays named-only", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const lines = [
    "interface Slotted { readonly content: string; readonly note: string; readonly zqSlot?: number }",
    "const slotOf = (turn: { readonly content: string; readonly zqSlot?: number }): number => turn.content.length + (turn.zqSlot ?? 0);",
    'export const slotted: Slotted = { content: "a", note: "n", zqSlot: 2 };',
    "export const slot = (): number => slotOf({ content: slotted.content });",
    "interface Held { readonly content: string; readonly zqHeld?: number }",
    "interface Seen { readonly content: string; readonly seat: number; readonly zqHeld: number | undefined }",
    'export const held: Held = { content: "a", zqHeld: 1 };',
    "export const seen = (value: Seen): number | undefined => value.zqHeld;",
    "interface Idle { readonly content: string; readonly note: string; readonly zqIdle?: number }",
    "const idleOf = (turn: { readonly content: string; readonly zqIdle?: number }): number => turn.content.length + (turn.zqIdle ?? 0);",
    "export const idle = (value: Idle): number => idleOf({ content: value.content }) + value.note.length;",
    "interface Lone { readonly content: string; readonly zqLone?: number }",
    "const loneOf = (turn: { readonly other: string; readonly zqLone?: number }): number => turn.other.length + (turn.zqLone ?? 0);",
    'export const lone: Lone = { content: "a", zqLone: 2 };',
    "export const alone = (): number => loneOf({ other: lone.content });",
  ];
  const lineOf = (needle: string): string => `${LIB}:${String(lines.findIndex((line) => line.includes(needle)) + 1)}`;
  const root = await plantedTree(graphTree({ [LIB]: lines.join("\n") }));
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED, MEMBER_WRITE_ONLY], limit: null }, () => undefined);
  expect(
    report.trials
      .filter(({ label }) => label.includes(".zq"))
      .map(({ label, verdict, blind }) => [label, verdict, ...blind.map(({ shape, at }) => `${shape} ${at}`)]),
  ).toEqual([
    [`${LIB}:Idle.zqIdle`, BLIND, `${OPTIONAL_SLOT} ${lineOf("const idleOf")}`],
    [`${LIB}:Slotted.zqSlot`, BLIND, `${OPTIONAL_SLOT} ${lineOf("const slotOf")}`],
    [`${LIB}:Held.zqHeld`, BLIND, `${REDECLARED_MEMBER} ${lineOf("interface Seen")}`],
    [`${LIB}:Lone.zqLone`, NAMED_ONLY],
  ]);
});

// A line label and a literal hit both number lines by LF, as git and editors do, so a raw CR, U+2028 or U+2029 before
// a site moves neither.
test("a member's label and a literal hit of its name give the editor's line after a CR and a U+2028", { timeout: 120_000 }, async ({ plantedTree }) => {
  const lines = [
    `// before${String.fromCodePoint(LINE_SEPARATOR)}after`,
    `// before${String.fromCodePoint(CARRIAGE_RETURN)}after`,
    `/* ${String.fromCodePoint(PARAGRAPH_SEPARATOR)} */ export interface Shape {`,
    "  readonly kept: string;",
    "  readonly zqLine: string;",
    "}",
    "export declare const made: Shape;",
    "export const use = (value: unknown): unknown => value;",
    'export const spelled = "zqLine";',
    "use(made.kept);",
  ];
  const files = { [LIB]: lines.join("\n"), [MAIN]: 'import "./lib.ts";' };
  // the member scan reads git history, so the labelled scan runs on a tree with no repository and the literal search on one with
  const scan = await graphScan(plantedTree, files, { entries: [MAIN] });
  const root = await plantedTree(graphTree(files, { entries: [MAIN] }));
  execFixtureGit(root, ["init", "-q"]);
  execFixtureGit(root, ["add", "-A"]);
  // the editor's line, counted here by LF alone
  const lineOf = (needle: string): number =>
    lines
      .join("\n")
      .split("\n")
      .findIndex((line) => line.includes(needle)) + 1;
  expect(scan.members.unwired.filter(({ member }) => member === "zqLine").map(({ file, line }) => `${file}:${String(line)}`)).toEqual([
    `${LIB}:${String(lineOf("readonly zqLine"))}`,
  ]);
  const report = await trialGraph(root, { buckets: [MEMBER_UNTOUCHED], limit: null }, () => undefined);
  expect(report.trials.filter(({ label }) => label === `${LIB}:Shape.zqLine`).map(({ verdict, literal }) => [verdict, literal.map(({ at }) => at)])).toEqual([
    [COMPILE_CLEAN, [`${LIB}:${String(lineOf('"zqLine"'))}`]],
  ]);
});
