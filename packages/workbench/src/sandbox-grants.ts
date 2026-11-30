// The Node flags a workbench child process starts with: the permission model, the read grants it needs to load its own
// code, and its heap.
//
// SECURITY: a child runs code a model steers, so it holds no file write, network, child process, worker, addon, WASI
// or inspector right, and it reads only the code it loads. Its first module is `sandbox-preload.ts`, which removes the
// calls the permission model leaves open to another process of the same OS user. The grants come from module
// resolution: each package's install link, exactly, and the directory the link resolves to. Node checks a read
// against the lexical path while the kernel follows a link before it applies `..`, so a granted directory that holds a link pointing to a shallower one
// grants more than it names (`node_modules/@orb/kit/../../data` passes as `node_modules/data`). An exact link grant
// keeps every `..` past the link outside the grant, and a workspace package is granted only its `src` and
// `package.json`, because its own `node_modules` holds those links. A set that cannot be built refuses the run; it never
// falls back to a wider grant.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { JUST_BASH_DROPPED } from "./just-bash-dropped.ts";
import { CHECK_HEAP_MB, WORKBENCH_HEAP_MB } from "./limits.ts";

/** The two child processes a run starts: the bash interpreter, and the checker `check` asks for. */
export type SandboxKind = "bash" | "check";

interface SandboxSpec {
  readonly entry: string;
  readonly heapMb: number;
  /** The packages the entry's module graph imports at run time; the grants follow their dependencies. */
  readonly packages: readonly string[];
  /** Declared dependencies the child never loads, so the walk does not follow them even when Node would find one, such
   *  as the root's hoisted typescript. */
  readonly unloaded: readonly string[];
}

const SANDBOXES = {
  bash: { entry: "bash-child.ts", heapMb: WORKBENCH_HEAP_MB, packages: ["just-bash", "zod"], unloaded: JUST_BASH_DROPPED },
  check: { entry: "check-child.ts", heapMb: CHECK_HEAP_MB, packages: ["@orb/plugin-toolchain", "zod"], unloaded: [] },
} as const satisfies Record<SandboxKind, SandboxSpec>;

/** The file reads module resolution needs, as one platform's path module sees them. */
export interface ModuleLayout {
  readonly path: typeof path;
  /** The Node binary a child starts with. */
  readonly nodePath: string;
  readonly exists: (target: string) => boolean;
  readonly realpath: (target: string) => string;
  /** The dependency names a package's manifest declares, with its development ones when `development` is set. */
  readonly dependencies: (packageDirectory: string, development: boolean) => readonly string[];
}

/** Why a child could not be started under its grants. */
export class SandboxGrantError extends Error {
  override readonly name = "SandboxGrantError";
}

// A package manifest holds many keys; only the dependency lists matter here.
const manifestSchema = z
  .object({
    dependencies: z.record(z.string(), z.string()).optional(),
    optionalDependencies: z.record(z.string(), z.string()).optional(),
    devDependencies: z.record(z.string(), z.string()).optional(),
  })
  .strip();

/** The layout of the install this process runs from. */
export const HOST_LAYOUT: ModuleLayout = {
  path,
  nodePath: process.execPath,
  exists: existsSync,
  realpath: (target) => realpathSync(target),
  dependencies: (packageDirectory, development) => {
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(path.join(packageDirectory, "package.json"), "utf8")));
    const declared = { ...manifest.dependencies, ...manifest.optionalDependencies, ...(development ? manifest.devDependencies : {}) };
    return Object.keys(declared);
  },
};

const NODE_MODULES = "node_modules";
const TYPES_SCOPE = "@types/";

// Node's own lookup: the nearest `node_modules/<name>` on the way up, skipping a `node_modules` directory's own
// `node_modules`.
function locate(layout: ModuleLayout, from: string, name: string): string | undefined {
  const { basename, dirname, join } = layout.path;
  for (let directory = from; ; directory = dirname(directory)) {
    if (basename(directory) !== NODE_MODULES) {
      const candidate = join(directory, NODE_MODULES, ...name.split("/"));
      if (layout.exists(candidate)) {
        return candidate;
      }
    }
    if (dirname(directory) === directory) {
      return undefined;
    }
  }
}

/**
 * Every path a child must read to load `packages` from the workspace package at `self`, and their dependencies.
 * @param self - the real directory of the package whose `src` holds the child's entry
 * @throws {@link SandboxGrantError} when a named package does not resolve
 */
function moduleReadGrants(self: string, { packages, unloaded }: Pick<SandboxSpec, "packages" | "unloaded">, layout: ModuleLayout): string[] {
  const { join, sep } = layout.path;
  const grants = new Set<string>();
  const walked = new Set<string>();
  const isWorkspace = (real: string): boolean => !real.split(sep).includes(NODE_MODULES);
  const grantPackage = (real: string): void => {
    if (isWorkspace(real)) {
      grants.add(join(real, "src"));
      grants.add(join(real, "package.json"));
    } else {
      grants.add(real);
    }
  };
  const visit = (from: string, name: string, required: boolean): void => {
    const link = locate(layout, from, name);
    if (link === undefined) {
      // A dependency the install left out, such as one an override removes, is never loaded; Node would refuse it too.
      if (required) {
        throw new SandboxGrantError(`the workbench cannot resolve ${name} from ${self}`);
      }
      return;
    }
    const real = layout.realpath(link);
    grants.add(link);
    grantPackage(real);
    if (!walked.has(real)) {
      walked.add(real);
      // A workspace package runs from source, which may import what its manifest lists for development only. A
      // type-declaration package holds no code, so it is never followed.
      for (const dependency of layout.dependencies(real, isWorkspace(real))) {
        if (!(unloaded.includes(dependency) || dependency.startsWith(TYPES_SCOPE))) {
          visit(real, dependency, false);
        }
      }
    }
  };
  grantPackage(self);
  for (const name of packages) {
    visit(self, name, true);
  }
  return [...grants];
}

function isWithin(target: string, grant: string, sep: string): boolean {
  return target === grant || target.startsWith(grant.endsWith(sep) ? grant : `${grant}${sep}`);
}

// The first module each child loads, before its entry.
const PRELOAD = "sandbox-preload.ts";
// The permission model does not gate `node:sqlite`, which opens a database file outside every read grant, so the
// builtin is removed. Neither child builds code from a string, so `eval` and `new Function` throw.
const LOCKED_FLAGS = ["--permission", "--no-experimental-sqlite", "--disallow-code-generation-from-strings"];
// Node warns on every start that runs under grants. The warning is deliberate here and names nothing to act on.
const QUIET_FLAGS = ["--disable-warning=SecurityWarning", "--disable-warning=ExperimentalWarning"];
// Windows caps a process command line at 32,767 characters and refuses to start a longer one. The bound leaves room
// for the quoting and escaping Node adds per argument, so a launch under it starts on every platform, and one past it
// gets a named refusal here instead of an unnamed start failure.
const COMMAND_LINE_CHARS_MAX = 28_000;
// Node quotes each argument and separates it with a space.
const ARGUMENT_OVERHEAD_CHARS = 3;

export interface SandboxLaunch {
  readonly entry: string;
  readonly execArgv: readonly string[];
}

/**
 * The entry and Node flags a `kind` child starts with, for the workbench sources at `sourceDirectory`.
 * @throws {@link SandboxGrantError} when a package does not resolve, the grants miss the child's own entry, or the
 *   command line passes the length every platform can start
 */
export function buildLaunch(kind: SandboxKind, sourceDirectory: string, layout: ModuleLayout): SandboxLaunch {
  const spec = SANDBOXES[kind];
  const { join, sep } = layout.path;
  const entry = layout.realpath(join(sourceDirectory, spec.entry));
  const preload = layout.realpath(join(sourceDirectory, PRELOAD));
  const grants = moduleReadGrants(layout.realpath(join(sourceDirectory, "..")), spec, layout);
  for (const [role, loaded] of [
    ["entry", entry],
    ["preload", preload],
  ] as const) {
    if (!grants.some((grant) => isWithin(loaded, grant, sep))) {
      throw new SandboxGrantError(`the ${kind} child's read grants do not hold its own ${role} ${loaded}`);
    }
  }
  // `--import` takes a URL: a bare Windows path reads as a URL whose scheme is its drive letter.
  const preloadUrl = pathToFileURL(preload, { windows: sep === "\\" }).href;
  const execArgv = [
    ...LOCKED_FLAGS,
    `--import=${preloadUrl}`,
    `--max-old-space-size=${String(spec.heapMb)}`,
    ...QUIET_FLAGS,
    ...grants.map((grant) => `--allow-fs-read=${grant}`),
  ];
  const commandLineChars = [layout.nodePath, ...execArgv, entry].reduce((total, argument) => total + argument.length + ARGUMENT_OVERHEAD_CHARS, 0);
  if (commandLineChars > COMMAND_LINE_CHARS_MAX) {
    throw new SandboxGrantError(
      `the ${kind} child's command line runs to ${String(commandLineChars)} characters, past the ${String(COMMAND_LINE_CHARS_MAX)} a child may start with`,
    );
  }
  return { entry, execArgv };
}
