// A zod validator takes its argument as the schema's input, so a typed value handed to `parse` or `safeParse` fills
// the input keys of its names, as a literal does. Shaped from the chat summary codec in packages/server/src/transport/
// trpc/role-output.ts: the router's schema extends the wire schema's input with a role key, and its transform re-parses
// the summary through the wire schema, whose key the client reads. A member the wire schema lacks stays unread.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule, ZOD_MODULE } from "./_planted.ts";

const WIRE = `${GRAPH_SOURCE}/wire.ts`;
const DATA = `${GRAPH_SOURCE}/data.ts`;
const CODEC = `${GRAPH_SOURCE}/codec.ts`;
const CLIENT = `${GRAPH_SOURCE}/client.ts`;

test("a typed value a zod schema validates fills the schema's input keys by name", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    ...libraryModule(
      [
        'import type { Schema } from "zod";',
        // the builder fixes the resolver's return type to the output schema's input, as tRPC's does
        "declare const unset: unique symbol;",
        "type DefaultValue<V, F> = V extends typeof unset ? F : V;",
        "export interface Typed<I, O> { query<R>(resolve: () => Promise<DefaultValue<I, R>>): DefaultValue<O, R> }",
        "export declare const procedure: { output<S extends Schema>(schema: S): Typed<S['_input'], S['_output']> };",
      ],
      "@trpc/server",
    ),
    [WIRE]: [
      'import { z } from "zod";',
      "export interface Summary { readonly id: string; readonly viewerRole: string }",
      "export const wireSummarySchema = z",
      "  .strictObject({ id: z.string(), viewerRole: z.string() })",
      "  .transform((summary) => summary) satisfies z.ZodType<Summary>;",
    ].join("\n"),
    [DATA]: [
      'import type { Summary } from "./wire.ts";',
      'export type RoleState = "host" | "member";',
      'export type SummaryData = Pick<Summary, "id"> & { readonly viewerRole: RoleState; readonly spare: number };',
      'export const summaryOf = (): SummaryData => ({ id: "c", viewerRole: "host", spare: 1 });',
      "export interface Ghost { readonly viewerRole: string }",
      'export const ghostOf = (): Ghost => ({ viewerRole: "x" });',
    ].join("\n"),
    [CODEC]: [
      'import { z } from "zod";',
      'import { procedure } from "@trpc/server";',
      'import { ghostOf, summaryOf } from "./data.ts";',
      'import type { Summary } from "./wire.ts";',
      'import { wireSummarySchema } from "./wire.ts";',
      // a receiver of ours that spells zod's names: its parse takes nothing as schema input
      "declare const lookalike: { parse(value: unknown): unknown; readonly _input: Summary };",
      "export const checked = lookalike.parse(ghostOf());",
      "const role = z.string();",
      "const summarySchema = wireSummarySchema.in.extend({ viewerRole: role, spare: z.number() }).transform((summary) => {",
      "  const parsed = wireSummarySchema.safeParse(summary);",
      "  return parsed.data;",
      "});",
      "export const list = procedure.output(summarySchema).query(async () => summaryOf());",
    ].join("\n"),
    [CLIENT]: ['import type { Summary } from "./wire.ts";', "export const shown = (summary: Summary): string => summary.id + summary.viewerRole;"].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, DATA).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only SummaryData.spare", "member-sent-only Ghost.viewerRole"]);
});

const DOCUMENT = `${GRAPH_SOURCE}/document.ts`;
const SERVER = `${GRAPH_SOURCE}/server.ts`;
const DRAFT = `${GRAPH_SOURCE}/draft.ts`;
const DIALOG = `${GRAPH_SOURCE}/dialog.ts`;

// Shaped from the schema editor's save check, packages/client/src/features/refinery/lib/schema-draft.ts: the draft is
// safe-parsed through the belt in packages/contracts/src/refinery/schema-authoring.ts, whose superRefine reads the
// stage, and the editor reads only the refusal; the server reads the parsed description elsewhere. A probe that reads
// only `.success` takes the same belt. Neither site reads the parse's output, so only what the belt's own callback
// reads is credited.
test("a validator whose output its site never reads credits only what the schema's own callbacks read", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [DOCUMENT]: [
      'import { z } from "zod";',
      "export const documentSchema = z",
      "  .strictObject({ name: z.string(), description: z.string(), stage: z.string() })",
      "  .superRefine((doc, context) => {",
      '    if (doc.stage === "core") {',
      '      context.addIssue({ message: "core" });',
      "    }",
      "  });",
    ].join("\n"),
    [SERVER]: [
      'import { documentSchema } from "./document.ts";',
      "export const describe = (raw: unknown): string => documentSchema.parse(raw).description;",
    ].join("\n"),
    [DRAFT]: [
      'import { documentSchema } from "./document.ts";',
      "export interface SchemaDraft { readonly name: string; readonly description: string; readonly stage: string }",
      "export function issuesOf(draft: SchemaDraft): readonly string[] {",
      "  if (draft.name.length === 0) {",
      "    return [];",
      "  }",
      "  const parsed = documentSchema.safeParse(draft);",
      "  return parsed.success ? [] : (parsed.error?.issues ?? []).map((issue) => issue.message);",
      "}",
      "export interface Probe { readonly description: string; readonly stage: string }",
      "export const passes = (probe: Probe): boolean => documentSchema.safeParse(probe).success;",
    ].join("\n"),
    [DIALOG]: [
      'import { issuesOf, passes } from "./draft.ts";',
      'export const shown = issuesOf({ name: "n", description: "d", stage: "s" });',
      'export const ready = passes({ description: "d", stage: "s" });',
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, DRAFT).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only SchemaDraft.description", "member-write-only Probe.description"]);
});

const MASKS = `${GRAPH_SOURCE}/masks.ts`;

// Only a parse takes its argument as the schema's input: a typed value another zod method takes, such as `pick`'s mask,
// fills nothing, though the parsed key of its name is read.
test("a typed value a zod method other than a parse takes fills nothing of the schema's input", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [MASKS]: [
      'import { z } from "zod";',
      "export interface Mask { readonly name: true; readonly spare: true }",
      "const mask: Mask = { name: true, spare: true };",
      "const base = z.strictObject({ name: z.string(), spare: z.string() });",
      "export const picked = base.pick(mask);",
      "export const named = (raw: unknown): string => base.parse(raw).name;",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, MASKS).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only Mask.name", "member-write-only Mask.spare", "member-validated base.spare"]);
});

const DOC = `${GRAPH_SOURCE}/doc.ts`;
const USE = `${GRAPH_SOURCE}/use.ts`;

// A nested schema's refine reads the value at its own key path: `inner`'s refine reads `Draft.inner.id`, never the
// top-level `Draft.id`.
test("a verdict-only parse credits a nested callback's read at the nested schema's path", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [DOC]: [
      'import { z } from "zod";',
      "export const docSchema = z.strictObject({",
      "  id: z.string(),",
      "  inner: z.strictObject({ id: z.string() }).refine((value) => value.id.length > 0),",
      "});",
    ].join("\n"),
    [DRAFT]: [
      'import { docSchema } from "./doc.ts";',
      "export interface Inner { readonly id: string }",
      "export interface Draft { readonly id: string; readonly inner: Inner }",
      "export const ok = (draft: Draft): boolean => docSchema.safeParse(draft).success;",
    ].join("\n"),
    [USE]: ['import { ok } from "./draft.ts";', 'export const ready = ok({ id: "a", inner: { id: "b" } });'].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, DRAFT).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only Draft.id", "member-write-only Draft.inner"]);
});

// A nested function that reuses the result's name holds another value: its `.data` read is not this parse's output.
test("a safe parse's result is used only where its own binding is read", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [DOC]: ['import { z } from "zod";', "export const docSchema = z.strictObject({ name: z.string(), spare: z.string() });"].join("\n"),
    [DRAFT]: [
      'import { docSchema } from "./doc.ts";',
      "export interface Draft { readonly name: string; readonly spare: string }",
      "export function ok(draft: Draft, other: () => { readonly data: string }): string {",
      "  const parsed = docSchema.safeParse(draft);",
      "  const later = (): string => { const parsed = other(); return parsed.data; };",
      '  return parsed.success ? later() : "";',
      "}",
    ].join("\n"),
    [USE]: ['import { ok } from "./draft.ts";', 'export const ready = ok({ name: "a", spare: "b" }, () => ({ data: "d" }));'].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, DOC).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-validated docSchema.name", "member-validated docSchema.spare"]);
});
