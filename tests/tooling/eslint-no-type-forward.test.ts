// `orb/no-type-forward` reports each spelling of a type re-export, including an export of a name imported as a type,
// and passes a value re-export, a locally declared type and a type alias; with `workspaceOnly` it reports only a
// forward from another workspace package, and `contractHome` admits a forward from that one module (D327).

import { expect, test } from "@orb/testkit/tooling";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { noTypeForwardRule } from "../../tooling/src/eslint/type-forward.ts";

const RULE = "orb/no-type-forward";
const CONTRACT_HOME = "./contract.ts";

/** The column of each finding in `source`, linted under the rule's options. */
function findings(source: string, options: { readonly workspaceOnly?: boolean; readonly contractHome?: string }): number[] {
  const found = new Linter().verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: { orb: { rules: { "no-type-forward": noTypeForwardRule } } },
      languageOptions: { parser: tseslint.parser },
      rules: { [RULE]: ["error", options] },
    },
    { filename: "packages/server/src/domain/probe/index.ts" },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.map(({ column }) => column);
}

test.for([
  { name: "a type-only named forward", source: 'export type { A } from "./a.ts";', every: [1], workspace: [] },
  { name: "a type-only star forward", source: 'export type * from "./a.ts";', every: [1], workspace: [] },
  { name: "a type specifier inside a value forward", source: 'export { b, type A } from "./a.ts";', every: [13], workspace: [] },
  { name: "a value forward", source: 'export { b } from "./a.ts";', every: [], workspace: [] },
  { name: "an export of a type import", source: 'import type { A } from "./a.ts";\nexport type { A };', every: [15], workspace: [] },
  { name: "an export of a type specifier import", source: 'import { type A } from "./a.ts";\nexport { A };', every: [10], workspace: [] },
  { name: "a type export of a value import", source: 'import { A } from "./a.ts";\nexport type { A };', every: [15], workspace: [] },
  { name: "a value export of a value import", source: 'import { b } from "./a.ts";\nexport { b };', every: [], workspace: [] },
  { name: "a locally declared type", source: "type A = string;\nexport type { A };", every: [], workspace: [] },
  { name: "a type alias", source: 'import type { A } from "./a.ts";\nexport type B = A;', every: [], workspace: [] },
  { name: "a workspace package's type", source: 'export type { A } from "@orb/contracts/assets";', every: [1], workspace: [1] },
  { name: "a workspace type specifier", source: 'export { b, type A } from "@orb/kit/guards";', every: [13], workspace: [13] },
  { name: "a workspace star forward", source: 'export type * from "@orb/contracts/chat";', every: [1], workspace: [1] },
  { name: "an export of a workspace type import", source: 'import type { A } from "@orb/kit/ids";\nexport type { A };', every: [15], workspace: [15] },
])("the forward rule reports $name where it should", ({ source, every, workspace }) => {
  expect(findings(source, {})).toEqual(every);
  expect(findings(source, { workspaceOnly: true })).toEqual(workspace);
});

test.for([
  { name: "a forward from the contract home", source: `export type { A } from "${CONTRACT_HOME}";`, found: [] },
  { name: "an export of a type imported from the contract home", source: `import type { A } from "${CONTRACT_HOME}";\nexport type { A };`, found: [] },
  { name: "a forward from another module", source: 'export type { A } from "./a.ts";', found: [1] },
])("a contract home admits only its own forwards: $name", ({ source, found }) => {
  expect(findings(source, { contractHome: CONTRACT_HOME })).toEqual(found);
});
