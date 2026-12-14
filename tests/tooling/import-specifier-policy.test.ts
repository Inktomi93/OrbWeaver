// The import speller writes only forms the dependency policy accepts, and every form resolves: a relative path within
// one module, to a file module or to a module's door when it climbs at most one directory, `#src/` past that, the
// shallowest front door that carries the import for another module's internals, and a refusal when none does. Each
// written specifier is planted and run through every forbidden rule of the repository.
// @subject tooling/src/floor/shared-facts/import-specifier.ts
import { expect, test } from "@orb/testkit/tooling";
import dependencyCruiser from "../../.dependency-cruiser.ts";
import { importSpecifier } from "../../tooling/src/floor/shared-facts/import-specifier.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const IMPORTS = { "#*": "./src/*/index.ts", "#src/*": "./src/*" };
const ALIASES = Object.keys(IMPORTS);
const RULES = dependencyCruiser.forbidden.flatMap(({ name }) => (name === undefined ? [] : [name]));
const PACKAGES = ["kit", "client", "inference"] as const;
const KIT = "packages/kit/src";
const DEEP = `${KIT}/a/deep/one`;

// Each row imports its own name from `target`; `door` is a front door the row plants, re-exporting that name.
const ROWS = [
  { name: "its own module, one climb", importer: `${KIT}/a/deep/one.ts`, target: `${KIT}/a/one.ts`, door: null, form: "../one.ts" },
  { name: "its own module past one climb", importer: `${DEEP}/two.ts`, target: `${KIT}/a/two.ts`, door: null, form: "#src/a/two.ts" },
  { name: "a file module past one climb", importer: `${DEEP}/three.ts`, target: `${KIT}/three.ts`, door: null, form: "#src/three.ts" },
  { name: "a sibling module's door, one climb", importer: `${KIT}/a/four.ts`, target: `${KIT}/d/index.ts`, door: null, form: "../d/index.ts" },
  {
    name: "a sibling module's internals one climb away, through its door",
    importer: `${KIT}/a/five.ts`,
    target: `${KIT}/e/inner/five.ts`,
    door: `${KIT}/e/index.ts`,
    form: "#e",
  },
  {
    name: "another module through the nested door it groups",
    importer: `${DEEP}/six.ts`,
    target: `${KIT}/f/inner/six.ts`,
    door: `${KIT}/f/inner/index.ts`,
    form: "#f/inner",
  },
  // The package's front door re-exports through a module's door too: a descent into a feature's internals is refused by
  // `client-feature-front-door`, though the inference front door may descend.
  {
    name: "the client front door into a feature",
    importer: "packages/client/src/index.ts",
    target: "packages/client/src/features/preset/deck/view.ts",
    door: "packages/client/src/features/preset/index.ts",
    form: "#features/preset",
  },
  {
    name: "the inference front door into a wire",
    importer: "packages/inference/src/index.ts",
    target: "packages/inference/src/backends/agent-sdk/env.ts",
    door: "packages/inference/src/backends/agent-sdk/index.ts",
    form: "#backends/agent-sdk",
  },
] as const;

const bindingOf = (at: number): string => `N${String(at)}`;
const besideDoor = (door: string, target: string): string => `./${target.slice(door.lastIndexOf("/") + 1)}`;

// Every forbidden rule runs, so the one cruise costs seconds.
test("each written specifier is a form every dependency rule accepts, and it resolves", { timeout: 120_000 }, async ({ plantedTree }) => {
  const doors = new Set(ROWS.flatMap(({ door }) => (door === null ? [] : [door])));
  const written = ROWS.map((row) => importSpecifier(row.importer, row.target, ALIASES, (door) => doors.has(door)));
  const root = await plantedTree({
    ...Object.fromEntries(PACKAGES.map((pkg) => [`packages/${pkg}/package.json`, JSON.stringify({ name: `@orb/${pkg}`, type: "module", imports: IMPORTS })])),
    ...Object.fromEntries(ROWS.map((row, at) => [row.target, `export const ${bindingOf(at)} = ${String(at)};\n`])),
    ...Object.fromEntries(
      ROWS.flatMap((row, at) => (row.door === null ? [] : [[row.door, `export { ${bindingOf(at)} } from "${besideDoor(row.door, row.target)}";\n`]])),
    ),
    ...Object.fromEntries(ROWS.map((row, at) => [row.importer, `export { ${bindingOf(at)} } from "${written[at] ?? ""}";\n`])),
  });
  const violations = await cruiseRules(
    root,
    ROWS.map(({ importer }) => importer),
    RULES,
  );
  expect(unresolvable(violations)).toEqual([]);
  expect(violations).toEqual([]);
  expect(written).toEqual(ROWS.map(({ form }) => form));
});

test("another module's internals that no front door carries are refused, however short the path", () => {
  const spell = (opens: (door: string) => boolean): string => importSpecifier(`${KIT}/a/seven.ts`, `${KIT}/g/inner/seven.ts`, ALIASES, opens);
  expect(() => spell(() => false)).toThrow(/no relative path within one module, `#src\/` path or front door that carries the import resolves/u);
  // Control: the same target is spelled once its module's door carries it.
  expect(spell((door) => door === `${KIT}/g/index.ts`)).toBe("#g");
});
