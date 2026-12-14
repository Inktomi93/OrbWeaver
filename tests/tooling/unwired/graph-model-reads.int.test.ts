// A tool handler's ok result is serialized whole into the tool result the model reads (packages/server/src/domain/
// tool-use/verbs/register.ts), so a value that fills a model-read member (tooling/src/unwired/engine/boundaries.ts
// `MODEL_READS`) is read at every depth: a literal a handler returns, and a typed outcome a handler slot takes by its
// signature. The same value filling another opaque member of ours stays sent.
import { expect, test } from "@orb/testkit/tooling";
import { MODEL_READS } from "../../../tooling/src/unwired/engine/boundaries.ts";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const IMAGE = `${GRAPH_SOURCE}/image-tool.ts`;
const REACT = `${GRAPH_SOURCE}/react-tool.ts`;
const OTHER = `${GRAPH_SOURCE}/entry.ts`;
const PACKAGES = "packages/";

test("a value filling a tool handler's result value is read by the model; one filling another opaque slot is sent", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const [read] = MODEL_READS;
  if (read === undefined) {
    throw new Error("no model-read member to plant");
  }
  const { file, home, member } = read;
  // the planted product package sits beside the contracts package, as packages/server does
  const from = `../../${file.slice(PACKAGES.length)}`;
  const scan = await graphScan(plantedTree, {
    [file]: [
      `export type ${home} = { readonly ok: true; readonly ${member}: unknown } | { readonly ok: false; readonly error: string };`,
      `export interface ToolDefinition<A> { readonly name: string; readonly handler: (args: A) => Promise<${home}> }`,
      "export async function run(def: ToolDefinition<unknown>): Promise<string> {",
      "  const result = await def.handler({});",
      `  return result.ok ? JSON.stringify(result.${member}) : result.error;`,
      "}",
    ].join("\n"),
    [IMAGE]: [
      `import type { ${home}, ToolDefinition } from "${from}";`,
      "export interface PictureResult { readonly assetIds: readonly string[]; readonly reused: boolean }",
      "export interface Warnings { readonly warnings: readonly string[] }",
      `async function makePicture(): Promise<${home}> {`,
      `  const ${member}: PictureResult = { assetIds: [], reused: false };`,
      `  return { ok: true, ${member} };`,
      "}",
      `async function warn(): Promise<${home}> {`,
      "  const dropped: Warnings = { warnings: [] };",
      `  return { ok: true, ${member}: dropped };`,
      "}",
      'export const imageTool: ToolDefinition<unknown> = { name: "image", handler: async () => makePicture() };',
      'export const warnTool: ToolDefinition<unknown> = { name: "warn", handler: async () => warn() };',
    ].join("\n"),
    [REACT]: [
      `import type { ToolDefinition } from "${from}";`,
      "type ReactValue = { readonly reacted: boolean };",
      `type ReactOutcome = { readonly ok: true; readonly ${member}: ReactValue } | { readonly ok: false; readonly error: string };`,
      "type ReactHandler = (args: unknown) => Promise<ReactOutcome>;",
      "function createReact(): ReactHandler {",
      `  return async () => ({ ok: true, ${member}: { reacted: true } });`,
      "}",
      'export const reactTool: ToolDefinition<unknown> = { name: "react", handler: createReact() };',
    ].join("\n"),
    [OTHER]: [
      "type Entry = { readonly value: unknown };",
      "interface Ghost { readonly ghost: boolean }",
      "export function entry(): Entry {",
      "  const value: Ghost = { ghost: true };",
      "  return { value };",
      "}",
    ].join("\n"),
  });
  const rows = (at: string): string[] => MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, at).map((label) => `${bucket} ${label}`));
  expect([...rows(IMAGE), ...rows(REACT), ...rows(OTHER)]).toEqual(["member-write-only Entry.value", "member-sent-only Ghost.ghost"]);
});
