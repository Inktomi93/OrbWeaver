// The published plugin surface (tooling/src/floor/shared-facts/plugin-surface.ts) is read by guests outside the tree: a
// contract export nothing in the tree imports is kept by its ruling, and a handler a typed binding ties to a guest call
// is live though only the guest calls it. A guest call no binding ties is reported, never matched by name.
import { expect, test } from "@orb/testkit/tooling";
import type { Bucket, GraphScan } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan } from "./_planted.ts";

const MAIN = `${GRAPH_SOURCE}/main.ts`;
const HOST = "packages/contracts/src/plugin/host-v1.ts";
const DISPATCH = `${GRAPH_SOURCE}/dispatch.ts`;
const MEMBRANE = `${GRAPH_SOURCE}/membrane.ts`;
const HANDLERS = `${GRAPH_SOURCE}/handlers.ts`;
const labels = (scan: GraphScan, bucket: Bucket): readonly string[] => scan.analysis[bucket].map(({ label }) => label);

test("a guest-only handler tied by type is live, a contract export is kept, and an untied call is reported", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    {
      [MAIN]: "export const main = (): number => 1;",
      [HOST]: [
        'export const PROXYABLE = ["things.list", "things.make"] as const;',
        "export type UiProxyableHostFunction = (typeof PROXYABLE)[number];",
        'export type HostFunctionRef = "host.ping" | "host.pong";',
        "export const unreadByTheTree = 1;",
      ].join("\n"),
      [HANDLERS]: [
        "export const listThings = (): number => 1;",
        "export const ping = (): number => 2;",
        "export const sameNameElsewhere = (): number => 3;",
      ].join("\n"),
      [DISPATCH]: [
        'import type { UiProxyableHostFunction } from "../../contracts/src/plugin/host-v1.ts";',
        'import { listThings } from "./handlers.ts";',
        'const IMPLS: Record<UiProxyableHostFunction, () => number> = { "things.list": listThings, "things.make": () => 2 };',
      ].join("\n"),
      [MEMBRANE]: [
        'import type { HostFunctionRef } from "../../contracts/src/plugin/host-v1.ts";',
        'import { ping, sameNameElsewhere } from "./handlers.ts";',
        "interface Spec { readonly ref: HostFunctionRef; readonly impl: () => number }",
        "const attach = (spec: Spec): number => spec.impl();",
        'export const attachAll = (): number => attach({ ref: "host.ping", impl: () => ping() });',
        // a string spelling a guest call in a slot no guest call type types ties nothing
        'export const plain = { ref: "host.pong", impl: () => sameNameElsewhere() };',
      ].join("\n"),
    },
    { entries: [MAIN] },
  );
  expect({
    dead: labels(scan, "dead").filter((label) => label.startsWith(HANDLERS)),
    kept: labels(scan, "kept-by-ruling").filter((label) => label.startsWith(HOST)),
    untied: scan.untiedGuestCalls,
  }).toEqual({
    dead: [`${HANDLERS}:sameNameElsewhere`],
    kept: [`${HOST}:PROXYABLE`, `${HOST}:HostFunctionRef (type)`, `${HOST}:unreadByTheTree`],
    untied: ["HostFunctionRef\thost.pong"],
  });
});
