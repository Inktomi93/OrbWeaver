// A mutable list assigned into a member, `opts.writes = plane.writes`, is the same list the member holds: an element
// a later push through the member adds is an element of the assigned list, so the reads of the list's owner reach it.
// The case is shaped like the global-variable plane: packages/server/src/domain/chat/assembly/macros.ts assigns the
// turn's `writes` sink into kit's `MacroContext.globalVarWrites`, the `{{setglobalvar}}` handler in
// packages/kit/src/macro/registry.ts pushes onto it, and the commit reads the sink. A readonly list member takes no
// push, so a list assigned into one carries nothing back.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const KIT = `${GRAPH_SOURCE}/macro.ts`;
const PLANE = `${GRAPH_SOURCE}/plane.ts`;

test("a push through a member reaches the list assigned into it", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [KIT]: [
      "interface VarWrite { readonly key: string; readonly value: string }",
      "interface SeenWrite { readonly key: string; readonly value: string }",
      "export interface Context { writes?: VarWrite[]; seen?: readonly SeenWrite[] }",
      "export function setVar(ctx: Context, key: string, value: string): string {",
      "  ctx.writes?.push({ key, value });",
      "  return String(ctx.seen?.length);",
      "}",
    ].join("\n"),
    [PLANE]: [
      'import type { Context } from "./macro.ts";',
      'import { setVar } from "./macro.ts";',
      "export interface Plane {",
      "  readonly writes: { readonly key: string; readonly value: string }[];",
      "  readonly seen: { readonly key: string; readonly value: string }[];",
      "}",
      "export function render(plane: Plane): string {",
      "  const opts: Context = {};",
      "  opts.writes = plane.writes;",
      "  opts.seen = plane.seen;",
      '  return setVar(opts, "k", "v");',
      "}",
      "export const commit = (plane: Plane): string => plane.writes.map((w) => w.key + w.value).join() + plane.seen.map((s) => s.key).join();",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => [KIT, PLANE].flatMap((file) => labelsIn(scan, bucket, file).map((label) => `${bucket} ${label}`)))).toEqual([
    "member-untouched SeenWrite.key",
    "member-untouched SeenWrite.value",
  ]);
});
