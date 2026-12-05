// `orb/no-type-forward` reports each spelling of a type re-export and passes a value re-export and a local type export;
// with `workspaceOnly` it reports only a forward from another workspace package.
import { expect, test } from "@orb/testkit/tooling";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { noTypeForwardRule } from "../../tooling/src/eslint/type-forward.ts";

const RULE = "orb/no-type-forward";

/** The column of each finding in `source`, linted as a door below a package root or as any other file. */
function findings(source: string, workspaceOnly: boolean): number[] {
  const found = new Linter().verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: { orb: { rules: { "no-type-forward": noTypeForwardRule } } },
      languageOptions: { parser: tseslint.parser },
      rules: { [RULE]: ["error", { workspaceOnly }] },
    },
    { filename: "packages/server/src/domain/probe/index.ts" },
  );
  expect(found.filter(({ fatal }) => fatal === true)).toEqual([]);
  return found.map(({ column }) => column);
}

test.for([
  { name: "a type-only named forward", source: 'export type { A } from "./a.ts";', every: [1], workspace: [] },
  { name: "a type-only star forward", source: 'export type * from "./a.ts";', every: [1], workspace: [] },
  { name: "a type specifier inside a value forward", source: 'export { b, type A } from "./a.ts";', every: [13], workspace: [] },
  { name: "a value forward", source: 'export { b } from "./a.ts";', every: [], workspace: [] },
  { name: "a local type export", source: 'import type { A } from "./a.ts";\nexport type { A };', every: [], workspace: [] },
  { name: "a type alias", source: 'import type { A } from "./a.ts";\nexport type B = A;', every: [], workspace: [] },
  { name: "a workspace package's type", source: 'export type { A } from "@orb/contracts/assets";', every: [1], workspace: [1] },
  { name: "a workspace type specifier", source: 'export { b, type A } from "@orb/kit/guards";', every: [13], workspace: [13] },
  { name: "a workspace star forward", source: 'export type * from "@orb/contracts/chat";', every: [1], workspace: [1] },
])("the forward rule reports $name where it should", ({ source, every, workspace }) => {
  expect(findings(source, false)).toEqual(every);
  expect(findings(source, true)).toEqual(workspace);
});
