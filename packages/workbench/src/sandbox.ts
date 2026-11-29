// How the host starts a workbench child process: Node's permission model, the read grants it needs to load its own
// code, its heap, and an empty environment.
//
// SECURITY: a child runs code a model steers, so it holds no file write, network, child process, worker, addon, WASI
// or inspector right, and it reads only the code it loads. The grants come from module resolution: each package's
// install link, exactly, and the directory the link resolves to. Node checks a read against the lexical path while the
// kernel follows a link before it applies `..`, so a granted directory that holds a link pointing to a shallower one
// grants more than it names (`node_modules/@orb/kit/../../data` passes as `node_modules/data`). An exact link grant
// keeps every `..` past the link outside the grant, and a workspace package is granted only its `src` and
// `package.json`, because its own `node_modules` holds those links. A set that cannot be built refuses the run; it never
// falls back to a wider grant.
import type { ChildProcess } from "node:child_process";
import { fork } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { CHECK_HEAP_MB, WORKBENCH_HEAP_MB } from "./limits.ts";

/** The two child processes a run starts: the bash interpreter, and the checker `check` asks for. */
type SandboxKind = "bash" | "check";

interface SandboxSpec {
  readonly entry: string;
  readonly heapMb: number;
  /** The packages the entry's module graph imports at run time; the grants follow their dependencies. */
  readonly packages: readonly string[];
}

const SANDBOXES = {
  bash: { entry: "bash-child.ts", heapMb: WORKBENCH_HEAP_MB, packages: ["just-bash", "zod"] },
  check: { entry: "check-child.ts", heapMb: CHECK_HEAP_MB, packages: ["@orb/plugin-toolchain", "zod"] },
} as const satisfies Record<SandboxKind, SandboxSpec>;

/** The file reads module resolution needs, as one platform's path module sees them. */
export interface ModuleLayout {
  readonly path: typeof path;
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

const HOST_LAYOUT: ModuleLayout = {
  path,
  exists: existsSync,
  realpath: (target) => realpathSync(target),
  dependencies: (packageDirectory, development) => {
    const manifest = manifestSchema.parse(JSON.parse(readFileSync(path.join(packageDirectory, "package.json"), "utf8")));
    const declared = { ...manifest.dependencies, ...manifest.optionalDependencies, ...(development ? manifest.devDependencies : {}) };
    return Object.keys(declared);
  },
};

const NODE_MODULES = "node_modules";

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
export function moduleReadGrants(self: string, packages: readonly string[], layout: ModuleLayout = HOST_LAYOUT): string[] {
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
      // A workspace package runs from source, which may import what its manifest lists for development only.
      for (const dependency of layout.dependencies(real, isWorkspace(real))) {
        visit(real, dependency, false);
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

const SOURCE_DIRECTORY = fileURLToPath(new URL(".", import.meta.url));

// The permission model does not gate `node:sqlite`, which opens a database file outside every read grant, so the
// builtin is removed. Neither child builds code from a string, so `eval` and `new Function` throw.
const LOCKED_FLAGS = ["--permission", "--no-experimental-sqlite", "--disallow-code-generation-from-strings"];
// Node warns on every start that runs under grants. The warning is deliberate here and names nothing to act on.
const QUIET_FLAGS = ["--disable-warning=SecurityWarning", "--disable-warning=ExperimentalWarning"];

interface SandboxLaunch {
  readonly entry: string;
  readonly execArgv: readonly string[];
}

const launches = new Map<SandboxKind, SandboxLaunch | SandboxGrantError>();

function buildLaunch(kind: SandboxKind): SandboxLaunch {
  const spec = SANDBOXES[kind];
  const entry = realpathSync(path.join(SOURCE_DIRECTORY, spec.entry));
  const grants = moduleReadGrants(realpathSync(path.join(SOURCE_DIRECTORY, "..")), spec.packages);
  if (!grants.some((grant) => isWithin(entry, grant, path.sep))) {
    throw new SandboxGrantError(`the ${kind} child's read grants do not hold its own entry ${entry}`);
  }
  return {
    entry,
    execArgv: [...LOCKED_FLAGS, `--max-old-space-size=${String(spec.heapMb)}`, ...QUIET_FLAGS, ...grants.map((grant) => `--allow-fs-read=${grant}`)],
  };
}

/**
 * The entry and Node flags a `kind` child starts with, built once per process.
 * @throws {@link SandboxGrantError} when the read grants cannot be built or miss the entry
 */
export function sandboxLaunch(kind: SandboxKind): SandboxLaunch {
  let launch = launches.get(kind);
  if (launch === undefined) {
    try {
      launch = buildLaunch(kind);
    } catch (error) {
      launch = error instanceof SandboxGrantError ? error : new SandboxGrantError(`the ${kind} child's read grants failed: ${String(error)}`);
    }
    launches.set(kind, launch);
  }
  if (launch instanceof SandboxGrantError) {
    throw launch;
  }
  return launch;
}

// V8 prints this line on the child's stderr when the heap limit ends it; nothing else in the child writes to stderr.
const HEAP_EXHAUSTED = "JavaScript heap out of memory";
const STDERR_TAIL_CHARS = 4096;

export interface Sandbox {
  readonly child: ChildProcess;
  /** Whether the child's stderr shows V8 stopping it at its heap limit. */
  readonly ranOutOfHeap: () => boolean;
}

/**
 * Start a `kind` child with an empty environment over an IPC channel that carries structured clones.
 * @throws {@link SandboxGrantError} when its read grants cannot be built
 */
export function startSandbox(kind: SandboxKind): Sandbox {
  const { entry, execArgv } = sandboxLaunch(kind);
  const child = fork(entry, [], {
    execArgv: [...execArgv],
    env: {},
    cwd: SOURCE_DIRECTORY,
    serialization: "advanced",
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  let tail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    tail = `${tail}${chunk}`.slice(-STDERR_TAIL_CHARS);
  });
  return { child, ranOutOfHeap: () => tail.includes(HEAP_EXHAUSTED) };
}
