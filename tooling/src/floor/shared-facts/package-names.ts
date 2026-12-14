// The package manifest facts the tools read: the package a directory belongs to, and a manifest's exports and imports maps. It loads
// no compiler, so the TypeScript 7.1 graph and the TypeScript 6 lint rules name a library's package by the one walk (D357).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

const PACKAGE_MANIFEST = "package.json";
const PackageManifest = z.looseObject({ name: z.string().optional() });

/** A manifest that names its package, and the directory that holds it. */
export interface NamedManifest {
  readonly name: string;
  readonly directory: string;
}

const manifestsByDirectory = new Map<string, NamedManifest | null>();

/** The nearest manifest at or above `directory` that names its package, or null when none does.
 *  @remarks A nested scope manifest (zod's `v4/classic/package.json`, which only sets the module type) names nothing,
 *  so the walk goes up to the first manifest that names its package. */
export function namedManifest(directory: string): NamedManifest | null {
  const known = manifestsByDirectory.get(directory);
  if (known !== undefined) {
    return known;
  }
  const manifest = join(directory, PACKAGE_MANIFEST);
  const name = existsSync(manifest) ? PackageManifest.parse(JSON.parse(readFileSync(manifest, "utf8"))).name : undefined;
  const parent = dirname(directory);
  let found: NamedManifest | null = null;
  if (name !== undefined) {
    found = { name, directory };
  } else if (parent !== directory) {
    found = namedManifest(parent);
  }
  manifestsByDirectory.set(directory, found);
  return found;
}

/** The name of the package a directory belongs to: the first manifest at or above it that names one. Both compilers name a
 *  library by this, the TypeScript 6 side from its file's directory and the 7.1 side from the program's package directory. */
export const packageNameOf = (directory: string): string | null => namedManifest(directory)?.name ?? null;

const ManifestMaps = z.object({ exports: z.record(z.string(), z.unknown()).optional(), imports: z.record(z.string(), z.unknown()).optional() }).strip();

/** The `exports` map of the manifest at `path`, each target left for its reader to narrow; a manifest with none reads as empty. */
export function manifestExports(path: string): Readonly<Record<string, unknown>> {
  return ManifestMaps.parse(JSON.parse(readFileSync(path, "utf8"))).exports ?? {};
}

/** The keys of the `imports` map of the manifest at `path`, the aliases its package's files may write; none when it has no map. */
export function manifestImportKeys(path: string): readonly string[] {
  return Object.keys(ManifestMaps.parse(JSON.parse(readFileSync(path, "utf8"))).imports ?? {});
}
