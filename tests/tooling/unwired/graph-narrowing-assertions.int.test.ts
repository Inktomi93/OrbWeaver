// An assertion that narrows a value of ours holds the operand as the asserted type, as a type predicate does: a read
// through the asserted type's member reads the operand's member of the same name, at any depth. Shaped from
// `buildToolRoundWireTools` in packages/contracts/src/rpg/extraction-prompt.ts, which reads a projected schema node's
// `items` through `as { items?: … }`. A widening cast and a cast through `unknown` pair nothing.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const TOOLS = `${GRAPH_SOURCE}/tools.ts`;

test("a read through a narrowing assertion reads the operand's member; a widening or laundered cast reads nothing", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    [TOOLS]: [
      "export interface Node { readonly plane: { readonly items?: { readonly kind?: string } } | { readonly scene: string } }",
      "export interface Laundered { readonly hidden: string }",
      "export interface Detail { readonly note: string; readonly gone: string }",
      'export const node = (): Node => ({ plane: { items: { kind: "object" } } });',
      'export const laundered = (): Laundered => ({ hidden: "h" });',
      'export const detail = (): Detail => ({ note: "n", gone: "g" });',
      "export function show(from: Node, held: Laundered, seen: Detail): string {",
      '  const items = (from.plane as { readonly items?: { readonly kind?: string } }).items?.kind ?? "";',
      "  const hidden = (held as unknown as { readonly hidden: string }).hidden;",
      "  const note = (seen as { readonly note: string }).note;",
      "  return items + hidden + note;",
      "}",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, TOOLS).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual([
    "member-write-only Laundered.hidden",
    "member-write-only Detail.note",
    "member-write-only Detail.gone",
    "member-untouched Node.plane.scene",
  ]);
});
