// dependency-cruiser's own checks over the cake: a folder cycle in each CYCLE_AREAS area, a folder that leans on a less
// stable one at each INSTABILITY_LEVELS level, an import of an ancestor door, a dynamic import outside LAZY_LOADERS,
// an npm license outside the allowed list, and each required rule's missing reach. Every case has a passing control.
import { expect, test } from "@orb/testkit/tooling";
import { CYCLE_AREAS } from "../../tooling/src/floor/shared-facts/cake-areas.ts";
import { LAZY_LOADERS } from "../../tooling/src/floor/shared-facts/lazy-loaders.ts";
import { LICENSE_PACKAGES_ALLOWED, LICENSES_ALLOWED } from "../../tooling/src/floor/shared-facts/licenses.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

const OP = "export const op = 1;\n";
const imports = (...specifiers: readonly string[]): string =>
  `${specifiers.map((path, at) => `import { op as op${String(at)} } from "${path}";\nvoid op${String(at)};\n`).join("")}${OP}`;

// The folder an area's regex names: its literal path, or the parent of a `[^/]+$` level.
const folderOf = (area: string): string => area.replace(/^\^/u, "").replace(/\/\[\^\/\]\+\$$/u, "");

test.for(Object.entries(CYCLE_AREAS))("folder-cycle-%s refuses two folders that import each other", async ([area, path], { plantedTree }) => {
  const base = folderOf(path);
  const rule = `folder-cycle-${area}`;
  const cycle = await plantedTree({ [`${base}/cb-a/x.ts`]: imports("../cb-b/x.ts"), [`${base}/cb-b/x.ts`]: imports("../cb-a/x.ts") });
  const cycled = await cruiseRules(cycle, [`${base}/cb-a/x.ts`], [rule]);
  expect(unresolvable(cycled)).toEqual([]);
  expect(cycled.some((violation) => violation.rule === rule)).toBe(true);
  const oneWay = await plantedTree({ [`${base}/cb-a/x.ts`]: imports("../cb-b/x.ts"), [`${base}/cb-b/x.ts`]: OP });
  // Only this rule runs, so the whole result is its verdict; the cycled case above is the positive control.
  expect(await cruiseRules(oneWay, [`${base}/cb-a/x.ts`], [rule])).toEqual([]);
});

// A folder with two importers and one import (instability 1/3) that imports a folder with one importer and two imports
// (2/3) leans on a less stable folder; the reverse edge does not.
test.for([
  ["instability-server-layers", "packages/server/src", ["transport", "entry"], "infra", "domain", ["primitives", "foundation"]],
  ["instability-server-domains", "packages/server/src/domain", ["cb-one", "cb-two"], "cb-stable", "cb-loose", ["cb-three", "cb-four"]],
] as const)("%s refuses a stable folder that imports a less stable one", async ([rule, base, importers, stable, loose, leaves], { plantedTree }) => {
  const plant = (from: string, to: string): Record<string, string> => ({
    ...Object.fromEntries(importers.map((name) => [`${base}/${name}/x.ts`, imports(`../${from}/x.ts`)])),
    [`${base}/${from}/x.ts`]: imports(`../${to}/x.ts`),
    [`${base}/${to}/x.ts`]: imports(...leaves.map((name) => `../${name}/x.ts`)),
    ...Object.fromEntries(leaves.map((name) => [`${base}/${name}/x.ts`, OP])),
  });
  const entries = importers.map((name) => `${base}/${name}/x.ts`);
  const leaning = await cruiseRules(await plantedTree(plant(stable, loose)), entries, [rule]);
  expect(unresolvable(leaning)).toEqual([]);
  expect(leaning.filter((violation) => violation.rule === rule).map(({ from, to }) => `${from}>${to}`)).toEqual([`${base}/${stable}>${base}/${loose}`]);
  // A floor folder with no imports of its own (instability 0) is stabler than the folder that imports it.
  const floor = leaves[0];
  const settled = await cruiseRules(
    await plantedTree({
      ...Object.fromEntries(importers.map((name) => [`${base}/${name}/x.ts`, imports(`../${stable}/x.ts`)])),
      [`${base}/${stable}/x.ts`]: imports(`../${floor}/x.ts`),
      [`${base}/${floor}/x.ts`]: OP,
    }),
    entries,
    [rule],
  );
  expect(unresolvable(settled)).toEqual([]);
  expect(settled).toEqual([]);
});

test("no-own-ancestor-door refuses a file that enters its own module through the module's door", async ({ plantedTree }) => {
  const rule = "no-own-ancestor-door";
  const root = await plantedTree({
    "packages/kit/src/cb-mod/index.ts": OP,
    "packages/kit/src/cb-mod/inner/x.ts": imports("../index.ts"),
    "packages/kit/src/cb-other/x.ts": imports("../cb-mod/index.ts"),
  });
  const violations = await cruiseRules(root, ["packages/kit/src/cb-mod/inner/x.ts", "packages/kit/src/cb-other/x.ts"], [rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.filter((violation) => violation.rule === rule).map(({ from }) => from)).toEqual(["packages/kit/src/cb-mod/inner/x.ts"]);
});

test("dynamic-import-named-loaders refuses import() outside the files LAZY_LOADERS names", async ({ plantedTree }) => {
  const rule = "dynamic-import-named-loaders";
  const named = Object.keys(LAZY_LOADERS).find((path) => path.startsWith("packages/kit/") || path.startsWith("packages/ui/")) ?? "";
  expect(named).not.toBe("");
  const lazy = (path: string): string => `export const load = async (): Promise<unknown> => import("${path}");\n`;
  const loose = "packages/ui/src/lib/cb-lazy.ts";
  const target = "packages/ui/src/lib/cb-target.ts";
  const root = await plantedTree({
    [loose]: lazy("./cb-target.ts"),
    [named]: lazy(`${"../".repeat(named.split("/").length - 4)}lib/cb-target.ts`),
    [target]: OP,
  });
  const violations = await cruiseRules(root, [loose, named], [rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.filter((violation) => violation.rule === rule).map(({ from }) => from)).toEqual([loose]);
});

test("npm-license-allowed refuses a package under a license the list does not name, unless the package is named", async ({ plantedTree }) => {
  const rule = "npm-license-allowed";
  const [named = ""] = Object.keys(LICENSE_PACKAGES_ALLOWED);
  const npm = (name: string, license: string): Record<string, string> => ({
    [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "1.0.0", license, main: "index.js" }),
    [`node_modules/${name}/index.js`]: "export const op = 1;\n",
  });
  const source = "packages/kit/src/cb-npm/x.ts";
  const root = await plantedTree({
    "package.json": JSON.stringify({ name: "cb-root", dependencies: { "cb-copyleft": "1.0.0", "cb-allowed": "1.0.0", [named]: "1.0.0" } }),
    ...npm("cb-copyleft", "GPL-3.0-only"),
    ...npm("cb-allowed", LICENSES_ALLOWED[0]),
    ...npm(named, "SEE LICENSE IN README.md"),
    [source]: imports("cb-copyleft", "cb-allowed", named),
  });
  const violations = await cruiseRules(root, [source], [rule]);
  expect(unresolvable(violations)).toEqual([]);
  expect(violations.filter((violation) => violation.rule === rule).map(({ to }) => to)).toEqual(["node_modules/cb-copyleft/index.js"]);
});

// Each required rule: a module that reaches what it must passes, and the same module without the reach is refused.
const REQUIRED_CASES = [
  {
    rule: "tests-node-run-through-testkit",
    module: "tests/kit/cb-probe.test.ts",
    reach: "tests/support/node/index.ts",
  },
  {
    rule: "tests-ct-mount-through-testkit",
    module: "tests/client/cb-probe.ct.tsx",
    reach: "tests/support/node/ct-corpus.ts",
  },
  {
    rule: "tests-story-mounts-through-testkit",
    module: "tests/client/_cb-probe-stories.tsx",
    reach: "tests/support/browser/ct-data-providers.tsx",
  },
  {
    rule: "tests-server-int-through-composed-root",
    module: "tests/server/domain/cb-probe.int.test.ts",
    reach: "tests/support/node/composed.ts",
  },
  {
    rule: "domain-door-forwards-service",
    module: "packages/server/src/domain/cb-probe/index.ts",
    reach: "packages/server/src/domain/cb-probe/service.ts",
  },
  {
    rule: "domain-service-reads-contract",
    module: "packages/server/src/domain/cb-probe/service.ts",
    reach: "packages/server/src/domain/cb-probe/contract/service.ts",
  },
  {
    rule: "entry-process-reaches-composition",
    module: "packages/server/src/entry/lifecycle.ts",
    reach: "packages/server/src/entry/compose/index.ts",
  },
] as const;

const relativeTo = (from: string, to: string): string => `${"../".repeat(from.split("/").length - 1)}${to}`;

test.for(REQUIRED_CASES)("$rule refuses $module without its reach", async ({ rule, module, reach }, { plantedTree }) => {
  const reaching = await cruiseRules(await plantedTree({ [module]: imports(relativeTo(module, reach)), [reach]: OP }), [module], [rule]);
  expect(unresolvable(reaching)).toEqual([]);
  expect(reaching).toEqual([]);
  const bare = await cruiseRules(await plantedTree({ [module]: OP }), [module], [rule]);
  expect(bare.filter((violation) => violation.rule === rule).map(({ from }) => from)).toEqual([module]);
});
