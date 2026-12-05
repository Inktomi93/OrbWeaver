// Every area under `packages/inference-next/src/` is classified in `.dependency-cruiser.ts` as a grouping area (each
// file is a module) or a directory area (one module behind its front door). The classification decides which aliased
// imports `package-subpath-crossing` refuses, so a new area left to the catch-all would get a verdict nobody chose.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { INFERENCE_NEXT_AREAS } from "../../.dependency-cruiser.ts";
import { cruiseRules, fires, unresolvable } from "./_native-cruise.ts";

const RULE = "package-subpath-crossing";
const SRC = "packages/inference-next/src";
const PACKAGE = JSON.stringify({ name: "@orb/inference-next", imports: { "#*": "./src/*/index.ts", "#src/*": "./src/*" } });
const IMPORTER = `${SRC}/probe.ts`;

const byName = (a: string, b: string): number => a.localeCompare(b);

const REAL_AREAS = readdirSync(join(import.meta.dirname, "../..", SRC), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

test("every real area is classified once and no classified area is missing from the tree", () => {
  const classified = [...INFERENCE_NEXT_AREAS.grouping, ...INFERENCE_NEXT_AREAS.directory];
  expect(REAL_AREAS.length).toBeGreaterThan(0);
  expect(classified.toSorted(byName)).toEqual(REAL_AREAS.toSorted(byName));
});

// Each row reaches one file of an area through the `#src/` alias from a module outside it.
const REACHES = [
  { name: "a planner file, which is its own door", target: "plan/structured.ts", blocked: false },
  { name: "a contract file, which is its own door", target: "contract/http.ts", blocked: false },
  { name: "a loose backend file, which is its own door", target: "backends/dispatch.ts", blocked: false },
  { name: "the inside of one wire", target: "backends/http/fetch-json.ts", blocked: true },
  { name: "the inside of capability", target: "capability/floor.ts", blocked: true },
  { name: "the inside of catalog", target: "catalog/rows.ts", blocked: true },
  { name: "the inside of identity", target: "identity/model-key.ts", blocked: true },
  { name: "the inside of resolve", target: "resolve/embed.ts", blocked: true },
  { name: "the inside of roles", target: "roles/executor.ts", blocked: true },
  { name: "the inside of route", target: "route/select.ts", blocked: true },
] as const;

test("every area has a case that pins its classification", () => {
  const covered = new Set(REACHES.map(({ target }) => target.slice(0, target.indexOf("/"))));
  expect([...covered].toSorted(byName)).toEqual(REAL_AREAS.toSorted(byName));
});

test.for(REACHES)("the aliased import of $name is judged by the classification (blocked=$blocked)", async (row, { plantedTree }) => {
  const root = await plantedTree({
    "packages/inference-next/package.json": PACKAGE,
    [IMPORTER]: `export { value } from "#src/${row.target}";`,
    [`${SRC}/${row.target}`]: "export const value = 1;",
  });
  const violations = await cruiseRules(root, [IMPORTER], [RULE]);
  expect(unresolvable(violations)).toEqual([]);
  expect(fires(violations, RULE, [IMPORTER])).toBe(row.blocked);
});
