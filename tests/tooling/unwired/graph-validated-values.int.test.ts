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
