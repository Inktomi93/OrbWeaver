// Members the type system names without a read: a type predicate's pattern, a constraint a type argument fills, a
// literal checked against a `keyof` (a key use only, so a member the product writes and never reads stays write-only),
// and slots the flow walk pairs through a library's symbol keys, a callback's parameters, a library value behind our
// interface and a library's inferred type parameter. Each case keeps one member nothing names, which no type use reaches.
import { expect, test } from "@orb/testkit/tooling";
import type { GraphScan } from "../../../tooling/src/unwired/index.ts";
import { FRESH_BUILD, MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, graphTree, labelsIn, lensRun, libraryModule, tailwindVariants } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/type-uses.ts`;

const bucketsIn = (scan: GraphScan): readonly string[] =>
  MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label.split("  ")[0] ?? ""}`));

test("a type predicate's literal keys the members it narrows by, in a declaration and in a filter callback", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Teach { readonly summary: string }",
      "type Decl = Teach | { readonly none: string; readonly spare: string };",
      'export function isNone(decl: Decl): decl is { readonly none: string; readonly spare: string } { return "none" in decl; }',
      "declare const leaf: { readonly teach: Decl };",
      "export const shown = isNone(leaf.teach) ? null : leaf.teach.summary;",
      "export function recorded(points: readonly { readonly day: string; readonly out: number | null }[]): number[] {",
      "  return points.filter((point): point is { readonly day: string; readonly out: number } => point.out !== null).map((point) => point.out);",
      "}",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Decl.spare", "member-untouched recorded.day"]);
});

// The narrowed value is the parameter's own, so a read through the predicate's restated literal reads the parameter's
// member, as `dailyTokenBuckets` in packages/client/src/features/stats/lib/analytics-view-model.ts reads `day`. `spare`
// is written by the caller and read by nobody.
test("a read through a type predicate's literal reads the narrowed parameter's member", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "type Point = { readonly day: string; readonly out: number | null; readonly spare: string };",
      "export function dayLabels(points: readonly Point[]): string[] {",
      "  return points",
      "    .filter((point): point is { readonly day: string; readonly out: number; readonly spare: string } => point.out !== null)",
      "    .map((point) => point.day);",
      "}",
      'export const labels = dayLabels([{ day: "d", out: 1, spare: "s" }]);',
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Point.spare"]);
});

test("a generic type spelled with a type argument keys each member its parameter's constraint names", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface ReadOnlyDb { readonly q: number }",
      'export type Assembly<Context extends { readonly db: ReadOnlyDb }> = Omit<Context, "db"> & { readonly db: string };',
      "export interface SeatDeps { readonly db: ReadOnlyDb; readonly emit: () => void; readonly spare: number }",
      "export function create(input: Assembly<SeatDeps>): string { input.emit(); return input.db; }",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched ReadOnlyDb.q", "member-untouched SeatDeps.spare"]);
});

// `Needs<Shape>` checks Shape against the conditional's pattern, so a delete of `Shape.b` breaks it; `Shape.c` is the
// control the pattern does not name.
test("a generic alias whose conditional checks its parameter keys each member of the argument the pattern names", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Shape { readonly kept: string; readonly b: string; readonly c: string }",
      "type Needs<T> = T extends { readonly b: string } ? true : false;",
      "export const needs: Needs<Shape> = true;",
      "export const keptOf = (shape: Shape): string => shape.kept;",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Shape.c"]);
});

// The compiler checks the argument in each of these shapes too: wrapped in a one-element tuple, over the argument's list
// elements, and in a conditional nested in a branch. Each keys `Shape.b`, and `Shape.c` is the control no pattern names.
const CHECKS = {
  wrapped: ["type Needs<T> = [T] extends [{ readonly b: string }] ? true : false;", "export const needs: Needs<Shape> = true;"],
  list: ["type Needs<T> = T extends readonly { readonly b: string }[] ? true : false;", "export const needs: Needs<readonly Shape[]> = true;"],
  nested: ["type Needs<T> = T extends object ? (T extends { readonly b: string } ? true : false) : false;", "export const needs: Needs<Shape> = true;"],
} as const;
for (const [shape, lines] of Object.entries(CHECKS)) {
  test(`a ${shape} conditional check keys each member of the argument the pattern names`, { timeout: 120_000 }, async ({ plantedTree }) => {
    const scan = await graphScan(plantedTree, {
      [FILE]: [
        "export interface Shape { readonly kept: string; readonly b: string; readonly c: string }",
        ...lines,
        "export const keptOf = (shape: Shape): string => shape.kept;",
      ].join("\n"),
    });
    expect(bucketsIn(scan)).toEqual(["member-untouched Shape.c"]);
  });
}

// A key use the graph does not read: `"b" extends keyof T` names the key by its text, so a delete of `Shape.b` breaks the
// check while the graph calls the member untouched. The delete trial's planted readers rely on this shape.
test("a key text checked against keyof keys nothing", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Shape { readonly kept: string; readonly b: string }",
      'type Needs<T> = "b" extends keyof T ? true : false;',
      "export const needs: Needs<Shape> = true;",
      "export const keptOf = (shape: Shape): string => shape.kept;",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Shape.b"]);
});

// A key list typed `keyof T` asserted to `string[]` needs T's constraint to keep a key, so the constraint's one member is
// a key use (the fuzzy-search index shape). A plain keyof list, a constraint of two members, and an assertion to a
// readonly list or to `unknown` keep their bucket: a delete of the member leaves each valid.
test("a keyof list asserted to a string list keys its constraint's lone member", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "interface IndexArgs<T> { readonly fields: readonly (keyof T & string)[] }",
      "export function build<T extends { id: string }>(args: IndexArgs<T>): string[] {",
      "  return args.fields as string[];",
      "}",
      "export function both<T extends { a: string; b: string }>(fields: readonly (keyof T & string)[]): string[] {",
      "  return fields as string[];",
      "}",
      "export function names<T extends { readonly id: string }>(fields: readonly (keyof T & string)[]): readonly string[] {",
      "  return fields;",
      "}",
      "export function viaReadonly<T extends { id: string }>(fields: readonly (keyof T & string)[]): readonly string[] {",
      "  return fields as readonly string[];",
      "}",
      "export function viaUnknown<T extends { key: string }>(fields: readonly (keyof T & string)[]): unknown {",
      "  return fields as unknown;",
      "}",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual([
    "member-untouched both.a",
    "member-untouched both.b",
    "member-untouched names.id",
    "member-untouched viaReadonly.id",
    "member-untouched viaUnknown.key",
  ]);
});

// At the call, `Room` infers to the argument's own type, so the body's reads through the constraint reach the value only
// through a link from that type to the constraint. `Summary.dead` is outside the constraint, and nobody hands `Lonely`
// to the generic: both stay written and never read.
test("a type argument inferred at a call links its value to the parameter's constraint", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Summary { readonly id: string; readonly stamp: number | null; readonly dead: string }",
      "export interface Candidate { readonly id: string; readonly stamp: number | null }",
      "export function split<Room extends Candidate>(items: readonly Room[]): Room | undefined {",
      '  return items.find((room) => room.stamp !== null && room.id !== "");',
      "}",
      'export const rows: readonly Summary[] = [{ id: "a", stamp: 1, dead: "d" }];',
      "export const hearth = split(rows);",
      "export interface Lonely { readonly id: string; readonly stamp: number | null }",
      'export const lonely: Lonely = { id: "l", stamp: 2 };',
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Summary.dead", "member-write-only Lonely.id", "member-write-only Lonely.stamp"]);
});

// `Options<V>` takes `V` only through its mutation function's parameter: a value goes in there, so `Options<Input>`
// into `Options<NominateVars>` pairs the vars backwards, and the router's reads of its input reach the client's vars
// twin. Each spelling of the slot keeps that: an alias, a conditional's branch (its check type moves no value) and a
// mapped type's template (its key moves no value). `NominateVars.stale` is never named.
const OPTIONS_SPELLINGS = {
  alias: ["type MutationFunction<V> = (vars: V) => Promise<unknown>;", "interface Options<V> { readonly mutationFn?: MutationFunction<V> }"],
  conditional: [
    "type MutationFunction<V> = V extends object ? (vars: V) => Promise<unknown> : never;",
    "interface Options<V> { readonly mutationFn?: MutationFunction<V> }",
  ],
  mapped: ["type MutationFunction<V> = (vars: V) => Promise<unknown>;", 'type Options<V> = { readonly [K in keyof V as "mutationFn"]?: MutationFunction<V> };'],
} as const;

for (const [spelling, options] of Object.entries(OPTIONS_SPELLINGS)) {
  test(`a generic's type argument pairs against its parameter's variance, through ${spelling}`, { timeout: 120_000 }, async ({ plantedTree }) => {
    const scan = await graphScan(plantedTree, {
      [FILE]: [
        ...options,
        "export interface Input { readonly chatId: string; readonly offer?: string }",
        'const verb = async (input: Input): Promise<string> => input.chatId + (input.offer ?? "");',
        "const router = { nominate: { mutationOptions: (): Options<Input> => ({ mutationFn: verb }) } };",
        "export interface NominateVars { readonly chatId: string; readonly offer?: string; readonly stale?: string }",
        "const entity = <V>(config: { readonly options: (t: typeof router) => Options<V> }): ((vars: V) => void) => (vars) => {",
        "  void config.options(router).mutationFn?.(vars);",
        "};",
        "export const useNominate = entity<NominateVars>({ options: (t) => t.nominate.mutationOptions() });",
        'export const fire = (): void => useNominate({ chatId: "c", offer: "o" });',
      ].join("\n"),
    });
    expect(bucketsIn(scan)).toEqual(["member-untouched NominateVars.stale"]);
  });
}

// A generic that holds itself (`children: TreeNode<T>[]`) walks its variance once: the walk meets its own declaration
// while it runs and takes the polarity seen so far, so the case ends and pairs `Leaf` forward into `Shown`.
test("a self-referential generic pairs its type argument forward and its variance walk ends", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface TreeNode<T> { readonly value: T; readonly children: readonly TreeNode<T>[] }",
      "export interface Leaf { readonly label: string; readonly spare: string }",
      "export interface Shown { readonly label: string }",
      "declare const tree: TreeNode<Leaf>;",
      "const show = (node: TreeNode<Shown>): string => node.value.label + String(node.children.length);",
      "export const shown = show(tree);",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Leaf.spare"]);
});

test("a list handed to a generic's list parameter fills that parameter's element constraint with its own", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export async function applyRerank<T extends { readonly id: string; readonly sourceText: string | null }>(candidates: readonly T[]): Promise<T[]> {",
      '  return candidates.filter((c) => c.id !== "" && c.sourceText !== null);',
      "}",
      "async function rerankOrKeep<T extends { readonly id: string; readonly sourceText: string | null; readonly spare: string }>(retrieved: T[]): Promise<T[]> { return await applyRerank(retrieved); }",
      'export const kept = rerankOrKeep([{ id: "a", sourceText: null, spare: "" }]);',
    ].join("\n"),
  });
  // the literal argument fills the outer constraint, so `spare` is written; the inner body reads only `id` and `sourceText`
  expect(bucketsIn(scan)).toEqual(["member-write-only rerankOrKeep.spare"]);
});

test("a literal returned where the declared return is an alias of keyof keys that member, which a discarded bump only writes", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree({
      [FILE]: [
        "export interface Report { readonly restored: number; readonly failed: number; readonly held: number }",
        "type Disposition = keyof Report;",
        "declare function attempt(): boolean;",
        'async function one(): Promise<Disposition> { return attempt() ? "restored" : "failed"; }',
        "export async function sweep(): Promise<Report> { const report = { restored: 0, failed: 0, held: 0 }; report[await one()] += 1; return report; }",
      ].join("\n"),
    }),
  );
  const scan = await lensRun("graph", root, {
    options: {
      ...FRESH_BUILD,
      why: ["restored", "failed", "held"].map((name) => ({ kind: "member", owner: "Report", name }) as const),
    },
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Report.restored", "member-write-only Report.failed", "member-write-only Report.held"]);
  expect(scan.session.why.filter(({ role }) => role === "key").map(({ member, site }) => [member, site])).toEqual([
    ["Report.restored", `${FILE}:4`],
    ["Report.failed", `${FILE}:4`],
  ]);
});

// `pairs.values()` fills an `Iterable` slot through `[Symbol.iterator]`, a member only its escaped name carries. The
// library Map's value type is bound where the map was typed, so `set` pairs the pair with it and `firsts` reads Pair.b.
test("a library iterable filling a library iterable slot pairs their symbol-keyed members", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Pair { readonly a: string; readonly b: string }",
      "function canonical(x: string, y: string): Pair { return { a: x, b: y }; }",
      "function candidatePairs(): Iterable<{ readonly a: string; readonly b: string; readonly spare?: string }> {",
      "  const pairs = new Map<string, { readonly a: string; readonly b: string; readonly spare?: string }>();",
      '  const pair = canonical("x", "y");',
      "  pairs.set(pair.a, pair);",
      "  return pairs.values();",
      "}",
      "export const firsts = [...candidatePairs()].map((pair) => pair.a + pair.b);",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched candidatePairs.spare"]);
});

test("a callback handed to a function-typed parameter pairs its parameter with the slot's", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      'const TOKENS = { one: { cssVar: "--a", value: "x" } } as const;',
      "function resolveRamp(resolve: (token: { readonly cssVar: string; readonly value: string; readonly spare?: string }) => string): string { return resolve(TOKENS.one); }",
      "function resolveColor(token: { readonly cssVar: string; readonly value: string; readonly spare?: string }): string { return token.cssVar + token.value; }",
      "export const palette = resolveRamp(resolveColor);",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched resolveColor.spare"]);
});

// The library's `encode` declares no `spare`, so no library code reads it.
test("a library value behind our interface pairs our function member's parameters with the library's", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule(["export declare const Auto: { make(): { encode(text: string, options?: { add_special_tokens?: boolean }): number[] } };"]),
    [FILE]: [
      'import { Auto } from "lib";',
      "export interface PairTokenizer { readonly encode: (text: string, options?: { add_special_tokens?: boolean; spare?: boolean }) => number[] }",
      "const tok: PairTokenizer = Auto.make();",
      "const plain = { add_special_tokens: false };",
      'export const n = tok.encode("a", plain).length;',
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched PairTokenizer.encode.spare"]);
});

// `tv()` infers its `variants` type parameter from the table, so the table's contextual type is its own: the library
// takes the value whole. Both `{ root }` literals in onRoot (its return and its assertion) are sent.
test("a value under a library call's inferred type parameter is sent whole", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...tailwindVariants(),
    [FILE]: [
      'import { tv } from "tailwind-variants";',
      'const INKS = { a: "x", b: "y" } as const;',
      "function onRoot<Key extends string>(map: Readonly<Record<Key, string>>): Record<Key, { root: string }> {",
      "  return Object.fromEntries(Object.entries<string>(map).map(([key, cls]) => [key, { root: cls }])) as Record<Key, { root: string }>;",
      "}",
      "export interface Unsent { readonly root: string }",
      'export const spinner = tv({ slots: { root: "r" }, variants: { ink: onRoot(INKS) } });',
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-sent-only onRoot.root", "member-sent-only onRoot.root", "member-untouched Unsent.root"]);
});

// `Registry<Def>` returned by `create<Def extends { id }>` checks the factory's constraint against the interface's, and
// the factory reads `def.id`, as `createContributorRegistry` in packages/client/src/lib/registry.ts does: the interface's
// `id` is read there. The factory's `spare` and the lone generic's `tag` have no reader behind them.
test("a generic type instantiated with a constrained type parameter reads its constraint's member where that parameter's is read", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Registry<Def extends { readonly id: string; readonly spare: string }> { readonly list: () => readonly Def[] }",
      "export function create<Def extends { readonly id: string; readonly spare: string }>(defs: readonly Def[]): Registry<Def> {",
      '  if (defs.some((def) => def.id === "")) { throw new Error("id"); }',
      "  return { list: () => defs };",
      "}",
      'export const made = create([{ id: "a", spare: "s" }]).list().length;',
      "export function tagged<T extends { readonly id: string; readonly tag: string }>(rows: readonly T[]): readonly T[] {",
      '  return rows.filter((row) => row.id !== "");',
      "}",
      'export const kept = tagged([{ id: "a", tag: "t" }]);',
      'export const KINDS = ["a", "b"] as const;',
      "type Kind = (typeof KINDS)[number];",
      'const LABELS: { readonly [K in Kind]: { readonly text: string; readonly spare: string } } = { a: { text: "A", spare: "" }, b: { text: "B", spare: "" } };',
      "export const labelOf = (kind: Kind): string => LABELS[kind].text;",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual([
    "member-write-only create.spare",
    "member-write-only tagged.tag",
    "member-write-only LABELS.spare",
    "member-untouched Registry.spare",
  ]);
});

// A concrete argument's reads say nothing about what the generic needs: `Registry<Row>` reads `Row.id`, and the
// constraint's `id` stays unread, as the `id` of `backgroundRepairs`' constraint in packages/client/src/lib/connection-roles.ts does.
test("a generic type instantiated with a concrete argument takes no read from that argument's members", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Registry<Def extends { readonly id: string }> { readonly list: () => readonly Def[] }",
      "export interface Row { readonly id: string }",
      'const rows: Registry<Row> = { list: () => [{ id: "a" }] };',
      "export const ids = rows.list().map((row) => row.id);",
    ].join("\n"),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Registry.id"]);
});
