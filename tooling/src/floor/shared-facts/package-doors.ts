// A workspace package's doors: the `exports` entries another package imports it through. It reads a manifest's parsed
// `exports` map and touches no file system, so the codemods' sandbox and the unwired tool pick a door alike.
//
// - A conditional entry resolves as TypeScript and Node resolve it: the first key in the object's own order that is an
//   active condition wins, and a condition whose value names no path falls through to the next.
// - A door opens on a file when it names that file, or when it is an index file whose directory holds the file. The
//   nearest door wins: one naming the file itself, then the deepest index above it.

/** The conditions a door's target object is read through: a type-aware ESM import. */
const EXPORT_CONDITIONS: ReadonlySet<string> = new Set(["types", "import", "default"]);
const WORKSPACE_SCOPE = "@orb/";
const ROOT_KEY = ".";
const INDEX_FILE = /\/index\.tsx?$/u;
const LEADING_DOT = /^\.\//u;

/** One `exports` entry: its key, the specifier another package writes for it, and the repository file it opens on. */
export interface PackageDoor {
  readonly key: string;
  readonly specifier: string;
  readonly file: string;
}

/** The path an `exports` value resolves to, or null when no active condition names one. */
export function exportTarget(entry: unknown): string | null {
  if (typeof entry === "string") {
    return entry;
  }
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
    return null;
  }
  for (const [condition, value] of Object.entries(entry)) {
    const found = EXPORT_CONDITIONS.has(condition) ? exportTarget(value) : null;
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** The specifier another package writes for the door `key` of the workspace package in `packages/<pkg>`. */
export const doorSpecifier = (pkg: string, key: string): string =>
  key === ROOT_KEY ? `${WORKSPACE_SCOPE}${pkg}` : `${WORKSPACE_SCOPE}${pkg}/${key.replace(LEADING_DOT, "")}`;

/** Every door of the package in `packages/<pkg>`, from its manifest's `exports` map, in the map's order. */
export function packageDoors(pkg: string, exports: Readonly<Record<string, unknown>>): readonly PackageDoor[] {
  return Object.entries(exports).flatMap(([key, value]) => {
    const target = exportTarget(value);
    return target === null ? [] : [{ key, specifier: doorSpecifier(pkg, key), file: `packages/${pkg}/${target.replace(LEADING_DOT, "")}` }];
  });
}

// How near a door is to the file it opens on: the file itself first, then the deepest index.
const nearness = (door: PackageDoor, file: string): number => (door.file === file ? Number.POSITIVE_INFINITY : door.file.split("/").length);

/** The doors of a package that open on `file`, nearest first. */
export function doorsOpeningOn(pkg: string, exports: Readonly<Record<string, unknown>>, file: string): readonly PackageDoor[] {
  return packageDoors(pkg, exports)
    .filter((door) => door.file === file || (INDEX_FILE.test(door.file) && file.startsWith(door.file.slice(0, door.file.lastIndexOf("/") + 1))))
    .toSorted((a, b) => nearness(b, file) - nearness(a, file));
}
