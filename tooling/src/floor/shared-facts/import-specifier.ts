// The import specifier a file writes for a target module, spelled the way Core-0 §1 and the module table want it. It
// imports no file system, compiler or schema library, so the codemods' sandbox and the unwired tool spell alike.
//
// The forms follow the dependency policy, in this order:
// - A target in the importer's own module, a file module, or a module's own door file is named by a relative path when
//   it climbs at most one directory (policy `package-parent-climb`), else by `#src/<path>` (policy
//   `package-subpath-crossing` allows `#src/` within one module), which always resolves.
// - A target inside another directory module is never reached by a path, however short: the front-door rules
//   (`domain-feature-front-door`, `client-feature-front-door`, `inference-sibling-door`) refuse it. It is named by a
//   front door `#<dir>`, which the package's `#*` import map resolves to `<dir>/index.ts`: the shallowest door from the
//   module's directory down to the target's that exists and carries the imported binding. Only the caller can see the
//   tree, so it answers that per door ({@link DoorOpens}).
// - An alias form is written only when the package's `imports` map declares it; with no form left the target is refused,
//   and the caller plans that import by hand.
// - A tooling module is imported by its relative path with the file's extension, at any depth: Node runs tooling source
//   directly, and only tooling and its tests import it.
// - A specifier that is not a repository path, such as `@orb/kit/ids`, is already a package door and is kept as written.

import { GROUPING_DIRS } from "./module-shapes.ts";

const PACKAGE_SOURCE = /^packages\/(?<pkg>[^/]+)\/src\/(?<rest>.+)$/u;
const PACKAGES = "packages/";
const TOOLING_SOURCE = "tooling/src/";
// The files that import tooling source: tooling itself and its tests.
const TOOLING_IMPORTERS = ["tooling/", "tests/tooling/"] as const;
/** The alias a package names a file under its `src` by. */
export const SUBPATH_ALIAS = "#src/";
const DOOR_ALIAS = "#";
// The `imports` map keys that make each alias form resolve.
const SUBPATH_KEY = `${SUBPATH_ALIAS}*`;
const DOOR_KEY = `${DOOR_ALIAS}*`;
const ALL_GROUPING = "*";
const CLIMB = "..";

/** Whether the front door file `door`, `packages/<pkg>/src/<dir>/index.ts`, exists and carries the binding the import
 *  names, as the caller's change leaves the tree. */
export type DoorOpens = (door: string) => boolean;

/** The answer for a caller with no tree to ask: no door opens, so a target that needs one is refused. */
export const NO_DOOR: DoorOpens = () => false;

const DOOR_FILE = "index.ts";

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

/** The package a repository path sits in, when it is under a package's `src`. */
export const packageOf = (path: string): string | undefined => locate(path)?.pkg;

/** The directory part of a repository path; empty at the root. */
export function dirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** The relative spelling of the path `to` from the directory `fromDir`, `./` first when it climbs nothing. */
export function relativePath(fromDir: string, to: string): string {
  const from = fromDir === "" ? [] : fromDir.split("/");
  const target = to.split("/");
  let shared = 0;
  while (shared < from.length && shared < target.length - 1 && from[shared] === target[shared]) {
    shared += 1;
  }
  const climb = from.slice(shared).map(() => CLIMB);
  const path = [...climb, ...target.slice(shared)].join("/");
  return climb.length === 0 ? `./${path}` : path;
}

// The relative specifier between two files under one `src`, or undefined when it climbs more than one directory.
function shallowRelative(from: string, to: string): string | undefined {
  const spelled = relativePath(dirOf(from), to);
  return spelled.startsWith(`${CLIMB}/${CLIMB}/`) ? undefined : spelled;
}

// The shallowest front door from the target's module directory down to its own directory that is the target itself or
// that `opens` answers for, as `#<dir>`.
function doorOf(to: Located, module: string, opens: DoorOpens): string | undefined {
  const dirs = to.rest.split("/").slice(0, -1);
  for (let depth = module.split("/").length; depth <= dirs.length; depth += 1) {
    const dir = dirs.slice(0, depth).join("/");
    const door = `${dir}/${DOOR_FILE}`;
    if (to.rest === door || opens(`${PACKAGES}${to.pkg}/src/${door}`)) {
      return `${DOOR_ALIAS}${dir}`;
    }
  }
  return undefined;
}

// The specifier between two files of one package, or undefined when no form the policy allows resolves there.
function samePackageSpecifier(from: Located, to: Located, aliases: readonly string[], opens: DoorOpens): string | undefined {
  const toModule = moduleOf(to.pkg, to.rest);
  const own = moduleOf(from.pkg, from.rest).module === toModule.module || toModule.isFile;
  if (own || to.rest === `${toModule.module}/${DOOR_FILE}`) {
    const relative = shallowRelative(from.rest, to.rest);
    if (relative !== undefined) {
      return relative;
    }
  }
  if (own) {
    return aliases.includes(SUBPATH_KEY) ? `${SUBPATH_ALIAS}${to.rest}` : undefined;
  }
  return aliases.includes(DOOR_KEY) ? doorOf(to, toModule.module, opens) : undefined;
}

// The relative specifier a tooling file or test writes for the tooling file `target`, its extension kept.
function toolingSpecifier(importer: string, target: string): string {
  if (!TOOLING_IMPORTERS.some((root) => importer.startsWith(root))) {
    throw new Error(`${importer} sits outside tooling and its tests, the only importers of ${target}`);
  }
  return relativePath(dirOf(importer), target);
}

/**
 * The specifier `importer` writes to import `target`, given the keys of their package's `imports` map and which front
 * doors open on the import. Both are repository paths; a `target` that is not one is a package specifier and comes back
 * unchanged.
 *
 * @throws Error when `target` is a path in another package, which an importer reaches only through that package's door,
 * when no form the policy allows resolves in this package, or when a file outside tooling and its tests imports tooling.
 */
export function importSpecifier(importer: string, target: string, aliases: readonly string[], opens: DoorOpens): string {
  if (target.startsWith(TOOLING_SOURCE)) {
    return toolingSpecifier(importer, target);
  }
  const to = locate(target);
  if (to === undefined) {
    if (target.startsWith(PACKAGES)) {
      throw new Error(`${target}: a target outside a package's src needs its package specifier`);
    }
    return target;
  }
  const from = locate(importer);
  if (from?.pkg !== to.pkg) {
    throw new Error(`${importer} imports ${target} from another package: name the package's door, such as @orb/${to.pkg}`);
  }
  const specifier = samePackageSpecifier(from, to, aliases, opens);
  if (specifier === undefined) {
    throw new Error(
      `${importer} cannot import ${target}: no relative path within one module, \`#src/\` path or front door that carries the import resolves under packages/${to.pkg}/package.json`,
    );
  }
  return specifier;
}

// `segments` with their `.` and `..` segments folded, or undefined when they climb above the root.
function normalized(segments: readonly string[]): string | undefined {
  const kept: string[] = [];
  for (const segment of segments) {
    if (segment === CLIMB) {
      if (kept.pop() === undefined) {
        return undefined;
      }
    } else if (segment !== "." && segment !== "") {
      kept.push(segment);
    }
  }
  return kept.join("/");
}

/** The repository path a specifier names for `importer`: a relative or `#` specifier read against that file, else `from`. */
export function planTarget(importer: string, from: string): string {
  const pkg = packageOf(importer);
  let resolved: string | undefined = from;
  if (from.startsWith("./") || from.startsWith("../")) {
    resolved = normalized([...dirOf(importer).split("/"), ...from.split("/")]);
  } else if (pkg !== undefined && from.startsWith(SUBPATH_ALIAS)) {
    resolved = `${PACKAGES}${pkg}/src/${from.slice(SUBPATH_ALIAS.length)}`;
  } else if (pkg !== undefined && from.startsWith(DOOR_ALIAS)) {
    resolved = `${PACKAGES}${pkg}/src/${from.slice(DOOR_ALIAS.length)}/index.ts`;
  }
  if (resolved === undefined) {
    throw new Error(`${importer}: ${from} climbs above the repository root`);
  }
  return resolved;
}
