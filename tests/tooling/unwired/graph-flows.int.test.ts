// How the flow walk carries a value through a generic's type arguments, a library's type parameter, a conditional, a
// zod validator and a reflective platform call. Each case keeps a member nothing writes, reads or sends, so a rule that
// pairs too much fails it as surely as a rule that pairs too little fails the member it credits.

import { expect, test } from "@orb/testkit/tooling";
import type { GraphScan } from "../../../tooling/src/unwired/index.ts";
import { DEPTH_CAP, HOP_BUDGET, LINK_GAUGES, MEMBER_BUCKETS, TRACE_COUNTS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, graphTree, JSX_NAMESPACE, labelsIn, lensRun, libraryModule, ZOD_MODULE } from "./_planted.ts";

// The types the cost cases share: a row kept as `Base & { extra }`, and the cost function that reads `extra`.
const COST_TYPES = [
  "export interface Base { readonly content: string }",
  "export interface Turn { readonly content: string; readonly id?: string }",
  "export interface Wire { readonly cost: Base & { readonly extra?: number } }",
  "export interface Lost { readonly cost: Base & { readonly extra?: number } }",
  "export const turnCost = (turn: { readonly content: string; readonly extra?: number }): number =>",
  "  turn.content.length + (turn.extra ?? 0);",
];

const FILE = `${GRAPH_SOURCE}/flows.ts`;
const source = (lines: readonly string[]): Record<string, string> => ({ [FILE]: lines.join("\n") });
const bucketsIn = (scan: GraphScan, file = FILE): readonly string[] =>
  MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, file).map((label) => `${bucket} ${label.split("  ")[0] ?? ""}`));

// A router's mutation options and a client's vars twin of its input, joined through `Options<V>`: the client writes
// `NominateVars` and the router reads `Input`, so the write reaches the read only when `V` pairs backwards.
const NOMINATE = [
  "export interface Input { readonly chatId: string; readonly offer?: string }",
  'const verb = async (input: Input): Promise<string> => input.chatId + (input.offer ?? "");',
  "const router = { nominate: { mutationOptions: (): Options<Input> => ({ mutationFn: verb }) } };",
  "export interface NominateVars { readonly chatId: string; readonly offer?: string; readonly stale?: string }",
  "const entity = <V>(config: { readonly options: (t: typeof router) => Options<V> }): ((vars: V) => void) => (vars) => {",
  "  void config.options(router).mutationFn?.(vars);",
  "};",
  "export const useNominate = entity<NominateVars>({ options: (t) => t.nominate.mutationOptions() });",
  'export const fire = (): void => useNominate({ chatId: "c", offer: "o" });',
];

// The backfill's `medianAt(byChat.get(chatId))` in packages/server/src/domain/discovery/themes/backfill.ts: a union
// value fills the slot arm by arm, so a list arm reaches the list arm of a `readonly Row[] | undefined` slot and its
// elements pair. `spare` is written and read by nobody.
test.for([
  {
    value: "a library map's lookup",
    lines: [
      "export function run(): number | null {",
      "  const byChat = new Map<string, { seq: number; at: number; spare: number }[]>();",
      "  byChat.set('c', [{ seq: 1, at: 2, spare: 3 }]);",
      "  return medianAt(byChat.get('c'));",
      "}",
    ],
    rows: ["member-write-only run.byChat.spare"],
  },
  {
    value: "a call answering a list or undefined",
    lines: [
      "function read(): { seq: number; at: number; spare: number }[] | undefined {",
      "  return [{ seq: 1, at: 2, spare: 3 }];",
      "}",
      "export const run = (): number | null => medianAt(read());",
    ],
    rows: ["member-write-only read.spare"],
  },
])("a union value fills each slot arm it lands in: $value", { timeout: 120_000 }, async ({ lines, rows }, { plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "function medianAt(list: readonly { seq: number; at: number }[] | undefined): number | null {",
      "  return list?.filter((m) => m.seq > 0)[0]?.at ?? null;",
      "}",
      ...lines,
    ]),
  );
  expect(bucketsIn(scan)).toEqual(rows);
});

test("a callback written as a method takes its argument into the generic", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, source(["interface Options<V> { mutationFn?(vars: V): Promise<unknown> }", ...NOMINATE]));
  expect(bucketsIn(scan)).toEqual(["member-untouched NominateVars.stale"]);
});

// The same join where the options are a library's: the procedure's options type extends the library's base, whose
// `mutationFn` takes the variables. The client's vars and data twins pair through that member; `Out.extra` is read by
// nobody and `NominateVars.stale` is written by nobody.
test("a library options type a procedure's options extend pairs the client's vars and data with the procedure's", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule([
      "export type MutationFunction<TData, TVariables> = (variables: TVariables) => Promise<TData>;",
      "export interface MutationOptions<TData, TVariables> { mutationFn?: MutationFunction<TData, TVariables> }",
      "export interface ProcedureOptions<TInput, TOutput> extends MutationOptions<TOutput, TInput> { readonly path: string }",
    ]),
    ...source([
      'import type { MutationOptions, ProcedureOptions } from "lib";',
      "export interface Input { readonly chatId: string; readonly offer?: string }",
      "export interface Out { readonly done: boolean; readonly extra: string }",
      'const verb = async (input: Input): Promise<Out> => ({ done: input.chatId + (input.offer ?? "") !== "", extra: "x" });',
      "declare const procedure: (fn: (input: Input) => Promise<Out>) => ProcedureOptions<Input, Out>;",
      "const router = { nominate: { mutationOptions: (): ProcedureOptions<Input, Out> => procedure(verb) } };",
      "export interface NominateVars { readonly chatId: string; readonly offer?: string; readonly stale?: string }",
      "export interface NominateData { readonly done: boolean; readonly extra: string }",
      "const entity = <V, D>(config: { readonly options: (t: typeof router) => MutationOptions<D, V> }): ((vars: V) => Promise<D | undefined>) => (vars) =>",
      "  config.options(router).mutationFn?.(vars) ?? Promise.resolve(undefined);",
      "export const useNominate = entity<NominateVars, NominateData>({ options: (t) => t.nominate.mutationOptions() });",
      'export const fire = async (): Promise<boolean> => (await useNominate({ chatId: "c", offer: "o" }))?.done ?? false;',
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Out.extra", "member-write-only NominateData.extra", "member-untouched NominateVars.stale"]);
});

// The client's options slot picks the library's members (`Pick<UseMutationOptions<D, E, V>, "mutationFn">`), as the
// mutation factory does: a picked library member pairs with the procedure options' member the same way, so a data twin
// the client restates and reads (`Reaped.reaped`) reads the procedure's output member. `Out.extra` is read by nobody.
test("a slot that picks a library options type's members pairs the client's restated data with the procedure's output", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule([
      "export type MutationFunction<TData, TVariables> = (variables: TVariables) => Promise<TData>;",
      "export interface UseMutationOptions<TData, TError, TVariables> { mutationKey?: readonly unknown[]; mutationFn?: MutationFunction<TData, TVariables> }",
      "export interface ProcedureOptions<TInput, TOutput> extends UseMutationOptions<TOutput, Error, TInput> { readonly path: string }",
    ]),
    ...source([
      'import type { ProcedureOptions, UseMutationOptions } from "lib";',
      "export interface Out { readonly reaped: number; readonly extra: string }",
      'const verb = async (): Promise<Out> => ({ reaped: 1, extra: "x" });',
      "declare const procedure: (fn: () => Promise<Out>) => ProcedureOptions<void, Out>;",
      "const router = { reap: { mutationOptions: (): ProcedureOptions<void, Out> => procedure(verb) } };",
      'type Options<V, D> = Required<Pick<UseMutationOptions<D, Error, V>, "mutationKey">> & Pick<UseMutationOptions<D, Error, V>, "mutationFn">;',
      "const entity = <V, D>(config: { readonly options: (t: typeof router) => Options<V, D>; readonly settle: (data: D) => boolean }): ((vars: V) => Promise<boolean>) =>",
      "  async (vars) => {",
      "    const data = await config.options(router).mutationFn?.(vars);",
      "    return data !== undefined && config.settle(data);",
      "  };",
      "export const useReap = entity<void, { readonly reaped: number }>({ options: (t) => t.reap.mutationOptions(), settle: (data) => data.reaped !== 0 });",
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Out.extra"]);
});

// `set` keeps what it takes, so a map filled through a wider instance fills the map it was set on and the reads of the
// narrower one read the write. `has` and `echo` compare or hand back what they take, paired straight; `includes`,
// `has` and `reduce` reached through a generic that holds the collections lend nothing either. So `Stored.label` is
// read through `Probe` and never written by the probes.
test("a value a method keeps fills the instance it was set on; a comparing method fills nothing", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Leaf { readonly label: string; readonly note?: string }",
      "export interface Wide { readonly label: string; readonly note?: string; readonly spare?: string }",
      'const fill = (x: Map<string, Wide>): void => { x.set("a", { label: "l", note: "n" }); };',
      "export const shown = (): string => { const leaves = new Map<string, Leaf>(); fill(leaves); return [...leaves.values()].map((leaf) => leaf.label).join(); };",
      "export interface Stored { readonly label?: string; readonly kept: string }",
      "export interface Probe { readonly label?: string }",
      "export interface Bag<T> { readonly items: ReadonlyArray<T>; readonly seen: ReadonlySet<T> }",
      "export interface Pool<T> { echo(value: T): T; readonly first?: T }",
      'const look = (bag: Bag<Probe>): boolean => bag.items.includes({ label: "p" }) || bag.seen.has({ label: "q" }) || bag.items.reduce((a) => a, { label: "r" }).label === "";',
      'const probe = (seen: ReadonlySet<Probe>, pool: Pool<Probe>): boolean => seen.has({ label: "s" }) || pool.echo({ label: "e" }).label === "";',
      "declare const NONE: ReadonlySet<never>;",
      "declare const POOL: Pool<Stored>;",
      "const stored: Bag<Stored> = { items: [], seen: NONE };",
      'const one: Stored = { kept: "k" };',
      "export const looked = (): string => String(look(stored)) + String(probe(stored.seen, POOL)) + one.kept;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual([
    "member-write-only Leaf.note",
    "member-write-only Wide.note",
    "member-untouched Wide.spare",
    "member-untouched Pool.first",
    "member-read-only Stored.label",
  ]);
});

// `fill` pushes into its own `into` and `collect` into its context's `rows`, so only the lists handed to those reads
// the push. `Lost`'s list fills `hold`'s
// `Row[]`, which nothing writes into, so its unwritten `note` stays read and never written. `Runner` pushes into its own
// `events`; the stamps handed to `count` as `Event[]` never reach that list, so their read of `at` reads no event and
// `Event.at` stays written and never read.
test("a push writes only the list its own binding holds", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Row { readonly label: string; readonly note?: string }",
      "export interface Kept { readonly label: string; readonly note?: string }",
      "export interface Lost { readonly label: string; readonly note?: string }",
      'const fill = (into: Row[]): void => { into.push({ label: "l", note: "n" }); };',
      "const hold = (from: Row[]): number => from.length;",
      "export const kept = (): string => {",
      "  const rows: Kept[] = [];",
      "  fill(rows);",
      '  return rows.map((row) => row.label + (row.note ?? "")).join();',
      "};",
      "export const lost = (): string => {",
      '  const rows: Lost[] = [{ label: "l" }];',
      "  hold(rows);",
      '  return rows.map((row) => row.label + (row.note ?? "")).join();',
      "};",
      "export interface Got { readonly label: string; readonly note?: string }",
      "export interface Boxed { readonly label: string; readonly note?: string }",
      'const collect = (ctx: { readonly rows: Boxed[] }): void => { ctx.rows.push({ label: "c", note: "n" }); };',
      "export const got = (): string => {",
      "  const rows: Got[] = [];",
      "  collect({ rows });",
      '  return rows.map((row) => row.label + (row.note ?? "")).join();',
      "};",
      "export interface Event { readonly kind: string; readonly at: number }",
      "export interface Stamp { readonly kind: string; readonly at: number }",
      "export class Runner {",
      "  readonly events: Event[] = [];",
      "  emit(kind: string): void {",
      "    this.events.push({ kind, at: 1 });",
      "  }",
      "}",
      "const count = (events: Event[]): number => events.length;",
      "export const stamped = (runner: Runner): number => {",
      '  runner.emit("e");',
      '  const stamps: Stamp[] = [{ kind: "s", at: 2 }];',
      "  count(stamps);",
      "  return stamps.map((stamp) => stamp.at + stamp.kind.length).length + runner.events.map((event) => event.kind).length;",
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Event.at", "member-read-only Lost.note"]);
});

// An optional list member pushed into through `?.` is the same list the caller handed in: `Staged`'s reads read the
// push into `Write`. `Staged.spare` is written and read by nothing, so it stays a finding.
// A push of a spread list writes each of its elements into the list: the element `made` returns fills the list's element
// type, whose reads read it, as a push of one element does. `made.spare` is read by nobody. A spread onto an opaque
// rest parameter still hands the list on whole, so `noted.note` is sent.
test("a push of a spread list fills the list's element with each element", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      'const made = (): { readonly hash: string; readonly spare: string } => ({ hash: "h", spare: "s" });',
      "export const run = (count: number): string => {",
      "  const pictures: { readonly hash: string }[] = [];",
      "  pictures.push(...Array.from({ length: count }, () => made()));",
      '  return pictures.map(({ hash }) => hash).join("");',
      "};",
      "declare const log: (...values: unknown[]) => void;",
      'const noted = (): { readonly note: string } => ({ note: "n" });',
      "export const logAll = (count: number): void => log(...Array.from({ length: count }, () => noted()));",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only made.spare", "member-sent-only noted.note"]);
});

// A slot that is a type parameter or an object arm (`T | Spliced`) takes an object value into the arm it fits, so a read
// of the arm reads the value: `row.content` and `row.role` are read where the spliced history is, and `row.spare` is
// read by nobody.
test("an object value filling a union of a type parameter and an object arm fills the arm", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "interface Spliced { readonly role: string; readonly content: string }",
      'const row = (content: string): { readonly role: string; readonly content: string; readonly spare: string } => ({ role: "system", content, spare: "s" });',
      "const splice = <T extends { readonly role: string }>(history: readonly T[]): (T | Spliced)[] => {",
      "  const result: (T | Spliced)[] = [...history];",
      '  result.splice(0, 0, row("note"));',
      "  return result;",
      "};",
      "export const prompt = (): string => {",
      '  return splice([{ role: "user" }]).map((entry) => ("content" in entry ? entry.content + entry.role : "")).join("");',
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only row.spare"]);
});

// injections.ts `spliceInChatInjections` as it stands: the spliced row lands in a local list whose object option differs
// from the return type's, so the list's union element crosses into another `T | Row` union, and the caller reads
// `content` through a generic constraint. Each option fills the slot option it fits instead of the union escaping
// whole into the type parameter. `anchored` is written and read by nobody, and `speakerless` is written by nobody.
test("a spliced row reaches a reader through a second union list and a generic constraint", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "interface Injection { readonly depth: number; readonly content: string }",
      "function splicedRow(inj: Injection, content: string): { role: string; content: string; anchored?: true } {",
      '  return { role: "system", content, ...(inj.depth === 0 ? { anchored: true as const } : {}) };',
      "}",
      "export function splice<T extends { role: string; content: string }>(",
      "  history: readonly T[],",
      "  injections: readonly Injection[],",
      "): (T | { role: string; content: string; anchored?: true })[] {",
      "  const result: (T | { role: string; content: string; speakerless?: true; anchored?: true })[] = [...history];",
      "  for (const inj of injections) {",
      "    result.splice(result.length - inj.depth, 0, splicedRow(inj, inj.content));",
      "  }",
      "  return result;",
      "}",
      "const squash = <T extends { role: string; content: string }>(rows: readonly T[]): T[] => rows.filter((r) => r.content !== r.role);",
      'export const prompt = (injections: readonly Injection[]): number => squash(splice([{ role: "user", content: "c" }], injections)).length;',
    ]),
  );
  expect(bucketsIn(scan)).toEqual([
    "member-write-only splicedRow.anchored",
    "member-write-only splice.anchored",
    "member-write-only splice.result.anchored",
    "member-untouched splice.result.speakerless",
  ]);
});

test("a push through an optional list member writes the list the caller handed in", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Write { readonly key: string; readonly value: string }",
      "export interface Options { readonly writes?: Write[] }",
      'const collect = (opts: Options): void => { opts.writes?.push({ key: "k", value: "v" }); };',
      "export interface Staged { readonly key: string; readonly value: string; readonly spare?: string }",
      "export const staged = (): string => {",
      "  const writes: Staged[] = [];",
      "  collect({ writes });",
      "  return writes.map((write) => write.key + write.value).join();",
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-untouched Staged.spare"]);
});

// `fill` pushes into the list it takes as `Wide[]`, and the list is the caller's `Leaf[]`, whose reads read the push.
// A readonly list only hands its elements out, and nothing writes into the mutable list `peek` takes, so what `look`
// takes as `View` and `peek` as `Peeked` stays written and never read.
test("a value pushed through a wider element type writes the narrower element", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Leaf { readonly label: string; readonly note?: string }",
      "export interface Wide { readonly label: string; readonly note?: string; readonly spare?: string }",
      "export interface Shown { readonly label: string; readonly note?: string }",
      "export interface View { readonly label: string; readonly note?: string }",
      'const fill = (into: Wide[]): void => { into.push({ label: "l", note: "n" }); };',
      "export interface Peeked { readonly label: string; readonly note?: string }",
      "const look = (from: readonly View[]): number => from.length;",
      "const peek = (from: Peeked[]): number => from.length;",
      "export const shown = (): string => {",
      "  const leaves: Leaf[] = [];",
      "  fill(leaves);",
      '  return leaves.map((leaf) => leaf.label + (leaf.note ?? "")).join();',
      "};",
      "export const viewed = (): string => {",
      '  const kept: Shown[] = [{ label: "k", note: "n" }];',
      "  look(kept);",
      "  peek(kept);",
      "  return kept.map((one) => one.label).join();",
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual([
    "member-write-only Shown.note",
    "member-write-only View.label",
    "member-write-only View.note",
    "member-write-only Peeked.label",
    "member-write-only Peeked.note",
    "member-untouched Wide.spare",
  ]);
});

// A tree generic's `push` stores its argument in the instance and answers a count, so `Stack<Leaf>` handed as
// `Stack<Wide>` pairs both ways and the caller's reads of `Leaf` read the push. `has` only compares its argument, so the
// probe it takes as `Probe` fills nothing of `Stored`, whose `label` stays read and never written.
test("a tree generic's method that stores its argument pairs both ways; one that compares does not", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Leaf { readonly label: string; readonly note?: string }",
      "export interface Wide { readonly label: string; readonly note?: string; readonly spare?: string }",
      "export interface Stored { readonly label?: string; readonly kept: string }",
      "export interface Probe { readonly label?: string }",
      "export class Stack<T> {",
      "  readonly #items: T[] = [];",
      "  push(value: T): number {",
      "    this.#items.push(value);",
      "    return this.#items.length;",
      "  }",
      "  has(value: T): boolean {",
      "    return this.#items.includes(value);",
      "  }",
      "  peek(): T | undefined {",
      "    return this.#items.at(-1);",
      "  }",
      "}",
      "export class Pool<T> {",
      "  readonly #items: T[] = [];",
      "  has(value: T): boolean {",
      "    return this.#items.includes(value);",
      "  }",
      "  first(): T | undefined {",
      "    return this.#items[0];",
      "  }",
      "}",
      'const fill = (stack: Stack<Wide>): void => { stack.push({ label: "l", note: "n" }); };',
      'const look = (pool: Pool<Probe>): boolean => pool.has({ label: "p" });',
      "export const shown = (): string => {",
      "  const leaves = new Stack<Leaf>();",
      "  fill(leaves);",
      "  const top = leaves.peek();",
      '  return (top?.label ?? "") + (top?.note ?? "") + String(leaves.has({ label: "h" }));',
      "};",
      "export const looked = (): string => {",
      "  const pool = new Pool<Stored>();",
      '  const one: Stored = { kept: "k" };',
      '  return String(look(pool)) + (pool.first()?.label ?? "") + one.kept;',
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Probe.label", "member-untouched Wide.spare", "member-read-only Stored.label"]);
});

// The walk of `Options` runs once for each pair that meets it in one batch; a declared `out` wins in every one of them,
// so `V` pairs forward only and the client's vars stay written and never read. A declared `in` wins over a value the
// walk sees coming out, so `Box<Leaf>` handed as `Box<Shown>` reads nothing of `Leaf`.
test("a declared variance modifier wins in every walk of its generic", { timeout: 120_000 }, async ({ plantedTree }) => {
  const declaredOut = await graphScan(plantedTree, source(["interface Options<out V> { readonly mutationFn?: (vars: V) => Promise<unknown> }", ...NOMINATE]));
  expect(bucketsIn(declaredOut)).toEqual([
    "member-write-only NominateVars.chatId",
    "member-write-only NominateVars.offer",
    "member-untouched NominateVars.stale",
  ]);
  const declaredIn = await graphScan(
    plantedTree,
    source([
      "export interface Box<in T> { readonly value: T }",
      "export interface Leaf { readonly label: string }",
      "export interface Shown { readonly label: string }",
      'const leaf: Box<Leaf> = { value: { label: "l" } };',
      "const show = (box: Box<Shown>): string => box.value.label;",
      "export const shown = show(leaf);",
    ]),
  );
  expect(bucketsIn(declaredIn)).toEqual(["member-write-only Leaf.label"]);
});

// `Warm` meets `Pong` first, whose walk meets `Ping`, whose walk meets `Pong` again on its own stack: that cycle answers
// with `Pong`'s declared `in`, so `Ping` takes `T` both ways and `Wrap` after it too. A write of `Shown` through the
// wrapped `held` then fills `Leaf`, whose read sees the write; `Shown.spare` is written nowhere and read nowhere.
test("a cycle in the variance walk answers with the declared modifier", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [`${GRAPH_SOURCE}/a-warm.ts`]: [
      "export interface Ping<T> { readonly pong: Pong<T>; held: T }",
      "export interface Pong<in T> { readonly ping?: Ping<T> }",
      "export interface Warm<T> { readonly pong: Pong<T> }",
      "declare const warm: Warm<string>;",
      "const take = (value: Warm<number | string>): boolean => value.pong.ping === undefined;",
      "export const warmed = take(warm);",
    ].join("\n"),
    ...source([
      'import type { Ping } from "./a-warm.ts";',
      "export interface Leaf { readonly label?: string; readonly kept: string }",
      "export interface Shown { readonly label?: string; readonly kept: string; readonly spare?: string }",
      "export interface Wrap<T> { readonly ping: Ping<T> }",
      'const one: Leaf = { kept: "k" };',
      "declare const wrapped: Wrap<Leaf>;",
      'const fill = (wrap: Wrap<Shown>): void => { wrap.ping.held = { label: "s", kept: "k" }; };',
      'export const shown = (): string => { fill(wrapped); return (wrapped.ping.held.label ?? "") + one.kept; };',
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Shown.spare"]);
});

// `Wrap` hands `T` to `Pong`, which walked on its own meets `Ping`, whose `take` takes `T` in: `Pong` takes `T` both
// ways, and a write of `Shown` through `Wrap<Shown>` fills `Leaf`. When `Warm` walks first, `Pong` is met while `Ping`
// is still walking and reads `Ping`'s answer so far; that answer must not stand as `Pong`'s own.
const PING_PONG = [
  "export interface Ping<T> { readonly pong: Pong<T>; readonly take?: (value: T) => void; held: T }",
  "export interface Pong<T> { readonly ping?: Ping<T> }",
];
const PONG_USE = [
  'import type { Pong } from "./a-warm.ts";',
  "export interface Leaf { readonly label?: string; readonly kept: string }",
  "export interface Shown { readonly label?: string; readonly kept: string; readonly spare?: string }",
  "export interface Wrap<T> { readonly pong: Pong<T> }",
  'const one: Leaf = { kept: "k" };',
  "declare const wrapped: Wrap<Leaf>;",
  'const fill = (wrap: Wrap<Shown>): void => { if (wrap.pong.ping !== undefined) { wrap.pong.ping.held = { label: "s", kept: "k" }; } };',
  'export const shown = (): string => { fill(wrapped); return (wrapped.pong.ping?.held.label ?? "") + one.kept; };',
];

test("a generic walked inside another generic's cycle answers as it does walked on its own", { timeout: 120_000 }, async ({ plantedTree }) => {
  const alone = await graphScan(plantedTree, { [`${GRAPH_SOURCE}/a-warm.ts`]: PING_PONG.join("\n"), ...source(PONG_USE) });
  expect(bucketsIn(alone)).toEqual(["member-untouched Shown.spare"]);
  const warmed = await graphScan(plantedTree, {
    [`${GRAPH_SOURCE}/a-warm.ts`]: [
      ...PING_PONG,
      "export interface Warm<T> { readonly ping: Ping<T>; readonly spare: string }",
      "declare const warm: Warm<string>;",
      "const look = (value: Warm<number | string>): boolean => value.ping.take === undefined;",
      "export const looked = look(warm);",
    ].join("\n"),
    ...source(PONG_USE),
  });
  expect(bucketsIn(warmed, `${GRAPH_SOURCE}/a-warm.ts`)).toContain("member-untouched Warm.spare");
  expect(bucketsIn(warmed)).toEqual(bucketsIn(alone));
});

// An interface declared inside a generic function takes the function's type parameter as a leading type argument, so
// its own `V` sits after it: the router's reads still reach the client's vars.
test("a generic declared inside a generic function pairs its own type arguments by their variance", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Input { readonly chatId: string; readonly offer?: string }",
      "export interface NominateVars { readonly chatId: string; readonly offer?: string; readonly stale?: string }",
      "export function scoped<U>(tag: U): void {",
      "  interface Options<V> { readonly mutationFn?: (vars: V) => Promise<unknown>; readonly tag: U }",
      '  const verb = async (input: Input): Promise<string> => input.chatId + (input.offer ?? "");',
      "  const options = (): Options<Input> => ({ mutationFn: verb, tag });",
      "  const run = (made: Options<NominateVars>): void => { void made.mutationFn?.({ chatId: 'c', offer: 'o' }); void made.tag; };",
      "  run(options());",
      "}",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-untouched NominateVars.stale"]);
});

// `map<T>` declares a `T` of its own: its parameter takes that type in, not the box's, so `Box<Probe>` handed as
// `Box<Other>` still pairs forward only. `Other.label` stays written and never read, and `Probe.label` read and never
// written.
test("a method's own type parameter of the generic's name is not the generic's", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Probe { readonly label?: string; readonly kept: string }",
      "export interface Other { readonly label?: string; readonly kept: string }",
      "export interface Box<T> { readonly value: T; map<T>(fn: (x: T) => T): void }",
      "declare const box: Box<Probe>;",
      'const seed: Other = { label: "o", kept: "k" };',
      'const seedProbe: Probe = { kept: "k" };',
      "const take = (b: Box<Other>): string => b.value.kept;",
      'export const shown = (): string => take(box) + (box.value.label ?? "") + seed.kept + seedProbe.kept;',
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Other.label", "member-untouched Box.map", "member-read-only Probe.label"]);
});

// A library's unconstrained type parameter is a slot that names nothing, under an optional property too, where the
// checker's non-nullable form of it (`V & {}`) no longer reads as a type parameter.
test("a value held under a library's unconstrained type parameter is sent", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule([
      "export declare function stash<V>(entry: { readonly value: V }): void;",
      "export declare function hold<V>(entry: { readonly value?: V }): void;",
    ]),
    ...source([
      'import { hold, stash } from "lib";',
      "export interface Stashed { readonly unread: string }",
      "export interface Held { readonly unread: string }",
      "export interface Kept { readonly unread: string }",
      'export const kept: Kept = { unread: "k" };',
      "export const stashed = (item: Stashed, held: Held): void => { stash({ value: item }); hold({ value: held }); };",
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Kept.unread", "member-sent-only Stashed.unread", "member-sent-only Held.unread"]);
});

// A property typed by a union of the library's own type parameters names nothing either. One typed by a type parameter
// or an object type names that object's members, so the value pairs with the instantiation and is not sent.
test("a value held under a union of a library's type parameters is sent", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule([
      "export declare function stash<V, W>(entry: { readonly value?: V | W }): void;",
      "export declare function keep<V>(entry: { readonly value?: V | { readonly fixed: string } }): void;",
    ]),
    ...source([
      'import { keep, stash } from "lib";',
      "export interface Two { readonly unread: string }",
      "export interface Mixed { readonly unread: string }",
      "export const held = (item: Two, mixed: Mixed): void => { stash({ value: item }); keep({ value: mixed }); };",
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-sent-only Two.unread", "member-untouched Mixed.unread"]);
});

// A debug probe labels an unreadable value with a checked literal and returns it as `unknown`: each branch of the
// conditional fills the return, so the checked view's members are sent where the probe's reply goes. The same literal
// returned into a typed slot only pairs, and its members stay written and never read. A literal of constant or computed
// values, under a conditional or returned bare, sends its checked type the same way.
test("a checked literal returned as unknown from a conditional sends its checked type", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface UnreadableView { readonly storedText: string }",
      "export interface TypedView { readonly storedText: string }",
      "export interface ConstView { readonly a: string }",
      "export interface ComputedView { readonly b: string }",
      "export interface BareView { readonly c: string }",
      "class Unreadable { constructor(readonly text: string) {} }",
      "declare const flag: boolean;",
      "const view = (value: unknown): unknown => (value instanceof Unreadable ? ({ storedText: value.text } satisfies UnreadableView) : value);",
      "const typed = (value: unknown): TypedView | undefined => (value instanceof Unreadable ? ({ storedText: value.text } satisfies TypedView) : undefined);",
      "const constant = (value: unknown): unknown => (value instanceof Unreadable ? ({ a: 'a' } satisfies ConstView) : value);",
      "const computed = (value: unknown): unknown => (flag ? ({ b: String(value) } satisfies ComputedView) : value);",
      "const bare = (value: unknown): unknown => { if (flag) { return { c: 'c' } satisfies BareView; } return value; };",
      "const reply = { json: (value: unknown): unknown => value };",
      "export const probe = (raw: unknown): unknown =>",
      "  reply.json({ config: view(raw), typed: typed(raw) !== undefined, a: constant(raw), b: computed(raw), c: bare(raw) });",
    ]),
  );
  expect(bucketsIn(scan)).toEqual([
    "member-write-only TypedView.storedText",
    "member-sent-only UnreadableView.storedText",
    "member-sent-only ConstView.a",
    "member-sent-only ComputedView.b",
    "member-sent-only BareView.c",
  ]);
});

// An unknown left operand makes `??` and `||` unknown, so the checked literal on the right reaches the `unknown` return
// and its view is sent where the reply goes. The same literal returned into a typed slot only pairs.
test("a checked literal on the right of ?? or || returned as unknown sends its checked type", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface NullishView { readonly a: string }",
      "export interface OrView { readonly b: string }",
      "export interface TypedView { readonly c: string; readonly d: string }",
      "declare const raw: unknown;",
      'const nullish = (value: unknown): unknown => value ?? ({ a: "a" } satisfies NullishView);',
      'const or = (value: unknown): unknown => value || ({ b: "b" } satisfies OrView);',
      'const typed = (value: TypedView | undefined): TypedView => value ?? ({ c: "c", d: "d" } satisfies TypedView);',
      "const reply = { json: (value: unknown): unknown => value };",
      "export const probe = (): unknown => reply.json({ a: nullish(raw), b: or(raw), c: typed(undefined).c });",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only TypedView.d", "member-sent-only NullishView.a", "member-sent-only OrView.b"]);
});

// The optional page's rows on the left of `??` fill the prop only when the page is there, so they fill it as rows and
// not as rows-or-undefined: the strip's read of `characterId` reaches `Seat`. Nothing reads `name`.
test("the left of ?? fills a prop without its undefined", { timeout: 120_000 }, async ({ plantedTree }) => {
  const view = `${GRAPH_SOURCE}/strip.tsx`;
  const scan = await graphScan(
    plantedTree,
    {
      [view]: [
        JSX_NAMESPACE,
        "export interface Seat { readonly characterId: string; readonly name: string }",
        "export interface Page { readonly items: readonly { readonly seats: readonly Seat[] }[] }",
        "declare const page: Page | undefined;",
        "const faces = (chats: readonly { readonly seats: readonly { readonly characterId: string; readonly name: string }[] }[]): number =>",
        "  chats.flatMap((chat) => chat.seats.map((seat) => seat.characterId)).length;",
        "function Strip({ chats }: { readonly chats: Parameters<typeof faces>[0] }): JSX.Element {",
        "  return <div>{faces(chats)}</div>;",
        "}",
        "export const view = (): JSX.Element => <Strip chats={page?.items ?? []} />;",
      ].join("\n"),
    },
    { jsx: true },
  );
  expect(bucketsIn(scan, view)).toEqual(["member-untouched faces.seats.name"]);
});

// `Object.values` and `structuredClone` read every member of the value they take; a value no reflective call takes keeps
// its member written and never read.
test("Object.values and structuredClone read every member of their value", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    // the platform global, which a node-only planted tree's libs do not declare, from Node's types as a Node world has it
    "node_modules/@types/node/package.json": JSON.stringify({ name: "@types/node", types: "index.d.ts" }),
    "node_modules/@types/node/index.d.ts": "declare function structuredClone<T>(value: T): T;",
    ...source([
      '/// <reference types="node" />',
      "export interface Valued { readonly a: string }",
      "export interface Cloned { readonly b: string }",
      "export interface Left { readonly c: string }",
      'const valued: Valued = { a: "a" };',
      'const cloned: Cloned = { b: "b" };',
      'export const left: Left = { c: "c" };',
      "export const values = Object.values(valued);",
      "export const copy = structuredClone(cloned);",
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-write-only Left.c"]);
});

// A row view built by parsing a literal through its schema: the literal's keys are the values parse returns, so they
// write the schema's keys and the checked type behind them, and the row handed to `mayAct` carries the writes into
// its optional slot. A key the literal lacks (`spare`) stays unwritten, and a `parse` no zod schema declares writes
// nothing (`Loose.funderUserId`).
test("a literal parsed by a zod schema writes the keys it holds", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    ...source([
      'import { z } from "zod";',
      "export interface RowBase { readonly ownerId: string | null; readonly funderUserId: string | null; readonly spare?: string }",
      "const rowBaseSchema = z.strictObject({ ownerId: z.string(), funderUserId: z.string(), spare: z.string().optional() }) satisfies z.ZodType<RowBase>;",
      "export interface Loose { readonly ownerId: string | null; readonly funderUserId?: string | null }",
      "declare const other: { parse(value: unknown): Loose };",
      "declare const stored: { readonly ownerId: string; readonly funderUserId: string };",
      "export function mayAct(row: { readonly ownerId: string | null; readonly funderUserId?: string | null }): boolean {",
      "  return row.ownerId === null || (row.funderUserId ?? null) === null;",
      "}",
      "const toRowBase = (): RowBase => rowBaseSchema.parse({ ownerId: stored.ownerId, funderUserId: stored.funderUserId });",
      "const loose = (): Loose => other.parse({ ownerId: stored.ownerId, funderUserId: stored.funderUserId });",
      'export const retry = (): boolean => mayAct(toRowBase()) && mayAct({ ownerId: "o" }) && (toRowBase().spare ?? "") === "";',
      'const seed: Loose = { ownerId: "s" };',
      'export const looseOwner = (): string => (loose().funderUserId ?? "") + String(loose().ownerId) + String(seed.ownerId);',
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-read-only RowBase.spare", "member-read-only Loose.funderUserId"]);
});

// Every zod validator takes the schema's input: each `Via*` member is written only through the literal one validator is
// handed, and a transform's literal writes the input keys the output no longer names (`In.b`). `In.c`, which no literal
// holds, stays read and never written.
const VALIDATORS = ["parse", "safeParse", "parseAsync", "safeParseAsync"] as const;
test("each zod validator's literal writes the schema input keys it holds", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    ...source([
      'import { z } from "zod";',
      ...VALIDATORS.flatMap((name) => [
        `export interface Via_${name} { readonly kept: string; readonly field?: string }`,
        `const ${name}Schema = z.strictObject({ kept: z.string(), field: z.string().optional() }) satisfies z.ZodType<Via_${name}>;`,
        `const ${name}Seed: Via_${name} = { kept: "s" };`,
        `export const ${name}Run = (): unknown => [${name}Schema.${name}({ kept: "k", field: "f" }), ${name}Seed.field ?? "", ${name}Seed.kept];`,
      ]),
      "export interface In { readonly a: string; readonly b?: string; readonly c?: string }",
      "const inSchema = z.object({ a: z.string(), b: z.string().optional(), c: z.string().optional() }) satisfies z.ZodType<In>;",
      "const sized = inSchema.transform((value) => ({ size: value.a.length }));",
      'const seedIn: In = { a: "s" };',
      'export const size = (): number => sized.parse({ a: "a", b: "b" }).size + (seedIn.b ?? "").length + (seedIn.c ?? "").length;',
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-read-only In.c"]);
});

// A checked schema's record and map values are held to the declared value types, so each value key twins with the
// declared member of its name: the parsed reads of `label` and `title` read `Entry` and `Keyed`. The keys nothing reads,
// `note` and `memo`, end as one untouched member each.
test("a checked zod schema's record and map values pair with the declared values", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    ...source([
      'import { z } from "zod";',
      "export interface Entry { readonly label: string; readonly note?: string }",
      "export interface Keyed { readonly title: string; readonly memo?: string }",
      "export interface Book { readonly byId: Record<string, Entry>; readonly byKey: Map<string, Keyed> }",
      "const entrySchema = z.object({ label: z.string(), note: z.string().optional() });",
      "const keyedSchema = z.object({ title: z.string(), memo: z.string().optional() });",
      "const bookSchema = z.object({ byId: z.record(z.string(), entrySchema), byKey: z.map(z.string(), keyedSchema) }) satisfies z.ZodType<Book>;",
      "declare const raw: unknown;",
      "export const parsed = (): string => {",
      "  const book = bookSchema.parse(raw);",
      '  return (book.byId["a"]?.label ?? "") + (book.byKey.get("a")?.title ?? "");',
      "};",
    ]),
  });
  expect(bucketsIn(scan)).toEqual(["member-untouched Entry.note", "member-untouched Keyed.memo"]);
});

// A validated literal's key that arrives by a spread (`Outer.b`), sits in a nested literal (`Inner.y`) or in a list
// element (`Item.q`): parse takes each, so each writes its schema key. `Outer.c`, `Inner.z` and `Item.r`, which no
// literal or spread holds, stay read and never written.
const VALIDATED_PARTS = [
  'import { z } from "zod";',
  "export interface Inner { readonly x: string; readonly y?: string; readonly z?: string }",
  "export interface Item { readonly p: string; readonly q?: string; readonly r?: string }",
  "export interface Outer { readonly a: string; readonly b?: string; readonly c?: string; readonly inner: Inner; readonly items: readonly Item[] }",
  "const innerSchema = z.object({ x: z.string(), y: z.string().optional(), z: z.string().optional() }) satisfies z.ZodType<Inner>;",
  "const itemSchema = z.object({ p: z.string(), q: z.string().optional(), r: z.string().optional() }) satisfies z.ZodType<Item>;",
  "const outerSchema = z.object({",
  "  a: z.string(),",
  "  b: z.string().optional(),",
  "  c: z.string().optional(),",
  "  inner: innerSchema,",
  "  items: z.array(itemSchema),",
  "}) satisfies z.ZodType<Outer>;",
  "declare const base: { readonly b: string };",
  'const seed: Outer = { a: "s", inner: { x: "s" }, items: [{ p: "s" }] };',
  "export const read = (): string =>",
  '  [seed.b, seed.c, seed.inner.y, seed.inner.z, seed.items[0]?.q, seed.items[0]?.r, seed.a, seed.inner.x, seed.items[0]?.p].join("");',
];
// Each case holds one part: its member is written and the others' stay read and never written.
const READ_ONLY = (held: string): readonly string[] =>
  ["Inner.y", "Inner.z", "Item.q", "Item.r", "Outer.b", "Outer.c"].filter((member) => member !== held).map((member) => `member-read-only ${member}`);
const VALIDATED_SHAPES = [
  { shape: "spread", held: "Outer.b", call: 'outerSchema.parse({ ...base, a: "a", inner: { x: "x" }, items: [] })', sent: ["member-sent-only base.b"] },
  { shape: "nested", held: "Inner.y", call: 'outerSchema.parse({ a: "a", inner: { x: "x", y: "y" }, items: [] })', sent: [] },
  { shape: "list element", held: "Item.q", call: 'outerSchema.parse({ a: "a", inner: { x: "x" }, items: [{ p: "p", q: "q" }] })', sent: [] },
] as const;
for (const { shape, held, call, sent } of VALIDATED_SHAPES) {
  test(`a zod-validated literal's ${shape} key writes the schema key`, { timeout: 120_000 }, async ({ plantedTree }) => {
    const scan = await graphScan(plantedTree, { ...ZOD_MODULE, ...source([...VALIDATED_PARTS, `export const run = (): unknown => ${call};`]) });
    expect(bucketsIn(scan)).toEqual([...sent, ...READ_ONLY(held)]);
  });
}

// `Wire` and `Lost` each hand a cost of `Base & { extra }` on as `Base`, and only `Wire`'s reaches `turnCost`, which reads
// `extra`. No type on the path names `extra`, so only the cost row's own trace carries it: `turn` is the reduce's
// element, `turns` takes `costs(wires)`, whose return maps each row to its cost. `Lost.cost.extra` is written and never
// read, as nothing on its own trace reads it. `sink` reads only the list's length.
// A conditional whose branches are two declared shapes of one structure takes one of them as its type, so a read of the
// variable or of a destructuring pattern it binds lands on one shape: each branch fills the binding, so the read reaches
// both. `Pair.spare` stays unread, and a branch of a binding the walk reads nothing from credits nothing.
test("a branch of an unannotated conditional binding fills the binding's type", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Pair { readonly seg: string; readonly target: string; readonly spare: string }",
      'const NONE: { readonly seg: string; readonly target: string } = { seg: "", target: "none" };',
      'const made = (): { readonly seg: string; readonly target: string } => ({ seg: "s", target: "t" });',
      "export const pick = (on: boolean): string => {",
      "  const { seg, target } = on ? made() : NONE;",
      "  return seg + target;",
      "};",
      "const squash = (rows: readonly { inj: string; depth: number }[]): { inj: string; depth: number }[] => [...rows];",
      'const placed = (): { readonly inj: string; readonly depth: number }[] => [{ inj: "i", depth: 1 }];',
      "export const splice = (on: boolean): number => {",
      "  const sorted = placed();",
      "  const list = on ? squash(sorted) : sorted;",
      "  let sum = 0;",
      "  for (const { inj, depth } of list) {",
      "    sum += inj.length + depth;",
      "  }",
      "  return sum;",
      "};",
      'export const pair: Pair = { seg: "s", target: "t", spare: "x" };',
      "export const segOf = (): string => pair.seg + pair.target;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Pair.spare"]);
});

test("a member a narrower slot type drops reaches only the slot its own value reaches", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      ...COST_TYPES,
      "declare const base: Base;",
      'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      'const lost: Lost[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      "const costs = (rows: readonly { readonly cost: Base }[]): Base[] => rows.map((w) => w.cost);",
      "const sink = (rows: readonly { readonly cost: Base }[]): number => rows.length;",
      "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
      "export const total = (): number => fit(costs(wires)) + sink(lost);",
      "export const other = (b: Base): number => b.content.length;",
      "export const lostOnly = (): number => lost.map((l) => other(l.cost)).length;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Lost.cost.extra", "member-write-only sink.cost", "member-untouched Turn.id"]);
});

// `costs` maps both lists to their costs, and only the call that takes `wires` reaches `fit`: entered through that call's
// return, the trace takes that call's argument and no other caller's. `Lost.cost.extra` stays written and never read.
test("a parameter reached through a call's return takes only that call's argument", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      ...COST_TYPES,
      "declare const base: Base;",
      'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      'const lost: Lost[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      "const costs = (rows: readonly { readonly cost: Base }[]): Base[] => rows.map((w) => w.cost);",
      "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
      "export const total = (): number => fit(costs(wires)) + costs(lost).length;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Lost.cost.extra", "member-untouched Turn.id"]);
});

// Each case reaches `turnCost` from `wires` through one more kind of hop: a `const` initializer and call sites in
// another file, a `for…of` binding, a `forEach` callback, a wrapper typed by `Parameters` and a destructured member.
// `seen` hands `lost` to the same
// shapes on paths that never reach `turnCost`, so `Lost.cost.extra` stays written and never read in every case.
const COSTS = `${GRAPH_SOURCE}/costs.ts`;
const COST_FILE = [
  ...COST_TYPES,
  "export const costs = (rows: readonly { readonly cost: Base }[]): Base[] => rows.map((w) => w.cost);",
  "export const looked = (rows: readonly { readonly cost: Base }[]): number => rows.length;",
].join("\n");
const CALLER = [
  'import { type Base, type Lost, type Turn, type Wire, costs, looked, turnCost } from "./costs.ts";',
  "declare const base: Base;",
  'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
  'const lost: Lost[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
  "export const seen = (): number => looked(lost) + costs(lost).length;",
  'const one: Turn = { content: "t" };',
  "export const shown = (): string => one.content;",
];
const HOPS = [
  {
    hop: "a const initializer, with the parameter's call sites in another file",
    lines: [
      "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
      "export const total = (): number => { const rows = costs(wires); return fit(rows); };",
    ],
  },
  {
    hop: "a for-of binding",
    lines: ["export const total = (): number => { let sum = 0; for (const turn of costs(wires)) { sum += turnCost(turn); } return sum; };"],
  },
  {
    hop: "a forEach callback",
    lines: ["export const total = (): number => { let sum = 0; costs(wires).forEach((turn) => { sum += turnCost(turn); }); return sum; };"],
  },
  {
    hop: "a wrapper whose rest parameter is typed by the cost function's parameters",
    lines: [
      "const costOf = (...args: Parameters<typeof turnCost>): number => turnCost(...args);",
      "export const total = (): number => { const rows = costs(wires); return rows.reduce((sum, row) => sum + costOf(row), 0); };",
    ],
  },
  {
    hop: "a destructured member",
    lines: [
      "const first = (rows: readonly { readonly cost: Base }[]): { readonly head: Base | undefined } => ({ head: rows[0]?.cost });",
      "export const total = (): number => { const { head } = first(wires); return head === undefined ? 0 : turnCost(head); };",
    ],
  },
] as const;
for (const { hop, lines } of HOPS) {
  test(`a dropped member reaches its slot through ${hop}`, { timeout: 120_000 }, async ({ plantedTree }) => {
    const scan = await graphScan(plantedTree, { [COSTS]: COST_FILE, ...source([...CALLER, ...lines]) });
    expect([...bucketsIn(scan, COSTS), ...bucketsIn(scan)]).toEqual([
      "member-write-only Lost.cost.extra",
      "member-write-only looked.cost",
      "member-untouched Turn.id",
    ]);
  });
}

// A chain of calls each returning the next one's answer: a trace that would enter more calls than `DEPTH_CAP` stops and
// credits nothing, so `Wire.cost.extra` stays written and never read and `turnCost.extra` read and never written. One
// call fewer credits the read.
const chain = (length: number): readonly string[] => [
  ...COST_TYPES,
  "declare const base: Base;",
  'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
  `const hop${String(length)} = (rows: readonly { readonly cost: Base }[]): Base[] => rows.map((w) => w.cost);`,
  ...Array.from({ length: length - 1 }, (_, at) => `const hop${String(length - at - 1)} = (rows: readonly Wire[]): Base[] => hop${String(length - at)}(rows);`),
  "export const total = (): number => hop1(wires).reduce((sum, turn) => sum + turnCost(turn), 0);",
];
test("a trace the context depth cap stops credits nothing", { timeout: 120_000 }, async ({ plantedTree }) => {
  const stopped = await graphScan(plantedTree, source(chain(DEPTH_CAP + 1)));
  expect(bucketsIn(stopped)).toEqual([
    "member-write-only Wire.cost.extra",
    "member-untouched Turn.content",
    "member-untouched Turn.id",
    "member-read-only turnCost.extra",
  ]);
  expect(stopped.counts.find(({ name }) => name === TRACE_COUNTS.stopped)?.count).toBe(1);
  const reached = await graphScan(plantedTree, source(chain(DEPTH_CAP)));
  expect(bucketsIn(reached)).toEqual(["member-untouched Turn.content", "member-untouched Turn.id"]);
  expect(reached.counts.find(({ name }) => name === TRACE_COUNTS.stopped)).toBeUndefined();
});

// `fit` takes a list of `Wire` costs, whose type names `extra` one step back, and a list of `Lost` costs at the end of a
// chain of `const` aliases. Past the hop budget the walk stops: the chain credits nothing, so `Lost.cost.extra` stays
// written and never read, while the origin proved on the first call site keeps its credit. With a short chain both
// lists' costs reach the read. The list handed to `fit` traces its elements too, for the `Turn.id` no origin names, so
// each bound in these cases stops two walks: that one and the element's own.
const aliased = (aliases: number): readonly string[] => [
  ...COST_TYPES,
  "declare const base: Base;",
  'const rows: Wire["cost"][] = [{ ...base, content: "c", extra: 1 }];',
  'const lost: Lost[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
  "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
  "export const total = (): number => fit(rows);",
  "const alias0: readonly Base[] = lost.map((l) => l.cost);",
  ...Array.from({ length: aliases }, (_, at) => `const alias${String(at + 1)} = alias${String(at)};`),
  `export const far = (): number => fit(alias${String(aliases)});`,
];
test("a trace the hop budget stops credits nothing past the stop and keeps the origin it proved", { timeout: 120_000 }, async ({ plantedTree }) => {
  const stopped = await graphScan(plantedTree, source(aliased(HOP_BUDGET)));
  expect(bucketsIn(stopped)).toEqual(["member-write-only Lost.cost.extra", "member-untouched Turn.id"]);
  expect(stopped.counts.find(({ name }) => name === TRACE_COUNTS.stopped)?.count).toBe(2);
  const reached = await graphScan(plantedTree, source(aliased(2)));
  expect(bucketsIn(reached)).toEqual(["member-untouched Turn.id"]);
  expect(reached.counts.find(({ name }) => name === TRACE_COUNTS.stopped)).toBeUndefined();
});

// The shared callee reads its parameter inside a closure it calls, so the walk is inside `inner` when it meets `rows`.
// The parameter binds to the call of `costs` the walk came through, below `inner`'s call: `Wire.cost.extra` is read,
// and the other caller's `Lost.cost.extra` stays written and never read, with its call beside `fit`'s or in a function
// of its own.
const SHARED_CLOSURE = [
  ...COST_TYPES,
  "declare const base: Base;",
  'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
  'const lost: Lost[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
  "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
  "const costs = (rows: readonly { readonly cost: Base }[]): Base[] => { const inner = (): Base[] => rows.map((w) => w.cost); return inner(); };",
];
const CLOSURE_CALLERS = [
  { callers: "one function", lines: ["export const total = (): number => fit(costs(wires)) + costs(lost).length;"] },
  { callers: "separate functions", lines: ["export const total = (): number => fit(costs(wires));", "export const other = (): number => costs(lost).length;"] },
] as const;
for (const { callers, lines } of CLOSURE_CALLERS) {
  test(`a parameter a closure reads binds to its own function's call, callers in ${callers}`, { timeout: 120_000 }, async ({ plantedTree }) => {
    const scan = await graphScan(plantedTree, source([...SHARED_CLOSURE, ...lines]));
    expect(bucketsIn(scan)).toEqual(["member-write-only Lost.cost.extra", "member-untouched Turn.id"]);
  });
}

// `make` returns its closure, and the closure is called away from the call that made it: the walk enters `inner` with
// no call of `make` in its context, so it cannot tell which list `rows` held and credits neither. `Lost.cost.extra`
// stays written and never read; `Wire.cost.extra` does too, the cost of the refusal.
test("a closure called away from the call that made it credits no caller's argument", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      ...COST_TYPES,
      "declare const base: Base;",
      'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      'const lost: Lost[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
      "const make = (rows: readonly { readonly cost: Base }[]) => { const inner = (): Base[] => rows.map((w) => w.cost); return inner; };",
      "export const total = (): number => fit(make(wires)()) + make(lost)().length;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual([
    "member-write-only Wire.cost.extra",
    "member-write-only Lost.cost.extra",
    "member-untouched Turn.id",
    "member-read-only turnCost.extra",
  ]);
  expect(scan.counts.find(({ name }) => name === TRACE_COUNTS.unbound)?.count).toBe(2);
});

// The recursive arm walks into `costs` again and again until the depth cap stops it; the base arm proves `wires` on the
// first entry, and that origin keeps its credit.
test("a recursive arm the depth cap stops keeps the origin the base arm proved", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      ...COST_TYPES,
      "declare const base: Base;",
      'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
      "const fit = (turns: readonly Turn[]): number => turns.reduce((sum, turn) => sum + turnCost(turn), 0);",
      "const costs = (rows: readonly { readonly cost: Base }[], depth: number): Base[] =>",
      "  depth === 0 ? rows.map((w) => w.cost) : costs(rows, depth - 1);",
      "export const total = (): number => fit(costs(wires, 2));",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-untouched Turn.id"]);
  expect(scan.counts.find(({ name }) => name === TRACE_COUNTS.stopped)?.count).toBe(2);
});

// `inner` records its verdict on the ledger object the caller handed in, and the caller spreads that same object into
// the settle event after the call: the writes through the parameter's writable members are what the spread reads.
// `looks` takes a writable member it never assigns, so the caller's read of `note` reaches nothing of its; `fixed`'s
// members are readonly. Both stay written and never read.
test("a writable slot member assigned through writes the object its caller reads after the call", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Info { readonly id: string; readonly outcome: string; readonly reason: string | null }",
      "export interface Ctx { readonly onSettled: (info: Info) => void }",
      "export const ctx: Ctx = { onSettled: (info) => { console.log(info.id, info.outcome, info.reason); } };",
      "const inner = (round: { readonly settle: { outcome: string; reason: string | null } }): void => {",
      '  round.settle.outcome = "w";',
      "  const { settle } = round;",
      '  settle.reason = "r";',
      "};",
      "const looks = (round: { readonly settle: { outcome: string; note: string | null } }): string => round.settle.outcome;",
      "const fixed = (round: { readonly settle: { readonly outcome: string; readonly tag: string | null } }): string => round.settle.outcome;",
      "export const outer = (): void => {",
      '  const settle: { outcome: string; reason: string | null } = { outcome: "f", reason: null };',
      "  try {",
      "    inner({ settle });",
      "  } finally {",
      '    ctx.onSettled({ id: "i", ...settle });',
      "  }",
      "};",
      "export const viewed = (): string => {",
      '  const kept: { outcome: string; note: string | null; tag: string | null } = { outcome: "f", note: null, tag: null };',
      "  return looks({ settle: kept }) + fixed({ settle: kept }) + String(kept.note) + String(kept.tag);",
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only looks.settle.note", "member-write-only fixed.settle.tag"]);
});

// `reset` assigns `Settle.note` through its own parameter, on `own`, whose note nothing reads; `kept` is handed to
// `looks`, which assigns nothing. The caller's read of `kept.note` reaches nothing of `Settle`, so its `note` stays
// written and never read.
test("an assignment through another call's parameter flows nothing back", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Settle { outcome: string; note: string | null }",
      "const looks = (s: Settle): string => s.outcome;",
      "const reset = (s: Settle): void => {",
      "  s.note = null;",
      "};",
      "export const viewed = (): string => {",
      '  const kept: { outcome: string; note: string | null } = { outcome: "f", note: "n" };',
      '  const own: Settle = { outcome: "o", note: "n" };',
      "  reset(own);",
      "  return looks(kept) + own.outcome + String(kept.note);",
      "};",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Settle.note"]);
});

// A worker's local host and the process host both carry a `readLog`, but only the process host's literal fills the port
// the domain reads through; the worker runs only `invoke` on its local host. The local `readLog` takes no read from
// the port's, which shares its name and nothing else, and the port's `drop`, which nothing reads, stays written.
test("a host literal's method fills only the port its literal is typed by", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Port { readonly readLog: (id: string) => readonly string[]; readonly drop: (id: string) => void }",
      "export function localHost(): { readonly readLog: (id: string) => readonly string[]; readonly invoke: (id: string) => string } {",
      "  return { readLog: (id) => [id], invoke: (id) => id };",
      "}",
      "const local = localHost();",
      'export const ran = (): string => local.invoke("a");',
      "export const processHost = (): Port => ({ readLog: (id) => [id], drop: (id) => { void id; } });",
      'export const read = (port: Port): readonly string[] => port.readLog("a");',
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Port.drop", "member-write-only localHost.readLog"]);
});

// A getter or setter in a literal no slot types is code, as a method key is: unread, each is untouched, never written.
test("an untyped literal's unread accessor is untouched, as a method key is", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      'export const table = { get unread(): string { return "u"; }, set stored(value: string) { void value; }, method(): string { return "m"; }, kept: "k" };',
      "export const used = (): string => table.kept;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-untouched table.unread", "member-untouched table.stored", "member-untouched table.method"]);
});

// A spread that sets a key over its value pairs the two types less that key. A whole hand-off of the same two types
// elsewhere hands every member on, the overridden one included: the shape of a narrowed stats delta widened by a spread
// in its contract and handed whole to the delta writer elsewhere.
test("a type pair a spread narrows still hands every member on where the value is handed whole", { timeout: 120_000 }, async ({ plantedTree }) => {
  const contract = `${GRAPH_SOURCE}/contract.ts`;
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [contract]: [
      'import { z } from "zod";',
      "const deltaSchema = z.strictObject({ ownerId: z.string(), characterId: z.string(), cost: z.number().optional() });",
      "export type Delta = z.infer<typeof deltaSchema>;",
      'export type Spend = Pick<Delta, "ownerId" | "cost"> & { readonly characterId: null; readonly label: null };',
      'export const spend = (): Spend => ({ ownerId: "o", characterId: null, label: null, cost: 1 });',
      "export const widened = (characterId: string): Delta => ({ ...spend(), characterId });",
    ].join("\n"),
    ...source([
      'import type { Delta } from "./contract.ts";',
      'import { spend } from "./contract.ts";',
      "export const apply = (out: string[], delta: Delta): void => { out.push(delta.ownerId, delta.characterId, String(delta.cost)); };",
      "export const run = (out: string[]): void => apply(out, spend());",
    ]),
  });
  // `label` is no member of Delta, so no hand-off reads it
  expect([...bucketsIn(scan, contract), ...bucketsIn(scan)]).toEqual(["member-write-only Spend.label"]);
});

// `overrideFromCharacterThemeForm` in packages/client/src/features/character/lib/character-theme-form-model.ts assigns a
// helper's restated bubble into the override's member, which a reader reads: the assignment fills the member as an
// argument fills a parameter. `Bubble.spare` is written by nobody and read by nobody.
test("a value assigned into a typed member fills the member's type", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Bubble { readonly bg?: string; readonly spare?: string }",
      "export interface Override { userBubble?: Bubble }",
      'const bubbleOf = (bg: string): { bg: string } | undefined => (bg === "" ? undefined : { bg });',
      "export function build(bg: string): Override {",
      "  const o: Override = {};",
      "  const bubble = bubbleOf(bg);",
      "  if (bubble !== undefined) {",
      "    o.userBubble = bubble;",
      "  }",
      "  return o;",
      "}",
      "export const shown = (o: Override): string | undefined => o.userBubble?.bg;",
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-untouched Bubble.spare"]);
});

// A port's op filled by a service's generic op, as `AutomationRuntimeDeps.toolUse.executeToolCalls` in
// packages/server/src/domain/automation/contract/runtime-ops.ts takes tool-use's `<E extends ToolExecutionContext>`: the
// port's frame lands in the op's type parameter, which holds what its constraint requires, so the body's reads through
// the constraint read the port's frame. `spare` is written by the caller and read by nobody.
test("a port's parameter filled by an op whose parameter is its own type parameter flows into that parameter's constraint", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Frame { readonly principal: string; readonly chatId: string | null }",
      "export interface Service { readonly run: <E extends Frame>(exec: E) => string }",
      "const service: Service = { run: (exec) => exec.principal + String(exec.chatId) };",
      "export interface Port { readonly run: (exec: { readonly principal: string; readonly chatId: string | null; readonly spare: string }) => string }",
      "const port: Port = { run: service.run };",
      'export const ran = port.run({ principal: "p", chatId: null, spare: "s" });',
    ]),
  );
  expect(bucketsIn(scan)).toEqual(["member-write-only Port.run.spare"]);
});

// The op's `E` belongs to the enclosing `portOf`, not to the op, so nothing binds it to the port's argument: the frame
// escapes into the type parameter instead of flowing into `Frame`.
test("a port's parameter filled by an op whose parameter is an enclosing type parameter escapes", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Frame { readonly principal: string; readonly chatId: string | null; readonly spare: string }",
      "export interface Port { run(exec: { readonly principal: string; readonly chatId: string | null; readonly spare: string }): string }",
      "function portOf<E extends Frame>(): Port { return { run: (exec: E): string => exec.principal }; }",
      'export const ran = portOf().run({ principal: "p", chatId: null, spare: "s" });',
    ]),
  );
  expect(bucketsIn(scan)).toEqual([
    "member-sent-only Port.run.principal",
    "member-sent-only Port.run.chatId",
    "member-sent-only Port.run.spare",
    "member-untouched Frame.chatId",
    "member-untouched Frame.spare",
  ]);
});

// A recursive alias instantiates itself in its own body, so a list of it holds a larger list of it at every level and no
// type id repeats: the flow walk stops where it re-enters the alias pair it is below, and the members it paired above
// still flow.
test("a recursive alias's flow walk stops where it re-enters the alias", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await lensRun(
    "graph",
    await plantedTree(
      graphTree(
        source([
          "export interface Leaf { readonly id: string; readonly spare: string }",
          "export type Nest<T> = readonly (Nest<{ readonly inner: T }> | T)[];",
          "export declare function nestOf<T>(value: T): Nest<T>;",
          "export const count = (nest: Nest<{ readonly id: string; readonly spare: string }>): number => nest.length;",
          'export const leaf: Leaf = { id: "a", spare: "b" };',
          "export const counted = count(nestOf(leaf));",
        ]),
      ),
    ),
  );
  const build = scan.session.scans.find(({ name }) => name === "build");
  expect(build?.steps[LINK_GAUGES.reentries]).toBeGreaterThan(0);
  // nothing reads a leaf's members, whichever level of the nest holds it
  expect(bucketsIn(scan)).toEqual([
    "member-write-only Leaf.id",
    "member-write-only Leaf.spare",
    "member-write-only count.id",
    "member-write-only count.spare",
    "member-untouched Nest.inner",
  ]);
});

// A recursive alias may swap its arguments as it recurses, so a member pair only its second level makes is a pair the
// first level never made: the walk keys a re-entry by the alias and its arguments' declarations, so it goes on until a
// level repeats one above it, and the swapped pair still flows.
test("a pair only a recursive alias's deeper level makes still flows", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await lensRun(
    "graph",
    await plantedTree(
      graphTree(
        source([
          "export interface One { readonly one: string }",
          "export interface Two { readonly two: string }",
          "export interface SlotOne { readonly one: string }",
          "export interface SlotTwo { readonly two: string }",
          "export type Swap<A, B> = readonly (Swap<B, A> | A)[];",
          "export declare function swapOf<A, B>(a: A, b: B): Swap<A, B>;",
          "export const readTwo = (slot: SlotTwo): string => slot.two;",
          "export const take = (swap: Swap<SlotOne, SlotTwo>): number => swap.length;",
          'export const one: One = { one: "a" };',
          'export const two: Two = { two: "b" };',
          "export const taken = take(swapOf(one, two));",
        ]),
      ),
    ),
  );
  // Two.two reaches SlotTwo.two, which readTwo reads, only through Swap<Two, One>; nothing reads SlotOne.one
  expect(bucketsIn(scan)).toEqual(["member-write-only One.one", "member-write-only SlotOne.one"]);
});

// A generic interface that holds a larger instance of itself (`Shape<T> { kid: Shape<{ inner: T }> }`) has a new type at
// every level, so a deep member walk keyed by type never ends: it stops where an instance on its path is made of the
// same declarations as one above it.
test("a deep member walk over a recursive generic interface ends", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule(["export declare function send(value: object): void;"]),
    ...source([
      'import { send } from "lib";',
      "export interface Shape<T> { readonly kid: Shape<{ readonly inner: T }>; readonly value: T }",
      "export interface Leaf { readonly id: string }",
      "export declare function make<T>(value: T): Shape<T>;",
      'export const sent = (): void => send(make<Leaf>({ id: "a" }));',
    ]),
  });
  expect(bucketsIn(scan)).toEqual([
    "member-sent-only Shape.kid",
    "member-sent-only Shape.kid.inner",
    "member-sent-only Shape.value",
    "member-sent-only Leaf.id",
  ]);
});

// Two instances of one generic made of the same declarations side by side are no recursion: a deep walk goes into both,
// so each one's own argument is reached.
test("a deep member walk reaches each sibling instance of one generic", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule(["export declare function send(value: object): void;"]),
    ...source([
      'import { send } from "lib";',
      "export interface Page<T> { readonly items: readonly { readonly value: T }[] }",
      "export interface User { readonly name: string }",
      "export interface Post { readonly title: string }",
      "export interface Root { readonly users: Page<User>; readonly posts: Page<Post> }",
      "export declare const root: Root;",
      "export const sent = (): void => send(root);",
    ]),
  });
  expect(bucketsIn(scan)).toEqual([
    "member-sent-only Page.items",
    "member-sent-only Page.items.value",
    "member-sent-only User.name",
    "member-sent-only Post.title",
    "member-sent-only Root.users",
    "member-sent-only Root.posts",
  ]);
});

// A function value inherits `name` from Function, which its property list does not hold: a slot that declares `name`
// still pairs the member, so no trace origin is kept for it.
test("a function value pairs the name member it inherits from Function", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Named { readonly name: string }",
      "const readName = (slot: Named): string => slot.name;",
      "function handler(): void {}",
      "export const read = (): string => readName(handler);",
    ]),
  );
  expect(bucketsIn(scan)).toEqual([]);
  expect(scan.counts.find(({ name }) => name === TRACE_COUNTS.requests)?.count ?? 0).toBe(0);
});

// An object literal inherits `toString` from Object, which its property list does not hold: a slot that declares it
// still pairs the member, so no trace origin is kept for it.
test("an object literal pairs the toString member it inherits from Object", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Show { toString(): string }",
      "const render = (slot: Show): string => slot.toString();",
      'const box = { tag: "x" };',
      "export const text = (): string => render(box);",
    ]),
  );
  expect(bucketsIn(scan)).toEqual([]);
  expect(scan.counts.find(({ name }) => name === TRACE_COUNTS.requests)?.count ?? 0).toBe(0);
});
