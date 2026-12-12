// The CSS a Tailwind class compiles to is read as CSS, not as lines: `orb/feature-classname-layout-only` judges a class by the
// properties it emits and `orb/browser-support` by the declarations it writes, whatever shape the compiler prints them in.

import { expect, test } from "@orb/testkit/tooling";
import { indexCss } from "@orb/tooling/browser-support";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { classSupportVisitor } from "../../tooling/src/eslint/browser-support-classes.ts";
import { compiledDeclarations } from "../../tooling/src/eslint/css/declarations.ts";
import { classClassifier } from "../../tooling/src/eslint/ui-feature-classname.ts";

const PRETTY = ".x {\n  display: flex;\n  gap: 1rem;\n}";
const MINIFIED = ".x{display:flex;gap:1rem}";
const SHARED_LINE = ".x { display: flex; gap: 1rem }";
const SPLIT_VALUE = ".x {\n  display:\n    flex;\n  gap: 1rem;\n}";

test.for([
  ["a printed body", PRETTY],
  ["a minified body", MINIFIED],
  ["declarations sharing a line", SHARED_LINE],
  ["a value split over lines", SPLIT_VALUE],
] as const)("%s reads as the same two declarations", ([, css]) => {
  expect(compiledDeclarations(css).map(({ property, value }) => [property, value])).toEqual([
    ["display", "flex"],
    ["gap", "1rem"],
  ]);
});

test("a declaration names the at-rules around it and keeps its importance", () => {
  const css = "@property --tw-x{syntax:'*';inherits:false}.x{&:hover{@media (hover:hover){color:red!important}}}";
  expect(compiledDeclarations(css).map(({ property, value, atRules }) => [property, value, atRules])).toEqual([
    ["syntax", '"*"', ["property"]],
    ["inherits", "false", ["property"]],
    ["color", "red !important", ["media"]],
  ]);
});

test("an @supports condition declares nothing: only the declarations inside it count", () => {
  const css = "@supports (backdrop-filter:blur(1px)){.x{display:flex}}";
  expect(compiledDeclarations(css).map(({ property, atRules }) => [property, atRules])).toEqual([["display", ["supports"]]]);
  expect(classClassifier(() => [css])("x")).toBe("layout");
});

test.for([
  ["a printed layout class", PRETTY, "layout"],
  ["a minified layout class", MINIFIED, "layout"],
  ["a minified paint class", ".x{display:flex;color:red}", "paint"],
  ["declarations sharing a line that paint", ".x { display: flex; color: red }", "paint"],
  [
    "a layout class beside a registration whose descriptors are no declarations",
    "@property --tw-contain-size{syntax:'*';inherits:false}.x{contain:size}",
    "layout",
  ],
] as const)("%s is %s", ([, css, kind]) => {
  expect(classClassifier(() => [css])("x")).toBe(kind);
});

const LACKING = ["Firefox 138"] as const;
const SUPPORT = indexCss(new Map([["css.properties.field-sizing", LACKING]]), {});

/** What `orb/browser-support` refuses in `cn("x")` when the class compiles to `css`. */
function refusals(css: string): string[] {
  const reasons: string[] = [];
  const messages = new Linter().verify(
    'cn("x");',
    {
      files: ["**/*.ts"],
      languageOptions: { parser: tseslint.parser },
      plugins: {
        probe: {
          rules: {
            classes: {
              create: () =>
                classSupportVisitor(
                  SUPPORT,
                  () => [css],
                  () => undefined,
                  (_node, what) => {
                    reasons.push(what);
                  },
                ),
            },
          },
        },
      },
      rules: { "probe/classes": "error" },
    },
    { filename: "probe.ts" },
  );
  expect(messages).toEqual([]);
  return reasons;
}

test.for([
  ["a printed body", ".x {\n  field-sizing: content;\n}"],
  ["a minified body", ".x{field-sizing:content}"],
  ["declarations sharing a line", ".x { display: block; field-sizing: content }"],
] as const)("%s refuses the class that writes a property the floor lacks", ([, css]) => {
  expect(refusals(css)).toEqual(["The class `x` (`field-sizing`)"]);
});

test("a class whose declaration sits under @supports is guarded, in any layout", () => {
  expect(refusals("@supports (field-sizing: content) {\n  .x {\n    field-sizing: content;\n  }\n}")).toEqual([]);
  expect(refusals("@supports (field-sizing:content){.x{field-sizing:content}}")).toEqual([]);
});
