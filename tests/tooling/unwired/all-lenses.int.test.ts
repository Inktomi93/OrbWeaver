// `pnpm unwired all` (tooling/src/unwired/graph/scan.ts allGraph): one build with every lens's sites kept gives each
// lens the rows its own verb gives. The tree plants what a build's kept sites used to change: a schema file's own
// read of its column, which the columns lens's declaring home drops and every other lens counts, and a read from a
// root module the product loads, which an analysis credits whatever sites the build kept.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { z } from "zod";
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
  paramsGraph,
  proceduresGraph,
  runUnwired,
  scanGraph,
  shapesGraph,
  unionsGraph,
} from "../../../tooling/src/unwired/index.ts";
import { graphTree, tailwindcss } from "./_planted.ts";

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
    "export interface Card { readonly title: string; readonly spare: string }",
    'export const card: Card = { title: "t", spare: "s" };',
    "export const shown = card.title + SURFACE.label;",
  ].join("\n"),
  // a root module the product loads: its read of `Card.spare` is the product's
  "packages/a/surface.ts": ['import { card } from "./src/product.ts";', "export const SURFACE = { label: card.spare };"].join("\n"),
});

// Each lens's report, its session record aside: the session names how the build ran, which differs by design.
const rows = (report: object): unknown => JSON.parse(JSON.stringify({ ...report, session: undefined }));

test("each lens gives the same rows over the one shared build as its own verb gives", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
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
  };
  for (const name of LENSES) {
    const shared = all.reports[name];
    expect(shared, name).toBeDefined();
    expect(rows(shared ?? {}), name).toEqual(rows(await alone[name]()));
  }
  // the controls: the planted rows are there to compare
  expect(all.reports.columns?.unwired.map(({ member, kind }) => `${member} ${kind}`)).toEqual(["slug never-read"]);
  expect(all.reports.params?.unwired.length).toBeGreaterThan(0);
  expect(Object.keys(all.lensTimes).toSorted()).toEqual([...LENSES].toSorted());
});

// The verb writes each asked lens's report where its own verb writes it, with the same rows.
test("`all --lenses` writes each asked lens's report as its own verb writes it", { timeout: 300_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const written = (out: string): unknown => rows(z.record(z.string(), z.unknown()).parse(JSON.parse(readFileSync(join(root, out), "utf8"))));
  expect(await runUnwired(["all", "--lenses=columns,params", `--root=${root}`])).toBe(0);
  const shared = { columns: written("reports/unwired/columns.json"), params: written("reports/unwired/params.json") };
  expect(await runUnwired(["columns", `--root=${root}`])).toBe(0);
  expect(await runUnwired(["params", `--root=${root}`])).toBe(0);
  expect(shared).toEqual({ columns: written("reports/unwired/columns.json"), params: written("reports/unwired/params.json") });
  await expect(async () => await runUnwired(["all", "--lenses=nope", `--root=${root}`])).rejects.toThrow("--lenses=nope");
});
