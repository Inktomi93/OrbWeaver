// An interface that extends two bases declaring the same member holds one field under that name: the checker resolves
// the derived member to one base's declaration, so a read through the derived type reads
// every base's. A member only one base declares, and a same-named member of a type no derived interface joins, stay
// judged on their own.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/face.ts`;

test("a member two extended bases declare is one field through the derived interface", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "interface Authored { readonly name: string; readonly avatarId: string }",
      "interface Resolved { readonly name: string; readonly avatarHash: string }",
      "export interface Detail extends Authored, Resolved { readonly id: string }",
      "export interface Loose { readonly name: string }",
      'export const make = (): Detail => ({ id: "1", name: "n", avatarId: "a", avatarHash: "h" });',
      'export const loose = (): Loose => ({ name: "n" });',
      "export const show = (detail: Detail): string => detail.name + detail.id + detail.avatarHash;",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only Authored.avatarId",
    "member-write-only Loose.name",
  ]);
});
