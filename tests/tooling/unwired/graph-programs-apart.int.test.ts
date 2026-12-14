// A world the merged program cannot hold (worlds.ts WORLDS_APART) is walked as its own program into the same facts:
// two realms that declare one global with different shapes each read their own members, and a file both programs hold
// is walked once, in the merged program.
import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { WORLDS_APART } from "../../../tooling/src/unwired/engine/worlds.ts";
import { FRESH_BUILD, MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { graphScan, graphTree, LIB, labelsIn, lensRun, plantedKnip, WORLD } from "./_planted.ts";

// The world the merge leaves out because its global collides: the plugin author ui realm.
const UI_WORLD = Object.entries(WORLDS_APART).find(([, reason]) => reason === "global-collision")?.[0] ?? "";
const SHARED = "packages/a/src/shared.ts";
const HOST = "packages/a/src/host.ts";
const UI = "packages/showcase-plugins/src/bundles/x/ui.ts";

const FILES = {
  "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: UI_WORLD }] }),
  [WORLD]: plantedTsconfig({ lib: LIB, include: ["src"] }),
  [UI_WORLD]: plantedTsconfig({ lib: LIB, include: ["src/bundles/*/ui.ts", "realm-ui.d.ts", "../a/src/shared.ts"] }),
  [SHARED]: ["export interface HostApi { hostRead(): void; hostSpare(): void }", "export interface UiApi { uiRead(): void; uiSpare(): void }"].join("\n"),
  "packages/a/src/realm-host.d.ts": 'import type { HostApi } from "./shared.ts";\ndeclare global { const realm: { readonly host: () => HostApi } }',
  "packages/showcase-plugins/realm-ui.d.ts": 'import type { UiApi } from "../a/src/shared.ts";\ndeclare global { const realm: { readonly ui: () => UiApi } }',
  [HOST]: "realm.host().hostRead();\nexport {};",
  [UI]: "realm.ui().uiRead();\nexport {};",
};

test("two realms that declare one global differently each read their own members; a shared file is walked once", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, FILES, { entries: [HOST, UI] });
  expect(labelsIn(scan, "member-untouched", SHARED)).toEqual(["HostApi.hostSpare", "UiApi.uiSpare"]);
  // the host realm's three files in the merged walk, and the ui bundle alone in its own: shared.ts once
  expect(scan.files).toBe([SHARED, "packages/a/src/realm-host.d.ts", HOST, UI].length);
});

// A package-root module an apart program's product source imports loads with that product, as one the merged program's
// product imports does, though the merged program walks it: `Surface.spare`, written there and read nowhere, is judged
// write-only.
const UI_SURFACE = "packages/showcase-plugins/ui-surface.ts";

test("a package-root module an apart program's product imports is product code", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    "tsconfig.json": FILES["tsconfig.json"],
    // the merged program holds the root module too, so its walk records the roles there
    [WORLD]: plantedTsconfig({ lib: LIB, include: ["src", "../showcase-plugins/ui-surface.ts"] }),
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
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, UI_SURFACE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only Surface.spare",
  ]);
});

// The resident size read after an apart program is Node's own, so its peak is named for Node, never for the compiler.
test("the memory peak read after an apart program is named for Node", { timeout: 120_000 }, async ({ plantedTree, scratch }) => {
  const root = await plantedTree(graphTree(FILES, { entries: [HOST, UI] }));
  const profile = { kinds: ["wall"], dir: join(scratch, "profile") } as const;
  const scan = await lensRun("graph", root, { options: { ...FRESH_BUILD, profile } });
  const peaks = Object.keys(scan.session.profile?.peaks ?? {});
  expect(peaks).toContain(`node rss MB after apart program ${UI_WORLD}`);
  expect(nonEmpty(peaks).filter((name) => name.startsWith("apart program"))).toEqual([]);
});

// A method an apart program's literal implements takes the arguments its calls through the interface hand on, but only
// the calls its own program holds: the merged program's call to `Api.run` is a node of another program, which the apart
// program's checker cannot read. The host hands `Wire.cost`, whose `extra` only the ui's `turnCost` would read. The host's
// call runs only when `total` is called, so its write of `extra` is not live and the case judges the trace alone.
test("a trace in an apart program takes only its own program's arguments", { timeout: 120_000 }, async ({ plantedTree }) => {
  const shared = [
    "export interface Base { readonly content: string }",
    "export interface Wire { readonly cost: Base & { readonly extra?: number } }",
    "export interface Api { run(cost: Base): number }",
    "export const turnCost = (turn: { readonly content: string; readonly extra?: number }): number => turn.content.length + (turn.extra ?? 0);",
  ].join("\n");
  const scan = await graphScan(
    plantedTree,
    {
      ...FILES,
      [SHARED]: shared,
      [HOST]: [
        'import type { Api, Base, Wire } from "./shared.ts";',
        "declare const api: Api;",
        "declare const base: Base;",
        'const wires: Wire[] = [{ cost: { ...base, content: "c", extra: 1 } }];',
        "export const total = (): number[] => wires.map((wire) => api.run(wire.cost));",
      ].join("\n"),
      [UI]: ['import { type Api, turnCost } from "../../../../a/src/shared.ts";', "export const api: Api = { run: (cost) => turnCost(cost) };"].join("\n"),
    },
    { entries: [HOST, UI] },
  );
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, SHARED).map((label) => `${bucket} ${label}`))).toEqual([]);
});
