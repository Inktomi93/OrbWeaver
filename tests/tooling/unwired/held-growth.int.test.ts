// Growth test for the held-name walk (tooling/src/unwired/engine/held.ts): one ask over a cycle that doubles in length
// keeps its work linear in the cycle.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import type { DomReport } from "../../../tooling/src/unwired/index.ts";
import { OWNER_CSS_SURFACE } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, LIB, lensRun, WORLD } from "./_planted.ts";

const DOM_LIB = [...LIB, "DOM"];
const SHEET = `${GRAPH_SOURCE}/hooks.css`;
const owner = (lines: readonly string[]): string => [...lines, "export const OWNER_CSS_SURFACE = [];"].join("\n");

const cycleTree = (size: number): Record<string, string> => {
  const file = `${GRAPH_SOURCE}/cycle.ts`;
  const funcs = Array.from(
    { length: size },
    (_, at) => `function c${String(at)}(): string { return cond ? "data-c${String(at)}" : c${String((at + 1) % size)}(); }`,
  );
  return graphTree(
    {
      "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [], jsx: "preserve" }),
      [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src"], jsx: "preserve" }),
      [`${GRAPH_SOURCE}/el.ts`]: "export type El = HTMLElement;",
      [OWNER_CSS_SURFACE]: owner([]),
      [SHEET]: "[data-c0] { color: red; }",
      [file]: [
        'import type { El } from "./el.ts";',
        "declare const cond: boolean;",
        ...funcs,
        "export function stamp(el: El): void {",
        '  el.setAttribute(c0(), "");',
        "}",
      ].join("\n"),
    },
    { jsx: true },
  );
};

async function steps(plantedTree: (tree: Record<string, string>) => Promise<string>, size: number): Promise<number> {
  const report: DomReport = await lensRun("dom", await plantedTree(cycleTree(size)));
  return report.counts.steps;
}

test("one ask over a cycle doubles its work with the cycle's length", { timeout: 300_000 }, async ({ plantedTree }) => {
  const one = await steps(plantedTree, 32);
  const two = await steps(plantedTree, 64);
  expect(one).toBeGreaterThan(0);
  expect(two).toBeLessThanOrEqual(one * 2.5);
});
