// The platform's global object handed on whole (`Reflect.get(globalThis, k)`, `listen.call(globalThis, …)`,
// `Object.getPrototypeOf(globalThis)`) sends nothing: a member of a dev-bridge global published on it is used only where
// the product reads it by name.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const BRIDGE = `${GRAPH_SOURCE}/bridge.ts`;
const HAND_OFFS = `${GRAPH_SOURCE}/hand-offs.ts`;

// `read` is read by name through the door; `isReady` is written there and read by nothing.
const BRIDGE_SOURCE = [
  "export interface Handle { readonly isReady: () => boolean; readonly read: () => number }",
  "declare global { var __zqBridge: Handle | undefined }",
  "export const install = (): void => { globalThis.__zqBridge = { isReady: () => true, read: () => 1 }; };",
  "export const used = (): number => globalThis.__zqBridge?.read() ?? 0;",
].join("\n");

test("an unread dev-bridge member stays write-only when the global object is handed on whole", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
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
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, BRIDGE).map((label) => `${bucket} ${label}`))).toEqual(["member-write-only Handle.isReady"]);
});
