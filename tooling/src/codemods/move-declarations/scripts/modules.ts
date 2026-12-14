// Module specifiers, read and written the way Node and the import policy resolve them: a relative path, a package's own
// `#src/` and `#<module>` aliases, the root `#<package>/` aliases, and an `@orb/<package>` door through the package's
// `exports` map. A specifier that names none of these is a library and keeps its spelling.
//
// The tooling package is the exception: its modules and its tests import each other by relative specifier with the
// file's extension, as Node resolves its source directly, so a tooling file is never reached through a door or alias.
//
// Another package is entered only through a door its `exports` map declares, and the door must export the name: a door
// that does not is refused here, before any file is written, never left for the typecheck.

import type { SgNode } from "codemod/ast-grep";
import { parse } from "codemod/ast-grep";
import type TSX from "codemod/ast-grep/langs/tsx";
import { files } from "codemod/files";
import { SUBJECT_LINE } from "../../../floor/shared-facts/subject-line.ts";
import { isRecord, parsePlan } from "../../lib/plan.ts";
import { packageOf, planImports, planSpecifier, planTarget } from "../../lib/specifier.ts";
import { stringText } from "../../lib/syntax.ts";
import { readSource } from "./source.ts";

const WORKSPACE_SCOPE = "@orb/";
const TOOLING_SOURCE = "tooling/src/";
// The files that import tooling source: tooling itself and its tests.
const TOOLING_IMPORTERS = ["tooling/", "tests/tooling/"] as const;
const PACKAGES = "packages/";
const ROOT_MANIFEST = "package.json";
const MODULE_FILES = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"] as const;
// The conditions a door's target object is read through, in the order Node's resolver takes them here.
const CONDITIONS = ["default", "import", "types"] as const;

const manifests = new Map<string, unknown>();

function manifest(path: string): unknown {
  return manifests.getOrInsertComputed(path, () => (files.exists(path) ? JSON.parse(files.read(path)) : null));
}

const packageManifest = (pkg: string): string => files.read(`${PACKAGES}${pkg}/${ROOT_MANIFEST}`);

// The file a path names: itself, with an extension, or its directory's index; null when none exists.
function existing(path: string): string | null {
  return MODULE_FILES.map((suffix) => `${path}${suffix}`).find((candidate) => /\.tsx?$/u.test(candidate) && files.exists(candidate)) ?? null;
}

// A door's target: a path, or the first condition that holds one.
function doorTarget(value: unknown): string | null {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord(value)) {
    return null;
  }
  for (const condition of CONDITIONS) {
    const found = doorTarget(value[condition]);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** Each door of a package: its `exports` key and the repository file it opens on. */
export function doorsOf(pkg: string): ReadonlyMap<string, string> {
  const read = manifest(`${PACKAGES}${pkg}/${ROOT_MANIFEST}`);
  const exports = isRecord(read) && isRecord(read["exports"]) ? read["exports"] : {};
  return new Map(
    Object.entries(exports).flatMap(([key, value]) => {
      const target = doorTarget(value);
      return target === null ? [] : [[key, `${PACKAGES}${pkg}/${target.replace(/^\.\//u, "")}`] as const];
    }),
  );
}

// `#<package>/x` through the root manifest's `imports` map, for a file outside every package.
function rootAlias(specifier: string): string | null {
  const read = manifest(ROOT_MANIFEST);
  const aliases = parsePlan(JSON.stringify(read ?? {}), planImports);
  for (const [key, value] of aliases) {
    const [head = key, tail = ""] = key.split("*");
    if (typeof value === "string" && specifier.startsWith(head) && specifier.endsWith(tail) && specifier.length > head.length + tail.length) {
      const star = specifier.slice(head.length, specifier.length - tail.length);
      return value.replace(/^\.\//u, "").replace("*", star);
    }
  }
  return null;
}

/** The repository file `specifier` names from `importer`, or null for a library. */
export function resolveModule(importer: string, specifier: string): string | null {
  if (specifier.startsWith(WORKSPACE_SCOPE)) {
    const [pkg = "", ...rest] = specifier.slice(WORKSPACE_SCOPE.length).split("/");
    const door = doorsOf(pkg).get(rest.length === 0 ? "." : `./${rest.join("/")}`);
    return door === undefined ? null : existing(door);
  }
  if (specifier.startsWith(".")) {
    return existing(planTarget(importer, specifier));
  }
  if (!specifier.startsWith("#")) {
    return null;
  }
  const own = packageOf(importer);
  const aliased = own === undefined ? rootAlias(specifier) : planTarget(importer, specifier);
  return aliased === null ? null : existing(aliased);
}

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf("/"));

// The relative specifier `importer` writes for the tooling file `target`, its extension kept.
function toolingSpecifier(importer: string, target: string): string {
  if (!TOOLING_IMPORTERS.some((root) => importer.startsWith(root))) {
    throw new Error(`${importer} sits outside tooling and its tests, the only importers of ${target}`);
  }
  const from = dirOf(importer).split("/");
  const to = target.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) {
    shared += 1;
  }
  const up = from.slice(shared).map(() => "..");
  const path = [...up, ...to.slice(shared)].join("/");
  return up.length === 0 ? `./${path}` : path;
}

// The repository file a module statement's `from` names, or null for none or a library.
function sourceTarget(door: string, statement: SgNode<TSX>): string | null {
  const source = statement.field("source");
  const specifier = source === null ? undefined : stringText(source);
  return specifier === undefined ? null : resolveModule(door, specifier);
}

// The local names `top` imports from `target`, keyed by the local name with the imported name as value.
function importsFrom(top: SgNode<TSX>, door: string, target: string): ReadonlyMap<string, string> {
  const bound = new Map<string, string>();
  for (const statement of top.findAll({ rule: { kind: "import_statement" } })) {
    if (sourceTarget(door, statement) === target) {
      for (const specifier of statement.findAll({ rule: { kind: "import_specifier" } })) {
        const imported = specifier.field("name")?.text() ?? "";
        bound.set(specifier.field("alias")?.text() ?? imported, imported);
      }
    }
  }
  return bound;
}

/**
 * Whether the module file `door` exports `name` as `target` declares it: `target` itself, `export *` from `target`, a
 * named re-export from `target`, or an export list naming a binding imported from `target`. A specifier that names
 * `name` from any other module does not count, since a move empties that module of it.
 */
export function exportsName(door: string, name: string, target: string): boolean {
  if (door === target) {
    return true;
  }
  const top = parse<TSX>("tsx", files.read(door)).root();
  const imported = importsFrom(top, door, target);
  return top.findAll({ rule: { kind: "export_statement" } }).some((statement) => {
    const source = statement.field("source");
    const fromTarget = sourceTarget(door, statement) === target;
    const specifiers = statement.findAll({ rule: { kind: "export_specifier" } });
    if (specifiers.length === 0) {
      return fromTarget && statement.field("declaration") === null;
    }
    return specifiers.some((specifier) => {
      const local = specifier.field("name")?.text() ?? "";
      const exported = specifier.field("alias")?.text() ?? local;
      return exported === name && (source === null ? imported.get(local) === name : fromTarget && local === name);
    });
  });
}

/** The files a suite's `@subject` headers name; empty when it names none. */
export function suiteSubjects(test: string): readonly string[] {
  return files.exists(test) ? [...files.read(test).matchAll(SUBJECT_LINE)].flatMap((match) => match.groups?.["path"] ?? []) : [];
}

/** Whether the file `file` declares `name` or imports it: a name it only forwards with `export … from` is bound nowhere in it. */
export function bindsName(file: string, name: string): boolean {
  if (!files.exists(file)) {
    return false;
  }
  const source = readSource(parse<TSX>("tsx", files.read(file)).root());
  return source.imports.has(name) || source.statements.some(({ declared }) => declared.includes(name));
}

// Where the export line `statement` of `module` takes `name` from, followed to its declaring file: an `export *` line
// may hold it, a named line only when it exports `name`.
function reexported(module: string, statement: SgNode<TSX>, name: string, seen: ReadonlySet<string>): { readonly file: string; readonly name: string } | null {
  const from = sourceTarget(module, statement);
  if (from === null) {
    return null;
  }
  const specifiers = statement.findAll({ rule: { kind: "export_specifier" } });
  if (specifiers.length === 0) {
    return declaringFile(from, name, seen);
  }
  const local = specifiers
    .find((specifier) => (specifier.field("alias")?.text() ?? specifier.field("name")?.text()) === name)
    ?.field("name")
    ?.text();
  return local === undefined ? null : declaringFile(from, local, seen);
}

/**
 * The file that declares `name` as the module `module` exports it, and the name it declares it under: the module itself,
 * else followed through its named re-exports and its `export *` lines. Null when no file the re-exports reach declares it.
 */
export function declaringFile(module: string, name: string, seen: ReadonlySet<string> = new Set()): { readonly file: string; readonly name: string } | null {
  if (seen.has(module) || !files.exists(module)) {
    return null;
  }
  const top = parse<TSX>("tsx", files.read(module)).root();
  if (readSource(top).statements.some(({ declared }) => declared.includes(name))) {
    return { file: module, name };
  }
  const visited = new Set([...seen, module]);
  for (const statement of top.findAll({ rule: { kind: "export_statement" } })) {
    const found = reexported(module, statement, name, visited);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

/** A re-export a door barrel must gain so a moved declaration's import can name it there. */
export interface DoorExport {
  /** The door barrel. */
  readonly door: string;
  readonly name: string;
  /** The specifier the barrel re-exports it from. */
  readonly from: string;
}

/** How `importer` spells an import of `name` from `target`, and the re-export its door must gain first, if any. */
export interface DoorSpelling {
  readonly specifier: string;
  readonly reexport: DoorExport | null;
}

// A directory module the import policy names by `#<dir>` that has no door of its own groups modules one level down, as
// `primitives/serde/` does: the shallowest directory between it and `target` that holds a door is the module.
function nestedDoor(specifier: string, target: string): { readonly specifier: string; readonly door: string } | null {
  const pkg = packageOf(target);
  if (pkg === undefined || !specifier.startsWith("#") || specifier.startsWith("#src/")) {
    return null;
  }
  const source = `${PACKAGES}${pkg}/src/`;
  const dirs = target.slice(source.length).split("/").slice(0, -1);
  const from = specifier.slice(1).split("/").length + 1;
  for (let depth = from; depth <= dirs.length; depth += 1) {
    const dir = dirs.slice(0, depth).join("/");
    const door = existing(`${source}${dir}/index`);
    if (door !== null) {
      return { specifier: `#${dir}`, door };
    }
  }
  return null;
}

/** Whether `specifier` names `importer`'s own package by its workspace name: a door a package never imports itself through. */
export function namesOwnPackage(importer: string, specifier: string): boolean {
  const pkg = packageOf(importer);
  const own = `${WORKSPACE_SCOPE}${pkg ?? ""}`;
  return pkg !== undefined && (specifier === own || specifier.startsWith(`${own}/`));
}

/**
 * The specifier `importer` writes to import `name` from the file `target`: the import policy's form inside one package,
 * which names another directory module by its front door, else the door of `target`'s package that opens on it or on
 * the nearest index above it. A door that does not export `name` yet is named with the re-export it must gain.
 *
 * @throws Error naming the reason when no door opens on `target`, or its own package's specifier names no file.
 */
export function spellThroughDoor(importer: string, target: string, name: string): DoorSpelling {
  return target.startsWith(TOOLING_SOURCE) ? { specifier: toolingSpecifier(importer, target), reexport: null } : spellPackageDoor(importer, target, name);
}

function spellPackageDoor(importer: string, target: string, name: string): DoorSpelling {
  const pkg = packageOf(target);
  if (pkg === undefined) {
    throw new Error(`${target} sits outside every package's src`);
  }
  if (packageOf(importer) === pkg) {
    const planned = planSpecifier(importer, target, packageManifest);
    // the target itself may be a file this run creates, which no existence check finds
    const named = planTarget(importer, planned) === target ? target : resolveModule(importer, planned);
    const { specifier, door } = named === null ? (nestedDoor(planned, target) ?? { specifier: planned, door: null }) : { specifier: planned, door: named };
    if (door === null) {
      throw new Error(`${planned} from ${importer} names no module file: ${target} sits in a directory with no door`);
    }
    return {
      specifier,
      reexport: door === target || exportsName(door, name, target) ? null : { door, name, from: planSpecifier(door, target, packageManifest) },
    };
  }
  const doors = [...doorsOf(pkg)].filter(([, opens]) => opens === target || (opens.endsWith("/index.ts") && target.startsWith(`${dirOf(opens)}/`)));
  const [door] = doors.toSorted(([, a], [, b]) => b.length - a.length);
  if (door === undefined) {
    throw new Error(`no door of packages/${pkg} opens on ${target}`);
  }
  const [key, file] = door;
  const specifier = key === "." ? `${WORKSPACE_SCOPE}${pkg}` : `${WORKSPACE_SCOPE}${pkg}/${key.slice(2)}`;
  return { specifier, reexport: exportsName(file, name, target) ? null : { door: file, name, from: planSpecifier(file, target, packageManifest) } };
}

/**
 * The specifier an importer outside every package, a test, writes for `target`: the package door that opens on it, which
 * declares the name itself, else the root manifest's alias; a tooling file by its relative path. A test never gains a door export; its reach is the
 * dependency policy's to grant.
 *
 * @throws Error when neither a door nor a root alias covers `target`.
 */
export function spellForTest(test: string, target: string): string {
  if (target.startsWith(TOOLING_SOURCE)) {
    return toolingSpecifier(test, target);
  }
  const pkg = packageOf(target);
  const door = pkg === undefined ? undefined : [...doorsOf(pkg)].find(([, opens]) => opens === target)?.[0];
  if (door !== undefined) {
    return door === "." ? `${WORKSPACE_SCOPE}${pkg ?? ""}` : `${WORKSPACE_SCOPE}${pkg ?? ""}/${door.slice(2)}`;
  }
  const aliases = parsePlan(JSON.stringify(manifest(ROOT_MANIFEST) ?? {}), planImports);
  for (const [key, value] of aliases) {
    const [head = key, tail = ""] = key.split("*");
    const [valueHead = "", valueTail = ""] = typeof value === "string" ? value.replace(/^\.\//u, "").split("*") : [];
    if (typeof value === "string" && valueHead !== "" && target.startsWith(valueHead) && target.endsWith(valueTail)) {
      return `${head}${target.slice(valueHead.length, target.length - valueTail.length)}${tail}`;
    }
  }
  throw new Error(`no root alias covers ${target}`);
}
