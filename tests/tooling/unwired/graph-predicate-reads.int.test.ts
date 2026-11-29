// Inside a type predicate, a read of the guarded parameter reads the member of the type the predicate narrows to: the
// guard admits the value as that type by what it reads, as `isSubscriptionErrorFrame` in packages/contracts/src/rpc/index.ts
// reads `frame.__subscriptionError` off an `in`-narrowed `unknown`. A member the guard does not read stays judged, and so
// does a same-named member read off a value outside any predicate.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/frame.ts`;

test("a predicate's read of its guarded parameter reads the narrowed type's member", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "export interface ErrorFrame { readonly fault: boolean; readonly code: string; readonly message: string }",
      "export interface Other { readonly fault: boolean }",
      "export function isErrorFrame(frame: unknown): frame is ErrorFrame {",
      '  return typeof frame === "object" && frame !== null && "fault" in frame && frame.fault === true;',
      "}",
      "export function isOther(value: unknown): boolean {",
      '  return typeof value === "object" && value !== null && "fault" in value && value.fault === true;',
      "}",
      'export const make = (): ErrorFrame => ({ fault: true, code: "c", message: "m" });',
      "export const other = (): Other => ({ fault: false });",
      'export const show = (x: unknown): string => (isErrorFrame(x) ? x.code : "");',
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual([
    "member-write-only ErrorFrame.message",
    "member-write-only Other.fault",
  ]);
});
