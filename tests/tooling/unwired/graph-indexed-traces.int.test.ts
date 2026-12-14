// A literal key read through a string-indexed type in another file than the hand-off: the read is traced back along
// the receiver's own value, through a platform Map's `get` and a table arrow's parameter the table member's calls fill
// (packages/inference/src/backends/openai-compat/model.ts `TRANSPORTS`), to the origin whose type names the key. Shaped from
// `CacheMarkerPlacement.patches` in packages/inference/src/contract/wire.ts, widened into
// `ReadonlyMap<number, Record<string, unknown>>` by packages/inference/src/backends/openai-compat/chat.ts and read as
// `?.["cacheControl"]` in packages/inference/src/backends/openai-compat/body.ts. A second value widened into the same
// `Record`, a same-named key read off an unrelated value, and a trace the depth cap stops credit nothing.
import { expect, test } from "@orb/testkit/tooling";
import { DEPTH_CAP } from "../../../tooling/src/unwired/engine/values.ts";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const PLACE = `${GRAPH_SOURCE}/place.ts`;
const CALL = `${GRAPH_SOURCE}/call.ts`;
const BODY = `${GRAPH_SOURCE}/body.ts`;
const STASH = `${GRAPH_SOURCE}/stash.ts`;
const DEEP = `${GRAPH_SOURCE}/deep.ts`;

// One more call through its returns than the trace may enter.
const WIDE = "ReadonlyMap<number, Record<string, unknown>>";
const DEEP_CHAIN = Array.from({ length: DEPTH_CAP + 1 }, (_, at) =>
  at === 0
    ? `function deep0(): ${WIDE} { const held: DeepPlaced = { patches: new Map([[0, { cacheControl: "d" }]]) }; return held.patches; }`
    : `function deep${String(at)}(): ${WIDE} { return deep${String(at - 1)}(); }`,
);

test("a string-key read credits only the origin its receiver's own trace reaches", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [PLACE]: [
      "export interface Placed { readonly patches: Map<number, { readonly cacheControl: string; readonly spare: string }> }",
      "export function place(): Placed {",
      "  const patches: Placed['patches'] = new Map();",
      '  patches.set(0, { cacheControl: "c", spare: "s" });',
      "  return { patches };",
      "}",
    ].join("\n"),
    [CALL]: [
      'import { place } from "./place.ts";',
      "export interface Call { readonly markers: ReadonlyMap<number, Record<string, unknown>> }",
      "export function call(): Call {",
      "  const placed = place();",
      "  return { markers: placed.patches };",
      "}",
    ].join("\n"),
    [STASH]: [
      "export interface Spare { readonly cacheControl: string }",
      "export interface Stash { readonly markers: ReadonlyMap<number, Record<string, unknown>> }",
      "export function stash(): Stash {",
      "  const spares = new Map<number, Spare>();",
      '  spares.set(0, { cacheControl: "x" });',
      "  return { markers: spares };",
      "}",
    ].join("\n"),
    [DEEP]: [
      "export interface DeepPlaced { readonly patches: Map<number, { readonly cacheControl: string }> }",
      ...DEEP_CHAIN,
      `export function deepCall(): { readonly markers: ${WIDE} } { return { markers: deep${String(DEPTH_CAP)}() }; }`,
    ].join("\n"),
    [BODY]: [
      'import { call } from "./call.ts";',
      'import type { Call } from "./call.ts";',
      'import { deepCall } from "./deep.ts";',
      'import { stash } from "./stash.ts";',
      'function apply(args: Call, index: number): unknown { return args.markers.get(index)?.["cacheControl"]; }',
      'function parsed(text: string): unknown { const raw = JSON.parse(text) as Record<string, unknown>; return raw["cacheControl"]; }',
      "interface Transport { readonly language: (args: Call) => unknown }",
      'const TRANSPORTS: Readonly<Record<"chat", Transport>> = { chat: { language: (args) => apply(args, 0) } };',
      "function deliver(args: { readonly made: Call }): unknown { const { made } = args; return TRANSPORTS.chat.language(made); }",
      'export function send(text: string): readonly unknown[] { const made = call(); return [deliver({ made }), parsed(text), stash().markers.size, deepCall().markers.get(0)?.["cacheControl"]]; }',
    ].join("\n"),
  });
  const rows = [PLACE, STASH, DEEP].flatMap((file) => MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, file).map((label) => `${bucket} ${label}`)));
  expect(rows).toEqual(["member-sent-only Placed.patches.spare", "member-sent-only Spare.cacheControl", "member-write-only DeepPlaced.patches.cacheControl"]);
});
