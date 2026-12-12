// `orb/ui-skin-fragment-purity` refuses a lib skin fragment hand-spelled outside `packages/ui/src/lib`, including a
// `(--token)` signature; `orb/no-floorless-control-in-wrap` accepts a row that floors its own block size.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const PURITY = "orb/ui-skin-fragment-purity";
const FLOORLESS = "orb/no-floorless-control-in-wrap";
const UI_VARIANTS = "packages/ui/src/primitives/probe/variants.ts";
const UI_LIB = "packages/ui/src/lib/probe.ts";
const FEATURE = "packages/client/src/features/probe/rows.tsx";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, FEATURE));
}, 120_000);

async function findings(rule: string, source: string, path: string): Promise<readonly string[]> {
  const config = await resolvedConfig(eslint, join(ROOT, path));
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs: null, ecmaFeatures: { jsx: true } } },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename: join(ROOT, path) },
  );
  expect(
    found.filter(({ fatal }) => fatal === true),
    source,
  ).toEqual([]);
  return found.filter(({ ruleId }) => ruleId === rule).map(({ message }) => message);
}

test.for([
  ["the touch-target pseudo's token form", 'export const BOX = "before:absolute before:block-(--size-touch-target) before:inline-full";\n'],
  ["the focus ring", 'export const BOX = "outline-none focus-visible:ring-2";\n'],
] as const)("the purity rule reports %s outside the lib", async ([, source]) => {
  expect(await findings(PURITY, source, UI_VARIANTS)).toHaveLength(1);
});

test("the purity rule leaves the lib home alone and passes a string with no fragment", async () => {
  expect(await findings(PURITY, 'export const BOX = "before:block-(--size-touch-target)";\n', UI_LIB)).toEqual([]);
  expect(await findings(PURITY, 'export const BOX = "relative block-auto";\n', UI_VARIANTS)).toEqual([]);
});

// Two rows of text-height actions in one Stack: each row lends its hit areas to the next unless it floors itself.
const stack = (rowAttributes: string, control = "InlineAction"): string =>
  `export const T = (\n  <Stack gap="field">\n    <Row ${rowAttributes}><${control} step="label">a</${control}></Row>\n    <Row ${rowAttributes}><${control} step="label">b</${control}></Row>\n  </Stack>\n);\n`;

test("the floorless rule reports a stack of unfloored rows", async () => {
  expect(await findings(FLOORLESS, stack('gap="field"'), FEATURE)).toHaveLength(1);
});

// The rule reads the components from the box hit-area map: every glyph and inline box is floorless, a scale step is not.
test("the floorless rule keys on the glyph and inline components and passes a scale Button", async () => {
  expect(await findings(FLOORLESS, stack('gap="field"', "GlyphButton"), FEATURE)).toHaveLength(1);
  expect(await findings(FLOORLESS, stack('gap="field"', "Button"), FEATURE)).toEqual([]);
  expect(await findings(FLOORLESS, stack('gap="field"', "PictureButton"), FEATURE)).toEqual([]);
});

test.for([
  ["the touchFloor prop", 'touchFloor="block"'],
  ["a coarse min-block floor class", 'className="pointer-coarse:min-block-(--size-touch-target)"'],
  ["a control-height min-block floor class", 'className="min-block-(--size-control-sm)"'],
  ["the minHeight prop", 'minHeight="control"'],
] as const)("the floorless rule accepts rows floored by %s", async ([, attributes]) => {
  expect(await findings(FLOORLESS, stack(attributes), FEATURE)).toEqual([]);
});

test.for([
  ["class", 'className="flex-wrap"'],
  ["prop", "wrap={true}"],
] as const)("the floorless rule reports a floorless control in a Row that wraps by its %s", async ([, attributes]) => {
  const source = `export const T = (<Row ${attributes}><InlineAction step="label">a</InlineAction><InlineAction step="label">b</InlineAction></Row>);\n`;
  expect(await findings(FLOORLESS, source, FEATURE)).toHaveLength(2);
});

test.for([
  ["a comment between the braces and the value", 'touchFloor={/* floor */ "block"}'],
  ["a braced min-height value", 'minHeight={"controlMd"}'],
  ["a class inside a cn call", 'className={cn("flex", compact && "min-block-(--size-control-sm)")}'],
] as const)("the floorless rule accepts rows floored by a prop spelled with %s", async ([, attributes]) => {
  expect(await findings(FLOORLESS, stack(attributes), FEATURE)).toEqual([]);
});

test("the floorless rule reads a Stack's control rows from its rows prop, whatever surrounds the value", async () => {
  const stackOf = (attribute: string): string =>
    `export const T = (\n  <Stack ${attribute}>\n    <Row><InlineAction step="label">a</InlineAction></Row>\n    <Row><InlineAction step="label">b</InlineAction></Row>\n  </Stack>\n);\n`;
  expect(await findings(FLOORLESS, stackOf('rows={/* floor */ "control"}'), FEATURE)).toEqual([]);
  expect(await findings(FLOORLESS, stackOf('aria-label="rows control"'), FEATURE)).toHaveLength(1);
});

test("the floorless rule sees a Row's wrap prop through a comment, and no wrap in a comment on the tag", async () => {
  const wrapping = (opening: string): string =>
    `export const T = (${opening}<InlineAction step="label">a</InlineAction><InlineAction step="label">b</InlineAction></Row>);\n`;
  expect(await findings(FLOORLESS, wrapping("<Row wrap={/* wraps */ true}>"), FEATURE)).toHaveLength(2);
  expect(await findings(FLOORLESS, wrapping('<Row /* flex-wrap */ gap="field">'), FEATURE)).toEqual([]);
});
