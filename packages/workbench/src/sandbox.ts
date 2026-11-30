// How the host starts a workbench child process: the flags `sandbox-grants.ts` builds, an empty environment, and
// framed messages on its stdin and stdout (`frames.ts`). A grant set that cannot be built is remembered and refuses
// every later run in this process too.
// ASSUMES(single-replica): the launch table is derived from this process's own install layout; another replica builds
// its own from its install and shares nothing, so no DB-backed seam applies.
//
// SECURITY: the child gets no Node IPC channel, whose internal messages reach Node's own handler in this process
// before any parse. Every stream of the child carries an error listener, because an unhandled stream error, such as a
// write to a child that has gone, would end the app. A child that stops reading its stdin backs up the host's writes,
// so `send` settles only once the child has taken the frame, and the caller answers nothing more until then.
import { spawn } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { encodeFrame, FrameError, FrameReader } from "./frames.ts";
import { CHILD_FRAME_BYTES_MAX } from "./limits.ts";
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

/** A running child, seen only through its frames. */
export interface Sandbox {
  /** Send one frame to the child; a no-op once it has gone. Settles when the stdin stream holds no more than its
   *  buffer, at once or at its next `drain`, or when the child has gone. */
  readonly send: (value: unknown) => Promise<void>;
  /** Hand each frame to `onValue`; the first frame that breaks the framing goes to `onRefused`, and reading stops. */
  readonly listen: (onValue: (value: unknown) => void, onRefused: (reason: string) => void) => void;
  /** End the child at once; a forced kill works the same on every platform. */
  readonly kill: () => void;
  /** Settles when the child has gone and its stderr has drained. */
  readonly closed: Promise<void>;
  /** Whether the child's stderr shows V8 stopping it at its heap limit. */
  readonly ranOutOfHeap: () => boolean;
}

/** Start a child from `launch` with an empty environment and framed stdin and stdout. */
export function spawnSandbox(launch: SandboxLaunch): Sandbox {
  const child = spawn(process.execPath, [...launch.execArgv, launch.entry], {
    env: {},
    cwd: SOURCE_DIRECTORY,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const { promise: closed, resolve: markClosed } = Promise.withResolvers<void>();
  let gone = false;
  const markGone = (): void => {
    gone = true;
    markClosed();
  };
  // A failed start emits `error` and may emit no `close`.
  child.once("error", markGone);
  child.once("close", markGone);
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    stream.on("error", () => undefined);
  }
  let tail = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    tail = `${tail}${chunk}`.slice(-STDERR_TAIL_CHARS);
  });
  return {
    send: async (value): Promise<void> => {
      if (gone || child.stdin.destroyed || child.stdin.write(encodeFrame(value))) {
        return;
      }
      // The child's death destroys its stdin, so `closed` ends a wait no `drain` will.
      await Promise.race([new Promise((resolve) => child.stdin.once("drain", resolve)), closed]);
    },
    listen: (onValue, onRefused): void => {
      const reader = new FrameReader(CHILD_FRAME_BYTES_MAX);
      const onData = (chunk: Uint8Array): void => {
        let values: unknown[];
        try {
          values = reader.push(chunk);
        } catch (error) {
          child.stdout.off("data", onData);
          onRefused(error instanceof FrameError ? error.message : "a frame could not be read");
          return;
        }
        for (const value of values) {
          onValue(value);
        }
      };
      child.stdout.on("data", onData);
    },
    kill: (): void => {
      child.kill("SIGKILL");
    },
    closed,
    ranOutOfHeap: () => tail.includes(HEAP_EXHAUSTED),
  };
}

/**
 * Start a `kind` child.
 * @throws {@link SandboxGrantError} when its read grants cannot be built
 */
export function startSandbox(kind: SandboxKind): Sandbox {
  return spawnSandbox(sandboxLaunch(kind));
}
