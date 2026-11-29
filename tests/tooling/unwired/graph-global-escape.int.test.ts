// A member published on our own `declare global` dev bridge is a use with no row: snap's `--eval` drives read it in
// script text the graph cannot see (D360). The platform's global object handed on whole (`Reflect.get(globalThis, k)`,
// `listen.call(globalThis, …)`, `Object.getPrototypeOf(globalThis)`, a binding of it) sends nothing, so a member of a
// global no publish fills stays judged by its own roles.
import { expect, test } from "@orb/testkit/tooling";
import type { FieldsReport } from "../../../tooling/src/unwired/index.ts";
import { fieldsScan, GRAPH_SOURCE } from "./_planted.ts";

const BRIDGE = `${GRAPH_SOURCE}/bridge.ts`;
const HAND_OFFS = `${GRAPH_SOURCE}/hand-offs.ts`;

// `isReady` is published on the bridge and read by name nowhere; `Other` types a global nothing publishes, so its
// unread `spare` is a finding.
const BRIDGE_SOURCE = [
  "export interface Handle { readonly isReady: () => boolean; readonly read: () => number }",
  "export interface Other { readonly seen: number; readonly spare: number }",
  "declare global { var __zqBridge: Handle | undefined; var __zqOther: Other | undefined }",
  "export const install = (): void => { globalThis.__zqBridge = { isReady: () => true, read: () => 1 }; };",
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
