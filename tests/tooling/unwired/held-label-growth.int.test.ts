// Growth test for the held-name walk (tooling/src/unwired/engine/held.ts) over the real-tree label shape: one
// tagged-template ask reading two fields of a generic row, reached through a chain of pass-through wrapper functions.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { OWNER_CSS_SURFACE } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, LIB, lensRun, WORLD } from "./_planted.ts";

const DOM_LIB = [...LIB, "DOM"];

// A wrapper around a row, two branches per layer: every layer passes its field on to the one below, so the shared
// lower layer is reached through 2^layers property paths.
const labelTree = (size: number): Record<string, string> => {
  const types = [
    "interface Box<T> { readonly left: T; readonly right: T }",
    "type B0 = Row;",
    ...Array.from({ length: size }, (_, at) => `type B${String(at + 1)} = Box<B${String(at)}>;`),
  ];
  const layers = [
    "function read0(row: Row): string { return chatLabelOf(row); }",
    ...Array.from({ length: size }, (_, at) =>
      at === 0
        ? "function read1(box: Box<B0>): string { return read0(box.left) + read0(box.right); }"
        : `function read${String(at + 1)}(box: B${String(at + 1)}): string { return read${String(at)}(box.left) + read${String(at)}(box.right); }`,
    ),
  ];
  return graphTree(
    {
      "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [], jsx: "preserve" }),
      [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src"], jsx: "preserve" }),
      [`${GRAPH_SOURCE}/el.ts`]: "export type El = HTMLElement;",
      [OWNER_CSS_SURFACE]: ["export const OWNER_CSS_SURFACE = [];"].join("\n"),
      "packages/kit/src/css-validate/index.ts": "export function validateThemeCss(text: string): void { void text; }",
      [`${GRAPH_SOURCE}/label.ts`]: [
        'import { validateThemeCss } from "../../kit/src/css-validate/index.ts";',
        "export interface Row { readonly providerId: string; readonly model: string }",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
        "const ownText = (words: TemplateStringsArray, ...parts: readonly unknown[]): string => words.reduce((text, word, at) => `${text}${String(parts[at - 1])}${word}`);",
        'export function chatLabelOf(connection: Pick<Row, "providerId" | "model">): string {',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
        "  return ownText`${connection.providerId} (${connection.model})`;",
        "}",
        ...types,
        ...layers,
        `declare const made: B${String(size)};`,
        `validateThemeCss(read${String(size)}(made));`,
      ].join("\n"),
    },
    { jsx: true },
  );
};

async function askCost(
  plantedTree: (tree: Record<string, string>) => Promise<string>,
  size: number,
): Promise<{ readonly steps: number; readonly asks: number; readonly bounded: number }> {
  const report = await lensRun("dom", await plantedTree(labelTree(size)));
  const scan = report.session.scans.find(({ name }) => name === "dom");
  if (scan === undefined) {
    throw new Error("the dom scan kept no record");
  }
  return { steps: report.counts.steps, asks: scan.steps["held asks"] ?? 0, bounded: report.bounded.length };
}

test("one held ask over a chain of shared generic row wrappers doubles its work with the tree, never multiplies it", {
  timeout: 300_000,
}, async ({ plantedTree }) => {
  const smaller = await askCost(plantedTree, 18);
  const larger = await askCost(plantedTree, 36);
  expect(smaller.asks).toBe(1);
  expect(larger.asks).toBe(1);
  expect(smaller.steps).toBeGreaterThan(0);
  expect(larger.bounded).toBeGreaterThan(0);
  expect(larger.steps).toBeLessThanOrEqual(smaller.steps * 2.5);
});
