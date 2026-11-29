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

const LIFT = `${GRAPH_SOURCE}/lift.ts`;

// Shaped from packages/ui/src/lib/use-pinned-bar-cap.ts: with no DOM lib, the focused control is read off the platform's
// global object through `Reflect.get` calls and a conditional, then narrowed to a local stand-in whose scroll box the
// product moves. The browser reads the scroll position the product writes. The same chain off a value of ours narrows
// our own object, and its written member stays judged.
test("a predicate over a value a Reflect.get chain reads off the global object makes its narrowed type a stand-in", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    [LIFT]: [
      "interface PinnedBox { readonly parentElement: PinnedBox | null; readonly scrollHeight: number; scrollTop: number }",
      "interface OwnBox { scrollTop: number }",
      'function isBox(value: unknown): value is PinnedBox { return typeof value === "object" && value !== null && typeof Reflect.get(value, "scrollHeight") === "number"; }',
      'function isOwnBox(value: unknown): value is OwnBox { return typeof value === "object" && value !== null; }',
      "export function lift(covered: number): void {",
      '  const page: unknown = Reflect.get(globalThis, "document");',
      '  const held: unknown = typeof page === "object" && page !== null ? Reflect.get(page, "activeElement") : undefined;',
      "  if (!isBox(held)) {",
      "    return;",
      "  }",
      "  for (let box = held.parentElement; box !== null; box = box.parentElement) {",
      "    if (box.scrollHeight > 0) {",
      "      box.scrollTop += covered;",
      "    }",
      "  }",
      "}",
      "export function liftOwn(holder: object, covered: number): void {",
      '  const owned: unknown = typeof holder === "object" ? Reflect.get(holder, "current") : undefined;',
      "  if (isOwnBox(owned)) {",
      "    owned.scrollTop += covered;",
      "  }",
      "}",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, LIFT).map((label) => `${bucket} ${label}`))).toEqual(["member-write-only OwnBox.scrollTop"]);
});
