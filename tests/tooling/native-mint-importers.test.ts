// A mint module admits a value import only from the importers its MINT_IMPORTERS row lists, and a type import from
// anyone unless the row refuses type imports: every row's rule refuses a planted import from a module it does not list.
import { expect, test } from "@orb/testkit/tooling";
import { MINT_IMPORTERS } from "../../.dependency-cruiser.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

// A sibling of each mint that no row lists, and a test beside it.
const STRANGER = "packages/inference/src/roles/mint-stranger-probe.ts";
const TEST = "tests/inference/mint-stranger-probe.test.ts";
const MINTED = "export const minted = (): number => 1;\nexport interface Minted { readonly n: number }";

const specifier = (from: string, to: string): string => {
  const up = from
    .split("/")
    .slice(0, -1)
    .map(() => "..");
  return `${up.join("/")}/${to}`;
};
const valueImport = (from: string, mint: string): string => `import { minted } from "${specifier(from, mint)}";\nexport const value = minted;`;
const typeImport = (from: string, mint: string): string => `import type { Minted } from "${specifier(from, mint)}";\nexport type Value = Minted;`;

const ROWS = Object.entries(MINT_IMPORTERS).map(([name, row]) => ({ rule: `mint-importers-${name}`, ...row }));

// A directory importer admits a module planted under it.
const plantedAt = (importer: string): string => (importer.endsWith("/") ? `${importer}mint-owner-probe.ts` : importer);

test.for(ROWS)("$rule refuses a value import from a module it does not list", async ({ rule, mint, importers, tests }, { plantedTree }) => {
  const owners = Object.keys(importers).map(plantedAt);
  const root = await plantedTree({
    [mint]: MINTED,
    ...Object.fromEntries(owners.map((owner) => [owner, valueImport(owner, mint)])),
    [STRANGER]: valueImport(STRANGER, mint),
    [TEST]: valueImport(TEST, mint),
  });
  const violations = await cruiseRules(root, [...owners, STRANGER, TEST], [rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.map(({ from }) => from).toSorted()).toEqual(tests ? [STRANGER] : [STRANGER, TEST].toSorted());
});

test.for(ROWS)(
  "$rule judges a type import from a module it does not list by its typeImports mode",
  async ({ rule, mint, importers, typeImports }, { plantedTree }) => {
    const owner = plantedAt(Object.keys(importers)[0] ?? "");
    const root = await plantedTree({ [mint]: MINTED, [owner]: typeImport(owner, mint), [STRANGER]: typeImport(STRANGER, mint) });
    const violations = await cruiseRules(root, [owner, STRANGER], [rule]);
    expect(unresolvable(violations)).toEqual([]);
    expect(violations.map(({ from }) => from)).toEqual(typeImports === "refused" ? [STRANGER] : []);
  },
);
