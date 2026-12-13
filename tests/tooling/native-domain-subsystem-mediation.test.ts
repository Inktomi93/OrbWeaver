// A verb reaches a named subsystem only through injection from its domain's composition root, however deep it sits
// under verbs/: the installed dependency checker refuses the runtime import from a flat or grouped verb and admits the
// type-only import and the composition root's own import.
import { expect, test } from "@orb/testkit/tooling";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const DOMAIN = "packages/server/src/domain/alpha";
const RULE = "domain-substrate-mediates-subsystems";

const PLANTED = {
  [`${DOMAIN}/engine/project.ts`]: "export interface Projection { readonly id: string; }\nexport const project = (): number => 1;",
  [`${DOMAIN}/substrate/pure.ts`]: "export const pure = (): number => 1;",
};

const runtime = (up: string): string => `import { project } from "${up}engine/project.ts"; export const value = project;`;

test.for([
  { name: "a flat verb's runtime import of a subsystem", entry: `${DOMAIN}/verbs/read.ts`, source: runtime("../"), refused: true },
  { name: "a grouped verb's runtime import of a subsystem", entry: `${DOMAIN}/verbs/read/view.ts`, source: runtime("../../"), refused: true },
  { name: "a nested group verb's runtime import of a subsystem", entry: `${DOMAIN}/verbs/read/deep/view.ts`, source: runtime("../../../"), refused: true },
  {
    name: "a grouped verb's type-only import of a subsystem",
    entry: `${DOMAIN}/verbs/read/view.ts`,
    source: 'import type { Projection } from "../../engine/project.ts"; export type Value = Projection;',
    refused: false,
  },
  {
    name: "a grouped verb's runtime import of substrate",
    entry: `${DOMAIN}/verbs/read/view.ts`,
    source: 'import { pure } from "../../substrate/pure.ts"; export const value = pure;',
    refused: false,
  },
  { name: "the composition root's runtime import of a subsystem", entry: `${DOMAIN}/service.ts`, source: runtime("./"), refused: false },
] as const)("the subsystem mediation rule judges $name", async ({ entry, source, refused }, { plantedTree }) => {
  const root = await plantedTree({ ...PLANTED, [entry]: source });
  const violations = await cruiseRules(root, [entry], [RULE]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.filter(({ from }) => from === entry).map((violation) => violation.rule)).toEqual(refused ? [RULE] : []);
});
