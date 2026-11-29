// A library's or the platform's named type filling a type of ours supplies an optional member of ours it lacks when an
// interface that extends it in the same declarations declares the member at an assignable type: `getAnimations()`
// answers `Animation[]`, and a `CSSAnimation` among them carries the `animationName` a FLIP reads. A member no heir
// declares, one an heir declares at another type, and a member the product only writes stay judged.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/flip.ts`;

test("an optional member a library type's heir declares is supplied, and every other member stays judged", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule([
      "export interface Animation { startTime: unknown }",
      "export interface CSSAnimation extends Animation { readonly animationName: string; readonly pseudo: number; readonly stamped: string }",
      "export interface Element { getAnimations(): Animation[] }",
      "export declare const root: Element;",
    ]),
    [FILE]: [
      'import { root } from "lib";',
      "interface Flip { readonly animationName?: string; readonly typo?: string; readonly pseudo?: string; stamped?: string; startTime: unknown }",
      "interface Host { readonly getAnimations: () => readonly Flip[] }",
      "function names(host: Host): string {",
      '  return host.getAnimations().map((a) => (a.animationName ?? "") + (a.typo ?? "") + (a.pseudo ?? "") + String(a.startTime)).join();',
      "}",
      'function stamp(host: Host): void { for (const a of host.getAnimations()) { a.stamped = "s"; } }',
      "export const held = names(root);",
      "stamp(root);",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only Flip.stamped",
    "member-read-only Flip.typo",
    "member-read-only Flip.pseudo",
  ]);
});
