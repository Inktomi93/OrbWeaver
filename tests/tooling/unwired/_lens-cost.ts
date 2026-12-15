// The fixed planted tree every lens reports a row over, and what each lens costs the compiler on it: the shared guard
// that a lens walking the tree one request round per node (a `batch([one])` inside a recursion) cannot come back.
// tests/tooling/unwired/all-lenses.int.test.ts proves each lens's rows over this tree; lens-cost.int.test.ts bounds
// each lens's batches over it.

import { plantedTsconfig } from "@orb/testkit/tooling";
import { GUEST_CALLS } from "../../../tooling/src/floor/shared-facts/plugin-surface.ts";
import type { AllReport, LensName } from "../../../tooling/src/unwired/index.ts";
import { allGraph, LENSES, WATCH } from "../../../tooling/src/unwired/index.ts";
import { graphTree, hono, LIB, lensRun, NODE_TYPES, REACT_TYPES, tailwindcss, tailwindVariants, WORLD, ZOD_MODULE } from "./_planted.ts";

const DRIZZLE = [
  "export interface Column { primaryKey(): Column }",
  "export declare const text: () => Column;",
  "export declare function sqliteTable<C>(name: string, columns: C, extra?: (table: C) => readonly unknown[]): C & { readonly $inferSelect: { [K in Extract<keyof C, string>]: string } };",
  "export declare function index(name: string): { on(column: unknown): unknown };",
  "export declare const db: {",
  "  insert(table: unknown): { values(value: unknown): void };",
  '  select(): { from<T extends { readonly $inferSelect: unknown }>(table: T): T["$inferSelect"][] };',
  "};",
].join("\n");

// A hook name handed down a chain of wrappers that each write it and nothing reads: every write's name is an ask of the
// dom lens, and each walks up the callers the asks before it walked to the one literal.
export const HOOK_LEVELS = 24;
const HOOKS = [
  ...Array.from({ length: HOOK_LEVELS }, (_, at) => {
    const next = at + 1 < HOOK_LEVELS ? ` stamp${String(at + 1)}(el, name);` : "";
    return `export function stamp${String(at)}(el: HTMLElement, name: string): void { el.setAttribute(name, "");${next} }`;
  }),
  'export const stamped = (el: HTMLElement): void => { stamp0(el, "data-lens"); };',
].join("\n");

const AUTHOR = "packages/showcase-plugins/tsconfig.author-main.json";
const FILES: Readonly<Record<string, string>> = {
  // the css lens loads the design system and reads a sheet: one property nothing reads
  ...tailwindcss(),
  "packages/ui/src/styles/theme.css": ":root {\n  --spare: 2px;\n}",
  "packages/ui/src/tokens/tokens.json": "{}",
  "packages/client/owner-css-surface.ts": "export const OWNER = [];",
  "node_modules/drizzle-orm/package.json": JSON.stringify({ name: "drizzle-orm", types: "index.d.ts" }),
  "node_modules/drizzle-orm/index.d.ts": DRIZZLE,
  // the index callback names `slug` in the schema file: no read for the columns lens, a read for every other lens
  "packages/db/src/schema/tables.ts": [
    'import { index, sqliteTable, text } from "drizzle-orm";',
    'export const tags = sqliteTable("tags", { slug: text(), kind: text() }, (table) => [index("tags_slug").on(table.slug)]);',
  ].join("\n"),
  // a schema file's reference to a column declares it: no read for the columns lens, a read for every other lens
  "packages/db/src/schema/relations.ts": 'import { tags } from "./tables.ts";\nexport const tagRelations = { fields: [tags.slug] };',
  "packages/db/src/x.ts": "",
  "packages/a/src/product.ts": [
    'import { db } from "drizzle-orm";',
    'import * as schema from "../../db/src/schema/tables.ts";',
    'import { SURFACE } from "../surface.ts";',
    // a stored member whose only read is the column's: a read of the column carries to it
    "interface TagInput { readonly slug: string; readonly kind: string }",
    "const save = (input: TagInput): void => { db.insert(schema.tags).values(input); };",
    'export const write = (): void => { save({ slug: "s", kind: "k" }); };',
    "export const kinds = db.select().from(schema.tags).map((row) => row.kind);",
    // an optional parameter no call supplies, and a union member nothing builds
    "const greet = (name: string, suffix?: string): string => name + (suffix ?? '');",
    "export const greeted = greet('a');",
    'export type Mode = "on" | "off";',
    'export const mode: Mode = "on";',
    // a callable member no production code calls
    "export interface Service { readonly run: () => number; readonly idle: () => number }",
    "const service: Service = { run: () => 1, idle: () => 2 };",
    "export const ran = service.run();",
  ].join("\n"),
  // a procedure nothing calls beside one the server's caller calls
  "node_modules/@trpc/server/package.json": JSON.stringify({ name: "@trpc/server", types: "index.d.ts" }),
  "node_modules/@trpc/server/index.d.ts": [
    "export interface Procedure<T extends string> { readonly _def: { readonly type: T } }",
    "export interface Router<R> { readonly _def: { readonly record: R } }",
    "export declare function router<T>(record: T): Router<T>;",
    "export declare const procedure: { query(run: () => unknown): Procedure<'query'> };",
    "export type Caller<R> = { [K in keyof R]: R[K] extends Procedure<string> ? () => Promise<unknown> : Caller<R[K]> };",
    "export declare function createCaller<R>(router: Router<R>): Caller<R>;",
  ].join("\n"),
  "packages/server/src/transport/trpc/router.ts": [
    'import { procedure, router } from "@trpc/server";',
    "export const appRouter = router({ ping: procedure.query(() => true), idle: procedure.query(() => true) });",
  ].join("\n"),
  "packages/server/src/entry/caller.ts": [
    'import { createCaller } from "@trpc/server";',
    'import { appRouter } from "../transport/trpc/router.ts";',
    "export const pinged = (): Promise<unknown> => createCaller(appRouter).ping();",
  ].join("\n"),
  // a code the server throws and no client branch names, and one nothing throws
  "packages/server/src/kit-errors.ts": [
    "export class DomainOperationError extends Error {",
    "  readonly code: string;",
    "  constructor(code: string, message: string) {",
    "    super(message);",
    "    this.code = code;",
    "  }",
    "}",
  ].join("\n"),
  "packages/server/src/transport/trpc/error-mapping.ts": [
    'import { DomainOperationError } from "../../kit-errors.ts";',
    "export function domainReason(error: { readonly cause?: unknown }): string | undefined {",
    "  return error.cause instanceof DomainOperationError ? error.cause.code : undefined;",
    "}",
  ].join("\n"),
  "packages/contracts/src/codes.ts": 'export const OP_CODES = { found: "op_found", idle: "op_idle" } as const;',
  "packages/server/src/verbs.ts": [
    'import { OP_CODES } from "../../contracts/src/codes.ts";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    'export const fail = (): never => { throw new DomainOperationError(OP_CODES.found, "Not found."); };',
  ].join("\n"),
  // brand edges: a minted id handed to a plain string slot, and an id-named string no brand types
  "packages/kit/src/ids/index.ts": [
    "declare const brand: unique symbol;",
    "export type Branded<B extends string> = string & { readonly [brand]: B };",
    'export type ChatId = Branded<"ChatId">;',
    "export function castId<T extends Branded<string>>(raw: string): T {",
    "  return raw as T;",
    "}",
  ].join("\n"),
  "packages/a/src/ids-use.ts": [
    'import type { ChatId } from "../../kit/src/ids/index.ts";',
    'import { castId } from "../../kit/src/ids/index.ts";',
    "export const chat = (raw: string): ChatId => castId<ChatId>(raw);",
    "export const plain = (chatId: string): number => chatId.length;",
    'export const widened = plain(chat("c"));',
    "export interface Lookup { readonly chatId: string }",
  ].join("\n"),
  // optional fields a plugin bundle sets at separate constructions, which the build keeps sites for only under `all`
  [AUTHOR]: plantedTsconfig({ lib: LIB, include: ["bundles/*/main.ts", "../plugin-sdk/main.d.ts"] }),
  "packages/plugin-sdk/package.json": JSON.stringify({ name: "@orb/plugin-sdk", files: ["main.d.ts"] }),
  "packages/plugin-sdk/main.d.ts": "export declare const sdkVersion: string;",
  "packages/showcase-plugins/bundles/demo/main.ts": [
    'import type { Ask } from "../../../a/src/ask.ts";',
    "declare const fileMode: boolean;",
    'export const asked: Ask = fileMode ? { file: "f" } : { url: "u" };',
  ].join("\n"),
  "packages/a/src/ask.ts": [
    "export interface Ask { readonly file?: string; readonly url?: string }",
    "declare const fileMode: boolean;",
    'const local: Ask = fileMode ? { file: "a" } : { url: "b" };',
    "export const where = local.file ?? local.url;",
  ].join("\n"),
};
// the product package, copied into sibling packages to scale the tree: each copy sits at the same depth, so its
// relative imports resolve as the original's do
const PRODUCT = "packages/a/";
const SOLUTION = { "tsconfig.json": JSON.stringify({ files: [], references: [{ path: WORLD }, { path: AUTHOR }] }) };
// The merged program takes its options from the browser world's config, so the DOM library resolves the hook calls.
const DOM_LIB = [...LIB, "DOM"];

/** The tree every lens reports a row over: the product, a schema, a router, codes, ids and a plugin bundle. */
export const LENS_TREE: Readonly<Record<string, string>> = { ...graphTree(FILES), ...SOLUTION };

/** {@link LENS_TREE} with its product package copied `copies` more times: a lens whose compiler rounds grow with the
 *  copies walks the tree a round per node. */
export function scaledLensTree(copies: number): Readonly<Record<string, string>> {
  const product = Object.entries(FILES).filter(([file]) => file.startsWith(PRODUCT));
  const copied = Array.from({ length: copies }, (_, at) =>
    product.map(([file, text]): [string, string] => [`packages/copy${String(at)}/${file.slice(PRODUCT.length)}`, text]),
  );
  return { ...graphTree({ ...FILES, ...Object.fromEntries(copied.flat()) }), ...SOLUTION };
}

/** {@link scaledLensTree} with a hook chain in the product package and each copy, under the DOM library: the dom lens
 *  asks the name of every write in it, and every ask walks up the same callers. */
export function hookedLensTree(copies: number): Readonly<Record<string, string>> {
  const products = [PRODUCT, ...Array.from({ length: copies }, (_, at) => `packages/copy${String(at)}/`)];
  return {
    ...scaledLensTree(copies),
    ...Object.fromEntries(products.map((product) => [`${product}src/hooks.ts`, HOOKS])),
    "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [] }),
    [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src"] }),
  };
}

// Two wrappers that hand a hook name to each other: the follow of the name meets its own open frame and cuts the cycle,
// so the answers inside the cycle lean on a frame outside them.
const CYCLE = [
  'export function ping(el: HTMLElement, name: string, more: boolean): void { el.setAttribute(name, ""); if (more) { pong(el, name); } }',
  "export function pong(el: HTMLElement, name: string): void { ping(el, name, false); }",
  'export const pinged = (el: HTMLElement): void => { ping(el, "data-ping", true); };',
].join("\n");

/** {@link hookedLensTree} with a pair of wrappers that hand a hook name around a cycle. */
export const cycledLensTree = (): Readonly<Record<string, string>> => ({ ...hookedLensTree(0), [`${PRODUCT}src/cycle.ts`]: CYCLE });

/** Each lens's compiler cost over the tree at `root`, every lens on one shared build in the `all` order. The session
 *  profiles wall time into `profileDir`, which turns on the compiler's own request count. */
export async function lensCosts(root: string, profileDir: string): Promise<Pick<AllReport, "buildStats" | "lensStats" | "lensesStats">> {
  const { buildStats, lensStats, lensesStats } = await allGraph({ root, ledger: [], log: () => undefined }, LENSES, {
    profile: { kinds: ["wall"], dir: profileDir },
  });
  return { buildStats, lensStats, lensesStats };
}

// A walk pass's watch line: its name, then its `field=count` fields.
const PASS_LINE = new RegExp(`^${WATCH} pass (\\S+) (.*)$`, "v");

/** A walk pass's counts: the rounds it took, the asks it sent the compiler, and the asks the batch runner served from
 *  its memo. */
export interface PassCounts {
  readonly rounds: number;
  readonly sent: number;
  readonly memoHits: number;
}

/** The counts of each walk pass of the graph build over the tree at `root`, by pass name, read off the build's watch
 *  lines. */
export async function passCounts(root: string, profileDir: string): Promise<ReadonlyMap<string, PassCounts>> {
  const passes = new Map<string, PassCounts>();
  const log = (line: string): void => {
    const [, name, fields] = PASS_LINE.exec(line) ?? [];
    if (name === undefined || fields === undefined) {
      return;
    }
    const counts = new Map(fields.split(" ").map((field) => [field.slice(0, field.indexOf("=")), Number(field.slice(field.indexOf("=") + 1))]));
    passes.set(name, { rounds: counts.get("rounds") ?? 0, sent: counts.get("sent") ?? 0, memoHits: counts.get("memo-hits") ?? 0 });
  };
  await allGraph({ root, ledger: [], log }, ["graph"], { profile: { kinds: ["wall"], dir: profileDir } });
  return passes;
}

/** The rounds each walk pass of the graph build asked over the tree at `root`, by pass name. */
export async function passRounds(root: string, profileDir: string): Promise<ReadonlyMap<string, number>> {
  return new Map([...(await passCounts(root, profileDir))].map(([name, { rounds }]) => [name, rounds]));
}

/** The compiler requests the graph build alone sends over the tree at `root`, profiled into `profileDir`. */
export async function buildRequests(root: string, profileDir: string): Promise<number> {
  const { buildStats } = await allGraph({ root, ledger: [], log: () => undefined }, ["graph"], { profile: { kinds: ["wall"], dir: profileDir } });
  return buildStats.requests;
}

/** What one lens may ask over a tree: its requests, and the steps it asks in. */
export interface LensBound {
  readonly requests: number;
  readonly steps: number;
}

/** Each named lens that asked more than its bound, with its counts. A request is one round trip, a batch's page or a
 *  call outside any batch, and a step one round the lens asked in, so a walker that asks once per node grows both with
 *  the tree. */
export function requestsOverBound(costs: Pick<AllReport, "lensStats">, bounds: Readonly<Partial<Record<LensName, LensBound>>>): readonly string[] {
  return LENSES.flatMap((name) => {
    const bound = bounds[name];
    const cost = costs.lensStats[name];
    if (bound === undefined || (cost !== undefined && cost.requests <= bound.requests && cost.rounds <= bound.steps)) {
      return [];
    }
    return [`${name}: ${String(cost?.requests)} requests in ${String(cost?.rounds)} steps, bound ${String(bound.requests)} in ${String(bound.steps)}`];
  });
}

// One site for each walk pass that asks the compiler: a door read of a global, a route parameter, a whole module handed
// on, a type predicate, a raw SQL write, a variant table, a zod twin and parse, an override, a hook tuple, a doc link, a
// shorthand, a destructuring, a literal filling a typed slot, a tagged declaration, a string union spelled inline, a class
// handed to a typed slot, a qualified doc link, a lookup keyed by a parameter, and a worker's messages each way.
const PASSES = [
  'import { Hono } from "hono";',
  'import { useState } from "react";',
  'import { tv } from "tailwind-variants";',
  'import { z } from "zod";',
  'import * as ids from "./ids-use.ts";',
  "export interface Door { readonly opened: number }",
  "declare global { var __passDoor: Door | undefined }",
  "export const opened = globalThis.__passDoor?.opened;",
  "export const app = new Hono();",
  'app.get("/rows/:rowId", (c) => c.text(c.req.param("rowId")));',
  "export const handed = { ids };",
  "export interface Base { readonly label: string }",
  "export interface Shape extends Base { readonly label: string; readonly size: number }",
  "export type Mixed = { readonly label: string } & Base;",
  'export const isShape = (value: unknown): value is Shape => typeof value === "object" && value !== null && "size" in value;',
  'const tag = (parts: TemplateStringsArray): string => parts.join("");',
  "export const statement = tag`UPDATE tags SET kind = 'k'`;",
  'const button = tv({ variants: { size: { sm: "s", md: "m" } } });',
  'export const small = button({ size: "sm" });',
  "export interface Input { readonly title: string }",
  "export const inputSchema = z.strictObject({ title: z.string() }) satisfies z.ZodType<Input>;",
  "export const parsed = (raw: unknown): Input => inputSchema.parse(raw);",
  "export const useCount = (): number => { const [count, setCount] = useState(0); setCount(count + 1); return count; };",
  "/** Builds a {@link Shape}. */",
  'export const label = "l";',
  "export const labelled = { label };",
  'const shape: Shape = { label: "a", size: 1 };',
  "export const { size } = shape;",
  "/** @deprecated read `size` */",
  "export const width = shape.size;",
  'export const pick = (mode: "near" | "far" | "gone"): number => (mode === "near" ? 1 : 2);',
  'export const near = pick("near");',
  "export const checked = (raw: unknown): number => (isShape(raw) ? raw.size : 0);",
  "export const whole = ids;",
  'export interface Sized { readonly measure: Shape["size"] }',
  "export function twice(value: number): number { return value * 2; }",
  "export interface Runner { run(): number }",
  "export const runner: Runner = { run() { return twice(1); } };",
  "export interface Extra { readonly extra: boolean }",
  'export type Trio = Pick<Shape & Extra, "label" | "size" | "extra">;',
  'export class Animal { speak(): string { return "a"; } }',
  "export interface Speaker { speak(): string }",
  "export const pet: Speaker = new Animal();",
  "export interface Maker { readonly made: new () => Speaker }",
  "export const maker: Maker = { made: Animal };",
  "/** Reads {@link Mixed.label} and {@link Sized.measure.toFixed}. */",
  "export const sized = 1;",
  "const byKey = <K extends keyof Shape>(row: Shape, key: K): Shape[K] => row[key];",
  'export const keyedSize = byKey(shape, "size");',
].join("\n");

// A worker the product starts and the module it loads: a message each way, which the message doors pair.
const NODE_REFERENCE = '/// <reference types="node" />';
const WORKER_PARENT = [
  NODE_REFERENCE,
  'import { Worker } from "worker_threads";',
  "export interface Sent { readonly wanted: number; readonly spare: number }",
  'const worker = new Worker(new URL("./passes-child.ts", import.meta.url));',
  "const sent: Sent = { wanted: 1, spare: 2 };",
  "worker.postMessage(sent);",
  'worker.on("message", (value: { readonly reply: number }) => { void value.reply; });',
].join("\n");
const WORKER_CHILD = [
  NODE_REFERENCE,
  'import { parentPort } from "worker_threads";',
  'parentPort?.on("message", (value: { readonly wanted: number }) => { void value.wanted; });',
  "parentPort?.postMessage({ reply: 1, extra: 2 });",
].join("\n");

/** {@link scaledLensTree} with a file in the product package and each copy that gives every walk pass a site to ask
 *  about, and the libraries those sites name. */
export function passesTree(copies: number): Readonly<Record<string, string>> {
  const products = [PRODUCT, ...Array.from({ length: copies }, (_, at) => `packages/copy${String(at)}/`)];
  return {
    ...scaledLensTree(copies),
    ...hono(),
    ...REACT_TYPES,
    ...tailwindVariants(),
    ...ZOD_MODULE,
    ...Object.fromEntries(products.map((product) => [`${product}src/passes.ts`, PASSES])),
    ...NODE_TYPES,
    ...Object.fromEntries(products.map((product) => [`${product}src/passes-parent.ts`, WORKER_PARENT])),
    ...Object.fromEntries(products.map((product) => [`${product}src/passes-child.ts`, WORKER_CHILD])),
    [GUEST_CALLS.file]: `export type ${GUEST_CALL_TYPE} = "host.ping";`,
    ...Object.fromEntries(products.map((product) => [`${product}src/guest-handler.ts`, GUEST_HANDLER])),
  };
}

// A handler a typed binding ties to a guest call, in every copy: the guest-call pass asks each one's slot type.
const [GUEST_CALL_TYPE] = GUEST_CALLS.types;
const GUEST_HANDLER = [
  `import type { ${GUEST_CALL_TYPE} } from "../../../${GUEST_CALLS.file}";`,
  `interface Spec { readonly ref: ${GUEST_CALL_TYPE}; readonly impl: () => number }`,
  'export const spec: Spec = { ref: "host.ping", impl: () => 1 };',
].join("\n");

// The fixpoint's asks of one copy, distinct from every other copy's: a global door of its own read through a member
// chain in script text, and a list assigned into a member something pushes onto, so the element links back.
const settledFile = (copy: number): string => {
  const door = `__copyDoor${String(copy)}`;
  return [
    `export interface Opened${String(copy)} { readonly opened: number }`,
    `export interface Door${String(copy)} { readonly inner: Opened${String(copy)} }`,
    `declare global { var ${door}: Door${String(copy)} | undefined }`,
    `export const script = "globalThis.${door}.inner.opened";`,
    `export interface Context${String(copy)} { writes?: { readonly key: string }[] }`,
    `export const setVar = (ctx: Context${String(copy)}): void => { ctx.writes?.push({ key: "k" }); };`,
    `export interface Plane${String(copy)} { readonly writes: { readonly key: string }[] }`,
    `export const render = (plane: Plane${String(copy)}): void => { const opts: Context${String(copy)} = {}; opts.writes = plane.writes; setVar(opts); };`,
  ].join("\n");
};

/** {@link scaledLensTree} with a file in the product package and each copy whose fixpoint asks no other copy shares:
 *  a fixpoint step that settles one copy's asks at a time grows its rounds with the copies. */
export function settledTree(copies: number): Readonly<Record<string, string>> {
  const products = [PRODUCT, ...Array.from({ length: copies }, (_, at) => `packages/copy${String(at)}/`)];
  return { ...scaledLensTree(copies), ...Object.fromEntries(products.map((product, at) => [`${product}src/settled.ts`, settledFile(at)])) };
}

/** The rounds the dom scan asks over the tree at `root`, and the pages its held asks ran in. */
export async function domRounds(root: string, profileDir: string): Promise<{ readonly rounds: number; readonly pages: number }> {
  const report = await lensRun("dom", root, { options: { profile: { kinds: ["wall"], dir: profileDir } } });
  const scan = report.session.scans.find(({ name }) => name === "dom");
  if (scan === undefined) {
    throw new Error("the dom scan kept no record");
  }
  return { rounds: scan.rounds, pages: scan.steps["held pages"] ?? 0 };
}
