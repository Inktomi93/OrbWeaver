// The seed tooling (tooling/src/seed/) builds the product's own composition root and joins its background work before it
// exits, so that one member, `ServicesResult.settleBackground`, is read. Any other seed read only annotates: a seed is no
// outside reader D360 names, so a member only the seed reads keeps its row, whether it sits on the composition root or on a
// plain product type. A read from another tool is the control for the join.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { graphScan, LIB, labelsIn, plantedKnip } from "./_planted.ts";

const CONTRACT = "packages/server/src/entry/contract/services.ts";
const COMPOSE = "packages/server/src/entry/compose/services.ts";
const REPORT = "packages/server/src/entry/compose/report.ts";
const SEED = "tooling/src/seed/ops/chat.ts";
const OTHER = "tooling/src/other/ops.ts";

// A solution that adds the tooling files to the merged program, and a knip config that keeps them out of the product.
const WITH_TOOLING = {
  "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
  "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tooling"] }),
  "knip.ts": plantedKnip({
    workspaces: {
      "packages/server": { entry: ["src/**/*.ts!"], project: ["src/**/*.ts!"], ignoreIssues: { "src/**/*.ts": ["exports"] } },
      ".": { project: ["tooling/**/*.ts"] },
    },
  }),
};

test("a seed read credits the composition root's background join and nothing else", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...WITH_TOOLING,
    [CONTRACT]: [
      "export interface ServicesResult {",
      "  readonly settleBackground: () => Promise<void>;",
      "  readonly detach: () => void;",
      "  readonly ingest: () => void;",
      "}",
    ].join("\n"),
    [COMPOSE]: [
      'import type { ServicesResult } from "../contract/services.ts";',
      "export const createServices = (): ServicesResult => ({ settleBackground: async () => undefined, detach: () => undefined, ingest: () => undefined });",
    ].join("\n"),
    [REPORT]: [
      "export interface Report { readonly shown: string; readonly hidden: string }",
      'export const report = (): Report => ({ shown: "s", hidden: "h" });',
      "export const show = (): string => report().shown;",
    ].join("\n"),
    [SEED]: [
      'import { createServices } from "../../../../packages/server/src/entry/compose/services.ts";',
      'import { report } from "../../../../packages/server/src/entry/compose/report.ts";',
      "export const seed = async (): Promise<void> => {",
      "  const built = createServices();",
      "  await built.settleBackground();",
      "  built.ingest();",
      "  report().hidden.trim();",
      "};",
    ].join("\n"),
    [OTHER]: [
      'import { createServices } from "../../../packages/server/src/entry/compose/services.ts";',
      "export const other = (): void => { createServices().detach(); };",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) =>
    [CONTRACT, REPORT].flatMap((file) => labelsIn(scan, bucket, file).map((label) => `${bucket} ${label.split("  ")[0] ?? label}`)),
  );
  expect(rows.toSorted()).toEqual(["member-write-only Report.hidden", "member-write-only ServicesResult.detach", "member-write-only ServicesResult.ingest"]);
});
