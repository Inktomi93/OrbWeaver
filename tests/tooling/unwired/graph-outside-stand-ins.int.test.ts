// `this` in a function that types it `unknown` is bound by a caller outside the tree, as unified binds a remark plugin's
// processor: a local type it is asserted to stands in for the library's object, so any product use of a member is a
// whole use. Inside a type predicate, `"k" in value` keys the narrowed type's member, as a transformer's `"type" in tree`
// names the syntax-tree node's `type`. A `this` we type, and a value of ours narrowed the same way, stay judged.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/plugin.ts`;

test("a stand-in for a value an outside caller hands in is the library's, and ours stays judged", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule([
      "export type Plugin = (this: unknown) => ((tree: unknown) => void) | undefined;",
      "export declare function use(plugins: readonly Plugin[]): void;",
    ]),
    [FILE]: [
      'import { use } from "lib";',
      "interface Extension { readonly enter: { readonly text: () => void } }",
      "interface Processor { readonly data: (key: string, value: Extension[]) => void }",
      "interface TreeNode { readonly type: string; readonly children?: TreeNode[] }",
      'function isTreeNode(value: unknown): value is TreeNode { return typeof value === "object" && value !== null && "type" in value; }',
      "function visit(node: TreeNode): number { return (node.children ?? []).length; }",
      "export function plugin(this: unknown): (tree: unknown) => void {",
      "  const processor = this as Processor;",
      '  processor.data("extensions", [{ enter: { text: () => undefined } }]);',
      "  return (tree) => { if (isTreeNode(tree)) { visit(tree); } };",
      "}",
      "use([plugin]);",
      // the same shapes over values of ours: a `this` we type, and our caller's object
      "interface Ours { readonly kept: string; readonly unread: string }",
      'function isOurs(value: unknown): value is Ours { return typeof value === "object" && value !== null && "kept" in value; }',
      'function own(value: unknown): string { return isOurs(value) ? value.kept : ""; }',
      'const mine: Ours = { kept: "k", unread: "u" };',
      "export const owned = own(mine);",
      "function bound(this: object): string { return (this as Ours).kept; }",
      "export const made = bound.call(mine);",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual(["member-sent-only Ours.unread"]);
});
