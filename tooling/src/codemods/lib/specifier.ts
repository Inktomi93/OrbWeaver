// The import specifier a codemod writes for a target module, spelled the way Core-0 §1 and the module table want it.
//
// - Inside one module a relative import climbs at most one directory (policy `package-parent-climb`); a deeper target is
//   named by `#src/`.
// - Another module is entered only through its door (policy `package-subpath-crossing`): a file module by `#src/<file>`,
//   a directory module by its front door `#<dir>`, which the package's `#*` import map resolves to its `index.ts`. A
//   target inside another directory module is named by that door, so a door that does not export the binding fails the
//   typecheck instead of crossing the boundary.
// - An alias form is written only when the package's `imports` map declares it; with no form left the target is refused.
// - A specifier that is not a repository path, such as `@orb/kit/ids`, is already a package door and is kept as written.
// - A plan's own relative or `#` specifier is read against the importing file and rewritten to the policy form, never
//   copied: one spelling in every planned file climbs or crosses a boundary in some of them. The target it names is
//   unambiguous, so a rewrite loses nothing a refusal would keep.

import { GROUPING_DIRS } from "../../floor/shared-facts/module-shapes.ts";
import type { PlanReader } from "./plan.ts";
import { optionalField, parsePlan, planEntries, planObject, planValue } from "./plan.ts";

const PACKAGE_SOURCE = /^packages\/(?<pkg>[^/]+)\/src\/(?<rest>.+)$/u;
const SUBPATH_ALIAS = "#src/";
const DOOR_ALIAS = "#";
// The `imports` map keys that make each alias form resolve.
const SUBPATH_KEY = `${SUBPATH_ALIAS}*`;
const DOOR_KEY = `${DOOR_ALIAS}*`;
const INDEX_FILE = /^index\.tsx?$/u;
const ALL_GROUPING = "*";

interface Located {
  readonly pkg: string;
  /** The path under the package's `src`. */
  readonly rest: string;
}

function locate(path: string): Located | undefined {
  const groups = PACKAGE_SOURCE.exec(path)?.groups;
  const pkg = groups?.["pkg"];
  const rest = groups?.["rest"];
  return pkg === undefined || rest === undefined ? undefined : { pkg, rest };
}

const isGrouped = (pkg: string): pkg is keyof typeof GROUPING_DIRS => Object.hasOwn(GROUPING_DIRS, pkg);

/** The module a file belongs to under its package's `src`, and whether that module is the file itself. */
export function moduleOf(pkg: string, rest: string): { readonly module: string; readonly isFile: boolean } {
  const segments = rest.split("/");
  const grouping: readonly string[] = isGrouped(pkg) ? GROUPING_DIRS[pkg] : [];
  const [top = "", child] = segments;
  const grouped = grouping.includes(ALL_GROUPING) || grouping.includes(top);
  const depth = grouped ? 2 : 1;
  if (segments.length <= depth) {
    return { module: rest, isFile: true };
  }
  return { module: grouped && child !== undefined ? `${top}/${child}` : top, isFile: false };
}

// The relative specifier from `fromDir` to `to`, both under one `src`, or undefined when it climbs more than one directory.
function shallowRelative(fromDir: readonly string[], to: readonly string[]): string | undefined {
  let shared = 0;
  while (shared < fromDir.length && shared < to.length - 1 && fromDir[shared] === to[shared]) {
    shared += 1;
  }
  const climbs = fromDir.length - shared;
  if (climbs > 1) {
    return undefined;
  }
  const down = to.slice(shared).join("/");
  return climbs === 0 ? `./${down}` : `../${down}`;
}

/** The package a repository path sits in, when it is under a package's `src`. */
export const packageOf = (path: string): string | undefined => locate(path)?.pkg;

/**
 * A `package.json`'s `imports` map, in its order: each alias to its target, a path pattern or a conditions object. A
 * manifest with no map has none; a map that is not an object is refused.
 */
export const planImports: PlanReader<ReadonlyMap<string, unknown>> = (value, at) =>
  optionalField(planObject(value, at), at, "imports", planEntries(planValue)) ?? new Map<string, unknown>();

/** The keys of a package's `imports` map, from its `package.json` text. */
export const importAliases = (packageJson: string): readonly string[] => [...parsePlan(packageJson, planImports).keys()];

// The specifier between two files of one package, or undefined when no form the policy allows resolves there.
function samePackageSpecifier(from: Located, to: Located, aliases: readonly string[]): string | undefined {
  const fromModule = moduleOf(from.pkg, from.rest).module;
  const toModule = moduleOf(to.pkg, to.rest);
  const inModule = fromModule === toModule.module;
  const toSegments = to.rest.split("/");
  const isIndexDoor = INDEX_FILE.test(toSegments.at(-1) ?? "") && toSegments.slice(0, -1).join("/") === toModule.module;
  const relative = inModule || toModule.isFile || isIndexDoor ? shallowRelative(from.rest.split("/").slice(0, -1), toSegments) : undefined;
  if (relative !== undefined) {
    return relative;
  }
  if ((inModule || toModule.isFile) && aliases.includes(SUBPATH_KEY)) {
    return `${SUBPATH_ALIAS}${to.rest}`;
  }
  return !(inModule || toModule.isFile) && aliases.includes(DOOR_KEY) ? `${DOOR_ALIAS}${toModule.module}` : undefined;
}

/**
 * The specifier `importer` writes to import `target`, given the keys of their package's `imports` map. Both are
 * repository paths; a `target` that is not one is a package specifier and comes back unchanged.
 *
 * @throws Error when `target` is a path in another package, which a codemod reaches only through that package's door,
 * or when no form the policy allows resolves in this package.
 */
export function importSpecifier(importer: string, target: string, aliases: readonly string[]): string {
  const to = locate(target);
  if (to === undefined) {
    if (target.startsWith("packages/")) {
      throw new Error(`${target}: a target outside a package's src needs its package specifier`);
    }
    return target;
  }
  const from = locate(importer);
  if (from?.pkg !== to.pkg) {
    throw new Error(`${importer} imports ${target} from another package: name the package's door, such as @orb/${to.pkg}`);
  }
  const specifier = samePackageSpecifier(from, to, aliases);
  if (specifier === undefined) {
    throw new Error(`${importer} cannot import ${target}: packages/${to.pkg}/package.json maps no alias the import policy allows`);
  }
  return specifier;
}

// `path` with its `.` and `..` segments folded, or undefined when it climbs above the root.
function normalized(segments: readonly string[]): string | undefined {
  const kept: string[] = [];
  for (const segment of segments) {
    if (segment === "..") {
      if (kept.pop() === undefined) {
        return undefined;
      }
    } else if (segment !== "." && segment !== "") {
      kept.push(segment);
    }
  }
  return kept.join("/");
}

/** The repository path a plan's `from` names for `importer`: a relative or `#` specifier read against that file, else `from`. */
export function planTarget(importer: string, from: string): string {
  const pkg = packageOf(importer);
  let resolved: string | undefined = from;
  if (from.startsWith("./") || from.startsWith("../")) {
    resolved = normalized([...importer.split("/").slice(0, -1), ...from.split("/")]);
  } else if (pkg !== undefined && from.startsWith(SUBPATH_ALIAS)) {
    resolved = `packages/${pkg}/src/${from.slice(SUBPATH_ALIAS.length)}`;
  } else if (pkg !== undefined && from.startsWith(DOOR_ALIAS)) {
    resolved = `packages/${pkg}/src/${from.slice(DOOR_ALIAS.length)}/index.ts`;
  }
  if (resolved === undefined) {
    throw new Error(`${importer}: ${from} climbs above the repository root`);
  }
  return resolved;
}

/**
 * The specifier `importer` writes for a plan's `from`: a repository path, or a relative or `#` specifier read against
 * `importer`, becomes the policy's form, read against its package's `imports` map through `readPackageJson`; a package
 * specifier comes back unchanged.
 */
export function planSpecifier(importer: string, planned: string, readPackageJson: (pkg: string) => string): string {
  const from = planTarget(importer, planned);
  const pkg = packageOf(from);
  return pkg === undefined ? importSpecifier(importer, from, []) : importSpecifier(importer, from, importAliases(readPackageJson(pkg)));
}
