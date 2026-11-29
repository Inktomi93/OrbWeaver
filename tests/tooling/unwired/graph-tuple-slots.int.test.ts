// A tuple handed to a library slot whose type holds a tuple option, such as fflate's `[Uint8Array, ZipOptions]` file
// entry, fills that option element by element, so the library reads each element's members where its declaration names
// them. A member the library's element type does not name stays only written.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/pack.ts`;
const ZIP = "zip-lib";

test("a tuple element in a library's tuple slot pairs with the library's element type", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule(
      [
        "export interface ZipOptions { readonly mtime?: number; readonly level?: number }",
        "export type ZippableFile = Uint8Array | Zippable | [Uint8Array | Zippable, ZipOptions];",
        "export interface Zippable { [path: string]: ZippableFile }",
        "export declare function zipSync(data: Zippable): Uint8Array;",
      ],
      ZIP,
    ),
    [FILE]: [
      `import { zipSync } from "${ZIP}";`,
      "export function pack(bytes: Uint8Array): Uint8Array {",
      "  const entries: Record<string, [Uint8Array, { mtime: number; spare: number }]> = { a: [bytes, { mtime: 1, spare: 2 }] };",
      "  return zipSync(entries);",
      "}",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only pack.entries.spare",
  ]);
});
