// A parameter's default value fills the parameter's declared type, as an argument does, so the body's reads through the
// annotation reach the default's own type. The case is shaped like `runArms` in
// packages/server/src/domain/automation/engine/dispatch.ts: a seed constant typed by one intersection with a type
// literal, defaulted into a parameter annotated by a second, equal intersection. A member the parameter's type does not
// name stays judged on its own.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/arms.ts`;

test("a parameter default fills the parameter's declared type", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    [FILE]: [
      "interface Result { readonly done: boolean }",
      "const START: Result & { i: number; j: number } = { i: 0, j: 0, done: false };",
      "export function run(actions: readonly string[], from: Result & { i: number } = START): Result {",
      "  const arm = actions[from.i];",
      "  return arm === undefined ? { done: from.done } : run(actions, { i: from.i + 1, done: false });",
      "}",
    ].join("\n"),
  });
  expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`))).toEqual(["member-write-only START.j"]);
});
