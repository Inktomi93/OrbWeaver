// How the host starts a workbench child process: the flags `sandbox-grants.ts` builds, an empty environment, and an
// IPC channel. A grant set that cannot be built is remembered and refuses every later run in this process too.
import type { ChildProcess } from "node:child_process";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { SandboxKind, SandboxLaunch } from "./sandbox-grants.ts";
import { buildLaunch, HOST_LAYOUT, SandboxGrantError } from "./sandbox-grants.ts";

const SOURCE_DIRECTORY = fileURLToPath(new URL(".", import.meta.url));

const launches = new Map<SandboxKind, SandboxLaunch | SandboxGrantError>();

/**
 * The entry and Node flags a `kind` child starts with, built once per process.
 * @throws {@link SandboxGrantError} when the read grants cannot be built or miss the entry
 */
function sandboxLaunch(kind: SandboxKind): SandboxLaunch {
  let launch = launches.get(kind);
  if (launch === undefined) {
    try {
      launch = buildLaunch(kind, SOURCE_DIRECTORY, HOST_LAYOUT);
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
