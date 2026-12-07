// Reads the member rows once missed, each planted beside a control that must stay listed: a table keyed by a registry's
// names, a narrowed element of a checked tuple, a member keyed by a constant that a provider doc names, a type literal
// a satisfies clause maps per key, and a checked member read handed to a library's options. A literal beside a ban on a
// schema type's keys stays its own type.
import { expect, test } from "@orb/testkit/tooling";
import type { GraphScan } from "../../../tooling/src/unwired/index.ts";
import { MEMBER_BUCKETS, scanGraph } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, graphTree, ZOD_MODULE } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/row.ts`;
const quiet = (): undefined => undefined;
// A file's member rows as `Home.member bucket`.
const rows = (scan: GraphScan, file: string): readonly string[] =>
  MEMBER_BUCKETS.flatMap((bucket) =>
    scan.analysis[bucket].filter(({ label }) => label.startsWith(`${file}:`)).map(({ label }) => `${label.slice(file.length + 1)} ${bucket}`),
  );

// A provider SDK in miniature, with the SDK's own JSON types: a value typed by them names none of its members.
const PROVIDER_LIBRARY = {
  "node_modules/@ai-sdk/provider/package.json": JSON.stringify({ name: "@ai-sdk/provider", types: "index.d.ts" }),
  "node_modules/@ai-sdk/provider/index.d.ts": [
    "export type JSONValue = null | string | number | boolean | JSONObject | JSONArray;",
    "export type JSONObject = { [key: string]: JSONValue | undefined };",
    "export type JSONArray = JSONValue[];",
    "export interface ImageOptions { readonly imageConfig?: { readonly aspectRatio?: string; readonly imageSize?: string } }",
    "export interface Model { doStream(options: { readonly providerOptions?: Record<string, JSONObject> }): Promise<void> }",
  ].join("\n"),
};

test("a literal typed by a mapping over a registry's key alias keys a table and writes no registry member; one whose template names or fits the member writes it", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface Blocks { readonly gen: { readonly a: string }; readonly emb: { readonly b: string } }",
      "export type BlockName = keyof Blocks;",
      'export const SPECS: { readonly [N in BlockName]: string } = { gen: "g", emb: "e" };',
      "export const specOf = (name: BlockName): string => SPECS[name];",
      'export const genA = (fact: Blocks["gen"]): string => fact.a;',
      'export const embB = (fact: Blocks["emb"]): string => fact.b;',
      "export interface Held { readonly x: string; readonly y: string }",
      "export type HeldName = keyof Held;",
      'export const HELD: { readonly [K in HeldName]: Held[K] } = { x: "1", y: "2" };',
      // a key-free template the members' own type fits may carry their values on, here into the registry type itself
      "export interface Kept { readonly x: string; readonly y: string }",
      "export type KeptName = keyof Kept;",
      'const KEPT: { readonly [K in KeptName]: string } = { x: "1", y: "2" };',
      "export const asKept: Kept = KEPT;",
    ].join("\n"),
  });
  expect(rows(scan, FILE)).toEqual(["Held.x member-write-only", "Held.y member-write-only", "Kept.x member-write-only", "Kept.y member-write-only"]);
});

test("a read through an in-narrowed element of a checked const tuple reads the checked type's member; an unread one stays write-only", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      'export interface Probe { readonly path: string; readonly body?: "text"; readonly note?: string }',
      'const PROBES = [{ path: "/a" }, { path: "/b", body: "text", note: "n" }] as const satisfies readonly Probe[];',
      'export const run = (): readonly string[] => PROBES.map((probe) => ("body" in probe ? probe.body : probe.path));',
    ].join("\n"),
  });
  expect(rows(scan, FILE)).toEqual(["Probe.note member-write-only"]);
});

test("a member keyed by a constant is matched to a provider doc by the key it sends; one no doc names stays a row", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const backend = "packages/inference/src/backends/chat.ts";
  const root = await plantedTree(
    graphTree({
      ...PROVIDER_LIBRARY,
      "README.md": "The reasoning object takes `max_tokens`.",
      [backend]: [
        'import type { Model } from "@ai-sdk/provider";',
        'const BUDGET_KEY = "max_tokens";',
        'const FLOOR_KEY = "min_floor";',
        "interface Block { readonly [BUDGET_KEY]: number; readonly [FLOOR_KEY]: number }",
        "declare const block: Block;",
        "export const run = async (model: Model): Promise<void> => model.doStream({ providerOptions: { router: { reasoning: { ...block } } } });",
      ].join("\n"),
    }),
  );
  const scan = await scanGraph(root, quiet);
  expect({
    received: scan.members.received.map(({ key, cite }) => [key.slice(backend.length + 1), cite]),
    unwired: scan.members.unwired.map(({ key, bucket }) => [key.slice(backend.length + 1), bucket]),
  }).toEqual({ received: [["Block.[BUDGET_KEY]", "README.md:1"]], unwired: [["Block.[FLOOR_KEY]", "member-sent-only"]] });
});

test("a checked member read spread into a library's options pairs with the library's type; a member the library lacks stays write-only", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const plan = "packages/inference/src/plan/media.ts";
  const backend = "packages/inference/src/backends/google.ts";
  const root = await plantedTree(
    graphTree({
      ...PROVIDER_LIBRARY,
      [plan]: [
        "export interface ImageConfig { readonly aspectRatio: string; readonly imageSize?: string; readonly seed?: number }",
        "export interface Plan { readonly prompt: string; readonly imageConfig?: ImageConfig }",
        'export const planOf = (ratio: string): Plan => ({ prompt: "p", imageConfig: { aspectRatio: ratio, imageSize: "1K", seed: 1 } });',
      ].join("\n"),
      [backend]: [
        'import type { ImageOptions, JSONObject, Model } from "@ai-sdk/provider";',
        'import type { Plan } from "../plan/media.ts";',
        "function configOf(plan: Plan): JSONObject | undefined {",
        '  return plan.imageConfig === undefined ? undefined : { ...(plan.imageConfig satisfies ImageOptions["imageConfig"]) };',
        "}",
        "export const run = async (model: Model, plan: Plan): Promise<void> => {",
        "  const imageConfig = configOf(plan);",
        "  await model.doStream({ providerOptions: { google: { prompt: plan.prompt, ...(imageConfig === undefined ? {} : { imageConfig }) } } });",
        "};",
      ].join("\n"),
    }),
  );
  const scan = await scanGraph(root, quiet);
  expect(scan.members.unwired.map(({ key, bucket }) => [key.slice(plan.length + 1), bucket])).toEqual([["ImageConfig.seed", "member-write-only"]]);
});

test("a satisfies check whose value is discarded hands no member to the library, in the member-read and identifier forms; a check whose value reaches it still does", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const plan = "packages/inference/src/plan/media.ts";
  const backend = "packages/inference/src/backends/google.ts";
  const root = await plantedTree(
    graphTree({
      ...PROVIDER_LIBRARY,
      [plan]: [
        "export interface DiscardedViaMember { readonly aspectRatio: string; readonly seed?: number }",
        "export interface DiscardedViaName { readonly aspectRatio: string; readonly seed?: number }",
        "export interface Reached { readonly aspectRatio: string; readonly seed?: number }",
        "export interface Plan { readonly discarded?: DiscardedViaMember; readonly reached?: Reached }",
        "export const planOf = (): Plan => ({",
        '  discarded: { aspectRatio: "1:1", seed: 1 },',
        '  reached: { aspectRatio: "1:1", seed: 1 },',
        "});",
        'export const nameOf = (): DiscardedViaName => ({ aspectRatio: "1:1", seed: 1 });',
      ].join("\n"),
      [backend]: [
        'import type { ImageOptions, Model } from "@ai-sdk/provider";',
        'import type { DiscardedViaName, Plan } from "../plan/media.ts";',
        "export const run = async (model: Model, plan: Plan, name: DiscardedViaName): Promise<void> => {",
        '  void (plan.discarded satisfies ImageOptions["imageConfig"]);',
        '  void (name satisfies ImageOptions["imageConfig"]);',
        '  const reached = plan.reached === undefined ? undefined : { ...(plan.reached satisfies ImageOptions["imageConfig"]) };',
        "  await model.doStream({ providerOptions: { google: { ...(reached === undefined ? {} : { imageConfig: reached }) } } });",
        "};",
      ].join("\n"),
    }),
  );
  const scan = await scanGraph(root, quiet);
  expect(scan.members.unwired.map(({ key, bucket }) => [key.slice(plan.length + 1), bucket])).toEqual([
    ["DiscardedViaMember.aspectRatio", "member-write-only"],
    ["DiscardedViaMember.seed", "member-write-only"],
    ["DiscardedViaName.aspectRatio", "member-write-only"],
    ["DiscardedViaName.seed", "member-write-only"],
    ["Reached.seed", "member-sent-only"],
  ]);
});

test("a type literal a satisfies clause maps per key only checks the value; a schema key nothing reads still validates", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [FILE]: [
      'import { z } from "zod";',
      'export const KINDS = ["a", "b"] as const;',
      "const schemas = {",
      "  a: z.strictObject({ kind: z.literal(KINDS[0]), x: z.string() }),",
      "  b: z.strictObject({ kind: z.literal(KINDS[1]), y: z.string() }),",
      "} satisfies { [K in (typeof KINDS)[number]]: z.ZodType<{ readonly kind: K }> };",
      "const { a, ...rest } = schemas;",
      'export const u = z.discriminatedUnion("kind", [a, ...Object.values(rest)]);',
      "export const parse = (raw: unknown): unknown => u.parse(raw);",
      // a mapped literal outside a satisfies clause declares a table's rows
      "export type Labels = { readonly [K in (typeof KINDS)[number]]: { readonly label: K } };",
      'export const LABELS: Labels = { a: { label: "a" }, b: { label: "b" } };',
    ].join("\n"),
  });
  expect(rows(scan, FILE)).toEqual(["Labels.label member-write-only", "schemas.a.x member-validated", "schemas.b.y member-validated"]);
});

test("a literal beside a ban on a schema type's keys reads only itself: the ban says what the value lacks, never where it came from", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...ZOD_MODULE,
    [FILE]: [
      'import { z } from "zod";',
      "export const warningSchema = z.strictObject({ code: z.string(), knob: z.string().optional(), features: z.array(z.string()).optional() });",
      "type Wire = z.infer<typeof warningSchema>;",
      'type FeaturesWarning = { readonly code: "f"; readonly features: readonly string[] } & { readonly [Other in Exclude<keyof Wire, "code" | "features">]?: never };',
      'type KnobWarning = { readonly code: "k" } & Readonly<Pick<Wire, "knob">>;',
      "export type Warning = FeaturesWarning | KnobWarning;",
      'export const write = (): Wire => ({ code: "c", knob: "k", features: ["a"] });',
      'export const read = (w: Warning): string => (w.code === "f" ? w.features.join() : (w.knob ?? ""));',
      // a look-alike that bans a chosen key of an unrelated type, read only locally
      "export interface Spec { readonly features: readonly string[]; readonly other: string }",
      'export const make = (): Spec => ({ features: ["a"], other: "o" });',
      'type Local = { readonly features: readonly string[] } & { readonly [K in Extract<keyof Spec, "other">]?: never };',
      'const local: Local = { features: ["z"] };',
      "export const readLocal = (): string => local.features.join();",
    ].join("\n"),
  });
  expect(rows(scan, FILE)).toEqual([
    "warningSchema.code member-write-only",
    "warningSchema.features member-write-only",
    "Spec.features member-write-only",
    "Spec.other member-write-only",
  ]);
});
