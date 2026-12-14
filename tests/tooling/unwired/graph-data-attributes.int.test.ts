// A written data-* member reaches the DOM as an attribute, so it is used where a reader whose read counts reads that
// attribute by name (tooling/src/unwired/scans/dom/dom.ts `attributeReads`): a sheet selector, a selector a product string
// spells, a `dataset` read, an attribute call, or a test's test id lookup. One nothing reads stays sent, and a test's
// read of any other attribute only annotates it.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, JSX_NAMESPACE, LIB, WORLD } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/attributes.tsx`;
const DOM_LIB = [...LIB, "DOM"];
// A browser test runner, installed as the real one is: its page type comes from playwright-core, whose `getByTestId` reads
// a test id.
const RUNNER = "@playwright/test";
const DRIVER = "playwright-core";

test("a written data attribute a counted reader reads by name is used; an unread one is sent", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    {
      "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [], jsx: "preserve" }),
      [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src", "../../tests"], jsx: "preserve" }),
      [`${GRAPH_SOURCE}/jsx-env.ts`]: JSX_NAMESPACE,
      [`${GRAPH_SOURCE}/sheet.css`]: "[data-styled] { color: red; }",
      [`node_modules/${RUNNER}/package.json`]: JSON.stringify({ name: RUNNER, types: "index.d.ts" }),
      [`node_modules/${RUNNER}/index.d.ts`]: `export * from "${DRIVER}";`,
      [`node_modules/${DRIVER}/package.json`]: JSON.stringify({ name: DRIVER, types: "index.d.ts" }),
      [`node_modules/${DRIVER}/index.d.ts`]: "export interface Locator { toString(): string }\nexport interface Page { getByTestId(id: string): Locator }",
      [FILE]: [
        "export interface Props {",
        '  readonly "data-styled"?: string;',
        '  readonly "data-queried"?: string;',
        '  readonly "data-set"?: string;',
        '  readonly "data-called"?: string;',
        '  readonly "data-testid"?: string;',
        '  readonly "data-test-read"?: string;',
        '  readonly "data-unread"?: string;',
        "}",
        "export const Box = (props: Props) => <div {...props} />;",
        "export const all = (): unknown => (",
        '  <Box data-styled="1" data-queried="1" data-set="1" data-called="1" data-testid="box" data-test-read="1" data-unread="1" />',
        ");",
        'export const read = (el: HTMLElement): unknown => [el.querySelector("[data-queried]"), el.dataset.set, el.getAttribute("data-called")];',
      ].join("\n"),
      "tests/a/attributes.test.ts": [
        `import type { Page } from "${RUNNER}";`,
        "declare const page: Page;",
        "declare const el: HTMLElement;",
        'void page.getByTestId("box");',
        'void el.getAttribute("data-test-read");',
      ].join("\n"),
    },
    { jsx: true },
  );
  expect(
    MEMBER_BUCKETS.flatMap((bucket) =>
      scan.analysis[bucket].filter(({ label }) => label.startsWith(FILE)).map(({ label }) => `${bucket} ${label.slice(FILE.length + 1)}`),
    ),
  ).toEqual(["member-sent-only Props.data-test-read", "member-sent-only Props.data-unread"]);
});

// packages/ui/src/lib/overlay-relation.ts: a member keyed `[OVERLAY_RELATION_ATTRIBUTE]` returns the attribute its
// callers spread onto a box, and the ui-audit walker substitutes the constant into the page script it evaluates. The member is the
// attribute its key's literal type names, whatever its source spells.
test("a member keyed by a constant is the data attribute the constant names", { timeout: 120_000 }, async ({ plantedTree }) => {
  const overlay = `${GRAPH_SOURCE}/overlay-relation.ts`;
  const scan = await graphScan(
    plantedTree,
    {
      "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [], jsx: "preserve" }),
      [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src", "../../tooling"], jsx: "preserve" }),
      [`${GRAPH_SOURCE}/jsx-env.ts`]: JSX_NAMESPACE,
      [overlay]: [
        'export const OVERLAY_RELATION_ATTRIBUTE = "data-overlay-relation";',
        'export const UNREAD_RELATION_ATTRIBUTE = "data-unread-relation";',
        'type OverlayRelation = "row-actions-over-body" | "message-controls-over-art";',
        "export function declaresOverlay(relation: OverlayRelation): { readonly [OVERLAY_RELATION_ATTRIBUTE]: OverlayRelation } {",
        "  return { [OVERLAY_RELATION_ATTRIBUTE]: relation };",
        "}",
        "export function declaresUnread(relation: OverlayRelation): { readonly [UNREAD_RELATION_ATTRIBUTE]: OverlayRelation } {",
        "  return { [UNREAD_RELATION_ATTRIBUTE]: relation };",
        "}",
      ].join("\n"),
      [FILE]: [
        'import { declaresOverlay, declaresUnread } from "./overlay-relation.ts";',
        'export const Row = (): unknown => <div {...declaresOverlay("row-actions-over-body")} />;',
        'export const Art = (): unknown => <div {...declaresUnread("message-controls-over-art")} />;',
      ].join("\n"),
      [`node_modules/${RUNNER}/package.json`]: JSON.stringify({ name: RUNNER, types: "index.d.ts" }),
      [`node_modules/${RUNNER}/index.d.ts`]: `export * from "${DRIVER}";`,
      [`node_modules/${DRIVER}/package.json`]: JSON.stringify({ name: DRIVER, types: "index.d.ts" }),
      [`node_modules/${DRIVER}/index.d.ts`]: "export interface Page { evaluate(script: string): Promise<unknown> }",
      "tooling/src/ui-audit/ops/walker/obscured-reach.ts": [
        'import { OVERLAY_RELATION_ATTRIBUTE } from "../../../../../packages/a/src/overlay-relation.ts";',
        `export const WALKER = \`var OVERLAY_RELATION = \${JSON.stringify(OVERLAY_RELATION_ATTRIBUTE)}; el.closest("[" + OVERLAY_RELATION + "]");\`;`,
      ].join("\n"),
      // the walker's fragment runs inside the page script the driver evaluates
      "tooling/src/ui-audit/ops/walker.ts": [
        `import type { Page } from "${RUNNER}";`,
        'import { WALKER } from "./walker/obscured-reach.ts";',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
        "export const collect = (page: Page): Promise<unknown> => page.evaluate(`(() => {${WALKER}})()`);",
      ].join("\n"),
    },
    { jsx: true },
  );
  expect(
    MEMBER_BUCKETS.flatMap((bucket) =>
      scan.analysis[bucket].filter(({ label }) => label.startsWith(overlay)).map(({ label }) => `${bucket} ${label.slice(overlay.length + 1)}`),
    ),
  ).toEqual(["member-sent-only declaresUnread.[UNREAD_RELATION_ATTRIBUTE]"]);
});
