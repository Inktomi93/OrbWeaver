// `pnpm unwired all --lenses=fields` names the Drizzle JSON column that persists a member (tooling/src/unwired/scans/scan/persisted.ts):
// deleting such a member breaks reading rows already stored, which no product read in the tree shows. The stub, at
// drizzle-orm's own package path, models drizzle's column typing: `_.dataType` says how a column is stored and
// `_.data` holds the type `$type<T>()` sets.
import { expect, test } from "@orb/testkit/tooling";
import { fieldsScan } from "./_planted.ts";

const DRIZZLE = [
  "export interface ColumnMeta<D, T> { readonly dataType: D; readonly data: T }",
  "export interface Column<D, T> { readonly _: ColumnMeta<D, T>; $type<U>(): Column<D, U> }",
  "export declare function text(name: string): Column<'string', string>;",
  "export declare function text(name: string, config: { readonly mode: 'json' }): Column<'json', unknown>;",
  "export type Table<C> = C & { readonly $inferSelect: { [K in keyof C]: C[K] extends Column<unknown, infer T> ? T : never } };",
  "export declare function sqliteTable<C>(name: string, columns: C): Table<C>;",
  "export declare const db: {",
  "  insert(table: unknown): { values(value: unknown): void };",
  "  update(table: unknown): { set(value: unknown): { where(condition: unknown): void } };",
  '  select(): { from<T extends { readonly $inferSelect: unknown }>(table: T): T["$inferSelect"][] };',
  "};",
].join("\n");

// `jobs.result` persists its declared shape, nested list elements included; `jobs.meta` is typed `unknown`, so only the
// store that writes an `AuditFields` there persists that shape. `Note.extra` and the plain `jobs.name` column persist
// nothing: an unread member of a shape no JSON column holds names no column.
const TREE = {
  "node_modules/drizzle-orm/package.json": JSON.stringify({ name: "drizzle-orm", types: "index.d.ts" }),
  "node_modules/drizzle-orm/index.d.ts": DRIZZLE,
  "packages/db/src/schema/tables.ts": [
    'import { sqliteTable, text } from "drizzle-orm";',
    'import type { BackfillResult } from "../../../a/src/shapes.ts";',
    'export const jobs = sqliteTable("jobs", {',
    '  name: text("name"),',
    '  result: text("result", { mode: "json" }).$type<BackfillResult>(),',
    '  meta: text("meta", { mode: "json" }).$type<unknown>(),',
    "});",
  ].join("\n"),
  "packages/a/src/shapes.ts": [
    "export interface BackfillItem { readonly label: string }",
    "export interface BackfillResult { readonly done: number; readonly items: readonly BackfillItem[] }",
    "export interface AuditFields { readonly actor: string }",
    "export interface Note { readonly title: string; readonly extra: string }",
  ].join("\n"),
  "packages/a/src/product.ts": [
    'import { db } from "drizzle-orm";',
    'import * as schema from "../../db/src/schema/tables.ts";',
    'import type { AuditFields, BackfillResult, Note } from "./shapes.ts";',
    'const result: BackfillResult = { done: 1, items: [{ label: "l" }] };',
    'const audit: AuditFields = { actor: "a" };',
    'export const save = (): void => db.insert(schema.jobs).values({ name: "n", result, meta: audit });',
    "export const names = db.select().from(schema.jobs).map((row) => row.name);",
    'const note: Note = { title: "t", extra: "e" };',
    "export const title = note.title;",
  ].join("\n"),
};

test("a member a JSON column persists names the column; a member of an unstored shape names none", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await fieldsScan(plantedTree, TREE);
  const rows = report.unwired
    .filter(({ file }) => file.endsWith("shapes.ts"))
    .map(({ home, member, kind, stored }) => `${home}.${member} ${kind} ${stored.join(",") || "-"}`)
    .toSorted();
  expect(rows).toEqual([
    "AuditFields.actor never-read jobs.meta",
    "BackfillItem.label never-read jobs.result",
    "BackfillResult.done never-read jobs.result",
    "BackfillResult.items never-read jobs.result",
    "Note.extra never-read -",
  ]);
});

// Deleting a stored member breaks reading rows already stored, so the sort never calls one dead: with no promise and no
// receiver, a stored row asks a person and an unstored one stays dead.
test("a stored member with no promise is sorted ask; an unstored one stays dead", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await fieldsScan(plantedTree, TREE);
  const rows = report.unwired
    .filter(({ file }) => file.endsWith("shapes.ts"))
    .map(({ home, member, verdict }) => `${home}.${member} ${verdict}`)
    .toSorted();
  expect(rows).toEqual(["AuditFields.actor ask", "BackfillItem.label ask", "BackfillResult.done ask", "BackfillResult.items ask", "Note.extra dead"]);
});

// The store spellings that hand a loosely typed JSON column its value without a `key: value` property: a shorthand key,
// a whole row a helper returns, a spread row and a shorthand `.set`. Each writes its own shape into `kv.value`.
const SPELLINGS = {
  "node_modules/drizzle-orm/package.json": TREE["node_modules/drizzle-orm/package.json"],
  "node_modules/drizzle-orm/index.d.ts": DRIZZLE,
  "packages/db/src/schema/tables.ts": [
    'import { sqliteTable, text } from "drizzle-orm";',
    'export const kv = sqliteTable("kv", { key: text("key"), value: text("value", { mode: "json" }).$type<unknown>() });',
  ].join("\n"),
  "packages/a/src/shapes.ts": [
    "export interface ShorthandShape { readonly shorthand: string }",
    "export interface WholeShape { readonly whole: string }",
    "export interface SpreadShape { readonly spread: string }",
    "export interface SetShape { readonly updated: string }",
  ].join("\n"),
  "packages/a/src/product.ts": [
    'import { db } from "drizzle-orm";',
    'import * as schema from "../../db/src/schema/tables.ts";',
    'import type { SetShape, ShorthandShape, SpreadShape, WholeShape } from "./shapes.ts";',
    'export const shorthand = (value: ShorthandShape): void => db.insert(schema.kv).values({ key: "a", value });',
    'const kvRow = (value: WholeShape): { readonly key: string; readonly value: WholeShape } => ({ key: "b", value });',
    "export const whole = (value: WholeShape): void => db.insert(schema.kv).values(kvRow(value));",
    "export const spread = (value: SpreadShape): void => {",
    "  const base = { value };",
    '  db.insert(schema.kv).values({ ...base, key: "c" });',
    "};",
    "export const updated = (value: SetShape): void => db.update(schema.kv).set({ value }).where(null);",
  ].join("\n"),
};

const SPELLING_ROWS: readonly (readonly [string, string])[] = [
  ["shorthand", "ShorthandShape.shorthand"],
  ["whole row", "WholeShape.whole"],
  ["spread row", "SpreadShape.spread"],
  [".set", "SetShape.updated"],
];

test.for(SPELLING_ROWS)("a %s store names the JSON column it persists into", { timeout: 120_000 }, async ([, row], { plantedTree }) => {
  const report = await fieldsScan(plantedTree, SPELLINGS);
  const found = report.unwired.find(({ home, member }) => `${home}.${member}` === row);
  expect(found === undefined ? "missing" : found.stored.join(",") || "-").toBe("kv.value");
});
