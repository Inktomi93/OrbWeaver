// A type predicate over a value read off a library's export, through a `const` binding of ours, narrows the library's
// object: the narrowed type stands in for it, as a sanitize schema streamdown builds is narrowed before the seal extends
// it, so the library reads what the product writes. The same predicate over a value of ours narrows our own object,
// and its members stay judged.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/seal.ts`;

test("a predicate over a library's value makes its narrowed type a stand-in, and over ours stays judged", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...libraryModule(["export declare const defaults: { readonly sanitize: readonly unknown[] };", "export declare function run(entry: unknown): void;"]),
    [FILE]: [
      'import { defaults, run } from "lib";',
      "interface Schema { readonly tags?: readonly string[]; readonly prefix?: string }",
      "interface Own { readonly tags?: readonly string[]; readonly prefix?: string }",
      'function isSchema(value: unknown): value is Schema { return typeof value === "object" && value !== null; }',
      'function isOwn(value: unknown): value is Own { return typeof value === "object" && value !== null; }',
      "const entry = defaults.sanitize;",
      'if (isSchema(entry[1])) { const sealed: Schema = { ...entry[1], prefix: "user-" }; run(sealed); }',
      // the same shapes over a value of ours
      'const ownDefaults: { readonly sanitize: readonly unknown[] } = { sanitize: [run, { tags: ["b"] }] };',
      "const ownEntry = ownDefaults.sanitize;",
      'if (isOwn(ownEntry[1])) { const sealedOwn: Own = { ...ownEntry[1], prefix: "own-" }; run(sealedOwn); }',
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only Own.prefix",
    // a stand-in's member the product never touches stays untouched
    "member-untouched Schema.tags",
    "member-untouched Own.tags",
  ]);
});
