// A member published on our own `declare global` dev bridge is a use with no row: snap's `--eval` drives read it in
// script text the graph cannot see (D360). The platform's global object handed on whole (`Reflect.get(globalThis, k)`,
// `listen.call(globalThis, …)`, `Object.getPrototypeOf(globalThis)`, a binding of it) sends nothing, so a member of a
// global no publish fills stays judged by its own roles.
import { expect, test } from "@orb/testkit/tooling";
import type { FieldsReport } from "../../../tooling/src/unwired/index.ts";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { fieldsScan, GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const BRIDGE = `${GRAPH_SOURCE}/bridge.ts`;
const HAND_OFFS = `${GRAPH_SOURCE}/hand-offs.ts`;

// `isReady`, the fields `snap` returns and the argument `game` takes are published on the bridge and named by nothing in
// the tree; `Other` types a global nothing publishes, so its unread `spare` is a finding.
const BRIDGE_SOURCE = [
  // `snap` returns a wide record, so the fields its body returns are what the bridge publishes; `game`'s argument is the
  // agent's to fill, through the contract and through the published function's own parameter type
  "export interface Handle { readonly isReady: () => boolean; readonly read: () => number; readonly snap: () => Record<string, unknown>; readonly game: (args: { readonly ruleset: string; readonly title?: string }) => string }",
  "export interface Other { readonly seen: number; readonly spare: number }",
  "declare global { var __zqBridge: Handle | undefined; var __zqOther: Other | undefined }",
  "export function summary(): { cls: number; loafs: number } { return { cls: 1, loafs: 2 }; }",
  "const snap = (): Record<string, unknown> => ({ motion: summary() });",
  'function game(args: { ruleset: string; title?: string }): string { return args.ruleset + (args.title ?? ""); }',
  // a driver in the tree that never passes the optional argument, as the rpg-game scenario passes only `ruleset`
  'export const drive = (): string => globalThis.__zqBridge?.game({ ruleset: "d20" }) ?? "";',
  "export const install = (): void => { globalThis.__zqBridge = { isReady: () => true, read: () => 1, snap, game }; };",
  "export const other: Other = { seen: 1, spare: 2 };",
  "export const seen = (): number => other.seen;",
].join("\n");

// each row in the bridge file as `Home.member kind`, then each destination it is sent to
const rowsIn = (rows: FieldsReport["unwired"]): readonly string[] =>
  rows
    .filter(({ file }) => file === BRIDGE)
    .map(({ home, member, kind, sent }) => [`${home}.${member} ${kind}`, ...sent.map((send) => send.split(" ")[0])].join(" "));

test("a bridge member nothing reads by name has no row, and a global hand-off leaves another global judged", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await fieldsScan(plantedTree, {
    [BRIDGE]: BRIDGE_SOURCE,
    [HAND_OFFS]: [
      'export const ctor = Reflect.get(globalThis, "MutationObserver") as unknown;',
      "declare const listen: (type: string) => void;",
      'export const on = (): void => listen.call(globalThis, "error");',
      "export const proto = Object.getPrototypeOf(window) as unknown;",
      "export const own = Reflect.ownKeys(self);",
      // the global filling an annotated binding, as packages/client/src/features/plugin/lib/ui-guest/ui-guest.worker.ts walks its prototype chain
      "export const chain = (): number => { let depth = 0; for (let holder: object | null = globalThis; holder !== null; holder = Reflect.getPrototypeOf(holder)) { depth++; } return depth; };",
    ].join("\n"),
  });
  // a hand-off that sent the global whole would list `Other.spare` as sent instead
  expect([...rowsIn(report.unwired), ...rowsIn(report.observed)]).toEqual(["Other.spare never-read"]);
});

// The argument a published method takes is the agent's to fill: no member of it is read-only, through the contract's
// parameter type or the published function's own.
test("an argument a published bridge method takes is written by its caller", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, { [BRIDGE]: BRIDGE_SOURCE });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, BRIDGE).map((label) => `${bucket} ${label}`))).toEqual(["member-write-only Other.spare"]);
});
