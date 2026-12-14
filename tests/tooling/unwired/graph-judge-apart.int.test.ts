// The member judge reads each reported declaration's text, so a declaration only a separate program holds (worlds.ts
// WORLDS_APART) is named from that program's file rather than thrown at. The module below sits at a package root outside
// the merged program, and the apart program's product source imports it, so its members reach the judge.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { WORLDS_APART } from "../../../tooling/src/unwired/engine/worlds.ts";
import { graphScan, LIB, labelsIn, plantedKnip, WORLD } from "./_planted.ts";

const UI_WORLD = Object.entries(WORLDS_APART).find(([, reason]) => reason === "global-collision")?.[0] ?? "";
const HOST = "packages/a/src/host.ts";
const UI = "packages/showcase-plugins/src/bundles/x/ui.ts";
const UI_SURFACE = "packages/showcase-plugins/ui-surface.ts";

test("a member only a separate program holds is judged, not thrown at", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: UI_WORLD }] }),
    // the merged program leaves the root module out: only the apart program's imports reach it
    [WORLD]: plantedTsconfig({ lib: LIB, include: ["src"] }),
    [UI_WORLD]: plantedTsconfig({ lib: LIB, include: ["src/bundles/*/ui.ts"] }),
    "knip.ts": plantedKnip({
      workspaces: {
        "packages/a": { entry: ["src/**/*.ts!"], project: ["src/**/*.ts!"] },
        "packages/showcase-plugins": { entry: ["src/**/*.ts!"], project: ["src/**/*.ts!", "*.ts"], ignoreIssues: { "src/**/*.ts": ["exports"] } },
      },
    }),
    [HOST]: "export const host = 1;",
    [UI_SURFACE]: ["export interface Surface { readonly id: string; readonly spare: string }", 'export const SURFACE: Surface = { id: "s", spare: "p" };'].join(
      "\n",
    ),
    [UI]: 'import { SURFACE } from "../../../ui-surface.ts";\nexport const id = (): string => SURFACE.id;',
  });
  // `Surface.id` is read, so it is the control: only the unread member is judged
  expect(labelsIn(scan, "member-write-only", UI_SURFACE)).toEqual(["Surface.spare"]);
});
