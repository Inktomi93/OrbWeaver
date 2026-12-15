// The DOM-hook pass (tooling/src/unwired/scans/dom/dom.ts header): a sheet selector nothing writes, a data-* attribute
// nothing reads and a test id no lookup names are reported; a name held in a constant, a table, a list or a parameter is
// followed through the checker to the attribute site it reaches; sealed, dependency-spelled and owner-published names are
// not dead; a snap read counts as the product's, a read in tests or other tooling only annotates a product hook, save a
// test's read of a test id; a whole data-*
// string no site reaches is listed as unresolved and keeps its name out of every bucket. The pass reads source, so it
// refuses a dump.

import { join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { EXIT } from "../../../tooling/src/floor/cli/exit-contract.ts";
import type { DomReport, Unresolved } from "../../../tooling/src/unwired/index.ts";
import { OWNER_CSS_SURFACE } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphTree, JSX_NAMESPACE, LIB, lensRun, NODE_TYPES, WORLD } from "./_planted.ts";

const SHEET = `${GRAPH_SOURCE}/hooks.css`;
const TIMEOUT = { timeout: 120_000 };
// A ceiling on the (node, position) answers one diamond level may cost: the memo answers each level's calls once.
const STEPS_PER_LEVEL = 4;
// The steps the trace reader's scan takes with its walk bounded per node: about 8,200 today.
const TRACE_STEPS = 20_000;
// The steps the field-path ring's scan takes with its texts bounded and its asks paged: about 5,000 today, and about
// 23,000 when every ask runs in one batch.
const RING_STEPS = 10_000;
// A ceiling on the values the sink reach steps from for one more sink whose path names a value it already walked: its
// path, its content and the content's substitution.
const VALUES_PER_SINK = 4;
// A ceiling on the (node, position) answers one list element may cost.
const STEPS_PER_LIST = 8;

// The element the planted code writes and reads through: the DOM library's own, since an attribute call counts only
// when its method resolves there.
const ELEMENT = "export type El = HTMLElement;";
const DOM_LIB = [...LIB, "DOM"];

// A browser test runner, installed as the real one is: its page and locator types come from playwright-core, which
// declares the in-page `evaluate` family, and its `getByTestId` and `toHaveAttribute` read hooks.
const RUNNER = "@playwright/test";
const DRIVER = "playwright-core";
const DRIVER_TYPES = [
  "export interface Locator {",
  "  evaluate<A>(fn: (element: HTMLElement, arg: A) => unknown, arg: A): Promise<unknown>;",
  "}",
  "export interface Page {",
  "  getByTestId(id: string): Locator;",
  "  locator(selector: string): Locator;",
  "  evaluate<A>(fn: (arg: A) => unknown, arg: A): Promise<unknown>;",
  "  evaluate(script: string): Promise<unknown>;",
  "  addInitScript(script: string | { content?: string; path?: string }): Promise<void>;",
  "}",
  "export interface CDPSession {",
  "  send(method: string, params?: object): Promise<unknown>;",
  "}",
].join("\n");
const MATCHERS = "playwright";
const MATCHER_TYPES = [
  `import type { Locator } from "${DRIVER}";`,
  "export declare function expect(locator: Locator): { toHaveAttribute(name: string): Promise<void> };",
].join("\n");
const RUNNER_TYPES = [`export * from "${DRIVER}";`, `export * from "${MATCHERS}";`].join("\n");

const owner = (lines: readonly string[]): string => [...lines, "export const OWNER_CSS_SURFACE = [];"].join("\n");

// Every case runs its held asks forward and reversed and gets the same answers: no answer may depend on the asks that
// ran before it.
async function dom(plantedTree: (tree: Record<string, string>) => Promise<string>, files: Readonly<Record<string, string>>): ReturnType<typeof lensRun<"dom">> {
  const root = await domRoot(plantedTree, files);
  const forward = await lensRun("dom", root);
  const reversed = await lensRun("dom", root, { options: { profile: null, askOrder: "reversed" } });
  expect(answersOf(reversed)).toEqual(answersOf(forward));
  return forward;
}

const answersOf = ({ buckets, rows, unresolved, bounded }: DomReport): Pick<DomReport, "buckets" | "rows" | "unresolved" | "bounded"> => ({
  buckets,
  rows,
  unresolved,
  bounded,
});

async function domRoot(plantedTree: (tree: Record<string, string>) => Promise<string>, files: Readonly<Record<string, string>>): Promise<string> {
  return await plantedTree(
    graphTree(
      {
        // The merged program takes its options from the browser world's config.
        "tsconfig.world-browser.json": plantedTsconfig({ lib: DOM_LIB, include: [], jsx: "preserve" }),
        [WORLD]: plantedTsconfig({ lib: DOM_LIB, include: ["../*/src", "../../tests", "../../tooling"], jsx: "preserve" }),
        [`${GRAPH_SOURCE}/jsx-env.ts`]: JSX_NAMESPACE,
        [`${GRAPH_SOURCE}/el.ts`]: ELEMENT,
        [`node_modules/${RUNNER}/package.json`]: JSON.stringify({ name: RUNNER, types: "index.d.ts" }),
        [`node_modules/${RUNNER}/index.d.ts`]: RUNNER_TYPES,
        [`node_modules/${DRIVER}/package.json`]: JSON.stringify({ name: DRIVER, types: "index.d.ts" }),
        [`node_modules/${DRIVER}/index.d.ts`]: DRIVER_TYPES,
        [`node_modules/${MATCHERS}/package.json`]: JSON.stringify({ name: MATCHERS, types: "index.d.ts" }),
        [`node_modules/${MATCHERS}/index.d.ts`]: MATCHER_TYPES,
        [OWNER_CSS_SURFACE]: owner([]),
        ...files,
      },
      { jsx: true },
    ),
  );
}

// Where each unresolved mention sits; its reason is the pass's own wording, which a case does not pin.
const placed = (rows: readonly Unresolved[]): readonly Omit<Unresolved, "why">[] => rows.map(({ text, at, world }) => ({ text, at, world }));

const names = (rows: readonly string[]): readonly string[] => rows.map((row) => row.slice(0, row.indexOf(" ")));

test("a class selector no product string writes is reported; a sealed, dependency-spelled or owner-published one is not", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]:
      ".live { color: red; } .dead { color: red; } .pre-sm { color: red; } .cm-line { color: red; } .lib-skin { color: red; } .shell-grid { color: red; }",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
    [`${GRAPH_SOURCE}/box.ts`]: ['export const box = "flex live";', "export const sized = (size: string): string => `pre-${size}`;"].join("\n"),
    [OWNER_CSS_SURFACE]: owner(['export const OWNER_CSS_SHELL_CLASSES = ["shell-grid"] as const;']),
    "packages/a/node_modules/skin-lib/package.json": JSON.stringify({ name: "skin-lib", main: "index.js" }),
    "packages/a/node_modules/skin-lib/index.js": 'export const skin = "lib-skin";',
  });
  expect(report.buckets["css-class-unwritten"]).toEqual([`${SHEET}:.dead`]);
  expect(report.buckets["css-class-owner-css-only"]).toEqual([`${SHEET}:.shell-grid`]);
});

// The dependency read ends only once every unwritten name is spelled: each of two packages spells one name, so a read
// that stops a name early leaves the second package's name reported.
test("each name some dependency spells is kept, however many dependency files spell them", TIMEOUT, async ({ plantedTree }) => {
  const libs = (packages: readonly string[]): Record<string, string> =>
    Object.fromEntries(
      packages.flatMap((name) => [
        [`packages/a/node_modules/${name}-lib/package.json`, JSON.stringify({ name: `${name}-lib`, main: "index.js" })],
        [`packages/a/node_modules/${name}-lib/index.js`, `export const skin = "${name}-skin";`],
      ]),
    );
  const sheet = { [SHEET]: ".first-skin { color: red; } .second-skin { color: red; }" };
  const both = await dom(plantedTree, { ...sheet, ...libs(["first", "second"]) });
  expect(both.buckets["css-class-unwritten"]).toEqual([]);
  expect(both.counts.dependencyFiles).toBe(2);
  // the control: with the second package gone, its name is reported
  const one = await dom(plantedTree, { ...sheet, ...libs(["first"]) });
  expect(one.buckets["css-class-unwritten"]).toEqual([`${SHEET}:.second-skin`]);
});

test("an attribute selector is written through a constant, an import, a table, a list, a template head and a parameter", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: [
      "[data-dead] { color: red; }",
      "[data-held] { color: red; }",
      "[data-imported] { color: red; }",
      "[data-table-flip] { color: red; }",
      "[data-listed] { color: red; }",
      "[data-theme-motion] { color: red; }",
      "[data-helper] { color: red; }",
      "[data-base-ui-open] { color: red; }",
      "[data-streamy] { color: red; }",
    ].join("\n"),
    [`${GRAPH_SOURCE}/names.ts`]: 'export const IMPORTED = "data-imported";',
    [`${GRAPH_SOURCE}/stamp.ts`]: [
      'import type { El } from "./el.ts";',
      'import { IMPORTED } from "./names.ts";',
      'const HELD = "data-held";',
      'const TABLE = { a: { flip: "data-table-flip" }, b: { flip: "data-other-flip" } };',
      'const LISTED = ["data-listed"] as const;',
      'const PREFIX = "data-theme-";',
      "const mark = (el: El, name: string): void => {",
      "  el.toggleAttribute(name, true);",
      "};",
      "export function stamp(el: El, which: keyof typeof TABLE, key: string): void {",
      '  el.setAttribute(HELD, "");',
      '  el.setAttribute(IMPORTED, "");',
      '  el.setAttribute(TABLE[which].flip, "");',
      "  for (const name of LISTED) {",
      '    el.setAttribute(name, "");',
      "  }",
      `  el.setAttribute(\`\${PREFIX}\${key}\`, "on");`,
      '  mark(el, "data-helper");',
      "}",
    ].join("\n"),
    "packages/a/node_modules/stream-lib/package.json": JSON.stringify({ name: "stream-lib", main: "index.js" }),
    "packages/a/node_modules/stream-lib/index.js": 'export const stamp = (el) => el.setAttribute("data-streamy", "");',
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
  // The template's wide part leaves its name open: it writes what its head starts, and is listed.
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the expected text is the planted template's source.
  expect(placed(report.unresolved)).toEqual([{ text: "`${PREFIX}${key}`", at: `${GRAPH_SOURCE}/stamp.ts:17`, world: "product" }]);
});

test("a selector value no write can hold is reported; a value a wide prop writes is any value", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: '[data-state="open"] { color: red; } [data-state="gone"] { color: red; } [data-tone="calm"] { color: red; }',
    [`${GRAPH_SOURCE}/row.tsx`]:
      'export const Row = ({ open, tone }: { open: boolean; tone: string }) => <div data-state={open ? "open" : "shut"} data-tone={tone} />;',
  });
  expect(report.buckets["css-attr-value-unwritten"]).toEqual([`${SHEET}:[data-state=gone]`]);
});

// A write's value is judged by its type alone, read once per write with no follow: a literal union is exactly its
// members, and a value outside it is dead however the prop is fed.
test("a selector value outside a literal-union prop's members is reported", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: '[data-chip-hue="calm"] { color: red; } [data-chip-hue="cold"] { color: red; }',
    [`${GRAPH_SOURCE}/chip.tsx`]: [
      'type Hue = "calm" | "warm";',
      "export const Chip = ({ hue }: { hue: Hue }) => <div data-chip-hue={hue} />;",
      'export const chip = <Chip hue="warm" />;',
    ].join("\n"),
  });
  expect(report.buckets["css-attr-value-unwritten"]).toEqual([`${SHEET}:[data-chip-hue=cold]`]);
});

test("a written data-* attribute no product or snap read reaches is reported, a test or other tooling read annotated", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-styled] { color: red; }",
    [OWNER_CSS_SURFACE]: owner(['export const OWNER_CSS_APPEARANCE_ATTRIBUTES = [{ "name": "data-theme-grain", "values": ["on"] }] as const;']),
    [`${GRAPH_SOURCE}/marks.tsx`]: [
      'import type { El } from "./el.ts";',
      'const READ = "data-held-read";',
      'const SELECTED = "data-selected";',
      "export const Marks = () => (",
      '  <div data-orphan="x" data-styled data-held-read="1" data-selected data-asserted data-variant data-dataset-read data-theme-grain="on" data-base-ui-x data-snapped data-driven data-lookalike className="data-variant:flex" />',
      ");",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "export const read = (el: El): unknown => [el.getAttribute(READ), el.querySelector(`[${SELECTED}]`), el.dataset.datasetRead];",
    ].join("\n"),
    "tests/a/marks.test.ts": [
      `import { expect, type Locator } from "${RUNNER}";`,
      "declare const row: Locator;",
      "declare const el: HTMLElement;",
      'void expect(row).toHaveAttribute("data-asserted");',
      'el.setAttribute("data-test-only", "");',
      // A matcher of our own spelled like the runner's reads nothing.
      "declare const lookalike: { toHaveAttribute(name: string): void };",
      'lookalike.toHaveAttribute("data-lookalike");',
    ].join("\n"),
    "tooling/src/snap/drive.ts": [
      'import type { El } from "../../../packages/a/src/el.ts";',
      'export const driven = (el: El): string | null => el.getAttribute("data-driven");',
    ].join("\n"),
    "tooling/src/probe.ts": [
      'import type { El } from "../../packages/a/src/el.ts";',
      'export const snapped = (el: El): string | null => el.getAttribute("data-snapped");',
    ].join("\n"),
  });
  const at = `${GRAPH_SOURCE}/marks.tsx:5`;
  expect(report.buckets["dom-attr-unread"]).toEqual([
    `data-asserted ${at} read by tests`,
    `data-lookalike ${at}`,
    `data-orphan ${at}`,
    `data-snapped ${at} read by tooling`,
  ]);
  expect(names(report.buckets["dom-attr-owner-css-only"])).toEqual(["data-theme-grain"]);
});

// D357: a ui-audit page script runs in the real app, as snap's do, and names an attribute by substituting the product's
// constant into its source. The same template under other tooling is no page script and reads nothing, and neither is
// a ui-audit template whose text no in-page call runs: it runs in Node.
test("a ui-audit page script that substitutes an attribute's name reads it; the same template elsewhere reads nothing", TIMEOUT, async ({ plantedTree }) => {
  const script = (name: string): string =>
    [
      `import type { Page } from "${RUNNER}";`,
      `export const SCRIPT = \`var NAME = \${JSON.stringify(${name})}; root.closest("[" + NAME + "]");\`;`,
      "export const run = (page: Page): Promise<unknown> => page.evaluate(SCRIPT);",
    ].join("\n");
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/marks.tsx`]: [
      'export const AUDITED = "data-audited";',
      'export const PROBED = "data-probed";',
      'export const BUILT = "data-built";',
      'export const LOGGED = "data-logged";',
      "export const Marks = () => <div {...{ [AUDITED]: 1, [PROBED]: 1, [BUILT]: 1, [LOGGED]: 1 }} />;",
    ].join("\n"),
    "tooling/src/ui-audit/ops/walker.ts": ['import { AUDITED } from "../../../../packages/a/src/marks.tsx";', script("AUDITED")].join("\n"),
    "tooling/src/probe-script.ts": ['import { PROBED } from "../../packages/a/src/marks.tsx";', script("PROBED")].join("\n"),
    // the script reaches the driver through a builder's return and a runner's parameter
    "tooling/src/ui-audit/ops/built.ts": [
      `import type { Page } from "${RUNNER}";`,
      'import { BUILT } from "../../../../packages/a/src/marks.tsx";',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "const built = (name: string): string => `root.closest(${JSON.stringify(name)})`;",
      "const runScript = (page: Page, source: string): Promise<unknown> => page.evaluate(source);",
      "export const go = (page: Page): Promise<unknown> => runScript(page, built(BUILT));",
    ].join("\n"),
    "tooling/src/ui-audit/ops/log.ts": [
      'import { LOGGED } from "../../../../packages/a/src/marks.tsx";',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "export const logged = (count: number): string => `${String(count)} rows carry ${JSON.stringify(LOGGED)}`;",
    ].join("\n"),
  });
  expect(report.buckets["dom-attr-unread"]).toEqual([`data-logged ${GRAPH_SOURCE}/marks.tsx:5`, `data-probed ${GRAPH_SOURCE}/marks.tsx:5`]);
});

test(
  "a plain test id no test lookup names is reported; one a test reaches through a table is read, a tooling lookup annotated",
  TIMEOUT,
  async ({ plantedTree }) => {
    const report = await dom(plantedTree, {
      [`${GRAPH_SOURCE}/ids.ts`]: 'export const IDS = { found: "found" };',
      // a test id a constant holds is judged one by one, as a literal one is
      [`${GRAPH_SOURCE}/held-ids.tsx`]:
        'const ORPHAN = "held-lonely";\nconst FOUND = "held-found";\nexport const Held = () => [<div data-testid={ORPHAN} />, <div data-testid={FOUND} />];',
      [`${GRAPH_SOURCE}/rows.tsx`]:
        'export const Rows = () => [<div data-testid="lonely" />, <div data-testid="found" />, <div data-testid="selected" />, <div data-testid="snapped" />, <div data-testid="driven" />, <div data-testid="twin" />];',
      "tests/a/rows.test.ts": [
        'import { IDS } from "../../packages/a/src/ids.ts";',
        `import type { Page } from "${RUNNER}";`,
        "declare const page: Page;",
        "page.getByTestId(IDS.found);",
        // A lookup of our own spelled like the runner's names no test id.
        "declare const own: { getByTestId(id: string): unknown };",
        'own.getByTestId("twin");',
        'page.getByTestId("held-found");',
        "page.locator('[data-testid=\"selected\"]');",
      ].join("\n"),
      "tooling/src/snap/ids.ts": [`import type { Page } from "${RUNNER}";`, "declare const page: Page;", 'page.getByTestId("driven");'].join("\n"),
      "tooling/src/snap.ts": [`import type { Page } from "${RUNNER}";`, "declare const page: Page;", 'page.getByTestId("snapped");'].join("\n"),
    });
    const at = `${GRAPH_SOURCE}/rows.tsx:1`;
    expect(report.buckets["dom-value-unread"]).toEqual([
      `data-testid=held-lonely ${GRAPH_SOURCE}/held-ids.tsx:3`,
      `data-testid=lonely ${at}`,
      `data-testid=snapped ${at} read by tooling`,
    ]);
    // The look-alike lookup reads nothing: its argument is only a string equal to a test id, listed unresolved.
    expect(placed(report.unresolved)).toEqual([{ text: "twin", at: "tests/a/rows.test.ts:6", world: "tests" }]);
  },
);

test(
  "a whole data-* string no site reaches and a site whose name no hop resolves are listed; only a product mention keeps a name out",
  TIMEOUT,
  async ({ plantedTree }) => {
    const report = await dom(plantedTree, {
      [SHEET]: "[data-stray] { color: red; } [data-dead] { color: red; } [data-tooling-named] { color: red; }",
      [`${GRAPH_SOURCE}/stray.ts`]: [
        'import type { El } from "./el.ts";',
        'export const NAMES = { stray: "data-stray" };',
        "export function wide(el: El, name: string): void {",
        '  el.setAttribute(name, "");',
        "}",
        "export const bag = (key: string): Record<string, number> => ({ [key]: 1 });",
      ].join("\n"),
      "tests/a/set.test.ts": ["declare const el: HTMLElement;", 'el.setAttribute("data-test-set", "");'].join("\n"),
      "tooling/src/named.ts": 'export const NAMED = ["data-tooling-named"];',
    });
    expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`, `${SHEET}:[data-tooling-named]`]);
    expect(placed(report.unresolved)).toEqual([
      { text: "data-stray", at: `${GRAPH_SOURCE}/stray.ts:2`, world: "product" },
      { text: "name", at: `${GRAPH_SOURCE}/stray.ts:4`, world: "product" },
      { text: "data-tooling-named", at: "tooling/src/named.ts:1", world: "tooling" },
    ]);
  },
);

test("an attribute call or a dataset use inside script source a string holds is a site", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-script-written] { color: red; }",
    [`${GRAPH_SOURCE}/frame.ts`]: [
      "export const FRAME_SCRIPT =",
      `  'var root=document.documentElement;if(root.hasAttribute("data-in-script")){root.setAttribute("data-script-written","");}var s=root.dataset.scriptSet;';`,
      'export const PROSE = "the frame stamps data-in-prose";',
    ].join("\n"),
    [`${GRAPH_SOURCE}/marks.tsx`]: "export const Marks = () => <div data-in-script data-script-set data-in-prose />;",
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([]);
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-in-prose"]);
});

test("a name is followed through a call's returns, a mapped table's field and a Map's get", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-chan-alpha] { color: red; } [data-chan-gamma] { color: red; }",
    [`${GRAPH_SOURCE}/channel.tsx`]: [
      'import type { El } from "./el.ts";',
      "interface Row {",
      "  readonly key: string;",
      "  readonly name: string;",
      "}",
      'const PREFIX = "data-chan-";',
      'const KEYS = ["alpha", "beta"];',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "const ROWS: readonly Row[] = KEYS.flatMap((key): Row[] => [{ key, name: `${PREFIX}${key}` }]);",
      "const BY_KEY = new Map(ROWS.map((row) => [row.key, row]));",
      'const returned = (): string => "data-returned";',
      "export function write(el: El): void {",
      "  for (const row of ROWS) {",
      '    el.setAttribute(row.name, "");',
      "  }",
      "}",
      "export const clear = (el: El, key: string): void => {",
      '  el.removeAttribute(BY_KEY.get(key)?.name ?? "");',
      "};",
      "export const read = (el: El): string | null => el.getAttribute(returned());",
      "export const Returned = () => <div data-returned />;",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-chan-gamma]`]);
  expect(report.buckets["dom-attr-unread"]).toEqual([]);
  expect(placed(report.unresolved)).toEqual([]);
});

test("a name is followed through a destructured tuple and a list method's callback element", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: '[data-cb-flip] { color: red; } [data-tuple-name="on"] { color: red; } [data-tuple-name="off"] { color: red; }',
    [`${GRAPH_SOURCE}/arms.ts`]: [
      'import type { El } from "./el.ts";',
      "interface Flip {",
      "  readonly flip: string;",
      "}",
      'const FLIPS: readonly Flip[] = [{ flip: "data-cb-flip" }];',
      'const PAIRS: readonly (readonly [string, string])[] = [["data-tuple-name", "on"]];',
      "export function stamp(el: El): unknown {",
      '  FLIPS.forEach((arm) => el.setAttribute(arm.flip, ""));',
      "  for (const [name, value] of PAIRS) {",
      "    el.setAttribute(name, value);",
      "  }",
      "  return PAIRS.map(([name]) => el.getAttribute(name));",
      "}",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([]);
  // the value is read by its type alone, and the tuple's type holds any string
  expect(report.buckets["css-attr-value-unwritten"]).toEqual([]);
  expect(placed(report.unresolved)).toEqual([]);
});

test("a read of snap's or ui-facts' attribute model by name reads that attribute; a look-alike record does not", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    "tooling/src/snap/ops/appearance-invariant-dom.ts":
      "export interface AppearanceElementFacts {\n  readonly attributes: Readonly<Record<string, string | null>>;\n}",
    "tooling/src/snap/ops/checks.ts": [
      'import type { AppearanceElementFacts } from "./appearance-invariant-dom.ts";',
      "function attr(facts: AppearanceElementFacts, name: string): string | null {",
      "  return facts.attributes[name] ?? null;",
      "}",
      'export const density = (facts: AppearanceElementFacts): string | null => attr(facts, "data-snap-model");',
    ].join("\n"),
    "tooling/src/eslint/ui-classes/source.ts": [
      "export interface Elem {\n  readonly attrs: ReadonlyMap<string, unknown>;\n}",
      // The model's member typed by a lookup of our own: its `has` is no collection's, so it reads no attribute.
      "export interface Other {\n  readonly attrs: { has(name: string): boolean };\n}",
    ].join("\n"),
    "tooling/src/ui-facts/cohorts.ts": [
      'import type { Elem, Other } from "../eslint/ui-classes/source.ts";',
      'export const shell = (elem: Elem): boolean => elem.attrs.has("data-facts-model");',
      'export const near = (other: Other): boolean => other.attrs.has("data-facts-lookalike");',
    ].join("\n"),
    [`${GRAPH_SOURCE}/models.tsx`]: [
      "const bag: { readonly attributes: Readonly<Record<string, string>> } = { attributes: {} };",
      'export const other = bag.attributes["data-not-model"];',
      "export const Models = () => <div data-snap-model data-facts-model data-facts-lookalike data-not-model />;",
    ].join("\n"),
  });
  // A look-alike record's key names a property, not an attribute read, so its hook stays unread.
  expect(report.buckets["dom-attr-unread"]).toEqual([
    `data-facts-lookalike ${GRAPH_SOURCE}/models.tsx:3`,
    `data-facts-model ${GRAPH_SOURCE}/models.tsx:3 read by tooling`,
    `data-not-model ${GRAPH_SOURCE}/models.tsx:3`,
  ]);
  // The look-alike lookup is no site, so its name is a whole data-* string no site reaches.
  expect(placed(report.unresolved)).toEqual([{ text: "data-facts-lookalike", at: "tooling/src/ui-facts/cohorts.ts:3", world: "tooling" }]);
});

test("a table a flatMap builds holds the rows its callback returns, past a branch that returns none", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-flat-alpha] { color: red; }",
    [`${GRAPH_SOURCE}/flat.ts`]: [
      'import type { El } from "./el.ts";',
      "interface Row {",
      "  readonly name: string;",
      "}",
      'const MANIFEST = { alpha: { kind: "attribute" }, beta: { kind: "none" } } as const;',
      "type Key = keyof typeof MANIFEST;",
      "const lower = (key: string): string => key.toLowerCase();",
      "const ROWS: readonly Row[] = (Object.keys(MANIFEST) as Key[]).flatMap((key): Row[] => {",
      '  if (MANIFEST[key].kind === "none") {',
      "    return [];",
      "  }",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "  return [{ name: `data-flat-${lower(key)}` }];",
      "});",
      "export function write(el: El): void {",
      "  for (const row of ROWS) {",
      '    el.setAttribute(row.name, "");',
      "  }",
      "}",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([]);
  // `lower()` is wide, so the write names only its head, and is listed.
  expect(placed(report.unresolved)).toEqual([{ text: "row.name", at: `${GRAPH_SOURCE}/flat.ts:16`, world: "product" }]);
});

test("a name is followed through Object.entries values and a reader a record holds, called through the record", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/observables.tsx`]: [
      'import type { El } from "./el.ts";',
      'type Read = "attribute" | "text";',
      "interface Observable {",
      "  readonly read: Read;",
      "  readonly signals: readonly string[];",
      "}",
      'const observe = (signal: string): Observable => ({ read: "attribute", signals: [signal] });',
      "const OBSERVABLES = {",
      '  seed: { read: "attribute", signals: ["data-obs-seed"] },',
      '  made: observe("data-obs-made"),',
      "} satisfies Record<string, Observable>;",
      "const READERS: Record<Read, (el: El, signal: string) => string | null> = {",
      "  attribute: (el, signal) => el.getAttribute(signal),",
      "  text: () => null,",
      "};",
      "export function capture(el: El): void {",
      "  for (const [, observable] of Object.entries(OBSERVABLES)) {",
      "    for (const signal of observable.signals) {",
      "      READERS[observable.read](el, signal);",
      "    }",
      "  }",
      "}",
      "export const Seen = () => <div data-obs-seed data-obs-made data-obs-lost />;",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-obs-lost"]);
});

test(
  "an observer's attributeFilter and a record's attributeName compare read the names they hold, and same-named members of ours hold none",
  TIMEOUT,
  async ({ plantedTree }) => {
    const report = await dom(plantedTree, {
      [`${GRAPH_SOURCE}/watch.tsx`]: [
        "interface Options {",
        "  readonly attributeFilter: readonly string[];",
        "}",
        "interface Mutation {",
        "  readonly attributeName: string | null;",
        "}",
        'const MOVING: string[] = ["data-watch-moving"];',
        'export const options = (): MutationObserverInit => { const attributeFilter = [...MOVING, "style"]; return { attributes: true, attributeFilter }; };',
        'export const literal: MutationObserverInit = { attributes: true, attributeFilter: ["data-watch-literal"] };',
        'export const flipped = (record: MutationRecord): boolean => record.attributeName === "data-watch-compared";',
        "export const watched = (names: string[]): MutationObserverInit => ({ attributeFilter: names });",
        "export const changed = (record: MutationRecord, name: string): boolean => record.attributeName === name;",
        "export const ours = (names: string[]): Options => ({ attributeFilter: names });",
        "export const mine = (record: Mutation, name: string): boolean => record.attributeName === name;",
        "export const Watched = () => <div data-watch-moving data-watch-literal data-watch-compared data-watch-none />;",
      ].join("\n"),
    });
    expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-watch-none"]);
    // a name the platform's filter or record holds that no literal reaches is unresolved; our own same-named members hold none
    expect(placed(report.unresolved)).toEqual([
      { text: "names", at: `${GRAPH_SOURCE}/watch.tsx:11`, world: "product" },
      { text: "name", at: `${GRAPH_SOURCE}/watch.tsx:12`, world: "product" },
    ]);
  },
);

test("a callback a browser driver runs in the page holds the argument the driver hands it", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/marked.tsx`]: "export const Marked = () => <div data-page-mark data-element-mark data-own-mark />;",
    "tests/a/driver.ts": [
      'import type { El } from "../../packages/a/src/el.ts";',
      `import type { Locator, Page } from "${RUNNER}";`,
      'const PAGE_MARK = "data-page-mark";',
      'const ELEMENT_MARK = "data-element-mark";',
      'const OWN_MARK = "data-own-mark";',
      "interface Sandbox { evaluate<A>(fn: (arg: A) => unknown, arg: A): Promise<unknown> }",
      "export async function marks(page: Page, locator: Locator, root: El, sandbox: Sandbox): Promise<void> {",
      "  await page.evaluate((key) => root.getAttribute(key), PAGE_MARK);",
      "  await locator.evaluate((element, attribute) => element.removeAttribute(attribute), ELEMENT_MARK);",
      "  await sandbox.evaluate((key) => root.getAttribute(key), OWN_MARK);",
      "}",
    ].join("\n"),
  });
  expect(report.buckets["dom-attr-unread"]).toEqual([
    `data-element-mark ${GRAPH_SOURCE}/marked.tsx:1 read by tests`,
    `data-own-mark ${GRAPH_SOURCE}/marked.tsx:1`,
    `data-page-mark ${GRAPH_SOURCE}/marked.tsx:1 read by tests`,
  ]);
  // our own same-named `evaluate` runs nothing in the page, so its callback's parameter holds no name the driver hands
  expect(placed(report.unresolved)).toEqual([
    { text: "key", at: "tests/a/driver.ts:10", world: "tests" },
    { text: "data-own-mark", at: "tests/a/driver.ts:5", world: "tests" },
  ]);
});

test("a name held deeper than any fixed hop count still resolves, and a cycle ends", TIMEOUT, async ({ plantedTree }) => {
  const Depth = 24;
  const chain = Array.from({ length: Depth }, (_, step) =>
    step === 0 ? 'const name0 = (): string => "data-deep-end";' : `const name${String(step)} = (): string => name${String(step - 1)}();`,
  );
  const report = await dom(plantedTree, {
    [SHEET]: "[data-deep-end] { color: red; } [data-cycled] { color: red; }",
    [`${GRAPH_SOURCE}/deep.ts`]: [
      'import type { El } from "./el.ts";',
      ...chain,
      'const loop = (n: number): string => (n > 0 ? loop(n - 1) : "data-cycled");',
      "export function stamp(el: El): void {",
      `  el.setAttribute(name${String(Depth - 1)}(), "");`,
      '  el.setAttribute(loop(3), "");',
      "}",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([]);
});

test("an object read by a computed key holds every property's value, and a null branch holds no name", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/indexed.tsx`]: [
      'import type { El } from "./el.ts";',
      "interface Observable {",
      "  readonly signal: string;",
      "}",
      'const OBSERVABLES: Record<string, Observable> = { a: { signal: "data-idx-a" }, b: { signal: "data-idx-b" } };',
      "export function read(el: El, key: string, on: boolean): void {",
      "  const observable = on ? OBSERVABLES[key] : null;",
      '  el.getAttribute(observable?.signal ?? "");',
      "}",
      "export const Indexed = () => <div data-idx-a data-idx-b data-idx-none />;",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-idx-none"]);
});

test("a named function a browser driver runs in the page holds the argument the driver hands it", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/named.tsx`]: "export const Named = () => <div data-named-mark />;",
    "tests/a/named-driver.ts": [
      'import type { El } from "../../packages/a/src/el.ts";',
      `import type { Locator } from "${RUNNER}";`,
      'const NAMED_MARK = "data-named-mark";',
      "function probe(root: El, { mark }: { readonly mark: string }): string | null {",
      "  return root.getAttribute(mark);",
      "}",
      "export async function named(locator: Locator): Promise<void> {",
      "  await locator.evaluate(probe, { mark: NAMED_MARK });",
      "}",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["dom-attr-unread"]).toEqual([`data-named-mark ${GRAPH_SOURCE}/named.tsx:1 read by tests`]);
});

test("a name reached by many routes is answered once per position, so a diamond fan-out stays linear", TIMEOUT, async ({ plantedTree }) => {
  const levels = 12;
  const diamond = Array.from({ length: levels }, (_, level) =>
    level === 0
      ? 'const fan0 = (on: boolean): string => (on ? "data-fan-end" : "data-fan-end");'
      : `const fan${String(level)} = (on: boolean): string => (on ? fan${String(level - 1)}(on) : fan${String(level - 1)}(!on));`,
  );
  const report = await dom(plantedTree, {
    [SHEET]: "[data-fan-end] { color: red; } [data-fan-dead] { color: red; }",
    [`${GRAPH_SOURCE}/fan.ts`]: [
      'import type { El } from "./el.ts";',
      ...diamond,
      "export function stamp(el: El, on: boolean): void {",
      `  el.setAttribute(fan${String(levels - 1)}(on), "");`,
      "}",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-fan-dead]`]);
  // Each level's two calls share one body, so the memo answers each node once: the work grows with the levels. A walk
  // that keyed its memo by route would answer every one of the 2^levels routes.
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThan(levels * STEPS_PER_LEVEL);
});

// `sinks` file writes whose path is the end of a `links`-long chain of variables, each reassigned after its declaration
// so each link asks for its references, and whose content reads the hook a CSS file sink reads. The chain starts at a
// `.css` name, so every write is a CSS sink; a write of a JSON name beside them reads nothing.
function sharedChainTree(sinks: number, links: number): Record<string, string> {
  const chain = Array.from({ length: links }, (_, at) =>
    at === 0 ? 'let p0 = "dist/theme.css";' : `let p${String(at)} = p${String(at - 1)};\np${String(at)} += "";`,
  );
  return {
    ...NODE_TYPES,
    [`${GRAPH_SOURCE}/chain.tsx`]: [
      '/// <reference types="node" />',
      'import { writeFileSync } from "node:fs";',
      'const HOOK = "data-chain-hook";',
      'const DEAD = "data-chain-dead";',
      ...chain,
      "export const Marks = () => <div {...{ [HOOK]: 1, [DEAD]: 1 }} />;",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      'export const report = (): void => { writeFileSync("dist/report.json", `[${DEAD}]`); };',
      ...Array.from(
        { length: sinks },
        (_, at) => `export const w${String(at)} = (): void => { writeFileSync(p${String(links - 1)}, \`[\${HOOK}] { --x: ${String(at)}; }\`); };`,
      ),
    ].join("\n"),
  };
}

// The values the reach stepped from, with the control that the chain's `.css` name reached every write.
async function chainReach(plantedTree: (tree: Record<string, string>) => Promise<string>, sinks: number, links: number): Promise<number> {
  const report = await dom(plantedTree, sharedChainTree(sinks, links));
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-chain-dead"]);
  return report.counts.reached;
}

test("file writes whose path is one held chain walk the chain once between them", TIMEOUT, async ({ plantedTree }) => {
  const links = 24;
  const [few, many] = [await chainReach(plantedTree, 4, links), await chainReach(plantedTree, 16, links)];
  // each further write adds its own path and content and nothing of the chain; a walk per write adds the chain per write
  expect(many - few).toBeLessThanOrEqual(12 * VALUES_PER_SINK);
  expect(few).toBeGreaterThan(links);
});

// `copies` cliques of `width` wrappers that each return a call of every other, each clique reaching the next through two
// call sites, a diamond; the last returns the name. Each wrapper is reached again through every call site of its clique,
// so a walk that walks a call afresh per entering call walks every route through a clique.
function cliqueTree(copies: number, width: number): Record<string, string> {
  const wrappers = Array.from({ length: width }, (_, at) => `w${String(at)}x`);
  const clique = (copy: number): readonly string[] =>
    wrappers.map((name, at) => {
      const others = wrappers.filter((other) => other !== name).map((other) => `${other}${String(copy)}(n - 1)`);
      const next = copy + 1 < copies ? `w0x${String(copy + 1)}(n)` : '"data-clique-seed"';
      const onward = at < 2 ? [next] : [];
      return `function ${name}${String(copy)}(n: number): string { return n > 0 ? ${[...others, ...onward].join(" || ")} : "data-clique-seed"; }`;
    });
  return {
    [SHEET]: "[data-clique-seed] { color: red; } [data-clique-dead] { color: red; }",
    [`${GRAPH_SOURCE}/cliques.ts`]: [
      'import type { El } from "./el.ts";',
      ...Array.from({ length: copies }, (_, copy) => clique(copy)).flat(),
      'export const stamp = (el: El): void => { el.setAttribute(w0x0(3), ""); };',
    ].join("\n"),
  };
}

// The steps of a clique tree's walk, with the control that its name reached the stamp.
async function cliqueSteps(plantedTree: (tree: Record<string, string>) => Promise<string>, copies: number, width: number): Promise<number> {
  const report = await dom(plantedTree, cliqueTree(copies, width));
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-clique-dead]`]);
  return report.counts.steps;
}

test("dense cliques of wrappers cost the walk steps linear in their call sites and in their copies", TIMEOUT, async ({ plantedTree }) => {
  const sites = (width: number): number => width * (width - 1);
  const [narrow, wide, twice] = [await cliqueSteps(plantedTree, 1, 4), await cliqueSteps(plantedTree, 1, 6), await cliqueSteps(plantedTree, 2, 4)];
  // the steps per call site hold as the clique widens; a walk of every route grows them with the routes
  expect(wide / sites(6)).toBeLessThanOrEqual((narrow / sites(4)) * 1.5);
  expect(twice).toBeLessThanOrEqual(narrow * 2 + STEPS_PER_LEVEL);
});

test("a dependency writes a name only as a whole string, a whole class token or a dataset member", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: [
      ".tab { color: red; }",
      ".chip { color: red; }",
      "[data-open] { color: red; }",
      "[data-real] { color: red; }",
      "[data-dep-set] { color: red; }",
    ].join("\n"),
    "packages/a/node_modules/x-lib/package.json": JSON.stringify({ name: "x-lib", main: "index.js" }),
    "packages/a/node_modules/x-lib/index.js": [
      'export const word = "stable";',
      'export const longer = "data-opener";',
      'export const classes = "chip big";',
      'export const stamp = (el) => { el.setAttribute("data-real", ""); el.dataset.depSet = ""; };',
    ].join("\n"),
  });
  expect(report.buckets["css-class-unwritten"]).toEqual([`${SHEET}:.tab`]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-open]`]);
});

test("a data-* name in a key position is a property, never an unresolved mention that hides an unread hook", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/keys.tsx`]: [
      "interface Props {",
      '  readonly "data-zz"?: string;',
      '  readonly "data-in"?: boolean;',
      '  readonly "data-keyed"?: string;',
      "}",
      'export function Zz({ "data-zz": zz, ...props }: Props) {',
      '  const marked = "data-in" in props;',
      '  return <div data-zz={zz} data-in={marked} data-keyed={props["data-keyed"]} />;',
      "}",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-in", "data-keyed", "data-zz"]);
});

test("a write into an attribute record by a data-* key is an attribute write", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-tone] { color: red; } [data-size] { color: red; } [data-plain] { color: red; } [data-gone] { color: red; }",
    [`${GRAPH_SOURCE}/record.ts`]: [
      'const AXES = ["tone", "size"] as const;',
      "export function attrs(arm: string): Record<string, string> {",
      "  const out: Record<string, string> = {};",
      "  for (const axis of AXES) {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "    out[`data-${axis}`] = arm;",
      "  }",
      '  out["data-plain"] = arm;',
      '  out.label = "not an attribute";',
      "  return out;",
      "}",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-gone]`]);
  expect(placed(report.unresolved)).toEqual([]);
});

test("a write whose name is only the data- namespace and a wide part writes no name and is listed", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-dead-one] { color: red; }",
    [`${GRAPH_SOURCE}/wide.ts`]: [
      'import type { El } from "./el.ts";',
      "export function stamp(el: El, key: string): void {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  el.setAttribute(`data-${key}`, "");',
      "}",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead-one]`]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the expected text is the planted template's source.
  expect(placed(report.unresolved)).toEqual([{ text: "`data-${key}`", at: `${GRAPH_SOURCE}/wide.ts:3`, world: "product" }]);
});

const listOf = (letter: string, size: number): string => Array.from({ length: size }, (_, index) => `"${letter}${String(index + 1)}"`).join(", ");

test("a template of finite lists writes the names its lists combine to, matched part by part", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-dead-one] { color: red; } [data-a9-b9] { color: red; } [data-a1-b5] { color: red; }",
    [`${GRAPH_SOURCE}/combined.ts`]: [
      'import type { El } from "./el.ts";',
      `const A: readonly string[] = [${listOf("a", 9)}];`,
      `const B: readonly string[] = [${listOf("b", 9)}];`,
      "export function stamp(el: El): void {",
      "  for (const a of A) {",
      "    for (const b of B) {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '      el.setAttribute(`data-${a}-${b}`, "");',
      "    }",
      "  }",
      "}",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead-one]`]);
  // The sheet reads two of the 81 names, so the template is read.
  expect(report.buckets["dom-attr-unread"]).toEqual([]);
});

test("a template no read matches is one unread row with its name count, however large its product", TIMEOUT, async ({ plantedTree }) => {
  const size = 40;
  const report = await dom(plantedTree, {
    [SHEET]: "[data-a7-b40-c3] { color: red; } [data-a7-b40-d3] { color: red; }",
    [`${GRAPH_SOURCE}/cube.ts`]: [
      'import type { El } from "./el.ts";',
      `const A: readonly string[] = [${listOf("a", size)}];`,
      `const B: readonly string[] = [${listOf("b", size)}];`,
      `const C: readonly string[] = [${listOf("c", size)}];`,
      "export function stamp(el: El): void {",
      "  for (const a of A) {",
      "    for (const b of B) {",
      "      for (const c of C) {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '        el.setAttribute(`data-cube-${a}-${b}-${c}`, "");',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '        el.setAttribute(`data-${a}-${b}-${c}`, "");',
      "      }",
      "    }",
      "  }",
      "}",
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-a7-b40-d3]`]);
  const rows = report.buckets["dom-attr-unread"];
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatch(new RegExp(`^data-cube-\\{a1\\|.*\\(${String(size ** 3)} names\\) ${GRAPH_SOURCE}/cube\\.ts:9$`, "u"));
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThan(size * STEPS_PER_LIST);
});

test("a template read matches a template write part by part", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/axes.ts`]: [
      'import type { El } from "./el.ts";',
      'const WRITTEN: readonly string[] = ["tone", "size"];',
      'const READ: readonly string[] = ["size", "gap"];',
      'const PICKS: readonly string[] = ["data-picked-tone-x", "data-picked-gap-x"];',
      "export function stamp(el: El): void {",
      "  for (const axis of WRITTEN) {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '    el.setAttribute(`data-axis-${axis}`, "");',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '    el.setAttribute(`data-lone-${axis}`, "");',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '    el.setAttribute(`data-picked-${axis}-x`, "");',
      "  }",
      "  for (const axis of READ) {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "    el.getAttribute(`data-axis-${axis}`);",
      "  }",
      "  for (const pick of PICKS) {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "    el.querySelector(`[${pick}]`);",
      "  }",
      "}",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-lone-{tone|size}"]);
});

test("a class template writes every class its head starts, however short the head", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: ".p-4 { color: red; } .q-4 { color: red; }",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
    [`${GRAPH_SOURCE}/pad.ts`]: "export const pad = (n: string): string => `p-${n}`;",
  });
  expect(report.buckets["css-class-unwritten"]).toEqual([`${SHEET}:.q-4`]);
});

const followCase = (body: readonly string[]): Record<string, string> => ({
  [SHEET]: "[data-held-x] { color: red; } [data-held-dead] { color: red; }",
  [`${GRAPH_SOURCE}/follow.ts`]: ['import type { El } from "./el.ts";', ...body].join("\n"),
});

test.for([
  {
    step: "a copy a list method makes",
    body: [
      'const ALL: readonly string[] = ["data-held-x"];',
      "const SOME = ALL.filter(() => true);",
      'export const stamp = (el: El): void => { for (const name of SOME) { el.setAttribute(name, ""); } };',
    ],
  },
  {
    step: "the element find hands back",
    body: [
      "interface Row { readonly name: string }",
      'const ROWS: readonly Row[] = [{ name: "data-held-x" }];',
      'export const stamp = (el: El): void => { el.setAttribute(ROWS.find(() => true)?.name ?? "", ""); };',
    ],
  },
  {
    step: "a parameter's default",
    body: ['export function stamp(el: El, name: string = "data-held-x"): void { el.setAttribute(name, ""); }'],
  },
  {
    step: "an Object.values element",
    body: [
      'const TABLE: Record<string, string> = { a: "data-held-x" };',
      'export const stamp = (el: El): void => { for (const name of Object.values(TABLE)) { el.setAttribute(name, ""); } };',
    ],
  },
  {
    step: "an enum member's value",
    body: ['enum Hook { X = "data-held-x" }', "const name: string = Hook.X;", 'export const stamp = (el: El): void => { el.setAttribute(name, ""); };'],
  },
  {
    step: "a property an object spread carries",
    body: [
      'const BASE = { name: "data-held-x" };',
      "const FULL: { readonly name: string } = { ...BASE };",
      'export const stamp = (el: El): void => { el.setAttribute(FULL.name, ""); };',
    ],
  },
])("a name is followed through $step", TIMEOUT, async ({ body }, { plantedTree }) => {
  const report = await dom(plantedTree, followCase(body));
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-held-dead]`]);
});

// A same-named binding of ours is no platform holder: the walk follows the platform's `Object.values` and `Map`, never a
// local `Object` or `Map` that shadows them, so the name handed through ours stays unresolved.
test.for([
  {
    step: "a local Object's values",
    body: [
      'const Object = { values: (table: Readonly<Record<string, string>>): readonly string[] => [table["a"] ?? ""] };',
      'const TABLE: Record<string, string> = { a: "data-held-x" };',
      'export const stamp = (el: El): void => { for (const name of Object.values(TABLE)) { el.setAttribute(name, ""); } };',
    ],
    held: "name",
  },
  {
    step: "a local Map's get",
    body: [
      "class Map<K, V> { constructor(readonly entries: readonly (readonly [K, V])[]) {} get(_key: K): V | undefined { return this.entries[0]?.[1]; } }",
      'const BY_KEY = new Map([["k", "data-held-x"]]);',
      'export const stamp = (el: El): void => { el.setAttribute(BY_KEY.get("k") ?? "", ""); };',
    ],
    held: 'BY_KEY.get("k") ?? ""',
  },
])("a name is not followed through $step", TIMEOUT, async ({ body, held }, { plantedTree }) => {
  const report = await dom(plantedTree, followCase(body));
  const at = `${GRAPH_SOURCE}/follow.ts`;
  expect(placed(report.unresolved)).toEqual([
    { text: "data-held-x", at: `${at}:3`, world: "product" },
    { text: held, at: `${at}:4`, world: "product" },
  ]);
});

test("a walk that returns to a node at a path that only grew in front ends as a cycle", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(
    plantedTree,
    followCase([
      "interface Wrap { readonly wrapped: Wrap; readonly name: string }",
      "const deep = (): Wrap => deep().wrapped;",
      'export const stamp = (el: El): void => { el.setAttribute(deep().name, ""); el.setAttribute("data-held-x", ""); };',
    ]),
  );
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-held-dead]`]);
});

test("all --lenses=dom refuses the flags that act on a graph and --files before any world loads, since it reads none", TIMEOUT, async ({ runCli, scratch }) => {
  for (const flag of ["--from=graph.dump", "--why=Shown.label", "--ablate=escape", "--dump=graph.dump", "--trace=verify-chain", "--explain-lost"]) {
    const refused = await runCli("unwired", ["all", "--lenses=dom", `--root=${scratch}`, flag]);
    await expect(refused).toExitWith(EXIT.misuse);
    expect(refused.stderr).toContain(`${flag.split("=")[0] ?? flag} act on the graph, and no asked lens reads it (dom)`);
  }
  const scoped = await runCli("unwired", ["all", "--lenses=dom", `--root=${scratch}`, "--files=packages/kit/"]);
  await expect(scoped).toExitWith(EXIT.misuse);
  expect(scoped.stderr).toContain("--files scopes the rows of graph, codes, css alone");
  // the control: the same flag beside a lens that reads the graph passes this check and fails only on the missing dump
  const passed = await runCli("unwired", ["all", "--lenses=dom,css", `--root=${scratch}`, `--from=${join(scratch, "graph.dump")}`]);
  expect(passed.stderr).not.toContain("no asked lens reads it");
  expect(passed.stderr).toContain("graph.dump");
});

// The dom lens runs only when asked: a default `all` asks every other lens. The --files refusal names the asked lenses
// before any world loads, so it reads the default set without a build.
test("all asks the dom lens only when --lenses names it", TIMEOUT, async ({ runCli, scratch }) => {
  const askedOf = (stderr: string): readonly string[] => /\(asked ([^)]*)\)/u.exec(stderr)?.[1]?.split(", ") ?? [];
  const defaulted = await runCli("unwired", ["all", `--root=${scratch}`, "--files=packages/kit/"]);
  await expect(defaulted).toExitWith(EXIT.misuse);
  expect(askedOf(defaulted.stderr)).toContain("scan");
  expect(askedOf(defaulted.stderr)).not.toContain("dom");
  // the control: the same refusal names dom once it is asked
  const asked = await runCli("unwired", ["all", "--lenses=scan,dom", `--root=${scratch}`, "--files=packages/kit/"]);
  expect(askedOf(asked.stderr)).toEqual(["scan", "dom"]);
});

// A write read from its type still reaches the literals its own branches spell: a value equal to a test id, or a
// data-* string held as a value, is no unresolved mention, so it hides no dead row. A branch beside a wide one still
// reaches its literal, though the type allows any value. A value held in a constant reaches no literal of its own
// branches; its type names it exactly, which counts the same.
test("a typed write's own value literals are reached and hide no dead row", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: ['[data-state="open"] { color: red; }', "[data-panel] { color: red; }"].join("\n"),
    [`${GRAPH_SOURCE}/rows.tsx`]: 'export const Rows = () => <div data-testid="open" />;',
    [`${GRAPH_SOURCE}/state.tsx`]: [
      'const HELD = "data-held-value";',
      "export const S = ({ on, name }: { on: boolean; name: string }) => (",
      '  <div data-state={on ? "open" : "shut"} data-target={on ? "data-panel" : "data-none"} data-kept={HELD} data-mixed={on ? "data-wide" : name} />',
      ");",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["dom-value-unread"]).toEqual([`data-testid=open ${GRAPH_SOURCE}/rows.tsx:1`]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-panel]`]);
});

// `g` calls itself with a longer name: the argument `k` and the template's `x` read each other, one set of answers
// settled in two rounds, so each holds the names one trip around the set builds. The site-name ask on `k` runs first;
// the later test-id ask on `x` reads the set it settled and still holds both names.
const RECURSIVE = (name: string, written: string): Record<string, string> => ({
  [`${GRAPH_SOURCE}/cyc.tsx`]: [
    'import type { El } from "./el.ts";',
    "export function g(el: El, x: string): unknown {",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the pass reads.
    "  const k = `${x}-pre`;",
    "  g(el, k);",
    `  el.setAttribute(${name}, "");`,
    `  return <div data-testid={${written}} />;`,
    "}",
    "declare const el0: El;",
    'g(el0, "seed");',
  ].join("\n"),
});

test("an ask that reads a cycle another ask settled holds every name the cycle hands it", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, RECURSIVE("k", "x"));
  expect(report.buckets["dom-value-unread"]).toEqual([`data-testid=seed ${GRAPH_SOURCE}/cyc.tsx:6`, `data-testid=seed-pre ${GRAPH_SOURCE}/cyc.tsx:6`]);
});

// The site-name ask on `x` settles the cycle first. The test-id ask on `k` reads the template of the settled `x`:
// `k` holds `seed-pre` alone, as it does when no ask ran before it.
test("an answer a cycle settles does not depend on the ask that entered the cycle first", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, RECURSIVE("x", "k"));
  expect(report.buckets["dom-value-unread"]).toEqual([`data-testid=seed-pre ${GRAPH_SOURCE}/cyc.tsx:6`]);
  // the control: with no earlier ask the same answer
  const alone = await dom(plantedTree, RECURSIVE('"data-other"', "k"));
  expect(alone.buckets["dom-value-unread"]).toEqual([`data-testid=seed-pre ${GRAPH_SOURCE}/cyc.tsx:6`]);
});

// A typed write reaches only the literals its own value spells: an equal string elsewhere that no site reaches is still
// a mention, listed unresolved, and still hides the row it may name. Every logical operand form is the value's own.
test("a typed write's values reach no equal string elsewhere, and every logical operand is its own", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: ["[data-panel] { color: red; }", "[data-wide] { color: red; }"].join("\n"),
    [`${GRAPH_SOURCE}/rows.tsx`]: 'export const Rows = () => <div data-testid="open" />;',
    [`${GRAPH_SOURCE}/later.ts`]: 'export const LATER = "open";\nexport const NAMES = { panel: "data-panel" };',
    [`${GRAPH_SOURCE}/state.tsx`]: [
      "export const S = ({ on, n, name }: { on: boolean; n: number; name: string }) => (",
      '  <div data-state={on ? "open" : "shut"} data-target={on ? "data-panel" : "data-none"} data-mixed={(n && "data-wide") || name} />',
      ");",
    ].join("\n"),
  });
  expect(placed(report.unresolved).map(({ text, at }) => `${text} ${at}`)).toEqual([
    `open ${GRAPH_SOURCE}/later.ts:1`,
    `data-panel ${GRAPH_SOURCE}/later.ts:2`,
  ]);
  // the unresolved mentions hide the rows they may name; `[data-wide]` is reached by its write and stays dead
  expect(report.buckets["dom-value-unread"]).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-wide]`]);
});

// A site-name ask on `k.a` runs before the test-id ask; the test-id ask reaches `v` through `pick(k)` with `v` already
// open, as it does when it walks alone. An answer this ask settled and one an earlier ask kept are reused by one rule,
// so the test ids are the same whichever asks ran first.
const ORDER = (site: string): Record<string, string> => ({
  [`${GRAPH_SOURCE}/ord.tsx`]: [
    'import type { El } from "./el.ts";',
    // untyped, so the value is followed through the call, never read from its type
    "function pick(v: any): any { return v; }",
    'const OBJ = { a: "id-a", x: { a: "id-xa" } };',
    "export function f(el: El, on: boolean): unknown {",
    "  const k = pick(OBJ).x;",
    `  el.setAttribute(${site}, "");`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the pass reads.
    "  return <div data-testid={on ? `${k.a}-s` : pick(k).a} />;",
    "}",
  ].join("\n"),
});

test("a test id's answer does not depend on the asks before it, within an ask or across asks", TIMEOUT, async ({ plantedTree }) => {
  const after = await dom(plantedTree, ORDER("k.a"));
  const alone = await dom(plantedTree, ORDER('"data-other"'));
  expect(after.buckets["dom-value-unread"]).toEqual(alone.buckets["dom-value-unread"]);
  expect(alone.buckets["dom-value-unread"]).toEqual([
    `data-testid=id-a ${GRAPH_SOURCE}/ord.tsx:7`,
    `data-testid=id-xa ${GRAPH_SOURCE}/ord.tsx:7`,
    `data-testid=id-xa-s ${GRAPH_SOURCE}/ord.tsx:7`,
  ]);
});

// `pick` is reached through two call sites, the second while the first's parameter is open at a shorter position: a
// position that grew through another call site is no recursion, so it is walked and its value held. The control: `deep`
// re-enters itself through one call site, and its walk still ends.
test("a function reached again through another call site holds both sites' values, and real recursion still ends", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/sites.tsx`]: [
      "function pick(v: any): any { return v; }",
      'const TABLE = { a: "id-one", x: { a: "id-two" } };',
      "const inner = pick(TABLE).x;",
      "export const Row = () => <div data-testid={pick(inner).a} />;",
      'export function deep(n: number): string { return n > 0 ? deep(n - 1) : "id-deep"; }',
      "export const Deep = () => <div data-testid={deep(3)} />;",
    ].join("\n"),
  });
  expect(report.buckets["dom-value-unread"]).toEqual([
    `data-testid=id-deep ${GRAPH_SOURCE}/sites.tsx:6`,
    `data-testid=id-one ${GRAPH_SOURCE}/sites.tsx:4`,
    `data-testid=id-two ${GRAPH_SOURCE}/sites.tsx:4`,
  ]);
});

// `b`'s initializer is first reached through `g(k, on)`'s argument, inside the cycle `k` and `b` close. The template
// reaches the same node from outside the cycle: the cycle settles as one set before either reads it, so the branch
// order of `pick` decides nothing.
test("a cycle's answers hold every name it hands round, in either branch order", TIMEOUT, async ({ plantedTree }) => {
  const shared = (value: string): string =>
    [
      "export function g(x: string, on: boolean): unknown {",
      "  const b = x;",
      '  const k = b || "kay";',
      "  g(k, on);",
      `  const pick = (): string => ${value};`,
      "  return <div data-testid={pick()} />;",
      "}",
      'g("seed", true);',
    ].join("\n");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
  const template = "`${b}-s`";
  const first = await dom(plantedTree, { [`${GRAPH_SOURCE}/shared.tsx`]: shared(`on ? x : ${template}`) });
  const second = await dom(plantedTree, { [`${GRAPH_SOURCE}/shared.tsx`]: shared(`on ? ${template} : x`) });
  expect(first.buckets["dom-value-unread"]).toEqual(second.buckets["dom-value-unread"]);
  // `b` holds `seed` and, through `g(k, on)`, `kay`: the template writes both spelled out
  expect(second.buckets["dom-value-unread"]).toEqual([
    `data-testid=kay ${GRAPH_SOURCE}/shared.tsx:6`,
    `data-testid=kay-s ${GRAPH_SOURCE}/shared.tsx:6`,
    `data-testid=seed ${GRAPH_SOURCE}/shared.tsx:6`,
    `data-testid=seed-s ${GRAPH_SOURCE}/shared.tsx:6`,
  ]);
});

// `b` holds `seed` and, round the cycle `x`, `k` and `b` close, `kay`. The branch order of `pick` decides where the
// walk enters the cycle and so which text a round reaches first. A settled answer keeps one order of its texts, so the
// cycle's alternatives spell `{kay|seed}` in both; only `pick`'s own branches keep their source order.
test("a settled answer's texts spell a name the same whichever branch enters its set first", TIMEOUT, async ({ plantedTree }) => {
  const spelled = async (pick: string): Promise<readonly string[]> => {
    const report = await dom(plantedTree, {
      [`${GRAPH_SOURCE}/shared.ts`]: [
        'import type { El } from "./el.ts";',
        "declare const el0: El;",
        "export function g(x: string, on: boolean, el: El): void {",
        "  const b = x;",
        '  const k = b || "kay";',
        "  g(k, on, el);",
        `  const pick = (): string => ${pick};`,
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
        '  el.setAttribute(`data-p-${pick()}`, "");',
        "}",
        'g("seed", true, el0);',
      ].join("\n"),
    });
    return names(report.buckets["dom-attr-unread"]);
  };
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
  expect(await spelled("on ? x : `${b}-s`")).toEqual(["data-p-{kay|seed|{kay|seed}-s}"]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
  expect(await spelled("on ? `${b}-s` : x")).toEqual(["data-p-{{kay|seed}-s|kay|seed}"]);
});

// `o.p`'s declarations read only `readN()`, which the search meets open, so they answer no texts there; once the cycle
// settles they answer a wide value, and `o.p` is read through its object instead. The search asked the object too, so
// the settling round reads an answer it met, in a site's name and in a test id alike.
const WIDENED = (use: string): Record<string, string> => ({
  [SHEET]: "[data-x] { color: red; }",
  [`${GRAPH_SOURCE}/widened.tsx`]: [
    'import type { El } from "./el.ts";',
    "declare const wide: string;",
    "declare const cond: boolean;",
    "function readN(): string { return cond ? o.p : wide; }",
    "const o = { p: readN() };",
    use,
  ].join("\n"),
});

test("a member read whose declarations turn wide as its cycle settles is read through its object", TIMEOUT, async ({ plantedTree }) => {
  const site = await dom(plantedTree, WIDENED('export const stamp = (el: El): void => { el.setAttribute(o.p, ""); };'));
  expect(placed(site.unresolved).map(({ text }) => text)).toEqual(["o.p"]);
  expect(site.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-x]`]);
  const testId = await dom(plantedTree, WIDENED("export const Row = () => <div data-testid={o.p} />;"));
  expect(testId.buckets["dom-value-unread"]).toEqual([]);
});

// `last` walks a list by `next`, a position that grows through one call site: the walk asks `next` repeated, which
// ends where the list's literals end, so every name the list holds is a written test id. A site-name ask on
// `n.next?.name` before the test-id ask settles a position of the same walk, and the test ids are the same either way.
const CHAIN = (site: string): Record<string, string> => ({
  [`${GRAPH_SOURCE}/chain.tsx`]: [
    'import type { El } from "./el.ts";',
    "interface Chain { readonly next?: Chain; readonly name: string }",
    'const ROOT: Chain = { name: "id-a", next: { name: "id-b", next: { name: "id-c", next: { name: "id-d" } } } };',
    "export function last(el: El, n: Chain): string {",
    `  el.setAttribute(${site}, "");`,
    "  return n.next ? last(el, n.next) : n.name;",
    "}",
    "declare const el0: El;",
    "export const Row = () => <div data-testid={last(el0, ROOT)} />;",
  ].join("\n"),
});

test("a list walked by a growing position holds every name to its end, whichever ask ran first", TIMEOUT, async ({ plantedTree }) => {
  const alone = await dom(plantedTree, CHAIN('"data-other"'));
  const after = await dom(plantedTree, CHAIN('n.next?.name ?? ""'));
  expect(after.buckets["dom-value-unread"]).toEqual(alone.buckets["dom-value-unread"]);
  expect(alone.buckets["dom-value-unread"]).toEqual(["id-a", "id-b", "id-c", "id-d"].map((id) => `data-testid=${id} ${GRAPH_SOURCE}/chain.tsx:9`));
});

// The control: a list `grow` builds without end, every node a call deeper, is walked by `next` repeated too; the walk
// meets its own repeated position again and ends, holding the one name every node has.
test("a list built without end and walked by a growing position still ends", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/endless.tsx`]: [
      'import type { El } from "./el.ts";',
      "interface Chain { readonly next?: Chain; readonly name: string }",
      'function grow(depth: number): Chain { return { name: "id-node", next: grow(depth + 1) }; }',
      "export function last(el: El, n: Chain): string {",
      "  return n.next ? last(el, n.next) : n.name;",
      "}",
      "declare const el0: El;",
      "export const Row = () => <div data-testid={last(el0, grow(0))} />;",
    ].join("\n"),
  });
  expect(report.buckets["dom-value-unread"]).toEqual([`data-testid=id-node ${GRAPH_SOURCE}/endless.tsx:8`]);
});

// `leaf` walks a tree by `l` and by `r`, in any order: two growths of one position. The walk asks `(l|r)` repeated, so
// it ends, and every name the tree holds is a written test id; a site-name ask on `n.r?.name` first changes nothing.
const ALTERNATING = (site: string): Record<string, string> => ({
  [`${GRAPH_SOURCE}/alt.tsx`]: [
    'import type { El } from "./el.ts";',
    "interface Bin { readonly l?: Bin; readonly r?: Bin; readonly name: string }",
    'const ROOT: Bin = { name: "id-0", l: { name: "id-l", r: { name: "id-lr" } }, r: { name: "id-r", l: { name: "id-rl", l: { name: "id-rll" } } } };',
    "export function leaf(el: El, n: Bin): string {",
    `  el.setAttribute(${site}, "");`,
    "  return n.l ? leaf(el, n.l) : n.r ? leaf(el, n.r) : n.name;",
    "}",
    "declare const el0: El;",
    "export const Row = () => <div data-testid={leaf(el0, ROOT)} />;",
  ].join("\n"),
});

test("a tree walked by two alternating growths ends and holds every name, whichever ask ran first", TIMEOUT, async ({ plantedTree }) => {
  const alone = await dom(plantedTree, ALTERNATING('"data-other"'));
  const after = await dom(plantedTree, ALTERNATING('n.r?.name ?? ""'));
  expect(after.buckets["dom-value-unread"]).toEqual(alone.buckets["dom-value-unread"]);
  expect(names(alone.buckets["dom-value-unread"])).toEqual(["id-0", "id-l", "id-lr", "id-r", "id-rl", "id-rll"].map((id) => `data-testid=${id}`));
});

// `f` steps `a` into `g`, `g` steps `b` back into `f` and also hands `f` its own node: the routes back to `f` are `ab`
// and `a`, so the walk holds the names at every run of those and none off them. `id-decoy-aa` is on a run (`a a`): a
// parameter holds what every caller hands it, so `f(el, n)` hands `f` the node at `a`. `id-decoy-b` and
// `id-decoy-abb` are on none, and a walk that took `b` alone for a route would hold `id-decoy-abb`.
test("two growths through two functions hold the names on their runs and none off them", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/mutual.tsx`]: [
      'import type { El } from "./el.ts";',
      "interface T { readonly a?: T; readonly b?: T; readonly name: string }",
      'const ROOT: T = { name: "id-0", b: { name: "id-decoy-b" }, a: { name: "id-1", a: { name: "id-decoy-aa" }, b: { name: "id-2", b: { name: "id-decoy-abb" }, a: { name: "id-3" } } } };',
      "export function f(el: El, n: T): string { return n.a ? g(el, n.a) : n.name; }",
      'export function g(el: El, n: T): string { el.setAttribute(f(el, n), ""); return n.b ? f(el, n.b) : n.name; }',
      "declare const el0: El;",
      "export const Row = () => <div data-testid={f(el0, ROOT)} />;",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-value-unread"])).toEqual(["id-0", "id-1", "id-2", "id-3", "id-decoy-aa"].map((id) => `data-testid=${id}`));
});

// The control: `skip` steps two at a time, one route of two steps, so only the even depths are names; a repeat of
// single steps would hold `id-f`.
test("a walk that steps two at a time holds only the even depths", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/skip.tsx`]: [
      "interface Chain { readonly next?: Chain; readonly name: string }",
      'const ROOT: Chain = { name: "id-a", next: { name: "id-b", next: { name: "id-c", next: { name: "id-d", next: { name: "id-e", next: { name: "id-f", next: { name: "id-g" } } } } } } };',
      "export function skip(n: Chain): string { return n.next?.next ? skip(n.next.next) : n.name; }",
      "export const Row = () => <div data-testid={skip(ROOT)} />;",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-value-unread"])).toEqual(["id-a", "id-c", "id-e", "id-g"].map((id) => `data-testid=${id}`));
});

// `readN`'s template opens on `o.p`, which the search meets only through `readN()`, open, so it holds no texts there;
// the third settling round fills it. The search asked the template's later span too, so that round reads `TAIL` as met.
test("a template's later span is asked even where its first holds nothing yet", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-seed] { color: red; } [data-seed-t] { color: red; } [data-dead] { color: red; }",
    [`${GRAPH_SOURCE}/spans.ts`]: [
      'import type { El } from "./el.ts";',
      "declare const cond: boolean;",
      'const TAIL = "-t";',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      'function readN(): string { return cond ? "data-seed" : `${o.p}${TAIL}`; }',
      "const o = { p: readN() };",
      'export const stamp = (el: El): void => { el.setAttribute(o.p, ""); };',
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
});

// `make()` is the Map `o.m` holds, wide on one branch; the `get` inside it reads `o.m` through `make()`, open, so its
// receiver holds no texts in the search and a wide value once the cycle settles, when `get` answers by `Store.get`'s
// returns. The search asked those returns too, so the settling round reads `SUFFIX` as met.
test("a get on a receiver that turns wide as its cycle settles answers by the callee's returns", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: "[data-suffix] { color: red; } [data-dead] { color: red; }",
    [`${GRAPH_SOURCE}/store.ts`]: [
      'import type { El } from "./el.ts";',
      'const SUFFIX = "data-suffix";',
      "class Store { get(_key: string): string { return SUFFIX; } }",
      "declare const cond: boolean;",
      "declare const wideStore: Store;",
      "const o: { readonly m: Store } = { m: make() };",
      'function make(): Store { return cond ? wideStore : (new Map([["k", o.m.get("k")]]) as unknown as Store); }',
      'export const stamp = (el: El): void => { el.setAttribute(o.m.get("k"), ""); };',
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
});

// A ring of wrappers, each returning the next one's call, the last one the name: one text crosses the ring, and each
// round computes only the member whose read changed, so the rounds cost the ring's length, never its square.
test("a set whose texts change in one member per round computes only that member", TIMEOUT, async ({ plantedTree }) => {
  const size = 40;
  const ring = Array.from({ length: size }, (_, at) =>
    at + 1 < size
      ? `function r${String(at)}(): string { return r${String(at + 1)}(); }`
      : `function r${String(at)}(): string { return cond ? "data-ring" : r0(); }`,
  );
  const report = await dom(plantedTree, {
    [SHEET]: "[data-ring] { color: red; } [data-dead] { color: red; }",
    [`${GRAPH_SOURCE}/ring.ts`]: [
      'import type { El } from "./el.ts";',
      "declare const cond: boolean;",
      ...ring,
      'export const stamp = (el: El): void => { el.setAttribute(r0(), ""); };',
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThanOrEqual(size * STEPS_PER_LEVEL);
});

// A ring of wrappers each adding its own name: every member holds every name, so each one changes on every round of a
// round-by-round settle, which costs the ring's square. A member computed again only when an answer it reads changed,
// against the answers as they stand, costs a small multiple of the ring.
test("a set whose every member adds a name settles in steps linear in the set", TIMEOUT, async ({ plantedTree }) => {
  const size = 400;
  const ring = Array.from(
    { length: size },
    (_, at) => `function r${String(at)}(): string { return cond ? "data-ring-${String(at)}" : r${String((at + 1) % size)}(); }`,
  );
  const report = await dom(plantedTree, {
    [SHEET]: `[data-ring-${String(size - 1)}] { color: red; } [data-dead] { color: red; }`,
    [`${GRAPH_SOURCE}/ring.ts`]: [
      'import type { El } from "./el.ts";',
      "declare const cond: boolean;",
      ...ring,
      'export const stamp = (el: El): void => { el.setAttribute(r0(), ""); };',
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThanOrEqual(size * STEPS_PER_LEVEL);
});

// A chain of wrappers deeper than the call stack holds frames for: the walk keeps its own stack, so it ends, one answer a
// link.
test("a name held at the end of a chain thousands of calls deep is reached", TIMEOUT, async ({ plantedTree }) => {
  const depth = 2000;
  const chain = Array.from({ length: depth }, (_, at) =>
    at + 1 < depth ? `function c${String(at)}(): string { return c${String(at + 1)}(); }` : `function c${String(at)}(): string { return "data-deep"; }`,
  );
  const report = await dom(plantedTree, {
    [SHEET]: "[data-deep] { color: red; } [data-dead] { color: red; }",
    [`${GRAPH_SOURCE}/deep.ts`]: [
      'import type { El } from "./el.ts";',
      ...chain,
      'export const stamp = (el: El): void => { el.setAttribute(c0(), ""); };',
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThanOrEqual(depth * STEPS_PER_LEVEL);
});

// `x.p` answers what `o.p` holds, and `o`'s object (`o2`) only once `o.p` turns wide: a `??` that drops texts when its
// left side widens, so its set is no union of its reads and settles by its rounds. `S1` and `S2` keep every text they
// see, so the rounds keep `id-h` from the round before `o.p` widened. The answer is the rounds' whichever site is
// asked first.
const NON_MONOTONE = (useFirst: boolean, pre: string): Record<string, string> => ({
  [`${GRAPH_SOURCE}/mono.tsx`]: [
    'import type { El } from "./el.ts";',
    "declare const el0: El;",
    "declare const cond: boolean;",
    "declare const wide: string;",
    'const o = { p: cond ? "id-h" : w1() };',
    'const o2: typeof o = { p: "id-obj" };',
    "function use(x: typeof o): string { return x.p; }",
    "function w1(): string { return w2(); }",
    "function w2(): string { return w3(); }",
    "function w3(): string { return cond ? wide : S1(); }",
    useFirst ? "function S1(): string { return cond ? use(o2) : S2(); }" : "function S1(): string { return cond ? S2() : use(o2); }",
    "function S2(): string { return S1(); }",
    pre,
    "export const Row = () => <div data-testid={S1()} />;",
  ].join("\n"),
});

test("a set whose member falls back when a read turns wide settles by its rounds, whichever site is asked first", TIMEOUT, async ({ plantedTree }) => {
  const asks = ['export const a = (el: El): void => { el.setAttribute(w1(), ""); };', ""];
  for (const useFirst of [true, false]) {
    for (const pre of asks) {
      const report = await dom(plantedTree, NON_MONOTONE(useFirst, pre));
      expect(names(report.buckets["dom-value-unread"])).toEqual(["data-testid=id-h", "data-testid=id-obj"]);
    }
  }
});

// snap's React trace reader (tooling/src/snap/lib/react-profile-trace.ts): a page-script template's spans are held
// names, and `args` reaches `recordOf`'s parameter through three call sites, each adding its own member step. The
// parameter's position grows through them in turn, a new repeat in front of the last each time, so it never meets
// itself. The scan ends, its walk bounded per node, and the positions past the bound answer wide.
const traceReader = (inPage: boolean): string =>
  [
    ...(inPage ? [`import type { Page } from "${RUNNER}";`] : []),
    "export function isPlainObject(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null; }",
    "export function recordOf(value: unknown): Readonly<Record<string, unknown>> | null { return isPlainObject(value) ? value : null; }",
    "function stringOf(value: unknown): string { return typeof value === 'string' ? value : ''; }",
    `export function rows(events: readonly unknown[]${inPage ? ", page: Page" : ""}): string[] {`,
    "  const out: string[] = [];",
    "  const origin = events.map(recordOf).find((event) => event?.['name'] === 'T' && recordOf(recordOf(event['args'])?.['data'])?.['wallTime'] !== undefined);",
    "  const originData = recordOf(recordOf(origin?.['args'])?.['data']);",
    "  out.push(stringOf(originData?.['x']));",
    "  for (const raw of events) {",
    "    const event = recordOf(raw);",
    "    if (event === null) { continue; }",
    "    const name = stringOf(event['name']);",
    "    const args = recordOf(event['args']);",
    "    const data = recordOf(args?.['data']);",
    "    const message = stringOf(data?.['message']);",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
    "    const detailText = `${name} ${message} ${JSON.stringify(args ?? {})}`;",
    inPage ? "    void page.evaluate(detailText);" : "    if (!detailText.includes('Components')) { continue; }",
    "    out.push(name);",
    "  }",
    "  return out;",
    "}",
  ].join("\n");

// A DevTools session's script commands run their script parameter in the page: `Runtime.evaluate`'s expression and
// `Runtime.callFunctionOn`'s function. Another command's parameter, and a script command sent on a session of our own,
// run nothing there.
test("a template a DevTools session's script command runs in the page reads the names it substitutes", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/cdp.tsx`]: [
      'export const EVALUATED = "data-evaluated";',
      'export const CALLED = "data-called-on";',
      'export const NAVIGATED = "data-navigated";',
      'export const OWN = "data-own-session";',
      "export const Marks = () => <div {...{ [EVALUATED]: 1, [CALLED]: 1, [NAVIGATED]: 1, [OWN]: 1 }} />;",
    ].join("\n"),
    "tooling/src/ui-audit/ops/cdp.ts": [
      `import type { CDPSession } from "${RUNNER}";`,
      'import { CALLED, EVALUATED, NAVIGATED, OWN } from "../../../../packages/a/src/cdp.tsx";',
      "interface OwnSession { send(method: string, params?: object): Promise<unknown> }",
      "export async function drive(cdp: CDPSession, own: OwnSession): Promise<void> {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  await cdp.send("Runtime.evaluate", { expression: `root.closest(${JSON.stringify(EVALUATED)})`, returnByValue: true });',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  await cdp.send("Runtime.callFunctionOn", { functionDeclaration: `function () { return this.closest(${JSON.stringify(CALLED)}); }` });',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  await cdp.send("Page.navigate", { url: `/at/${JSON.stringify(NAVIGATED)}` });',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  await own.send("Runtime.evaluate", { expression: `root.closest(${JSON.stringify(OWN)})` });',
      "}",
    ].join("\n"),
  });
  expect(report.buckets["dom-attr-unread"]).toEqual([`data-navigated ${GRAPH_SOURCE}/cdp.tsx:5`, `data-own-session ${GRAPH_SOURCE}/cdp.tsx:5`]);
});

// The same reader twice: the Node-side one builds its detail text to filter by, so nothing is asked of it; the one
// that runs that text in the page asks its substitutions, and those reach the growing path.
test(
  "a member path that grows through several call sites in turn ends, its walk bounded per node and each bounded node listed",
  TIMEOUT,
  async ({ plantedTree }) => {
    const report = await dom(plantedTree, { "tooling/src/snap/lib/trace.ts": traceReader(false), "tooling/src/snap/lib/page-trace.ts": traceReader(true) });
    const scan = report.session.scans.find(({ name }) => name === "dom");
    expect(scan?.steps["held bounded"] ?? 0).toBeGreaterThan(0);
    expect(report.bounded).toEqual(["tooling/src/snap/lib/page-trace.ts:3"]);
    expect(report.counts.steps).toBeGreaterThan(0);
    expect(report.counts.steps).toBeLessThan(TRACE_STEPS);
  },
);

// The trace reader with `fields` more members read through the shared `recordOf`, each two members deep: the routes back
// into `recordOf` through its call sites in turn spell member paths in every order of those members.
const fieldedTrace = (fields: number): string =>
  traceReader(true)
    .replace(
      "    const message = stringOf(data?.['message']);",
      [
        "    const message = stringOf(data?.['message']);",
        ...Array.from({ length: fields }, (_, at) => `    out.push(stringOf(recordOf(recordOf(data?.['m${String(at)}'])?.['n'])?.['o']));`),
      ].join("\n"),
    )
    .replace("JSON.stringify(args ?? {})}", `JSON.stringify(args ?? {})} ${sub("out.join(',')")}`);
const FIELDED = 32;
// The steps the fielded reader's scan takes: about 25,000 today.
const FIELDED_STEPS = 60_000;

test("member paths that grow through a shared helper's call sites in every order end, each widened node listed", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, { "tooling/src/snap/lib/page-trace.ts": fieldedTrace(FIELDED) });
  expect(report.bounded.length).toBeGreaterThan(0);
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThan(FIELDED_STEPS);
});

// One ask past the step mark prints one line of its own as it passes, naming where the ask sits and how wide its walk is.
// The fielded reader's one page ask walks about 108,000 steps.
const WARNED_FIELDS = 300;
test("an ask that walks past the step mark prints one line naming it", { timeout: 300_000 }, async ({ plantedTree }) => {
  const file = "tooling/src/snap/lib/page-trace.ts";
  const source = fieldedTrace(WARNED_FIELDS);
  const lines: string[] = [];
  await lensRun("dom", await domRoot(plantedTree, { [file]: source }), { log: (line) => lines.push(line) });
  // the ask is of the template the page runs
  const asked = source.split("\n").findIndex((line) => line.includes("const detailText")) + 1;
  const warned = lines.filter((line) => line.startsWith("watch held ask over "));
  expect(warned).toHaveLength(1);
  expect(warned[0]).toMatch(new RegExp(`^watch held ask over steps=\\d+ at=${file}:${String(asked)} open=\\d+ set=\\d+$`, "u"));
});

// The verb lists each bounded node as a row of its own, so a widened row can be traced from the run's output.
test("the dom lens prints a bounded row for each node the held walk bounded", TIMEOUT, async ({ plantedTree, runCli, scratch }) => {
  const root = await domRoot(plantedTree, { "tooling/src/snap/lib/page-trace.ts": traceReader(true) });
  const run = await runCli("unwired", ["all", "--lenses=dom", `--root=${root}`, `--out-dir=${scratch}`]);
  expect(run.stdout.split("\n").filter((line) => line.startsWith("bounded\t"))).toEqual(["bounded\ttooling/src/snap/lib/page-trace.ts:3"]);
});

// Readers that hand each other a longer path, each callee through two routes, so the path's spelling doubles every
// round its set settles in, and many DOM queries select through the set's paths.
const RING = 16;
const RING_ASKS = 160;
const ringReader = (at: number): string =>
  [
    `export function read${String(at)}(value: unknown, field: string): void {`,
    "  hub(field);",
    ...[1, 2].map((hop) => {
      const next = String((at + hop) % RING);
      return `  if (cond) { read${next}(value, \`\${field}.k${String(at)}\`); }`;
    }),
    "}",
  ].join("\n");
const FIELD_RING = [
  'import type { El } from "./el.ts";',
  "declare const cond: boolean;",
  "declare const root: El;",
  ...Array.from({ length: RING }, (_, at) => ringReader(at)),
  ...Array.from(
    { length: RING_ASKS },
    (_, at) => `export function note${String(at)}(field: string): void { root.querySelector(\`\${field}[${String(at)}]\`); }`,
  ),
  "function hub(field: string): void {",
  ...Array.from({ length: RING_ASKS }, (_, at) => `  note${String(at)}(field);`),
  "}",
  'export const start = (value: unknown): void => read0(value, "data");',
].join("\n");

test("a set whose templates double their spelling every round settles within a step bound, each widened template listed", TIMEOUT, async ({ plantedTree }) => {
  const file = `${GRAPH_SOURCE}/fields.ts`;
  const report = await dom(plantedTree, { [file]: FIELD_RING });
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the planted path template the readers hand on.
  const growing = FIELD_RING.split("\n").flatMap((line, at) => (line.includes("`${field}.k") ? [`${file}:${String(at + 1)}`] : []));
  expect(nonEmpty(report.bounded).filter((at) => !growing.includes(at))).toEqual([]);
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThan(RING_STEPS);
});

// Every form a page script's text takes on its way to the driver: each substitutes its own product name, so a form the
// reach misses leaves its name read by nothing. A page typed by its shape is no driver's, so its script runs nothing.
// The script each form carries, spelled by parts so this file holds no template source: TPL is a template that
// substitutes N into a script, SPAN one that is only that substitution.
const TPL = ["`x(", "$", "{JSON.stringify(N)})`"].join("");
const SPAN = ["`", "$", "{JSON.stringify(N)}`"].join("");
const PAGE_SCRIPT_FORMS: Readonly<Record<string, readonly string[]>> = {
  constant: ["const S = TPL;", "export const go = (page: Page) => page.evaluate(S);"],
  joinHelper: [
    "const joinLines = (parts: readonly string[]): string => parts.join('\\n');",
    "export const go = (page: Page) => page.evaluate(joinLines([TPL, 'y']));",
  ],
  objectMember: ["const JOB = { script: TPL };", "export const go = (page: Page) => page.evaluate(JOB.script);"],
  parameterMember: [
    "interface Job { readonly script: string }",
    "const run = (page: Page, job: Job) => page.evaluate(job.script);",
    "export const go = (page: Page) => run(page, { script: TPL });",
  ],
  cdpShorthand: ["export const go = (cdp: CDPSession) => { const expression = TPL; return cdp.send('Runtime.evaluate', { expression }); };"],
  initShorthand: ["export const go = (page: Page) => { const content = TPL; return page.addInitScript({ content }); };"],
  pushJoin: ["export const go = (page: Page) => { const lines: string[] = []; lines.push(TPL); return page.evaluate(lines.join('\\n')); };"],
  classField: [
    "class Probe { readonly script = TPL; run(page: Page) { return page.evaluate(this.script); } }",
    "export const go = (page: Page) => new Probe().run(page);",
  ],
  getter: ["const SCRIPTS = { get probe(): string { return TPL; } };", "export const go = (page: Page) => page.evaluate(SCRIPTS.probe);"],
  letAssign: ["export const go = (page: Page) => { let s = ''; s = TPL; return page.evaluate(s); };"],
  plusAssign: ["export const go = (page: Page) => { let s = 'a;'; s += TPL; return page.evaluate(s); };"],
  replaceArg: ["export const go = (page: Page) => page.evaluate('x(__N__)'.replace('__N__', SPAN));"],
  concatArg: ["export const go = (page: Page) => page.evaluate('a;'.concat(TPL));"],
  stringCall: ["export const go = (page: Page) => page.evaluate(String(TPL));"],
  stringRaw: ["export const go = (page: Page) => page.evaluate(String.rawTPL);"],
  newFunction: ["export const go = (page: Page) => page.evaluate(new Function(TPL) as () => unknown, undefined);"],
  cdpCommandConstant: ["const EVAL = 'Runtime.evaluate';", "export const go = (cdp: CDPSession) => cdp.send(EVAL, { expression: TPL });"],
  conditionalObject: ["export const go = (page: Page, b: boolean) => page.addInitScript(b ? { content: TPL } : { path: 'p.js' });"],
  spreadArguments: ["const args = [TPL] as const;", "export const go = (page: Page) => page.evaluate(...args);"],
  structural: ["export const go = (page: { evaluate(script: string): Promise<unknown> }) => page.evaluate(TPL);"],
};

test("a page script's text reaches the driver through every form it takes", TIMEOUT, async ({ plantedTree }) => {
  const forms = Object.keys(PAGE_SCRIPT_FORMS);
  const constant = (form: string): string => form.toUpperCase();
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/forms.tsx`]: [
      ...forms.map((form) => `export const ${constant(form)} = "data-${form.toLowerCase()}";`),
      `export const Forms = () => <div {...{ ${forms.map((form) => `[${constant(form)}]: 1`).join(", ")} }} />;`,
    ].join("\n"),
    ...Object.fromEntries(
      forms.map((form) => [
        `tooling/src/ui-audit/ops/${form}.ts`,
        [
          `import type { CDPSession, Page } from "${RUNNER}";`,
          `import { ${constant(form)} as N } from "../../../../packages/a/src/forms.tsx";`,
          ...(PAGE_SCRIPT_FORMS[form] ?? []).map((line) => line.replaceAll("TPL", TPL).replaceAll("SPAN", SPAN)),
        ].join("\n"),
      ]),
    ),
  });
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-structural"]);
});

// A template is read for the names it selects only when its text reaches something that takes selector or CSS text: a
// DOM query, a CSS reader of the house, a frame document, a `.css` file. A server codec's bracketed field path in an
// error, and a JSON report's, reach none, so the names they spell are read by nothing.
test("a template asks only when its text reaches a selector or CSS sink", TIMEOUT, async ({ plantedTree }) => {
  const sunk = ["codec", "client", "validated", "hooks", "dead", "srcdoc", "token", "reported"] as const;
  const constant = (name: string): string => name.toUpperCase();
  const marks = `${GRAPH_SOURCE}/marks.tsx`;
  const from = (depth: string): string => `import { ${sunk.map(constant).join(", ")} } from "${depth}a/src/marks.tsx";`;
  const report = await dom(plantedTree, {
    ...NODE_TYPES,
    [marks]: [
      ...sunk.map((name) => `export const ${constant(name)} = "data-${name}";`),
      `export const Marks = () => <div {...{ ${sunk.map((name) => `[${constant(name)}]: 1`).join(", ")} }} />;`,
    ].join("\n"),
    "packages/server/src/codec.ts": [
      from("../../"),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "export function refuse(field: string): never { throw new Error(`${field}[${CODEC}] is not a list`); }",
      'export const check = (): never => refuse("items");',
    ].join("\n"),
    "packages/kit/src/css-validate/index.ts": "export function validateThemeCss(css: string): readonly string[] { return [css]; }",
    "packages/client/src/owner-css/scan.ts": "export function scanHooks(css: string): readonly string[] { return [css]; }",
    "packages/kit/src/dead-css/index.ts": "export function classTokensInSelector(selector: string): string[] { return [selector]; }",
    "packages/ui/src/content/sandbox-frame/srcdoc.ts":
      "export function buildSrcDoc(params: { readonly html: string; readonly css: string | undefined }): string { return params.html; }",
    [`${GRAPH_SOURCE}/uses.ts`]: [
      '/// <reference types="node" />',
      'import { writeFileSync } from "node:fs";',
      'import type { El } from "./el.ts";',
      'import { validateThemeCss } from "../../kit/src/css-validate/index.ts";',
      'import { classTokensInSelector } from "../../kit/src/dead-css/index.ts";',
      'import { scanHooks } from "../../client/src/owner-css/scan.ts";',
      'import { buildSrcDoc } from "../../ui/src/content/sandbox-frame/srcdoc.ts";',
      from("../../"),
      'const THEME_CSS = "dist/theme.css";',
      "export function use(root: El): void {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "  root.querySelector(`[${CLIENT}]`);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "  validateThemeCss(`[${VALIDATED}] { color: red; }`);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "  scanHooks(`[${HOOKS}] { color: red; }`);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "  classTokensInSelector(`[${DEAD}]`);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  buildSrcDoc({ html: "", css: `[${SRCDOC}] { color: red; }` });',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "  writeFileSync(THEME_CSS, `[${TOKEN}] { --x: 1; }`);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  writeFileSync("dist/report.json", `[${REPORTED}]`);',
      "}",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-codec", "data-reported"]);
});

// A tagged template's value is what its tag returns, not the template's literal spelling. A text builder's label at a
// CSS-reader sink asks no held name; an untagged template at the same sink still does, and a String.raw template keeps
// the spelling its tag returns.
test("a tagged text builder at a CSS reader is asked no selector name", TIMEOUT, async ({ plantedTree }) => {
  const asked = async (line: string): Promise<number> => {
    const report = await dom(plantedTree, {
      "packages/kit/src/css-validate/index.ts": "export function validateThemeCss(css: string): readonly string[] { return [css]; }",
      [`${GRAPH_SOURCE}/label.ts`]: [
        'import { validateThemeCss } from "../../kit/src/css-validate/index.ts";',
        "const ownText = (_words: TemplateStringsArray, ...parts: readonly unknown[]): string => parts.map(String).join(' ');",
        "export function use(a: string, b: string): void {",
        `  ${line}`,
        "}",
      ].join("\n"),
    });
    return report.counts.followed;
  };
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
  expect(await asked("validateThemeCss(`[${a}] { color: red; }`);")).toBe(1);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
  expect(await asked("validateThemeCss(ownText`${a} (${b})`);")).toBe(0);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
  expect(await asked("validateThemeCss(String.raw`[${a}] { color: red; }`);")).toBe(1);
});

// The card and plugin frames' document: its CSS is a selector sink, and the keys of its root attributes are set on the
// frame's root, where the card's own CSS reads them. A key the host writes but never hands a frame is read by nothing.
test("a frame document reads the selectors in its CSS and the attributes the host hands its root", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    "packages/kit/src/card-frame/index.ts": [
      "export interface CardFrameContent {",
      "  readonly html: string;",
      "  readonly css: string | undefined;",
      "  readonly rootAttributes: Readonly<Record<string, string>> | undefined;",
      "}",
      "export function buildCardFrameDocument(content: CardFrameContent): string { return content.html; }",
    ].join("\n"),
    [`${GRAPH_SOURCE}/frame.tsx`]: [
      'import { buildCardFrameDocument } from "../../kit/src/card-frame/index.ts";',
      'const FRAME_CSS = "data-frame-css";',
      'const OPEN_PANELS = "data-open-panels";',
      'const UNHANDED = "data-unhanded";',
      "export const Marked = () => <div {...{ [FRAME_CSS]: 1, [UNHANDED]: 1 }} />;",
      "export function frame(panels: string): string {",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      '  return buildCardFrameDocument({ html: "", css: `[${FRAME_CSS}] { color: red; }`, rootAttributes: { [OPEN_PANELS]: panels } });',
      "}",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-unhanded"]);
});

// The shapes the held walk bounded most on the real tree, one each where it lives: an ESLint selector, a value join,
// a serving tag, a codec's field path, a HAR path a recursion hands on, a manifest path and the JSON written from it.
// None reaches a selector or CSS sink, so none is asked; the one DOM query beside them is.
const sub = (name: string): string => ["$", "{", name, "}"].join("");
const UNSUNK_SHAPES: Readonly<Record<string, readonly string[]>> = {
  "tooling/src/eslint/selector.ts": [
    'const ERRORS = "Error";',
    `export const rule = { selector: \`Property[key.name='cause'] > NewExpression[callee.name=${sub("ERRORS")}]\` };`,
    `export const visitors = { [\`CallExpression[callee.name=${sub("ERRORS")}]\`]: (): void => undefined };`,
  ],
  "tooling/src/eslint/static-values.ts": [
    `export const joined = (left: string | number, right: string | number): string | number => typeof left === "number" && typeof right === "number" ? left + right : \`${sub("left")}${sub("right")}\`;`,
    'export const twice = (value: string): string | number => joined(joined(value, "a"), joined("b", value));',
  ],
  "packages/inference/src/capability/sources/serving-tags.ts": [
    'const SEPARATOR = ":";',
    "export const tags = (prefix: string, budgets: Readonly<Record<string, number>>): Record<string, number> =>",
    `  Object.fromEntries(Object.entries(budgets).map(([tag, window]) => [\`${sub("prefix")}${sub("SEPARATOR")}${sub("tag")}\`, window]));`,
  ],
  "packages/server/src/domain/character/codec/index.ts": [
    "export function slots(entries: readonly unknown[], field: string): { readonly at: string; readonly entry: unknown }[] {",
    `  return entries.map((entry, i) => ({ at: \`${sub("field")}.entries[${sub("String(i)")}]\`, entry }));`,
    "}",
    'export const book = (entries: readonly unknown[]): readonly string[] => slots(entries, "data").map(({ at }) => at);',
  ],
  "tooling/src/snap/lib/har-redaction.ts": [
    "const bounded = (value: string, path: string): string => (value.length > 8 ? path : value);",
    "export function redact(items: readonly { readonly name: string; readonly items: readonly never[] }[], path: string): string[] {",
    `  return items.flatMap((item, index) => [bounded(item.name, \`${sub("path")}[${sub("index")}].name\`), ...redact(item.items, \`${sub("path")}[${sub("index")}]\`)]);`,
    "}",
  ],
  "tooling/src/snap/ops/manifest.ts": [
    '/// <reference types="node" />',
    'import { writeFileSync } from "node:fs";',
    "export function collect(value: unknown, path: string, out: string[]): void {",
    `  if (Array.isArray(value)) { value.forEach((member: unknown, index: number) => { collect(member, \`${sub("path")}[${sub("String(index)")}]\`, out); }); }`,
    "  out.push(path);",
    "}",
    `export const write = (path: string, safe: unknown): void => { writeFileSync(path, \`${sub("JSON.stringify(safe, null, 2)")}\\n\`, "utf8"); };`,
    'export const run = (): void => { const out: string[] = []; collect([], "manifest", out); write("manifest.json", out); };',
  ],
};

const QUERY = [
  'import type { El } from "./el.ts";',
  'const QUERIED = "data-queried";',
  "export const Marked = () => <div {...{ [QUERIED]: 1 }} />;",
  `export const find = (root: El): unknown => root.querySelector(\`[${sub("QUERIED")}]\`);`,
].join("\n");

test("a template that reaches no selector or CSS sink is asked nothing, whatever shape its text takes", TIMEOUT, async ({ plantedTree }) => {
  const asked = async (files: Readonly<Record<string, string>>): Promise<number | undefined> => {
    const report = await dom(plantedTree, { ...NODE_TYPES, [`${GRAPH_SOURCE}/query.tsx`]: QUERY, ...files });
    expect(report.buckets["dom-attr-unread"]).toEqual([]);
    return report.session.scans.find(({ name }) => name === "dom")?.steps["held asks"];
  };
  const control = await asked({});
  expect(control).toBeGreaterThan(0);
  expect(await asked(Object.fromEntries(Object.entries(UNSUNK_SHAPES).map(([file, lines]) => [file, lines.join("\n")])))).toBe(control);
});

// Many copies of the shapes the walk bounds: what it keeps for every ask grows with the positions it met, held once
// each, never with the answers that reach them, and a position past its node's bound keeps nothing.
const BOUNDED_COPIES = 8;
async function keptOf(plantedTree: (tree: Record<string, string>) => Promise<string>, copies: number): Promise<number> {
  const files: Record<string, string> = {};
  for (let at = 0; at < copies; at += 1) {
    files[`tooling/src/snap/lib/page-trace${String(at)}.ts`] = traceReader(true);
    files[`${GRAPH_SOURCE}/fields${String(at)}.ts`] = FIELD_RING;
  }
  const report = await dom(plantedTree, files);
  const scan = report.session.scans.find(({ name }) => name === "dom");
  expect(report.bounded.length).toBeGreaterThanOrEqual(copies);
  return scan?.steps["held kept"] ?? 0;
}

test("what the held walk keeps over many bounded copies stays near what one copy keeps", { timeout: 300_000 }, async ({ plantedTree }) => {
  const one = await keptOf(plantedTree, 1);
  const many = await keptOf(plantedTree, BOUNDED_COPIES);
  expect(one).toBeGreaterThan(0);
  expect(many).toBeLessThan(2 * one);
});

// Card CSS reaches the frame through a component's props: a JSX attribute hands its value to the prop the component
// reads, by destructuring or by a member of its props, the same as a call argument.
test("a frame document reads the CSS a JSX attribute hands the component that builds it", TIMEOUT, async ({ plantedTree }) => {
  const span = (name: string): string => ["`[$", "{", name, "}] { color: red; }`"].join("");
  const report = await dom(plantedTree, {
    "packages/kit/src/card-frame/index.ts": [
      "export interface CardFrameContent {",
      "  readonly html: string;",
      "  readonly css: string | undefined;",
      "}",
      "export function buildCardFrameDocument(content: CardFrameContent): string { return content.html; }",
    ].join("\n"),
    [`${GRAPH_SOURCE}/frame.tsx`]: [
      'import { buildCardFrameDocument } from "../../kit/src/card-frame/index.ts";',
      'const DESTRUCTURED = "data-destructured";',
      'const MEMBER = "data-member";',
      'const UNFRAMED = "data-unframed";',
      "export const Marked = () => <div {...{ [DESTRUCTURED]: 1, [MEMBER]: 1, [UNFRAMED]: 1 }} />;",
      'const Frame = ({ css }: { css: string }) => <iframe srcDoc={buildCardFrameDocument({ html: "", css })} />;',
      'function Sheet(props: { css: string; label: string }) { return <iframe title={props.label} srcDoc={buildCardFrameDocument({ html: "", css: props.css })} />; }',
      `export const Card = () => <><Frame css={${span("DESTRUCTURED")}} /><Sheet css={${span("MEMBER")}} label={${span("UNFRAMED")}} /></>;`,
    ].join("\n"),
  });
  expect(names(report.buckets["dom-attr-unread"])).toEqual(["data-unframed"]);
});

// A hook the owner-CSS surface publishes is the owner's CSS's to read: a template that spells it but reaches no sink
// leaves it in its owner-CSS bucket, never among the unread.
test("a published owner-CSS hook no code reads stays in its owner-CSS bucket", TIMEOUT, async ({ plantedTree }) => {
  const report = await dom(plantedTree, {
    [SHEET]: ".shell-pane { color: red; }",
    [OWNER_CSS_SURFACE]: owner([
      'export const OWNER_CSS_SHELL_CLASSES = ["shell-pane"] as const;',
      'export const OWNER_CSS_APPEARANCE_ATTRIBUTES = [{ "name": "data-surface-grain", "values": ["on"] }] as const;',
    ]),
    [`${GRAPH_SOURCE}/surface.tsx`]: [
      'const GRAIN = "data-surface-grain";',
      'export const Root = () => <div {...{ [GRAIN]: "on" }} />;',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "export const describe = (): string => `the root carries [${GRAIN}]`;",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-attr-owner-css-only"])).toEqual(["data-surface-grain"]);
  expect(report.buckets["css-class-owner-css-only"]).toEqual([`${SHEET}:.shell-pane`]);
  expect(report.buckets["dom-attr-unread"]).toEqual([]);
});

// Keyed helpers asked from more sites than the grown-position bound: each site asks the helper's body at its own member,
// a position a route spells, so none is bounded and every site resolves.
test("a keyed helper asked from hundreds of sites resolves at every site, none bounded", TIMEOUT, async ({ plantedTree }) => {
  const sites = 300;
  const keys = Array.from({ length: sites }, (_, at) => `k${String(at)}`);
  const record = (prefix: string): string => `{ ${keys.map((key) => `${key}: "${prefix}-${key}"`).join(", ")} }`;
  const report = await dom(plantedTree, {
    [SHEET]: [...keys.flatMap((key) => [`[data-p-${key}] { color: red; }`, `[data-r-${key}] { color: red; }`]), "[data-dead] { color: red; }"].join("\n"),
    [`${GRAPH_SOURCE}/names.ts`]: [
      `export const PICKED = ${record("data-p")};`,
      "export function pick<K extends keyof typeof PICKED>(key: K): (typeof PICKED)[K] { return PICKED[key]; }",
      `export const HANDED = ${record("data-r")};`,
      `const IDS = ${record("t")};`,
      "export function tid(key: keyof typeof IDS): string { return IDS[key]; }",
    ].join("\n"),
    [`${GRAPH_SOURCE}/stamp.ts`]: [
      'import type { El } from "./el.ts";',
      'import { HANDED, pick } from "./names.ts";',
      "export function stamp(el: El): void {",
      ...keys.map((key) => `  el.setAttribute(pick("${key}"), "");`),
      "}",
      "function stampAll(el: El, names: Record<string, string>): void {",
      ...keys.map((key) => `  el.setAttribute(names["${key}"] ?? "", "");`),
      "}",
      "export const go = (el: El): void => stampAll(el, HANDED);",
    ].join("\n"),
    [`${GRAPH_SOURCE}/rows.tsx`]: [
      'import { tid } from "./names.ts";',
      ...keys.map((key) => `export const R${key} = () => <div data-testid={tid("${key}")} />;`),
    ].join("\n"),
    "tests/a/rows.test.ts": [
      `import type { Page } from "${RUNNER}";`,
      'import { tid } from "../../packages/a/src/names.ts";',
      "export function look(page: Page): void {",
      ...keys.map((key) => `  page.getByTestId(tid("${key}"));`),
      "}",
    ].join("\n"),
  });
  expect(placed(report.unresolved)).toEqual([]);
  expect(report.bounded).toEqual([]);
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
  expect(report.buckets["dom-value-unread"]).toEqual([]);
});

// A name more callers hand than one answer holds is wide past the bound, and the node it is wide at is listed.
test("an answer past its text bound is wide, and its node listed", TIMEOUT, async ({ plantedTree }) => {
  const callers = 1100;
  const file = `${GRAPH_SOURCE}/many.ts`;
  const report = await dom(plantedTree, {
    [file]: [
      'import type { El } from "./el.ts";',
      "export const read = (el: El, name: string): string | null => el.getAttribute(name);",
      "declare const el: El;",
      ...Array.from({ length: callers }, (_, at) => `read(el, "data-f${String(at)}");`),
    ].join("\n"),
  });
  expect(report.bounded).toEqual([`${file}:2`]);
});

// `h`'s template reads `k`, which the set reached once already: the second read leans on the set through an answer
// that closed unsettled, so the template still marks its set as one its rounds settle, and a worklist spends nothing.
test("a template that reads its set through an answer already met settles by its rounds alone", TIMEOUT, async ({ plantedTree }) => {
  const size = 30;
  const ring = Array.from({ length: size }, (_, at) => `function q${String(at)}(): string { return q${String(at + 1)}(); }`);
  const report = await dom(plantedTree, {
    [`${GRAPH_SOURCE}/twice.tsx`]: [
      "declare const cond: boolean;",
      'function g(): string { return cond ? "data-s" : h(); }',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
      "function h(): string { const k = q0(); return cond ? k : `${k}-t`; }",
      ...ring,
      `function q${String(size)}(): string { return g(); }`,
      "export const Row = () => <div data-testid={g()} />;",
    ].join("\n"),
  });
  expect(names(report.buckets["dom-value-unread"])).toEqual(["data-testid=data-s", "data-testid=data-s-t"]);
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThanOrEqual(size * STEPS_PER_LEVEL);
});

// A ring whose one template builds a longer name each time round: the set's answer is what its rounds build, so it
// settles by rounds from the start, never first spending a worklist's budget on texts that grow without end.
test("a set a template builds names in settles by its rounds alone", TIMEOUT, async ({ plantedTree }) => {
  const size = 20;
  const ring = Array.from({ length: size }, (_, at) =>
    at === 0
      ? // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is planted template source the pass reads.
        'function r0(): string { return cond ? "data-t" : `${r1()}-`; }'
      : `function r${String(at)}(): string { return r${String((at + 1) % size)}(); }`,
  );
  const report = await dom(plantedTree, {
    [SHEET]: "[data-t] { color: red; } [data-t-] { color: red; } [data-dead] { color: red; }",
    [`${GRAPH_SOURCE}/grow.ts`]: [
      'import type { El } from "./el.ts";',
      "declare const cond: boolean;",
      ...ring,
      'export const stamp = (el: El): void => { el.setAttribute(r0(), ""); };',
    ].join("\n"),
  });
  expect(report.buckets["css-attr-unwritten"]).toEqual([`${SHEET}:[data-dead]`]);
  // one member changes a round, so the rounds cost the ring; a worklist spends the set's square before it gives up
  expect(report.counts.steps).toBeGreaterThan(0);
  expect(report.counts.steps).toBeLessThanOrEqual(size * STEPS_PER_LEVEL);
});

// A tree whose sheet, class templates, attribute writes and open selector reads each hold `n` names: every sheet name
// is checked against the open heads, every written name against the read heads.
function headTree(n: number): Record<string, string> {
  const at = Array.from({ length: n }, (_, index) => String(index));
  return {
    [SHEET]: at.map((index) => `.k${index}-on {} [data-h${index}-on] {}`).join("\n"),
    [`${GRAPH_SOURCE}/heads.tsx`]: [
      'import type { El } from "./el.ts";',
      "declare const v: string;",
      `export const Heads = (): unknown => <div>${at.map((index) => `<i className={\`k${index}-\${v}\`} />`).join("")}</div>;`,
      "export function paint(el: El): void {",
      ...at.map((index) => `  el.setAttribute(\`data-h${index}-\${v}\`, "");\n  el.setAttribute("data-w${index}", "");`),
      ...at.map((index) => `  el.querySelector(\`[data-w${index}-\${v}\`);`),
      "}",
    ].join("\n"),
  };
}

// Count each `String.prototype.startsWith` call while `run` runs: the pass's head match is a prefix test, so a scan of
// every head per name shows as a count that grows with the square of the names.
async function prefixTests(run: () => Promise<unknown>): Promise<number> {
  const original = String.prototype.startsWith;
  let calls = 0;
  Reflect.set(String.prototype, "startsWith", function (this: string, ...args: Parameters<typeof original>): boolean {
    calls += 1;
    return Reflect.apply(original, this, args);
  });
  try {
    await run();
  } finally {
    Reflect.set(String.prototype, "startsWith", original);
  }
  return calls;
}

test("matching names to open heads grows linearly with the names", { timeout: 300_000 }, async ({ plantedTree }) => {
  const costs: number[] = [];
  for (const size of [40, 80, 160]) {
    costs.push(await prefixTests(() => dom(plantedTree, headTree(size))));
  }
  const [small = 0, middle = 0, large = 0] = costs;
  // the control: the work grows at all, so the counter counts the pass
  expect(middle).toBeGreaterThan(small);
  // a doubled list doubles a linear count's step; a quadratic one's step grows four times
  expect(large - middle).toBeLessThanOrEqual(2.6 * (middle - small));
});
