// Each workspace member's declared `@orb/*` dependencies match what the cake allows it: a product package declares
// exactly its PACKAGE_CAKE row and its bridges, and tooling or the testkit declare only members of a lower REPO_LAYERS
// band. A manifest and the dependency rules then cannot drift apart: dependency-cruiser holds the imports, this the
// declarations.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { z } from "zod";
import type { PackageBridge, WorkspacePackage } from "../../tooling/src/floor/shared-facts/packages.ts";
import { bridgesOf, PACKAGE_BRIDGES, PACKAGE_CAKE, REPO_LAYERS } from "../../tooling/src/floor/shared-facts/packages.ts";
import { WORKSPACE_MANIFEST, workspaceMembers } from "../../tooling/src/floor/shared-facts/workspace.ts";

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));
const PACKAGES = "packages/";
const DECLARATION_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;
const Manifest = z.object(Object.fromEntries(DECLARATION_FIELDS.map((field) => [field, z.record(z.string(), z.string()).optional()]))).strip();

interface Drift {
  readonly member: string;
  readonly target: string;
  readonly kind: "undeclared" | "forbidden" | "unplaced";
}

const isProduct = (directory: string): directory is `${typeof PACKAGES}${WorkspacePackage}` =>
  directory.startsWith(PACKAGES) && Object.hasOwn(PACKAGE_CAKE, directory.slice(PACKAGES.length));
// The lowest REPO_LAYERS band whose member is the directory or holds it.
const layerOf = (directory: string): number =>
  REPO_LAYERS.findIndex(({ members }) => members.some((member: string) => directory === member || directory.startsWith(`${member}/`)));

// Every way the members' declarations under `root` differ from what the cake allows.
function declarationDrift(root: string): readonly Drift[] {
  const members = workspaceMembers(root);
  const directoryOf = new Map(members.map(({ name, directory }) => [name, directory]));
  return members.flatMap(({ directory }): Drift[] => {
    const manifest = Manifest.parse(JSON.parse(readFileSync(join(root, directory, "package.json"), "utf8")));
    const declared = new Set(
      DECLARATION_FIELDS.flatMap((field) => Object.keys(manifest[field] ?? {})).flatMap((name) => {
        const target = directoryOf.get(name);
        return target === undefined ? [] : [target];
      }),
    );
    if (isProduct(directory)) {
      const pkg = directory.slice(PACKAGES.length) as WorkspacePackage;
      const allowed = new Set([...PACKAGE_CAKE[pkg], ...Object.keys(bridgesOf(pkg))].map((target) => `${PACKAGES}${target}`));
      return [
        ...[...allowed].filter((target) => !declared.has(target)).map((target) => ({ member: directory, target, kind: "undeclared" as const })),
        ...[...declared].filter((target) => !allowed.has(target)).map((target) => ({ member: directory, target, kind: "forbidden" as const })),
      ];
    }
    const layer = layerOf(directory);
    if (layer < 0 || directory.startsWith(PACKAGES)) {
      return [{ member: directory, target: directory, kind: "unplaced" }];
    }
    return [...declared].filter((target) => layerOf(target) >= layer).map((target) => ({ member: directory, target, kind: "forbidden" as const }));
  });
}

test("every workspace member declares exactly the workspace packages its cake allows", () => {
  expect(declarationDrift(REPOSITORY)).toEqual([]);
  // The reader reaches the members above the cake, so they are judged too.
  expect(workspaceMembers(REPOSITORY).map(({ directory }) => directory)).toEqual(expect.arrayContaining(["tooling", "tests/support", "packages/kit"]));
});

test("a planted declaration the cake forbids, and a cake edge with no declaration, are both reported", async ({ plantedTree }) => {
  const members = workspaceMembers(REPOSITORY);
  const manifests = Object.fromEntries(
    members.map(({ directory }) => [`${directory}/package.json`, readFileSync(join(REPOSITORY, directory, "package.json"), "utf8")]),
  );
  const kit = z.record(z.string(), z.unknown()).parse(JSON.parse(manifests["packages/kit/package.json"] ?? "{}"));
  const db = z.looseObject({ dependencies: z.record(z.string(), z.string()) }).parse(JSON.parse(manifests["packages/db/package.json"] ?? "{}"));
  const uiName = members.find(({ directory }) => directory === "packages/ui")?.name ?? "";
  const kitName = members.find(({ directory }) => directory === "packages/kit")?.name ?? "";
  const { [kitName]: _dropped, ...dbDependencies } = db.dependencies;
  const root = await plantedTree({
    [WORKSPACE_MANIFEST]: readFileSync(join(REPOSITORY, WORKSPACE_MANIFEST), "utf8"),
    ...manifests,
    "packages/kit/package.json": JSON.stringify({ ...kit, dependencies: { [uiName]: "workspace:*" } }),
    "packages/db/package.json": JSON.stringify({ ...db, dependencies: dbDependencies }),
  });
  expect(declarationDrift(root)).toEqual([
    { member: "packages/db", target: "packages/kit", kind: "undeclared" },
    { member: "packages/kit", target: "packages/ui", kind: "forbidden" },
  ]);
});

// A module-resolution read of a package: `import.meta.resolve`, or `.resolve` on a `createRequire` resolver.
const RESOLUTION = /import\.meta\.resolve\(|createRequire\(/u;
type Bridges = Readonly<Record<string, Readonly<Record<string, PackageBridge>>>>;

// Every bridge reader that no longer resolves its target: a missing file, or one that names no resolution of the
// target's package name.
function staleReaders(root: string, bridges: Bridges): readonly string[] {
  const nameOf = new Map(workspaceMembers(root).map(({ name, directory }) => [directory, name]));
  return Object.entries(bridges).flatMap(([pkg, targets]) =>
    Object.entries(targets).flatMap(([target, { readers }]) =>
      readers.flatMap((reader) => {
        const name = nameOf.get(`${PACKAGES}${target}`) ?? "";
        if (!existsSync(join(root, reader))) {
          return [`${pkg}>${target}: ${reader} is missing`];
        }
        const source = readFileSync(join(root, reader), "utf8");
        return RESOLUTION.test(source) && source.includes(`"${name}`) ? [] : [`${pkg}>${target}: ${reader} resolves no ${name}`];
      }),
    ),
  );
}

test("each files-bridge reader still resolves its package, and a stale row is reported", () => {
  expect(staleReaders(REPOSITORY, PACKAGE_BRIDGES)).toEqual([]);
  const readers = Object.values(PACKAGE_BRIDGES).flatMap((targets) => Object.values(targets).flatMap(({ readers: files }: PackageBridge) => files));
  expect(readers.length).toBeGreaterThan(0);
  const stale: Bridges = { kit: { ui: { types: false, readers: ["packages/kit/src/ids/index.ts"], reason: "a planted row whose reader reads nothing" } } };
  expect(staleReaders(REPOSITORY, stale)).toEqual(["kit>ui: packages/kit/src/ids/index.ts resolves no @orb/ui"]);
});
