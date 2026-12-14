// The rules `.dependency-cruiser.ts` generates from the cake tables in tooling/src/floor/shared-facts/: each band refuses
// an import of every band above it and passes one below it, a peer band refuses a peer, and an unplaced child of a cake
// root is refused. Each case plants files for every band the table names, so a row added only to the table is judged.
import { posix } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/tooling";
import dependencyCruiser from "../../.dependency-cruiser.ts";
import { INFERENCE_BACKEND_SEAMS } from "../../tooling/src/floor/shared-facts/inference-tiers.ts";
import { CONTRACTS_TIERS, DB_TIERS, UI_AREAS } from "../../tooling/src/floor/shared-facts/package-layers.ts";
import type { CakeBand, WorkspacePackage } from "../../tooling/src/floor/shared-facts/packages.ts";
import { bridgesOf, PACKAGE_CAKE, REPO_LAYERS } from "../../tooling/src/floor/shared-facts/packages.ts";
import { SERVER_ENTRY_LAYERS, SERVER_TIERS } from "../../tooling/src/floor/shared-facts/placement.ts";
import type { Violation } from "./_native-cruise.ts";
import { cruiseRules, unresolvable } from "./_native-cruise.ts";

interface CakeCase {
  readonly cake: string;
  readonly root: string;
  readonly bands: readonly CakeBand[];
  readonly placed: boolean;
}

const CAKES: readonly CakeCase[] = [
  { cake: "repo", root: "", bands: REPO_LAYERS, placed: false },
  { cake: "server", root: "packages/server/src/", bands: [...SERVER_TIERS.map((tier) => ({ members: [tier] })), { members: ["index.ts"] }], placed: true },
  { cake: "entry", root: "packages/server/src/entry/", bands: SERVER_ENTRY_LAYERS, placed: true },
  { cake: "inference-backends", root: "packages/inference/src/backends/", bands: INFERENCE_BACKEND_SEAMS, placed: true },
  { cake: "ui", root: "packages/ui/src/", bands: UI_AREAS.bands, placed: true },
  { cake: "contracts", root: "packages/contracts/src/", bands: CONTRACTS_TIERS.bands, placed: true },
  { cake: "db", root: "packages/db/src/", bands: DB_TIERS.bands, placed: true },
];

const GENERATED = /-(?:below-[^/]+|peer-independent|child-placed)$/u;
// The generated rules of one cake, by its name prefix; a longer cake name that shares the prefix is its own cake.
const rulesOf = (cake: string): string[] =>
  dependencyCruiser.forbidden
    .map(({ name }) => name ?? "")
    .filter(
      (name) =>
        name.startsWith(`${cake}-`) &&
        GENERATED.test(name) &&
        !CAKES.some((other) => other.cake !== cake && other.cake.startsWith(`${cake}-`) && name.startsWith(`${other.cake}-`)),
    );

// The file a planted edge starts or ends at for a band member: the member itself when it is a file.
const fileOf = (root: string, member: string, name: string): string => (member.includes(".") ? `${root}${member}` : `${root}${member}/${name}.ts`);
const specifier = (from: string, to: string): string => {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith(".") ? path : `./${path}`;
};

// A planted tree: each source file imports its targets, and every file exports one value.
function treeOf(edges: readonly (readonly [string, string])[]): Record<string, string> {
  const files = new Map<string, string[]>();
  for (const [from, to] of edges) {
    files.set(from, [
      ...(files.get(from) ?? []),
      `import { op as op${String(files.get(from)?.length ?? 0)} } from "${specifier(from, to)}";\nvoid op${String(files.get(from)?.length ?? 0)};\n`,
    ]);
    files.set(to, files.get(to) ?? []);
  }
  return Object.fromEntries([...files].map(([path, lines]) => [path, `${lines.join("")}export const op = 1;\n`]));
}

const refusedEdges = (violations: readonly Violation[]): Set<string> => new Set(violations.map(({ from, to }) => `${from}>${to}`));

test.for(CAKES)("the $cake cake refuses each upward edge and passes each downward one", async ({ cake, root, bands, placed }, { plantedTree }) => {
  const up = bands
    .slice(0, -1)
    .map((band, index) => [fileOf(root, band.members[0] ?? "", "probe-up"), fileOf(root, bands[index + 1]?.members[0] ?? "", "probe-target")] as const);
  const down = bands
    .slice(1)
    .map((band, index) => [fileOf(root, band.members[0] ?? "", "probe-down"), fileOf(root, bands[index]?.members[0] ?? "", "probe-low")] as const);
  const peers = bands.flatMap(({ members, independent }) =>
    independent === true && members.length > 1
      ? [[fileOf(root, members[0] ?? "", "probe-peer"), fileOf(root, members[1] ?? "", "probe-peer-target")] as const]
      : [],
  );
  const unplaced = placed ? [[fileOf(root, bands[0]?.members[0] ?? "", "probe-unplaced"), `${root}cb-unplaced/probe.ts`] as const] : [];
  const edges = [...up, ...down, ...peers, ...unplaced];
  const tree = await plantedTree(treeOf(edges));
  const violations = await cruiseRules(tree, [...new Set(edges.map(([from]) => from))], rulesOf(cake));
  expect(unresolvable(violations)).toEqual([]);
  const refused = refusedEdges(violations);
  const judged = (pairs: readonly (readonly [string, string])[]): { edge: string; refused: boolean }[] =>
    pairs.map(([from, to]) => ({ edge: `${from}>${to}`, refused: refused.has(`${from}>${to}`) }));
  const all = (pairs: readonly (readonly [string, string])[], verdict: boolean): { edge: string; refused: boolean }[] =>
    pairs.map(([from, to]) => ({ edge: `${from}>${to}`, refused: verdict }));
  expect(judged(nonEmpty(up))).toEqual(all(up, true));
  expect(judged(nonEmpty(down))).toEqual(all(down, false));
  expect(judged([...peers, ...unplaced])).toEqual(all([...peers, ...unplaced], true));
});

// Each package imports a file of every other package: the cake rule refuses every package its row and its type bridges
// do not name, and a type bridge refuses a runtime import.
test("each package imports only its PACKAGE_CAKE row, and a type bridge carries types only", async ({ plantedTree }) => {
  const packages = Object.keys(PACKAGE_CAKE) as WorkspacePackage[];
  const target = (pkg: string): string => `packages/${pkg}/src/probe-target.ts`;
  const source = (pkg: string): string => `packages/${pkg}/src/probe.ts`;
  const files: Record<string, string> = Object.fromEntries(packages.map((pkg) => [target(pkg), "export type Op = 1;\nexport const op = 1;\n"]));
  for (const pkg of packages) {
    files[source(pkg)] = packages
      .filter((other) => other !== pkg)
      .map(
        (other, at) =>
          `import type { Op as Op${String(at)} } from "${specifier(source(pkg), target(other))}";\nexport type Uses${String(at)} = Op${String(at)};\n`,
      )
      .join("");
  }
  const runtimeBridges = packages.flatMap((pkg) =>
    Object.entries(bridgesOf(pkg)).flatMap(([other, bridge]) => (bridge.types ? [[`packages/${pkg}/src/probe-runtime.ts`, target(other)] as const] : [])),
  );
  for (const [from, to] of runtimeBridges) {
    files[from] = `import { op } from "${specifier(from, to)}";\nvoid op;\n`;
  }
  const tree = await plantedTree(files);
  const rules = dependencyCruiser.forbidden
    .map(({ name }) => name ?? "")
    .filter((name) => /^[a-z-]+-(?:cake|[a-z-]+-types-only)$/u.test(name) && packages.some((pkg) => name.startsWith(`${pkg}-`)));
  const violations = await cruiseRules(tree, [...packages.map(source), ...runtimeBridges.map(([from]) => from)], rules);
  expect(unresolvable(violations)).toEqual([]);
  const refused = refusedEdges(violations.filter(({ rule }) => rule.endsWith("-cake")));
  const verdicts = packages.flatMap((pkg) =>
    packages
      .filter((other) => other !== pkg)
      .map((other) => ({
        edge: `${pkg}>${other}`,
        refused: refused.has(`${source(pkg)}>${target(other)}`),
        expected: !(PACKAGE_CAKE[pkg] as readonly string[]).includes(other) && bridgesOf(pkg)[other]?.types !== true,
      })),
  );
  expect(nonEmpty(verdicts).filter(({ refused: got, expected }) => got !== expected)).toEqual([]);
  const typeOnly = refusedEdges(violations.filter(({ rule }) => rule.endsWith("-types-only")));
  expect(nonEmpty(runtimeBridges).filter(([from, to]) => !typeOnly.has(`${from}>${to}`))).toEqual([]);
});
