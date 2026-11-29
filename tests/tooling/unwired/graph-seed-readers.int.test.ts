// The seed tooling (tooling/src/seed/) builds the product's own composition root and drives it as the dev seed does, so a
// member it reads off that root is read. A read from any other tooling only annotates: the control keeps its row.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, LIB, labelsIn, plantedKnip } from "./_planted.ts";

const ROOT = `${GRAPH_SOURCE}/compose.ts`;
const SEED = "tooling/src/seed/ops/chat.ts";
const OTHER = "tooling/src/other/ops.ts";

// A solution that adds the tooling files to the merged program, and a knip config that keeps them out of the product.
const WITH_TOOLING = {
  "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tsconfig.outside.json" }] }),
  "tsconfig.outside.json": plantedTsconfig({ lib: LIB, include: ["tooling"] }),
  "knip.ts": plantedKnip({
    workspaces: {
      "packages/a": { entry: ["src/**/*.ts!"], project: ["src/**/*.ts!"], ignoreIssues: { "src/**/*.ts": ["exports"] } },
      ".": { project: ["tooling/**/*.ts"] },
    },
  }),
};

test("a member the seed tooling reads off the composition root is read; another tool's read is not", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...WITH_TOOLING,
    [ROOT]: [
      "export interface ServicesResult {",
      "  readonly settleBackground: () => Promise<void>;",
      "  readonly detach: () => void;",
      "  readonly unread: () => void;",
      "}",
      "export const createServices = (): ServicesResult => ({ settleBackground: async () => undefined, detach: () => undefined, unread: () => undefined });",
    ].join("\n"),
    [SEED]: [
      'import { createServices } from "../../../../packages/a/src/compose.ts";',
      "export const seed = async (): Promise<void> => { await createServices().settleBackground(); };",
    ].join("\n"),
    [OTHER]: ['import { createServices } from "../../../packages/a/src/compose.ts";', "export const other = (): void => { createServices().detach(); };"].join(
      "\n",
    ),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, ROOT).map((label) => `${bucket} ${label.split("  ")[0] ?? label}`));
  expect(rows.toSorted()).toEqual(["member-write-only ServicesResult.detach", "member-write-only ServicesResult.unread"]);
});
