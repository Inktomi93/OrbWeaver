// A WeakMap or WeakSet holds its key by identity and never hands it back, so a value used as a key fills nothing of
// the key type: each member of a restated key type takes a key use, as tsc holds the key to it. Shaped from
// `diagnosticRegistries` in packages/client/src/lib/prompt-macros.ts, keyed by the suggestion list
// packages/client/src/features/preset/lib/template-rows.ts builds. A Map's keys come back through iteration, so a Map key type still takes the writes.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const MACROS = `${GRAPH_SOURCE}/macros.ts`;
const ROWS = `${GRAPH_SOURCE}/rows.ts`;

test("a value used as a weak collection's key fills nothing of the key type; a Map key type still takes it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [MACROS]: [
      "const registries = new WeakMap<readonly { readonly name: string }[], number>();",
      "const seen = new WeakSet<{ readonly label: string }>();",
      "const keyed = new Map<{ readonly tag: string }, number>();",
      "export function registryFor(suggestions: readonly { readonly name: string }[]): number {",
      "  const known = registries.get(suggestions);",
      "  if (known !== undefined) {",
      "    return known;",
      "  }",
      "  const count = suggestions.map(({ name }) => name).length;",
      "  registries.set(suggestions, count);",
      "  return count;",
      "}",
      "export function mark(row: { readonly label: string; readonly tag: string }): boolean {",
      "  keyed.set(row, 1);",
      "  const fresh = !seen.has(row);",
      "  seen.add(row);",
      "  return fresh;",
      "}",
    ].join("\n"),
    [ROWS]: [
      'import { mark, registryFor } from "./macros.ts";',
      "export interface Macro { readonly name: string; readonly category: string }",
      'const rows: Macro[] = [{ name: "a", category: "slot" }];',
      'export const shown = registryFor(rows) + Number(mark({ label: "l", tag: "t" }));',
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => [...labelsIn(scan, bucket, MACROS), ...labelsIn(scan, bucket, ROWS)].map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-write-only keyed.tag", "member-write-only mark.label", "member-write-only mark.tag", "member-write-only Macro.category"]);
});

const CACHE = `${GRAPH_SOURCE}/cache.ts`;

// A weak key restating nothing: the key type is the key value's own type, so each member keeps its own roles, and a
// member nothing touches still reports. The value a WeakMap's `set` stores is not its key, so it still fills the value
// type.
test("a weak key type that is the key value's own keeps its untouched members, and a set value still pairs", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [CACHE]: [
      "export interface Held { readonly name: string; readonly ghost?: string }",
      "export interface Plain { readonly name: string; readonly ghost?: string }",
      "export interface Entry { readonly count: number; readonly unread: number }",
      "const cache = new WeakMap<Held, { readonly count: number }>();",
      "export function countOf(held: Held, plain: Plain, entry: Entry): number {",
      "  cache.set(held, entry);",
      "  return (cache.get(held)?.count ?? held.name.length) + plain.name.length;",
      "}",
    ].join("\n"),
  });
  const rows = MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, CACHE).map((label) => `${bucket} ${label}`));
  expect(rows).toEqual(["member-untouched Held.ghost", "member-untouched Plain.ghost", "member-untouched Entry.unread"]);
});
