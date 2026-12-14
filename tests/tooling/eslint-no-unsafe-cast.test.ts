// `orb/no-unsafe-cast` refuses a cast the checker cannot hold to account: a double cast through `unknown`, a parsed JSON
// blob named as a type, an untyped value (`unknown`, `any`, a guard's `object` or `{}`, an open record of unknown values)
// named as a contract, row, brand, object type or primitive, a brand stripped with `as string`, and a plain value made a
// brand on any base, by a cast or a type predicate, outside a mint home. The repository config runs it on every package
// source tree and on tests, tooling and scripts, where a cast fixture or file read would drift unseen.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { noUnsafeCastRule } from "../../tooling/src/eslint/unsafe-cast.ts";
import { WORKSPACE_MANIFEST } from "../../tooling/src/floor/shared-facts/workspace.ts";
import { levelOf, resolvedConfig } from "./_eslint-config.ts";
import { scopePath } from "./_source-homes.ts";

const RULE = "orb/no-unsafe-cast";
const FILE = "packages/server/src/domain/probe/verbs/probe.ts";
const HOME_FILE = "packages/server/src/infra/probe-host/boundary.ts";
const MINT_FILE = "packages/server/src/domain/probe/contract/probe-id.ts";
const KIT = "packages/kit/src/ids/index.ts";
const CONTRACT = "packages/contracts/src/probe.ts";
const ROWS = "packages/db/src/schema/probe.ts";

const KIT_SOURCE = [
  "declare const brand: unique symbol;",
  "export type Branded<B extends string> = string & { readonly [brand]: B };",
  'export type ProbeId = Branded<"ProbeId">;',
  "export function castId<T extends Branded<string>>(raw: string): T {",
  "  return raw as T;",
  "}",
  "export function probeIdOf(raw: string): ProbeId {",
  "  return castId<ProbeId>(raw);",
  "}",
].join("\n");

const CONTRACT_SOURCE = [
  "export interface ProbeView { readonly id: string; readonly name: string }",
  "export type ProbeOp = (id: string) => Promise<ProbeView>;",
  "export interface ProbeHybrid { (id: string): void; readonly name: string }",
  "export declare class ProbeClass { readonly id: string }",
].join("\n");
const ROWS_SOURCE = "export interface ProbeRow { readonly id: string }";
const LOCAL_TYPES = [
  "interface SnapshotRow { readonly id: string }",
  "interface Shape { readonly n: number }",
  "interface WiderShape extends Shape { readonly m: number }",
].join("\n");

const importsFor = (file: string): string => {
  const from = (target: string): string => relative(dirname(file), target);
  return [
    `import type { ProbeId } from "${from(KIT)}";`,
    `import { castId, castId as toId, probeIdOf } from "${from(KIT)}";`,
    `import * as ids from "${from(KIT)}";`,
    `import type { ProbeHybrid, ProbeOp, ProbeView } from "${from(CONTRACT)}";`,
    `import { ProbeClass } from "${from(CONTRACT)}";`,
    `import type { ProbeRow } from "${from(ROWS)}";`,
    `import type { Painted, Seen } from "${from(WITNESS)}";`,
    `import { paintedOf, tag } from "${from(WITNESS)}";`,
    "declare const raw: string;",
    "declare const loose: unknown;",
    "declare const boundary: unknown;",
    "declare const anything: any;",
    "declare const id: ProbeId;",
    'declare const names: readonly ["a", "b"];',
    LOCAL_TYPES,
  ].join("\n");
};

// Brands on a number and on a list: an intersection with an object whose every member is keyed by a unique symbol.
const PHANTOM_BRANDS = [
  "declare const floorMark: unique symbol;",
  "type FloorSeq = number & { readonly [floorMark]: true };",
  "declare const scrubMark: unique symbol;",
  "type ScrubSet = readonly string[] & { readonly [scrubMark]: true };",
].join("\n");

// Witnesses: object types with a required member keyed by a house mark, one a module symbol and one an ambient mark.
// Their module mints `Painted` with a literal, as `paintedArt` in tests/support/browser/over-art-contrast.ts does.
// Outside a contract folder, so only the witness shape, never the contract path, makes a cast to it a finding.
const WITNESS = "packages/server/src/domain/probe/substrate/probe-witness.ts";
const WITNESS_SOURCE = [
  'const painted = Symbol("painted");',
  'export const tag = Symbol("tag");',
  "export interface Painted { readonly [painted]: true; readonly bare: number }",
  "declare const seenMark: unique symbol;",
  "export interface Seen { readonly [seenMark]: true; readonly bare: number }",
  "export function paintedOf(bare: number): Painted {",
  "  return { [painted]: true, bare };",
  "}",
].join("\n");

const PREDICATE_HOME_FILE = "packages/contracts/src/probe-name.ts";
const SUB_BRAND_HOME_FILE = "packages/contracts/src/probe-admission.ts";
const homes = {
  [HOME_FILE]: { boundary: "the probe host reads guest JSON that arrives untyped by construction" },
  [PREDICATE_HOME_FILE]: { "value is ProbeId": "the predicate is the probe id's whole validation" },
  [SUB_BRAND_HOME_FILE]: { id: "the admission read proved the probe id before this cast" },
};
const mintHomes = { [MINT_FILE]: "the probe id module owns the probe id's validation" };

function lint(root: string, file: string, source: string, library?: { readonly name: string; readonly declarations: string }): readonly string[] {
  const options: ts.CompilerOptions = {
    strict: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    noEmit: true,
    types: [],
  };
  const text = `${importsFor(file)}\n${source}`;
  for (const [path, body] of [
    [KIT, KIT_SOURCE],
    [CONTRACT, CONTRACT_SOURCE],
    [ROWS, ROWS_SOURCE],
    [WITNESS, WITNESS_SOURCE],
    [file, text],
  ] as const) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  if (library !== undefined) {
    const home = join(root, "node_modules", library.name);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "package.json"), JSON.stringify({ name: library.name, types: "index.d.ts" }));
    writeFileSync(join(home, "index.d.ts"), library.declarations);
  }
  const program = ts.createProgram({ rootNames: [KIT, CONTRACT, ROWS, WITNESS, file].map((path) => join(root, path)), options });
  const found = new Linter({ cwd: root }).verify(
    text,
    {
      files: ["**/*.ts"],
      plugins: { orb: { rules: { "no-unsafe-cast": noUnsafeCastRule(homes, mintHomes) } } },
      languageOptions: { parser: tseslint.parser, parserOptions: { programs: [program], project: false, projectService: false } },
      rules: { [RULE]: "error" },
    },
    { filename: join(root, file) },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.map(({ message }) => message);
}

test.for([
  { name: "a double cast through unknown", source: "export const a = raw as unknown as ProbeView;", found: "double cast" },
  { name: "a double cast through any", source: "export const a = raw as any as ProbeView;", found: "double cast" },
  { name: "a parsed JSON blob named as a type", source: "export const a = JSON.parse(raw) as { readonly n: number };", found: "JSON.parse" },
  { name: "a parsed JSON blob named as a contract", source: "export const a = JSON.parse(raw) as ProbeView;", found: "JSON.parse" },
  { name: "an unknown value named as a contract", source: "export const a = loose as ProbeView;", found: "contract, row or branded" },
  { name: "an any value named as a contract", source: "export const a = anything as ProbeView;", found: "contract, row or branded" },
  { name: "an unknown value named as a list of contracts", source: "export const a = loose as readonly ProbeView[];", found: "contract, row or branded" },
  { name: "an unknown value named as a db row", source: "export const a = loose as ProbeRow;", found: "contract, row or branded" },
  { name: "an unknown value named as a locally declared row", source: "export const a = loose as SnapshotRow;", found: "contract, row or branded" },
  { name: "an unknown value named as a brand", source: "export const a = loose as ProbeId;", found: "contract, row or branded" },
  { name: "a brand stripped to string", source: "export const a = id as string;", found: "strips a brand" },
  { name: "a double cast the home list does not cover", source: "export const a = loose as unknown as string;", found: "double cast" },
  { name: "a plain string cast to a brand", source: "export const a = raw as ProbeId;", found: "plain string named as a brand" },
  { name: "a string literal cast to a brand", source: 'export const a = "probe_1" as ProbeId;', found: "plain string named as a brand" },
  { name: "a plain string passed to castId", source: "export const a = castId<ProbeId>(raw);", found: "plain string named as a brand" },
  { name: "castId under an import alias", source: "export const a = toId<ProbeId>(raw);", found: "plain string named as a brand" },
  { name: "castId through a namespace import", source: "export const a = ids.castId<ProbeId>(raw);", found: "plain string named as a brand" },
  { name: "castId of a value already branded", source: "export const a = castId<ProbeId>(id);", found: "already carries the brand" },
  { name: "an unknown value named as a local interface", source: "export const a = loose as Shape;", found: "named as an object type" },
  { name: "an any value named as an inline object type", source: "export const a = anything as { readonly n: number };", found: "named as an object type" },
  { name: "an unknown value named as a list of local shapes", source: "export const a = loose as readonly Shape[];", found: "named as an object type" },
  { name: "an unknown value named as a shape or null", source: "export const a = loose as Shape | null;", found: "named as an object type" },
  { name: "an unknown value named as a function", source: "export const a = loose as () => void;", found: "named as an object type" },
  {
    name: "JSON.parse output held in a variable and then named",
    source: "const parsed = JSON.parse(raw);\nexport const a = parsed as Shape;",
    found: "named as an object type",
  },
  {
    name: "a type predicate that makes a plain string a brand",
    source: "export function a(value: string): value is ProbeId {\n  return value.length > 0;\n}",
    found: "type predicate that adds a brand",
  },
  {
    name: "a type predicate that narrows a brand to its sub-brand",
    source:
      "declare const owned: unique symbol;\ntype OwnedProbeId = ProbeId & { readonly [owned]: true };\nexport const a = (value: ProbeId): value is OwnedProbeId => value.length > 0;",
    found: "type predicate that adds a brand",
  },
  {
    name: "an assertion predicate that makes a plain string a brand",
    source: "export function a(value: string): asserts value is ProbeId {\n  void value;\n}",
    found: "type predicate that adds a brand",
  },
  {
    name: "a type predicate that makes an unknown value a brand",
    source: 'export const a = (value: unknown): value is ProbeId => typeof value === "string";',
    found: "type predicate that adds a brand",
  },
  // A guard narrows `unknown` to `object` or `{}`, and an open record of unknown values holds nothing more.
  {
    name: "an object-narrowed value named as a contract",
    source: "declare const held: object;\nexport const a = held as ProbeView;",
    found: "contract, row or branded",
  },
  {
    name: "a present-or-null value named as a shape",
    source: "declare const held: {} | null;\nexport const a = held as Shape;",
    found: "named as an object type",
  },
  {
    name: "a platform global read through Reflect and minted as a brand",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as ProbeId;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as a contract",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as ProbeView;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as a list of rows",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as readonly ProbeRow[];',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as an optional row",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as ProbeRow | undefined;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as a contract operation",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as ProbeOp;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as a callable contract with members",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as ProbeHybrid;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as a contract class",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as typeof ProbeClass;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global read through Reflect and named as an optional brand",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as ProbeId | undefined;',
    found: "contract, row or branded",
  },
  { name: "the platform's global object double cast to a contract", source: "export const a = globalThis as unknown as ProbeView;", found: "double cast" },
  {
    name: "a transformer's tree an outside library hands in, minted as a brand",
    source: "export function plugin(this: unknown) {\n  return (tree: unknown): ProbeId => tree as ProbeId;\n}",
    found: "contract, row or branded",
  },
  {
    name: "a plugin's outside-bound `this` double cast to a row",
    source: "export function plugin(this: unknown): ProbeRow {\n  return this as unknown as ProbeRow;\n}",
    found: "double cast",
  },
  {
    name: "an object literal spreading a parsed JSON blob, named as a contract",
    source: "export const a = { ...JSON.parse(raw) } as ProbeView;",
    found: "contract, row or branded",
  },
  {
    name: "an object literal spreading an any value, named as a contract",
    source: "export const a = { ...anything } as ProbeView;",
    found: "contract, row or branded",
  },
  {
    name: "an object literal spreading an open record, named as a shape",
    source: "declare const held: Record<string, unknown>;\nexport const a = { ...held } as Shape;",
    found: "named as an object type",
  },
  {
    name: "an open record of unknown values named as a shape",
    source: "declare const held: Record<string, unknown>;\nexport const a = held as Shape;",
    found: "named as an object type",
  },
  {
    name: "a table of plain strings, whose values name no members, named as a shape",
    source: "declare const held: Record<string, string>;\nexport const a = held as Shape;",
    found: "named as an object type",
  },
  {
    name: "an unknown value bound to a local named like a platform global",
    source: "const self = loose;\nexport const a = self as Shape;",
    found: "named as an object type",
  },
  { name: "an unknown value named as a primitive", source: "export const a = loose as string;", found: "named as a primitive" },
  { name: "an unknown value named as a primitive union", source: "export const a = loose as string | number;", found: "named as a primitive" },
  {
    name: "an object-narrowed value named as a number",
    source: "declare const held: object | null;\nexport const a = held as number;",
    found: "named as a primitive",
  },
  {
    name: "a plain number named as a number brand",
    source: `${PHANTOM_BRANDS}\ndeclare const seq: number;\nexport const a = seq as FloorSeq;`,
    found: "plain value named as a brand",
  },
  {
    name: "a plain list named as a list brand",
    source: `${PHANTOM_BRANDS}\ndeclare const words: readonly string[];\nexport const a = words as ScrubSet;`,
    found: "plain value named as a brand",
  },
  {
    name: "an unknown value named as a number brand",
    source: `${PHANTOM_BRANDS}\nexport const a = loose as FloorSeq;`,
    found: "contract, row or branded",
  },
  {
    name: "a type predicate that makes a plain number a brand",
    source: `${PHANTOM_BRANDS}\nexport const a = (value: number): value is FloorSeq => value >= 0;`,
    found: "type predicate that adds a brand",
  },
  // A brand beside `null` or `undefined` is the same mint as the bare brand.
  { name: "a plain string cast to a brand or undefined", source: "export const a = raw as ProbeId | undefined;", found: "plain string named as a brand" },
  {
    name: "a stored string or null cast to a brand or null",
    source: "declare const stored: string | null;\nexport const a = stored as ProbeId | null;",
    found: "plain string named as a brand",
  },
  { name: "an unknown value named as a brand or undefined", source: "export const a = loose as ProbeId | undefined;", found: "contract, row or branded" },
  {
    name: "a plain number cast to a number brand or null",
    source: `${PHANTOM_BRANDS}\ndeclare const seq: number;\nexport const a = seq as FloorSeq | null;`,
    found: "plain value named as a brand",
  },
  {
    name: "a type predicate that makes a plain string a brand or undefined",
    source: "export const a = (value: string | undefined): value is ProbeId | undefined => value !== undefined;",
    found: "type predicate that adds a brand",
  },
  {
    name: "a brand or undefined stripped to string",
    source: "declare const maybe: ProbeId | undefined;\nexport const a = maybe as string;",
    found: "strips a brand",
  },
  // A shape the asserting file declares that wraps a contract, a row or a brand is not the supplier's own.
  {
    name: "a platform global named as a local interface that extends a contract",
    source: 'interface LocalView extends ProbeView { readonly extra: number }\nexport const a = Reflect.get(globalThis, "probeGlobal") as LocalView;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local alias of a contract and a member",
    source: 'type LocalView = ProbeView & { readonly extra: number };\nexport const a = Reflect.get(globalThis, "probeGlobal") as LocalView;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local pick of a contract",
    source: 'type LocalView = Pick<ProbeView, "id">;\nexport const a = Reflect.get(globalThis, "probeGlobal") as LocalView;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local readonly copy of a contract",
    source: 'type LocalView = Readonly<ProbeView>;\nexport const a = Reflect.get(globalThis, "probeGlobal") as LocalView;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local shape holding a contract",
    source: 'interface Holder { readonly view: ProbeView }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Holder;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local shape holding a brand",
    source: 'interface Holder { readonly id: ProbeId | null }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Holder;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local shape holding rows",
    source: 'interface Holder { readonly rows: readonly ProbeRow[] }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Holder;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local shape whose method returns a contract",
    source: 'interface Reader { read(): Promise<ProbeView> }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Reader;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local table of contracts under a string index",
    source: 'interface Holder { readonly [key: string]: ProbeView }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Holder;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local table of brands under a string index",
    source: 'type Holder = { readonly [key: string]: ProbeId };\nexport const a = Reflect.get(globalThis, "probeGlobal") as Holder;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local list-like of rows under a number index",
    source:
      'interface Holder { readonly [index: number]: ProbeRow; readonly length: number }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Holder;',
    found: "contract, row or branded",
  },
  {
    name: "a platform global named as a local shape whose method takes a contract",
    source: 'interface Sink { write(view: ProbeView): void }\nexport const a = Reflect.get(globalThis, "probeGlobal") as Sink;',
    found: "contract, row or branded",
  },
  {
    name: "an object literal under a computed key, whose type is an index signature of strings, named as a shape",
    source: 'declare const key: string;\nexport const a = { [key]: "x" } as Shape;',
    found: "named as an object type",
  },
  {
    name: "an object literal under a computed key holding an any value, named as a shape",
    source: "declare const key: string;\nexport const a = { [key]: anything } as Shape;",
    found: "named as an object type",
  },
  // Controls: the shapes the rule must leave alone.
  { name: "an absent value named as an optional brand", source: "export const a = undefined as ProbeId | undefined;", found: null },
  {
    name: "a brand or null cast to the same brand or null",
    source: "declare const maybe: ProbeId | null;\nexport const a = maybe as ProbeId | null;",
    found: null,
  },
  {
    name: "a platform global named as a local shape of platform members only",
    source:
      'interface LocalNode { readonly [key: string]: unknown; readonly name: string; readonly parent: LocalNode | null; readonly bytes: ArrayLike<number>; read(): Promise<string>; write(text: string, into: LocalNode): void }\nexport const a = Reflect.get(globalThis, "probeGlobal") as LocalNode;',
    found: null,
  },
  {
    name: "a number brand cast to its own brand",
    source: `${PHANTOM_BRANDS}\ndeclare const seq: FloorSeq | null;\nexport const a = seq as FloorSeq;`,
    found: null,
  },
  {
    name: "a shape cast to itself and an iterable, whose symbol member is the platform's",
    source: "declare const shape: Shape;\nexport const a = shape as Shape & Iterable<number>;",
    found: null,
  },
  { name: "a shape cast to itself and a disposable", source: "declare const shape: Shape;\nexport const a = shape as Shape & Disposable;", found: null },
  { name: "an empty object literal built here and filled after the cast", source: "export const a = {} as Shape;", found: null },
  { name: "an absent value named as an optional shape", source: "export const a = undefined as Shape | undefined;", found: null },
  {
    name: "a table whose values name their members, cast to a table of a wider shape",
    source: "declare const held: Record<string, Shape>;\nexport const a = held as Record<string, WiderShape>;",
    found: null,
  },
  {
    name: "a platform global the platform supplies, read through Reflect and named as a shape",
    source: 'export const a = Reflect.get(globalThis, "probeGlobal") as Shape;',
    found: null,
  },
  { name: "the platform's global object named as a shape it supplies", source: "export const a = globalThis as Shape;", found: null },
  {
    name: "a plugin's `this`, which a library outside the tree binds, named as its processor",
    source: "export function plugin(this: unknown): Shape {\n  return this as Shape;\n}",
    found: null,
  },
  {
    name: "a transformer's tree, which the library that binds the plugin hands in, named as its node",
    source: "export function plugin(this: unknown) {\n  return (tree: unknown): Shape => tree as Shape;\n}",
    found: null,
  },
  {
    name: "a guard that narrows a shape to a disposable one",
    source: "export const a = (value: Shape): value is Shape & Disposable => Symbol.dispose in value;",
    found: null,
  },
  // A module symbol is a mark outside the file that holds its value; that file is the minter of what it keys.
  {
    name: "a shape cast to itself and a member keyed by another module's symbol",
    source: "export const a = (value: Shape) => value as Shape & { readonly [tag]: true };",
    found: "plain value named as a brand",
  },
  {
    name: "a shape cast to itself and a member keyed by a symbol this file holds, as its minter",
    source: 'const own: unique symbol = Symbol("own");\nexport const a = (value: Shape) => value as Shape & { readonly [own]: true };',
    found: null,
  },
  {
    name: "a witness this file's symbol keys, cast and checked by its minter",
    source: [
      'const own = Symbol("own");',
      "interface Own { readonly [own]: true; readonly bare: number }",
      "export const a = {} as Own;",
      'export const b = (value: unknown): value is Own => typeof value === "object" && value !== null && own in value;',
    ].join("\n"),
    found: null,
  },
  {
    name: "a witness this file's ambient mark keys, which has no minter by construction",
    source: "declare const own: unique symbol;\ninterface Own { readonly [own]: true; readonly bare: number }\nexport const a = {} as Own;",
    found: "plain value named as a brand",
  },
  // `RequestPrincipal` has this shape: an ambient mark on a class-branded parent, so a cast from the parent forges it.
  ...[
    { operand: "parent", label: "the class-branded parent" },
    { operand: "{ ...parent }", label: "a spread of the class-branded parent" },
  ].map(({ operand, label }) => ({
    name: `${label} cast to the witness that extends it`,
    source: [
      "declare class ParentMint { private parentMint(): void }",
      "interface Parent extends ParentMint { readonly bare: number }",
      "declare const admitted: unique symbol;",
      "interface Admitted extends Parent { readonly [admitted]: true }",
      "declare const parent: Parent;",
      `export const a = ${operand} as Admitted;`,
    ].join("\n"),
    found: "plain value named as a brand",
  })),
  {
    name: "a shape cast to itself and a member keyed by a registry symbol, which any file can build",
    source: 'const shared = Symbol.for("tag");\nexport const a = (value: Shape) => value as Shape & { readonly [shared]: true };',
    found: null,
  },
  // A witness is forged by any cast that names it, whatever the operand.
  ...(["Painted", "Seen"] as const).flatMap((witness) => [
    { name: `an empty object literal cast to the ${witness} witness`, source: `export const a = {} as ${witness};`, found: "plain value named as a brand" },
    {
      name: `a frozen empty object cast to the ${witness} witness`,
      source: `export const a = Object.freeze({}) as ${witness};`,
      found: "contract, row or branded",
    },
    {
      name: `a literal without the mark cast to the ${witness} witness`,
      source: `export const a = { bare: 1 } as ${witness};`,
      found: "plain value named as a brand",
    },
    { name: `an unknown value cast to the ${witness} witness`, source: `export const a = loose as ${witness};`, found: "contract, row or branded" },
    {
      name: `a predicate that makes an unknown value the ${witness} witness`,
      source: `export const a = (value: unknown): value is ${witness} => typeof value === "object";`,
      found: "type predicate that adds a brand",
    },
    { name: `a ${witness} witness cast to itself`, source: `declare const held: ${witness} | null;\nexport const a = held as ${witness};`, found: null },
    // A mapped type copies the mark onto new member symbols, so the copy is the witness as much as the original is.
    ...[`Readonly<${witness}>`, `Required<${witness}>`, `Pick<${witness}, keyof ${witness}>`].map((mapped) => ({
      name: `a literal without the mark cast to ${mapped}`,
      source: `export const a: ${witness} = { bare: 1 } as ${mapped};`,
      found: "plain value named as a brand",
    })),
  ]),
  { name: "a witness its minter built", source: "export const a = paintedOf(1);", found: null },
  {
    name: "a shape whose module-symbol member is optional, which is no witness",
    source: 'const tag = Symbol("tag");\ninterface Tagged { readonly [tag]?: true; readonly bare: number }\nexport const a = { bare: 1 } as Tagged;',
    found: null,
  },
  {
    name: "a member keyed by an ambient string constant, which names a plain property",
    source: 'declare const k: "label";\ndeclare const shape: Shape;\nexport const a = shape as Shape & { readonly [k]: string };',
    found: null,
  },
  {
    name: "a member keyed by an ambient number constant, which names a plain property",
    source: "declare const k: 7;\ndeclare const shape: Shape;\nexport const a = shape as Shape & { readonly [k]: string };",
    found: null,
  },
  {
    name: "a member keyed by an ambient alias of a well-known symbol, which real values carry",
    source:
      "declare const iter: typeof Symbol.iterator;\ndeclare const shape: Shape;\nexport const a = shape as Shape & { readonly [iter]: () => Iterator<number> };",
    found: null,
  },
  {
    name: "a plain value made a brand by a mark declared in the global scope",
    source:
      "declare global {\n  const globalMark: unique symbol;\n}\ndeclare const shape: Shape;\nexport const a = shape as Shape & { readonly [globalMark]: true };",
    found: "plain value named as a brand",
  },
  {
    name: "an intersection with a named member, which is no brand",
    source: "type Tagged = Shape & { readonly label: string };\ndeclare const shape: Shape;\nexport const a = shape as Tagged;",
    found: null,
  },
  {
    name: "a type predicate that drops null from a brand",
    source: "export const a = (value: ProbeId | null): value is ProbeId => value !== null;",
    found: null,
  },
  { name: "a type predicate to a shape", source: 'export const a = (value: Shape): value is WiderShape => "m" in value;', found: null },
  { name: "a cast to unknown", source: "export const a = JSON.parse(raw) as unknown;", found: null },
  { name: "a const assertion", source: 'export const a = ["a", "b"] as const;', found: null },
  { name: "a widened list used for includes", source: 'export const a = (names as readonly string[]).includes("a");', found: null },
  { name: "a widened list stored beyond includes", source: "export const a = names as readonly string[];", found: null },
  { name: "a plain string cast to string", source: "export const a = raw as string;", found: null },
  {
    name: "a typed value cast to its own wider contract field type",
    source: "declare const view: ProbeView;\nexport const a = view.id as string;",
    found: null,
  },
  { name: "a brand cast to its own brand", source: "export const a = id as ProbeId;", found: null },
  { name: "a nullable brand asserted non-null", source: "declare const maybe: ProbeId | null;\nexport const a = maybe as ProbeId;", found: null },
  { name: "a satisfies check on a local shape", source: "export const a = { n: 1 } satisfies Shape;", found: null },
  { name: "a cast between two compatible local types", source: "declare const shape: Shape;\nexport const a = shape as WiderShape;", found: null },
  { name: "another export of the kit id module", source: "export const a = probeIdOf(raw);", found: null },
  {
    name: "a local function that shadows castId",
    source: "export function a(castId: (value: string) => ProbeId): ProbeId {\n  return castId(raw);\n}",
    found: null,
  },
  {
    name: "a castId method on an object that is not the kit id module",
    source: "declare const other: { castId(value: string): ProbeId };\nexport const a = other.castId(raw);",
    found: null,
  },
  { name: "an unknown value erased to never", source: "export const a = loose as never;", found: null },
  // A brand mints by any construct that asserts it with no check tsc reads.
  {
    name: "an overload that returns a brand its implementation does not declare",
    source: "export function a(value: string): ProbeId;\nexport function a(value: string): string {\n  return value;\n}",
    found: "overload that returns a brand",
  },
  {
    name: "a method overload that returns a brand its implementation does not declare",
    source: "export class A {\n  of(value: string): ProbeId;\n  of(value: string): string {\n    return value;\n  }\n}",
    found: "overload that returns a brand",
  },
  {
    name: "an overload that narrows a brand to a sub-brand",
    source:
      "declare const owned: unique symbol;\ntype OwnedProbeId = ProbeId & { readonly [owned]: true };\nexport function a(value: ProbeId): OwnedProbeId;\nexport function a(value: ProbeId): ProbeId {\n  return value;\n}",
    found: "overload that returns a brand",
  },
  {
    name: "an overload whose implementation returns the brand",
    source: "export function a(value: string): ProbeId;\nexport function a(value: string): ProbeId {\n  return probeIdOf(value);\n}",
    found: null,
  },
  {
    name: "an overload set that returns no brand",
    source: "export function a(value: string): string;\nexport function a(value: string): string {\n  return value;\n}",
    found: null,
  },
  {
    name: "a predicate that names a type parameter over an untyped value",
    source: "export const a = <T>(value: unknown): value is T => value !== undefined;",
    found: "names a type parameter",
  },
  {
    name: "an assertion predicate that names a type parameter over an untyped value",
    source: "export function a<T>(value: unknown): asserts value is T {\n  void value;\n}",
    found: "names a type parameter",
  },
  {
    name: "a cast of an untyped value to a type parameter",
    source: "export function a<T>(value: unknown): T {\n  return value as T;\n}",
    found: "cast of an untyped value to a type parameter",
  },
  {
    name: "a cast of an untyped value beside a typed fallback to a type parameter",
    source: "export function a<T>(value: unknown, fallback: T): T {\n  return (value ?? fallback) as T;\n}",
    found: "cast of an untyped value to a type parameter",
  },
  {
    name: "an angle-bracket cast of an untyped value to a type parameter",
    source: "export function a<T>(value: unknown): T {\n  return <T>value;\n}",
    found: "cast of an untyped value to a type parameter",
  },
  // A typed value cast to a type parameter becomes whatever the caller instantiates, a brand included, unless the
  // parameter's constraint excludes the value's type.
  {
    name: "a cast of a plain string to an unconstrained type parameter",
    source: "export function a<T>(value: string): T {\n  return value as T;\n}",
    found: "typed value to a type parameter",
  },
  {
    name: "a cast of a plain string to a type parameter constrained to string",
    source: "export function a<T extends string>(value: string): T {\n  return value as T;\n}",
    found: "typed value to a type parameter",
  },
  {
    name: "an angle-bracket cast of a plain string to a type parameter",
    source: "export function a<T>(value: string): T {\n  return <T>value;\n}",
    found: "typed value to a type parameter",
  },
  // A target whose value is a type parameter mints as a bare one does: an intersection holding one, or an indexed access.
  {
    name: "a cast of a plain string to a type parameter intersected with string",
    source: "export function a<T>(value: string): T & string {\n  return value as T & string;\n}",
    found: "typed value to a type parameter",
  },
  {
    name: "a cast of a plain string to an indexed access on a type parameter",
    source: "export function a<T, K extends keyof T>(value: string): T[K] {\n  return value as T[K];\n}",
    found: "typed value to a type parameter",
  },
  {
    name: "a record's value narrowed to the entry a type parameter selects",
    source: [
      "type Frames = { readonly a: 'x' | 'y'; readonly b: 'y' };",
      "export function a<K extends keyof Frames>(frame: 'x' | 'y'): Frames[K] {",
      "  return frame as Frames[K];",
      "}",
    ].join("\n"),
    found: null,
  },
  // `never` names no type, so a cast to it is judged by where the value goes: an empty target hands the value to any type.
  {
    name: "a plain string cast to never where a type parameter is wanted",
    source: "export function a<T>(value: string): T {\n  return value as never;\n}",
    found: "typed value to a type parameter",
  },
  {
    name: "a plain string cast to an empty intersection where a brand is wanted",
    source: "export const a: ProbeId = raw as ProbeId & number;",
    found: "plain string named as a brand",
  },
  {
    name: "a plain string cast to never where a plain string is wanted",
    source: "export const a: string = raw as never;",
    found: null,
  },
  {
    name: "a cast of a typed value to its own type parameter",
    source: "export function a<T extends string>(value: T | number): T {\n  return value as T;\n}",
    found: null,
  },
  // A union names each of its arms: the brand arm is minted as the brand alone would be.
  {
    name: "an untyped value cast to a union holding a brand",
    source: "export const a = loose as ProbeId | number;",
    found: "an untyped value named as a contract, row or branded type",
  },
  { name: "a plain string cast to a union holding a brand", source: "export const a = raw as ProbeId | number;", found: "plain string named as a brand" },
  {
    name: "a predicate that makes a plain string a union holding a brand",
    source: "export const a = (value: string | number): value is ProbeId | number => value !== '';",
    found: "type predicate that adds a brand",
  },
  {
    name: "a literal without the mark cast to a union holding a witness",
    source: "export const a = { bare: 1 } as Painted | number;",
    found: "plain value named as a brand",
  },
  {
    name: "a predicate that narrows a field of rows that already carry their witness marks",
    source:
      "type Rows = (Painted & { readonly id: string | null }) | (Seen & { readonly id: string | null });\nexport const a = (row: Rows): row is Rows & { readonly id: string } => row.id !== null;",
    found: null,
  },
  {
    name: "a predicate that narrows a union of rows to the arms of one kind",
    source:
      "type Rows = { readonly kind: 'a'; readonly n: number } | { readonly kind: 'b'; readonly s: string };\nexport const a = (row: Rows): row is Rows & { readonly kind: 'a' } => row.kind === 'a';",
    found: null,
  },
  {
    name: "a predicate that makes a plain shape a union of witnesses",
    source:
      "export const a = (row: { readonly bare: number; readonly id: string | null }): row is (Painted & { readonly id: string }) | (Seen & { readonly id: string }) => row.id !== null;",
    found: "type predicate that adds a brand",
  },
  { name: "a number cast to a union holding a brand and number", source: "declare const n: number;\nexport const a = n as ProbeId | number;", found: null },
  { name: "a plain string cast to a union holding a brand and string", source: "export const a = raw as ProbeId | string;", found: null },
  // An angle-bracket cast asserts what `as` asserts.
  { name: "an angle-bracket cast of a plain string to a brand", source: "export const a = <ProbeId>raw;", found: "plain string named as a brand" },
  { name: "an angle-bracket double cast through unknown", source: "export const a = <ProbeView>(<unknown>raw);", found: "double cast" },
  { name: "an angle-bracket cast of an unknown value to a contract", source: "export const a = <ProbeView>loose;", found: "contract, row or branded" },
  { name: "an angle-bracket cast of a brand to its own brand", source: "export const a = <ProbeId>id;", found: null },
  {
    name: "a typed value narrowed to its own type parameter",
    source: "export const a = <T extends string>(value: T | number): value is T => typeof value === 'string';",
    found: null,
  },
  { name: "a typed row cast to the contract", source: "declare const row: ProbeRow;\nexport const a = row as ProbeView;", found: null },
])("the cast rule reports $name", ({ source, found }, { scratch }) => {
  const messages = lint(scratch, FILE, source);
  expect(messages).toHaveLength(found === null ? 0 : 1);
  expect(messages).not.toContainEqual(expect.not.stringContaining(found ?? ""));
});

test("a mint home casts a plain string to its type parameter, as castId does; the same line elsewhere is refused", ({ scratch }) => {
  const source = "export function a<T>(value: string): T {\n  return value as T;\n}";
  expect(lint(scratch, MINT_FILE, source)).toEqual([]);
  expect(lint(scratch, FILE, source)).toEqual([expect.stringContaining("typed value to a type parameter")]);
});

test("a mint home makes a number brand from a plain number; the same line elsewhere is refused", ({ scratch }) => {
  const source = `${PHANTOM_BRANDS}\ndeclare const seq: number;\nexport const a = seq as FloorSeq;`;
  expect(lint(scratch, MINT_FILE, source)).toEqual([]);
  expect(lint(scratch, FILE, source)).toEqual([expect.stringContaining("plain value named as a brand")]);
});

test("a mint home makes a brand from a plain string; the same lines elsewhere are refused", ({ scratch }) => {
  const source =
    "export const a = castId<ProbeId>(raw);\nexport const b = raw as ProbeId;\nexport const c = (value: string): value is ProbeId => value.length > 0;\nexport const d = raw as ProbeId | null;";
  expect(lint(scratch, MINT_FILE, source)).toEqual([]);
  expect(lint(scratch, FILE, source)).toHaveLength(4);
});

test("a home keeps its one validating predicate and no other in that file", ({ scratch }) => {
  const homed = "export const a = (value: string): value is ProbeId => value.length > 0;";
  const other = "export const b = (raw: string): raw is ProbeId => raw.length > 0;";
  expect(lint(scratch, PREDICATE_HOME_FILE, homed)).toEqual([]);
  expect(lint(scratch, PREDICATE_HOME_FILE, `${homed}\n${other}`)).toEqual([expect.stringContaining("type predicate that adds a brand")]);
});

test("a contracts module names a platform constructor it reads off the global object, but not a contract", ({ scratch }) => {
  const file = "packages/contracts/src/plugin/probe-url.ts";
  const ctor = 'export const Url = Reflect.get(globalThis, "ProbeUrl") as new (input: string) => { readonly hostname: string };';
  const view = 'export const view = Reflect.get(globalThis, "probeGlobal") as ProbeView;';
  // A wire shape the module infers and declares itself, as `z.infer` declares one.
  const inferred =
    'type Fields = { readonly id: string };\nexport type ProbeInferred = { readonly [K in keyof Fields]: Fields[K] };\nexport const own = Reflect.get(globalThis, "probeGlobal") as ProbeInferred;';
  expect(lint(scratch, file, ctor)).toEqual([]);
  expect(lint(scratch, file, `${ctor}\n${view}`)).toEqual([expect.stringContaining("contract, row or branded")]);
  expect(lint(scratch, file, inferred)).toEqual([expect.stringContaining("contract, row or branded")]);
});

test("a home keeps its one boundary cast and no other in that file", ({ scratch }) => {
  expect(lint(scratch, HOME_FILE, "export const a = boundary as ProbeView;")).toEqual([]);
  expect(lint(scratch, HOME_FILE, "export const a = boundary as Painted;\nexport const b = loose as Painted;")).toEqual([
    expect.stringContaining("contract, row or branded"),
  ]);
  expect(lint(scratch, HOME_FILE, "export const a = boundary as ProbeView;\nexport const b = loose as ProbeView;")).toHaveLength(1);
});

// A sub-brand on a branded id, as `AdmittedFunder` sits on `UserId`: only the expression its home names may mint it.
const SUB_BRAND = "declare const admitted: unique symbol;\ntype AdmittedProbeId = ProbeId & { readonly [admitted]: true };";

test("an expression home mints a sub-brand from its parent brand; the same cast elsewhere or on another value is refused", ({ scratch }) => {
  const homed = `${SUB_BRAND}\nexport const a = castId<AdmittedProbeId>(id);`;
  expect(lint(scratch, SUB_BRAND_HOME_FILE, homed)).toEqual([]);
  expect(lint(scratch, FILE, homed)).toEqual([expect.stringContaining("brand")]);
  expect(lint(scratch, FILE, `${SUB_BRAND}\nexport const a = id as AdmittedProbeId;`)).toEqual([expect.stringContaining("brand")]);
  const other = `${homed}\ndeclare const stored: ProbeId;\nexport const b = castId<AdmittedProbeId>(stored);`;
  expect(lint(scratch, SUB_BRAND_HOME_FILE, other)).toEqual([expect.stringContaining("brand")]);
});

test("a nested copy of a trusted path cannot cast or mint", ({ scratch }) => {
  const casts = lint(scratch, `copy/${HOME_FILE}`, "export const a = boundary as ProbeView;");
  const mints = lint(scratch, `copy/${MINT_FILE}`, "export const a = castId<ProbeId>(raw);");
  expect([casts, mints]).toEqual([[expect.stringContaining("contract, row or branded")], [expect.stringContaining("plain string named as a brand")]]);
});

test("a member keyed by a library's declared symbol is no brand mark: values the library makes carry it", ({ scratch }) => {
  const library = { name: "probe-library", declarations: "export declare const entityKind: unique symbol;" };
  const source =
    'import { entityKind } from "probe-library";\ndeclare const shape: Shape;\nexport const a = shape as Shape & { readonly [entityKind]: string };';
  expect(lint(scratch, FILE, source, library)).toEqual([]);
});

// A sibling workspace package resolves through its `node_modules` link, which the compiler marks as an external library
// import though the workspace manifest lists it as the tree's own package: its brand is still a house brand.
test("a brand a workspace package exports is refused as a cast and a predicate in a package that imports it through its link", ({ scratch }) => {
  writeFileSync(join(scratch, WORKSPACE_MANIFEST), "packages:\n  - packages/*\n");
  const home = join(scratch, "packages/probe-brands");
  mkdirSync(join(home, "src"), { recursive: true });
  writeFileSync(join(home, "package.json"), JSON.stringify({ name: "@probe/brands", exports: { ".": "./src/index.ts" } }));
  writeFileSync(join(home, "src/index.ts"), "declare const shownMark: unique symbol;\nexport type ShownText = string & { readonly [shownMark]: true };");
  mkdirSync(join(scratch, "node_modules/@probe"), { recursive: true });
  // A junction on Windows needs no privilege; POSIX ignores the type.
  symlinkSync(home, join(scratch, "node_modules/@probe/brands"), "junction");
  const imported = 'import type { ShownText } from "@probe/brands";';

  expect(lint(scratch, FILE, `${imported}\nexport const a = raw as ShownText;`)).toEqual([expect.stringContaining("plain string named as a brand")]);
  expect(lint(scratch, FILE, `${imported}\nexport const a = (value: string): value is ShownText => value.length > 0;`)).toEqual([
    expect.stringContaining("type predicate that adds a brand"),
  ]);
  expect(lint(scratch, FILE, "export const a = raw as ProbeId;")).toEqual([expect.stringContaining("plain string named as a brand")]);
});

const ZOD_LIBRARY = {
  name: "zod",
  declarations: [
    "export interface ZodCustom<T> { readonly _output: T }",
    "export declare function custom<T>(check?: (value: unknown) => boolean): ZodCustom<T>;",
    "export declare const z: { readonly custom: typeof custom };",
  ].join("\n"),
};

// zod's `custom` is judged by its declaration in the zod package, however it is reached.
test("a zod custom schema named by a brand or a union holding one is refused, through z, a named import or a rename", ({ scratch }) => {
  const source = [
    'import { custom, custom as vouched, z } from "zod";',
    "export const a = z.custom<ProbeId>();",
    "export const b = custom<ProbeId>((value) => typeof value === 'string');",
    "export const c = vouched<ProbeId>();",
    "export const d = z.custom<ProbeId | number>();",
  ].join("\n");
  expect(lint(scratch, FILE, source, ZOD_LIBRARY)).toEqual(Array.from({ length: 4 }, () => expect.stringContaining("zod `custom` schema named by a brand")));
});

test("a zod custom schema of a plain type and a custom of our own pass", ({ scratch }) => {
  const source = [
    'import { z } from "zod";',
    "export const a = z.custom<string>();",
    "declare function custom<T>(): T;",
    "export const b = custom<ProbeId>();",
  ].join("\n");
  expect(lint(scratch, FILE, source, ZOD_LIBRARY)).toEqual([]);
  expect(lint(scratch, MINT_FILE, 'import { z } from "zod";\nexport const a = z.custom<ProbeId>();', ZOD_LIBRARY)).toEqual([]);
});

test.for(["tests/support/node/corpus-procedure.ts", "tooling/src/eslint/unsafe-cast.ts", "scripts/build-version-stamp.ts", "packages/kit/src/ids/index.ts"])(
  "the repository config refuses unsafe casts in %s",
  async (path) => {
    const root = join(import.meta.dirname, "../..");
    const { rules } = await resolvedConfig(new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: root }), join(root, scopePath(path)));
    expect(levelOf(rules[RULE])).toBe(2);
  },
);
