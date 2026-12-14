// A URL builder's call is a request only where its value reaches a request slot (tooling/src/unwired/engine/urls.ts
// `requestsOf`). The search behind that answer shares what it learns across every builder call, and a cycle through
// parameters is the trap: a declaration met while its caller is still open answers no only for now. Here `hop` hands
// its value to `back`, `back` hands it back to `hop`, and only `hop` fetches it, so while the first call's search has
// `hop` open, `back` finds no slot of its own. A later call that enters at `back`, a few hops further, still reaches the
// fetch through `hop`. Sharing `back`'s early no would drop that call.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { editorLineOf } from "../../../tooling/src/floor/typescript/editor-lines.ts";
import { openGraphWorld } from "../../../tooling/src/unwired/engine/build.ts";
import { requestsOf } from "../../../tooling/src/unwired/engine/urls.ts";
import { graphTree, LIB, WORLD } from "./_planted.ts";

// Planted source spells its own template literal; the placeholder sign is interpolated so this file has none in a string.
const DOLLAR = "$";
const FILE = "packages/a/src/cycle.ts";
const CYCLE = [
  "export function path(id: string): string {",
  `  return \`/api/rows/${DOLLAR}{id}\`;`,
  "}",
  "export function hop(u: string): void {",
  "  back(u);",
  "  void fetch(u);",
  "}",
  "export function back(v: string): void {",
  "  hop(v);",
  "}",
  "export function l1(a: string): void {",
  "  l2(a);",
  "}",
  "export function l2(b: string): void {",
  "  l3(b);",
  "}",
  "export function l3(c: string): void {",
  "  back(c);",
  "}",
  'hop(path("first"));',
  'l1(path("second"));',
  "export const label = (id: string): string => path(id).toUpperCase();",
].join("\n");

test("a builder call that reaches a request only through a cycle another call opened first is still a request", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  // the planted world loads the DOM, whose `fetch` is the request
  const dom = [...LIB, "DOM"];
  const root = await plantedTree({
    ...graphTree({ [FILE]: CYCLE }),
    "tsconfig.world-browser.json": plantedTsconfig({ lib: dom, include: [] }),
    [WORLD]: plantedTsconfig({ lib: dom, include: ["../*/src"] }),
  });
  using world = openGraphWorld(root);
  const source = world.source(FILE);
  if (source === undefined) {
    throw new Error(`the planted world holds no ${FILE}`);
  }
  const requested = requestsOf(world, [source], () => true)
    .filter(({ sink }) => sink === "builder")
    .map(({ site }) => editorLineOf(source, site.position));
  // lines from zero: the label call is the control: its value only ends in text, so it is no request
  expect(requested).toEqual([20, 21]);
});

// A fold follows each function once per path, so a cycle ends in a wildcard where the path re-enters it. `b` folded
// inside `a` meets `a` again at once, while `b` folded on its own path first passes through `a`: the two folds of `b`'s
// return differ, so only a fold no cycle cut may be remembered for another path.
const FOLDS = "packages/a/src/folds.ts";
const FOLD_CYCLE = [
  "declare const flag: boolean;",
  'export function a(): string { return b() + "x"; }',
  'export function b(): string { return flag ? a() : "/b"; }',
  "export const sent = fetch(b());",
].join("\n");

test("a fold a cycle cut is not reused on a path the cycle does not cut", { timeout: 120_000 }, async ({ plantedTree }) => {
  const dom = [...LIB, "DOM"];
  const root = await plantedTree({
    ...graphTree({ [FOLDS]: FOLD_CYCLE }),
    "tsconfig.world-browser.json": plantedTsconfig({ lib: dom, include: [] }),
    [WORLD]: plantedTsconfig({ lib: dom, include: ["../*/src"] }),
  });
  using world = openGraphWorld(root);
  const source = world.source(FOLDS);
  if (source === undefined) {
    throw new Error(`the planted world holds no ${FOLDS}`);
  }
  const fetched = requestsOf(world, [source], () => true).filter(({ sink }) => sink === "fetch");
  expect(fetched.map(({ patterns }) => patterns)).toEqual([[[null, "x"], ["/b"]]]);
});
