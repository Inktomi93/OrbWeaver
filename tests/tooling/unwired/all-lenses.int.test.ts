// `pnpm unwired all` (tooling/src/unwired/graph/scan.ts allGraph): one build with every lens's sites kept gives each
// lens the rows its own verb gives, and each lens reports a row to compare. What a build keeps must change no row: a
// schema file's own read of its column, which the columns lens's declaring home drops and every other lens counts, and
// a shipped build script's read, which the analysis credits as the product's whatever sites the build kept (D357).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { z } from "zod";
import { BRAND_FLOW_LENSES, BRAND_FLOW_OUT, runBrandFlow } from "../../../tooling/src/brand-flow/index.ts";
import type { LensName } from "../../../tooling/src/unwired/index.ts";
import {
  allGraph,
  codesGraph,
  columnsGraph,
  cssGraph,
  domGraph,
  fieldsGraph,
  LENSES,
  memberScanGraph,
  optionalPairsGraph,
  paramsGraph,
  proceduresGraph,
  runUnwired,
  scanGraph,
  shapesGraph,
  trialGraph,
  unionsGraph,
} from "../../../tooling/src/unwired/index.ts";
import { graphTree, LIB, labelsIn, plantedKnip, tailwindcss, WORLD } from "./_planted.ts";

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

const AUTHOR = "packages/showcase-plugins/tsconfig.author-main.json";
const TREE = graphTree({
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
});
const SOLUTION = { "tsconfig.json": JSON.stringify({ files: [], references: [{ path: WORLD }, { path: AUTHOR }] }) };

// Each lens's report, its session record aside: the session names how the build ran, which differs by design.
const rows = (report: object): unknown => JSON.parse(JSON.stringify({ ...report, session: undefined }));

test("each lens gives the same rows over the one shared build as its own verb gives", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({ ...TREE, ...SOLUTION });
  const log = (): undefined => undefined;
  const ask = { root, ledger: [], log };
  const all = await allGraph(ask, LENSES);
  const alone: { readonly [L in LensName]: () => Promise<object> } = {
    scan: () => memberScanGraph(root, { ledger: [] }, log),
    fields: () => fieldsGraph(root, { ledger: [] }, log),
    graph: () => scanGraph(root, log),
    params: () => paramsGraph({ root, ledger: [] }, log),
    unions: () => unionsGraph(root, { ledger: [] }, log),
    shapes: () => shapesGraph({ root, ledger: [] }, log),
    procedures: () => proceduresGraph({ root, ledger: [] }, log),
    columns: () => columnsGraph({ root, ledger: [] }, log),
    codes: () => codesGraph(root, { root, ledger: [] }, log),
    css: () => cssGraph(root, log),
    dom: () => domGraph(root, log),
    "optional-pairs": () => optionalPairsGraph(root, log),
    "brand-flow": async () => (await allGraph(ask, ["brand-flow"])).reports["brand-flow"] ?? {},
  };
  for (const name of LENSES) {
    const shared = all.reports[name];
    expect(shared, name).toBeDefined();
    expect(rows(shared ?? {}), name).toEqual(rows(await alone[name]()));
  }
  // the controls: each graph lens has a planted row to compare
  expect(all.reports.columns?.unwired.map(({ member, kind }) => `${member} ${kind}`)).toEqual(["slug never-read"]);
  expect(all.reports.params?.unwired.length).toBeGreaterThan(0);
  expect(all.reports.scan?.unwired.map(({ home, member }) => `${home}.${member}`)).toEqual(["Service.idle"]);
  expect(all.reports.procedures?.unwired.map(({ member }) => member)).toEqual(["idle"]);
  expect(all.reports.codes?.unwired.map(({ kind, member }) => `${kind} ${member}`).toSorted()).toEqual(["unhandled op_found", "unthrown op_idle"]);
  expect(all.reports["brand-flow"]?.widens.map(({ slot }) => slot.name)).toEqual(["plain(chatId)"]);
  expect(all.reports["optional-pairs"]?.optionalAlternatives.length).toBeGreaterThan(0);
  expect(Object.keys(all.lensTimes).toSorted()).toEqual([...LENSES].toSorted());
});

// The verb writes each asked lens's report where its own verb writes it, with the same rows.
test("`all --lenses` writes each asked lens's report as its own verb writes it", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({ ...TREE, ...SOLUTION });
  const written = (out: string): unknown => rows(z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(join(root, out), "utf8"))));
  expect(await runUnwired(["all", "--lenses=columns,params", `--root=${root}`])).toBe(0);
  const shared = { columns: written("reports/unwired/columns.json"), params: written("reports/unwired/params.json") };
  expect(await runUnwired(["columns", `--root=${root}`])).toBe(0);
  expect(await runUnwired(["params", `--root=${root}`])).toBe(0);
  expect(shared).toEqual({ columns: written("reports/unwired/columns.json"), params: written("reports/unwired/params.json") });
  await expect(async () => await runUnwired(["all", "--lenses=nope", `--root=${root}`])).rejects.toThrow("--lenses=nope");
});

// The brand-flow reports `all` writes from its shared build are the ones `pnpm brand-flow` writes from its own, file for
// file; one brand lens without the other writes no half report.
test("`all` writes the brand-flow reports as `pnpm brand-flow` writes them", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({ ...TREE, ...SOLUTION });
  const files = ["brand-flow.json", "optional-summary.json", "brand-flow.md"];
  const written = (): readonly string[] => files.map((file) => readFileSync(join(root, BRAND_FLOW_OUT, file), "utf8"));
  expect(await runUnwired(["all", `--lenses=columns,${BRAND_FLOW_LENSES.join(",")}`, `--root=${root}`])).toBe(0);
  const shared = written();
  expect(await runBrandFlow([`--root=${root}`])).toBe(0);
  expect(shared).toEqual(written());
  // the control: the report carries the planted widen and an optional pair
  expect(shared[0]).toContain('"plain(chatId)"');
  expect(z.object({ pairs: z.number() }).parse(JSON.parse(shared[1] ?? "")).pairs).toBeGreaterThan(0);
  await expect(async () => await runUnwired(["all", "--lenses=brand-flow", `--root=${root}`])).rejects.toThrow("--lenses=brand-flow");
});

// A shipped build script outside the product's sources reads `Built.label`; the product reads neither member. The read
// is the product's (D357) in a build that keeps member sites and in the trial's build, which keeps none.
const BUILT = "packages/a/src/built.ts";
const BUILD_TREE = graphTree({
  [WORLD]: plantedTsconfig({ lib: LIB, include: ["../*/src", "*.ts"] }),
  "knip.ts": plantedKnip({
    workspaces: { "packages/a": { entry: ["src/**/*.ts!", "build.ts!"], project: ["src/**/*.ts!", "*.ts"], ignoreIssues: { "src/**/*.ts": ["exports"] } } },
  }),
  [BUILT]: 'export interface Built { readonly label: string; readonly spare: string }\nexport const built: Built = { label: "l", spare: "s" };',
  "packages/a/build.ts": 'import { built } from "./src/built.ts";\nexport const banner = built.label;',
});

test("a shipped build script's read is credited whatever sites the build keeps", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(BUILD_TREE);
  const log = (): undefined => undefined;
  // the control: the unread twin reports in both builds
  expect(labelsIn(await scanGraph(root, log), "member-write-only", BUILT)).toEqual(["Built.spare"]);
  const trial = await trialGraph(root, { buckets: ["member-write-only"], limit: null }, log);
  expect(trial.trials.map(({ label }) => label)).toEqual([`${BUILT}:Built.spare`]);
});
